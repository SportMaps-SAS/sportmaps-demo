/**
 * pagoExistentes — lógica PURA de «Pagar los cobros que ya existen» desde «Varios atletas».
 *
 * Caso origen (Dreamers, 2026-12-11): dos hermanas con la mensualidad de noviembre ya creada y
 * vencida; la familia pagó UNA transferencia por las dos, con descuento de hermanos (5 % / 10 %).
 * «Varios atletas» solo creaba cobros y rechazaba con «ya tiene la mensualidad de ese mes»: no había
 * cómo PAGAR. Este módulo calcula lo que se muestra antes de guardar; la verdad la calcula la base
 * (RPC `_plan_charge_operation` para el descuento y `register_manual_payments_familia` para el pago).
 *
 * El acceso a datos vive en `lib/api/pagoExistentes.ts`. Aquí no hay red ni fecha del sistema salvo
 * `hoy`, que se puede inyectar para probar.
 */
import { errorDeRecibido } from '@/lib/payments/constanciaDeRecibido';
import { MENSAJE_RECIBIDO_MENOR, recibidoMenorQueSuma } from '@/lib/payments/pagoFamilia';
import { todayColombia } from '@/lib/dateUtils';

export interface ChargeAbierto {
    id: string;
    child_id: string;
    athlete_name: string;
    concept: string;
    amount: number;
    amount_paid: number;
    late_fee_amount: number;
    due_date: string;
    status: string;
    period_year: number | null;
    period_month: number | null;
    /**
     * Opcional (se llena en `cargarCobrosAbiertos`): descuento de hermanos que el cobro YA tiene
     * (`sibling_discount_applied` + ajustes `hermanos` sin revertir). Con > 0 no se vuelve a ofrecer
     * el descuento: aplicarlo dos veces rebajaría el cobro dos veces.
     */
    descuento_hermanos_previo?: number;
    /** `payment_category` del cobro (null = mensualidad de plan). Solo se pagan mensualidades. */
    payment_category?: string | null;
    /**
     * La lectura de `payment_adjustments` falló: no se sabe si ya tiene descuento de hermanos. Hasta
     * que la persona lo confirme no se ofrece aplicar otro.
     */
    descuento_no_verificado?: boolean;
}

export interface LineaPagoExistente {
    charge: ChargeAbierto;
    /** 0-100: descuento de hermanos a aplicar a este cobro (0 = ninguno). */
    pct: number;
    /** Lo que debe SIN recargo ni descuento nuevo: amount − recargo − abonado. */
    saldoBase: number;
    /** Lo que queda por pagar tras el descuento, CON el recargo (el recargo no se descuenta). */
    neto: number;
    /** El cobro ya traía descuento de hermanos: `pct` quedó en 0 a propósito. */
    yaConDescuento?: boolean;
    /** Recargo (mora) que trae el cobro: va incluido en `amount` y NO se descuenta. */
    recargo: number;
    /** Se condona el recargo al registrar el pago (resta `recargo` del neto). */
    condonaRecargo?: boolean;
}

/** Máximo de cobros por pago familiar que acepta la RPC `register_manual_payments_familia`. */
export const MAX_COBROS_FAMILIA = 12;
/** La RPC solo registra cobros en estos estados (`cobro_no_pagable`). */
export const ESTADOS_PAGABLES = ['pending', 'overdue'] as const;

const entero = (n: unknown): number => Math.round(Number(n) || 0);

/**
 * Descuento en pesos de un cobro: porcentaje sobre el valor SIN recargo (lo mismo que hace la RPC:
 * «el recargo no se descuenta»), nunca más que ese valor.
 */
export function descuentoEnPesos(charge: ChargeAbierto, pct: number): number {
    const lista = Math.max(0, entero(charge.amount) - Math.max(0, entero(charge.late_fee_amount)));
    const p = Math.min(Math.max(Number(pct) || 0, 0), 100);
    return Math.min(Math.round(lista * (p / 100)), lista);
}

export interface OpcionesLineas {
    /** ids de cobro cuyo recargo se condona (por defecto ninguno). */
    condonar?: Record<string, boolean>;
}

/**
 * Una línea por cobro abierto, con el porcentaje que le toca a su deportista (por child_id).
 * `neto` = lo que realmente cobra la RPC: `amount` (que ya incluye el recargo) − descuento nuevo −
 * recargo condonado. La RPC cobra `amount` completo (ignora `amount_paid`): los cobros con abono no
 * se pagan por aquí (ver `clasificarCobros`).
 */
export function armarLineas(
    charges: ChargeAbierto[],
    pctPorChild: Record<string, number>,
    opts: OpcionesLineas = {},
): LineaPagoExistente[] {
    return charges.map((charge) => {
        const late = Math.max(0, entero(charge.late_fee_amount));
        const yaConDescuento = (Number(charge.descuento_hermanos_previo) || 0) > 0;
        const pct = yaConDescuento ? 0 : Math.min(Math.max(Number(pctPorChild[charge.child_id]) || 0, 0), 100);
        const descuento = descuentoEnPesos(charge, pct);
        const condona = !!opts.condonar?.[charge.id] && late > 0;
        const linea: LineaPagoExistente = {
            charge,
            pct,
            recargo: late,
            saldoBase: Math.max(0, entero(charge.amount) - late),
            neto: Math.max(0, entero(charge.amount) - descuento - (condona ? late : 0)),
        };
        if (yaConDescuento) linea.yaConDescuento = true;
        if (condona) linea.condonaRecargo = true;
        return linea;
    });
}

export interface CobroExcluido {
    charge: ChargeAbierto;
    motivo: string;
}

/**
 * Separa lo que se puede pagar por aquí de lo que no, con el motivo en español. La RPC solo registra
 * cobros `pending`/`overdue`, cobra `amount` completo (un abono previo no se descuenta) y esta pantalla
 * es para mensualidades: lo demás se paga desde «Un atleta».
 */
export function clasificarCobros(charges: ChargeAbierto[]): { pagables: ChargeAbierto[]; excluidos: CobroExcluido[] } {
    const pagables: ChargeAbierto[] = [];
    const excluidos: CobroExcluido[] = [];
    for (const c of charges) {
        if (c.payment_category != null && c.payment_category !== 'mensualidad') {
            excluidos.push({ charge: c, motivo: 'no es una mensualidad: págalo desde «Un atleta»' });
        } else if (!(ESTADOS_PAGABLES as readonly string[]).includes(c.status)) {
            excluidos.push({ charge: c, motivo: 'tiene un abono: regístralo desde «Un atleta»' });
        } else if ((Number(c.amount_paid) || 0) > 0) {
            excluidos.push({ charge: c, motivo: 'tiene un abono: regístralo desde «Un atleta»' });
        } else {
            pagables.push(c);
        }
    }
    return { pagables, excluidos };
}

/** Lo que se necesita saber de cada menor para decidir si son «una misma familia» (misma regla que la RPC). */
export interface InfoFamilia {
    /** children.parent_id por menor (null = sin acudiente con cuenta). */
    parentPorChild: Record<string, string | null>;
    /** school_sibling_links.group_id por menor (solo los vinculados). */
    grupoPorChild: Record<string, string>;
}

/**
 * Misma regla que `register_manual_payments_familia` (`familia_distinta`): con más de un menor, o todos
 * tienen el mismo `parent_id` (no nulo) o todos están en el mismo grupo de `school_sibling_links`.
 */
export function familiaUnica(childIds: string[], info: InfoFamilia | null): { ok: boolean; mensaje?: string } {
    const ids = Array.from(new Set(childIds));
    if (ids.length <= 1) return { ok: true };
    const MENSAJE = 'Estas atletas no son de una misma familia vinculada: quita a la que no es hermana para pagar juntas, o paga a cada una por separado desde «Un atleta».';
    if (!info) return { ok: false, mensaje: 'No pudimos comprobar que sean hermanas de una misma familia. Inténtalo de nuevo.' };
    const parents = ids.map((id) => info.parentPorChild[id] ?? null);
    if (parents.every((p) => p != null) && new Set(parents).size === 1) return { ok: true };
    const grupos = ids.map((id) => info.grupoPorChild[id]);
    if (grupos.every((g) => !!g) && new Set(grupos).size === 1) return { ok: true };
    return { ok: false, mensaje: MENSAJE };
}

/** Total que cubren las líneas, en pesos enteros. */
export function sumaNeto(l: LineaPagoExistente[]): number {
    return l.reduce((s, x) => s + entero(x.neto), 0);
}

export interface ValidarPagoArgs {
    lineas: LineaPagoExistente[];
    recibido: number;
    metodo: 'cash' | 'transfer' | null;
    recibidoPor: string;
    fecha: string;
    /** Inyectable para pruebas; por defecto, hoy en Colombia. */
    hoy?: string;
    /** Con comprobante adjunto no hace falta «quién recibió». */
    conComprobante?: boolean;
    /** Resultado de `familiaUnica` para las atletas elegidas (si se omite, no se valida aquí). */
    familia?: { ok: boolean; mensaje?: string } | null;
}

/** Mensaje en español (tuteando) de lo primero que falta o está mal; null si se puede registrar. */
export function validarPago(a: ValidarPagoArgs): string | null {
    if (!a.lineas || a.lineas.length === 0) return 'Marca al menos un cobro para registrar su pago.';

    // Todo lo que la RPC va a rechazar se avisa ANTES de aplicar ningún descuento (si no, el descuento
    // queda pegado y el pago falla): máximo de cobros, estado, abonos, menores y familia.
    if (a.lineas.length > MAX_COBROS_FAMILIA) {
        return `Son ${a.lineas.length} cobros y el máximo por pago es ${MAX_COBROS_FAMILIA}: desmarca algunas atletas y regístralas aparte.`;
    }
    const vistos = new Set<string>();
    for (const l of a.lineas) {
        const id = l.charge.id.toLowerCase();
        if (vistos.has(id)) return 'Hay un cobro repetido en la lista: quita el duplicado.';
        vistos.add(id);
        if (!l.charge.child_id) return 'Este pago es para menores con acudiente: quita a la atleta sin ficha de menor.';
        if (!(ESTADOS_PAGABLES as readonly string[]).includes(l.charge.status)) {
            return `El cobro de ${l.charge.athlete_name || 'una atleta'} tiene un abono: regístralo desde «Un atleta».`;
        }
        if ((Number(l.charge.amount_paid) || 0) > 0) {
            return `El cobro de ${l.charge.athlete_name || 'una atleta'} tiene un abono: regístralo desde «Un atleta».`;
        }
    }
    if (a.familia && !a.familia.ok) return a.familia.mensaje ?? 'Estas atletas no son de una misma familia vinculada.';

    // Método, fecha y quién recibió: la misma constancia que exige el resto del modal.
    const hoy = a.hoy ?? todayColombia();
    const constancia = errorDeRecibido(
        {
            metodo: a.metodo,
            fecha: a.fecha,
            // Con comprobante no se exige la persona; el método y la fecha sí.
            por: a.conComprobante ? (a.recibidoPor?.trim() ? a.recibidoPor : 'comprobante') : a.recibidoPor,
        },
        hoy,
    );
    if (constancia) return constancia;
    if (a.metodo !== 'cash' && a.metodo !== 'transfer') return 'Dinos cómo recibiste el pago: efectivo o transferencia.';

    const recibido = Number(a.recibido);
    if (!Number.isFinite(recibido) || recibido <= 0) return 'Escribe cuánto recibiste.';
    if (recibidoMenorQueSuma(recibido, sumaNeto(a.lineas))) return MENSAJE_RECIBIDO_MENOR;

    return null;
}
