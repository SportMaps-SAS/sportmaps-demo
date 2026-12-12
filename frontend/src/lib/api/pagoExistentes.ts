/**
 * Acceso a datos de «Pagar los cobros que ya existen» (desde «Varios atletas»).
 * La lógica pura (descuento, suma, validaciones) vive en `lib/pagoExistentes.ts`.
 *
 *   cargarCobrosAbiertos  UNA lectura con .in() de los cobros abiertos (+ ajustes de hermanos, un .in()).
 *   cotizarHermanos       % de hermanos por deportista, con `get_sibling_family` (ver nota abajo).
 *   aplicarDescuentos     descuento de hermanos como AJUSTE formal (BFF `charge-batches`), sin pagar.
 *   registrarPagoFamilia  un comprobante para varias hermanas: RPC `register_manual_payments_familia`.
 *
 * Reglas de plata: nada de UPDATE directo a `payments.amount` (hay guards); el descuento va por el
 * mismo camino que el modal en «Un atleta» (preview → create con preview_hash); el pago queda
 * «recibido» con su constancia (quién lo recibió), nunca «aprobado».
 */
import { supabase } from '@/integrations/supabase/client';
import {
    chargeBatchesApi,
    CHARGE_BATCH_ERROR_MESSAGE,
    type AthleteRef,
    type PendingSelectionPayload,
    type ChargeBatchRequest,
} from '@/lib/api/chargeBatches';
import { newClientRequestId } from '@/lib/cobrosYPagos';
import { errorDeRecibido, notasConRecibido, type RecibidoSinComprobante } from '@/lib/payments/constanciaDeRecibido';
import { todayColombia } from '@/lib/dateUtils';
import {
    descuentoEnPesos,
    type ChargeAbierto,
    type InfoFamilia,
    type LineaPagoExistente,
} from '@/lib/pagoExistentes';

/* eslint-disable @typescript-eslint/no-explicit-any */
const db = supabase as any;

const ESTADOS_ABIERTOS = ['pending', 'overdue', 'partial'];
const MAX_PENDIENTES_POR_LOTE = 24; // MAX_PENDIENTES del BFF

// ── 1. Cobros abiertos ───────────────────────────────────────────────────────

/**
 * Mensualidades abiertas (pendientes / vencidas / con abono) de ESE mes (period_year/period_month) de
 * esas deportistas. El periodo es OBLIGATORIO: sin él se cargarían cobros de cualquier mes y se
 * pagarían juntos. Solo mensualidades (`payment_category` nulo o 'mensualidad'): torneos, artículos,
 * etc. no se tocan. Una lectura con `.in()` para los cobros, otra para los nombres y otra para los
 * ajustes de hermanos ya aplicados; si esa última no se puede leer, cada cobro queda marcado
 * `descuento_no_verificado` (no se asume que no hay descuento previo).
 */
export async function cargarCobrosAbiertos(
    schoolId: string,
    childIds: string[],
    period: { year: number; month: number } | null,
): Promise<ChargeAbierto[]> {
    if (!period) {
        throw new Error('No sabemos de qué mes es esta mensualidad, así que no se puede pagar desde aquí. Págala desde «Un atleta».');
    }
    const ids = Array.from(new Set(childIds.filter(Boolean)));
    if (!schoolId || ids.length === 0) return [];

    const { data: pagos, error } = await db
        .from('payments')
        .select('id, child_id, concept, amount, amount_paid, late_fee_amount, due_date, status, period_year, period_month, payment_category, sibling_discount_applied')
        .eq('school_id', schoolId)
        .in('child_id', ids)
        .in('status', ESTADOS_ABIERTOS)
        .eq('period_year', period.year)
        .eq('period_month', period.month)
        .or('payment_category.is.null,payment_category.eq.mensualidad')
        .order('due_date', { ascending: true });
    if (error) throw error;
    const filas: any[] = pagos ?? [];
    if (filas.length === 0) return [];

    const { data: hijos, error: errHijos } = await db.from('children').select('id, full_name').in('id', ids);
    if (errHijos) throw errHijos;
    const nombre = new Map<string, string>((hijos ?? []).map((h: any) => [h.id, h.full_name ?? 'Sin nombre']));

    // Hermanos ya aplicado como ajuste (sin revertir). Si no se puede leer NO se calla: se marca.
    const previo = new Map<string, number>();
    let ajustesLeidos = false;
    try {
        const { data: ajustes, error: errAj } = await db
            .from('payment_adjustments')
            .select('id, payment_id, kind, reason_code, origin, amount, reverts_id')
            .eq('school_id', schoolId)
            .in('payment_id', filas.map((f) => f.id));
        if (!errAj && Array.isArray(ajustes)) {
            ajustesLeidos = true;
            const revertidos = new Set<string>(ajustes.filter((a: any) => a.reverts_id).map((a: any) => a.reverts_id));
            for (const a of ajustes) {
                if (a.kind !== 'descuento' || revertidos.has(a.id)) continue;
                if (a.reason_code !== 'hermanos' && a.origin !== 'hermanos') continue;
                previo.set(a.payment_id, (previo.get(a.payment_id) ?? 0) + (Number(a.amount) || 0));
            }
        }
    } catch {
        ajustesLeidos = false;
    }

    return filas.map((f): ChargeAbierto => ({
        id: f.id,
        child_id: f.child_id,
        athlete_name: nombre.get(f.child_id) ?? 'Sin nombre',
        concept: f.concept ?? '',
        amount: Number(f.amount) || 0,
        amount_paid: Number(f.amount_paid) || 0,
        late_fee_amount: Number(f.late_fee_amount) || 0,
        due_date: f.due_date,
        status: f.status,
        period_year: f.period_year ?? null,
        period_month: f.period_month ?? null,
        payment_category: f.payment_category ?? null,
        descuento_hermanos_previo: Math.max(
            Number(f.sibling_discount_applied) || 0,
            previo.get(f.id) ?? 0,
        ),
        ...(ajustesLeidos ? {} : { descuento_no_verificado: true }),
    }));
}

// ── 1b. ¿Son una misma familia? (misma regla que la RPC del pago) ─────────────

/**
 * Lee `children.parent_id` y `school_sibling_links.group_id` de esas menores, para que la pantalla
 * valide `familia_distinta` ANTES de aplicar ningún descuento (la RPC lo rechaza y el descuento
 * quedaría pegado). La decisión la toma `familiaUnica` (lib/pagoExistentes).
 */
export async function cargarInfoFamilia(schoolId: string, childIds: string[]): Promise<InfoFamilia> {
    const ids = Array.from(new Set(childIds.filter(Boolean)));
    const info: InfoFamilia = { parentPorChild: {}, grupoPorChild: {} };
    if (!schoolId || ids.length === 0) return info;
    const { data: hijos, error } = await db.from('children').select('id, parent_id').in('id', ids);
    if (error) throw error;
    for (const h of hijos ?? []) info.parentPorChild[h.id] = h.parent_id ?? null;
    const { data: vinculos, error: errV } = await db
        .from('school_sibling_links').select('child_id, group_id').eq('school_id', schoolId).in('child_id', ids);
    if (errV) throw errV;
    for (const v of vinculos ?? []) info.grupoPorChild[v.child_id] = v.group_id;
    return info;
}

// ── 2. Porcentaje de hermanos por deportista ─────────────────────────────────

/**
 * % de descuento de hermanos que le toca a cada deportista (0 = ninguno / paga completo).
 *
 * NOTA: la RPC `sibling_discount_quote` NO es llamable con la sesión de la admin (solo `service_role`).
 * Se usa `get_sibling_family` (sí es llamable con `authenticated`, y valida que sea staff de la
 * escuela), que ya devuelve `rank` y `pct` por hermana calculados con los mismos
 * `_sibling_rank` + `_sibling_tier_pct` (escalones vivos de `school_settings`, p. ej. [5, 10]).
 * Ojo: no refleja `fee_is_manual` (cuota fijada a mano → 0 %), que sí contempla `sibling_discount_quote`;
 * el servidor lo revalida al aplicar el descuento.
 */
export async function cotizarHermanos(schoolId: string, childIds: string[]): Promise<Record<string, number>> {
    const ids = Array.from(new Set(childIds.filter(Boolean)));
    const out: Record<string, number> = {};
    for (const id of ids) out[id] = 0;
    if (!schoolId || ids.length === 0) return out;

    // Una llamada por familia: los hermanos de la primera ya quedan resueltos con ella.
    const resueltos = new Set<string>();
    for (const id of ids) {
        if (resueltos.has(id)) continue;
        const { data, error } = await db.rpc('get_sibling_family', { p_school_id: schoolId, p_child_id: id });
        if (error) throw error;
        for (const m of Array.isArray(data) ? data : []) {
            if (!m || typeof m.child_id !== 'string') continue;
            resueltos.add(m.child_id);
            if (m.child_id in out) out[m.child_id] = m.active !== false && m.pct != null ? Math.max(0, Number(m.pct) || 0) : 0;
        }
        resueltos.add(id);
    }
    return out;
}

// ── 3. Descuento formal sobre cobros existentes (sin pagar) ───────────────────

export interface ResultadoDescuento {
    childId: string;
    ok: boolean;
    batchId?: string;
    /** El servidor reconoció el mismo client_request_id: no se aplicó dos veces. */
    duplicated?: boolean;
    descuentoTotal?: number;
    paymentIds: string[];
    error?: string;
    /** El cuerpo exacto que viajó (útil para auditar / probar). */
    payload?: ChargeBatchRequest;
}

/** El descuento falló en una deportista: nunca se sigue al pago. Lleva lo que SÍ se alcanzó a aplicar. */
export class DescuentoError extends Error {
    constructor(
        message: string,
        public readonly childId: string,
        public readonly paymentIds: string[],
        /** Resultados ok de las deportistas anteriores (esos descuentos YA quedaron aplicados). */
        public readonly aplicados: ResultadoDescuento[],
    ) {
        super(message);
        this.name = 'DescuentoError';
    }
}

/** UUID determinista (SHA-256 → forma v4) para que un reintento del mismo descuento sea idempotente. */
async function uuidDeterminista(semilla: string): Promise<string> {
    const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
    if (!subtle) return newClientRequestId();
    const hash = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(semilla)));
    const b = hash.slice(0, 16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Cuerpo de «solo descuento» de UN atleta: lo mismo que arma el modal en «Un atleta» con pay_amount 0. */
export function cuerpoDescuentoHermanos(childId: string, lineas: LineaPagoExistente[]): ChargeBatchRequest {
    const athlete: AthleteRef = { type: 'child', id: childId };
    const pending: PendingSelectionPayload[] = lineas.map((l) => {
        const conDescuento = l.pct > 0 && !l.yaConDescuento && descuentoEnPesos(l.charge, l.pct) > 0;
        return {
            payment_id: l.charge.id,
            seen: { amount: Number(l.charge.amount) || 0, amount_paid: Number(l.charge.amount_paid) || 0 },
            ...(conDescuento ? {
                discount: {
                    basis: 'porcentaje' as const,
                    value: Math.round(l.pct * 100) / 100,
                    reason_code: 'hermanos',
                    reason_text: 'Descuento por hermanos (escalón de la escuela)',
                },
            } : {}),
            // Condonar el recargo (sin `value` = todo el recargo): el % se calcula sobre el valor sin recargo.
            ...(l.condonaRecargo && l.recargo > 0 ? {
                waive_late_fee: { reason_text: 'Recargo condonado al registrar el pago atrasado' },
            } : {}),
            pay_amount: 0,
            close_mode: 'abono' as const,
        };
    });
    return {
        mode: 'single',
        target: { kind: 'athlete', ids: [childId] },
        athletes: [athlete],
        lines: [],
        pending,
    };
}

/**
 * Aplica el descuento de hermanos (`pct` > 0) a los cobros existentes, UNA operación por deportista
 * (el BFF no admite pendientes en modo varios). Camino real del modal en «Un atleta»:
 * `POST /charge-batches/preview` → `POST /charge-batches` con `preview_hash` y `client_request_id`.
 * LANZA `DescuentoError` en el primer fallo (nada de seguir a medias): quien llama NO debe registrar
 * ningún pago si lanza. Reintentar es seguro: el `client_request_id` sale de los cobros + porcentaje
 * + valor visto. Líneas sin descuento que aplicar (pct 0, ya traían descuento de hermanos) y sin
 * recargo que condonar se omiten.
 */
export async function aplicarDescuentos(lineas: LineaPagoExistente[]): Promise<ResultadoDescuento[]> {
    const porChild = new Map<string, LineaPagoExistente[]>();
    for (const l of lineas) {
        const conDescuento = l.pct > 0 && !l.yaConDescuento && descuentoEnPesos(l.charge, l.pct) > 0;
        const conCondona = !!l.condonaRecargo && l.recargo > 0;
        if (!conDescuento && !conCondona) continue;
        porChild.set(l.charge.child_id, [...(porChild.get(l.charge.child_id) ?? []), l]);
    }

    const resultados: ResultadoDescuento[] = [];
    for (const [childId, ls] of porChild) {
        const paymentIds = ls.map((l) => l.charge.id);
        if (ls.length > MAX_PENDIENTES_POR_LOTE) {
            throw new DescuentoError(`Máximo ${MAX_PENDIENTES_POR_LOTE} cobros por operación.`, childId, paymentIds, resultados);
        }
        const payload = cuerpoDescuentoHermanos(childId, ls);
        try {
            const vista = await chargeBatchesApi.preview(payload);
            const bloqueo = (vista.errors ?? [])[0];
            if (bloqueo) throw new Error(bloqueo.message || CHARGE_BATCH_ERROR_MESSAGE[bloqueo.code as keyof typeof CHARGE_BATCH_ERROR_MESSAGE] || bloqueo.code);
            const semilla = ls
                .map((l) => `${l.charge.id}:${l.pct}:${l.condonaRecargo ? 'c' : ''}:${l.charge.amount}:${l.charge.amount_paid}`)
                .sort()
                .join('|');
            const r = await chargeBatchesApi.create({
                ...payload,
                client_request_id: await uuidDeterminista(`descuento-hermanos|${childId}|${semilla}`),
                preview_hash: vista.preview_hash,
            });
            resultados.push({
                childId, ok: true, batchId: r.batch_id, duplicated: r.duplicated,
                descuentoTotal: r.discount_total, paymentIds, payload,
            });
        } catch (e) {
            throw new DescuentoError(
                e instanceof Error && e.message ? e.message : 'No se pudo aplicar el descuento.',
                childId, paymentIds, resultados,
            );
        }
    }
    return resultados;
}

// ── 4. Un comprobante para varias hermanas ────────────────────────────────────

export interface PagoFamiliaArgs {
    schoolId: string;
    paymentIds: string[];
    method: 'cash' | 'transfer';
    paymentDate: string;
    /** Base de la referencia (p. ej. el número de la transferencia). Vacío = se genera una. */
    referenceBase: string;
    recibido: number;
    /** Hermana con la que se abrió el registro: recibe el residuo del reparto de un excedente. */
    anclaChild: string;
    /** Persona del equipo que recibió la plata (va a las notas). */
    recibidoPor: string;
    notaOtroMedio?: string;
    /** Ruta del comprobante ya subido (transferencia con soporte). Con comprobante no se exige «quién recibió». */
    receiptUrl?: string | null;
    receiptFields?: Record<string, unknown> | null;
}

export interface PagoFamiliaResultado {
    /** Respuesta cruda de la RPC (`total`, reparto, etc.). */
    data: any;
    total: number;
    /** El pago YA quedó registrado; solo falló anotar «quién recibió»: hay que anotarlo a mano. */
    constanciaFallo: boolean;
}

/**
 * Registra UN pago que cubre los cobros de varias hermanas. La RPC valida permisos, que la escuela
 * esté operativa, que sean de una misma familia y reparte el excedente como saldo a favor.
 * Calcado de `RegisterCashPaymentModal.handleSaveMulti`. NUNCA aprueba: el pago queda «recibido»
 * con su constancia en las notas `[Recibido: …]`.
 */
export async function registrarPagoFamilia(a: PagoFamiliaArgs): Promise<PagoFamiliaResultado> {
    if (a.paymentIds.length === 0) throw new Error('Marca al menos un cobro para registrar su pago.');
    const tieneSoporte = a.method === 'transfer' && !!a.receiptUrl;
    const necesitaRecibidoPor = !tieneSoporte;
    const constancia: RecibidoSinComprobante | null = necesitaRecibidoPor
        ? { metodo: a.method, fecha: a.paymentDate, por: a.recibidoPor }
        : null;
    if (constancia) {
        const falta = errorDeRecibido(constancia, todayColombia());
        if (falta) throw new Error(falta);
    }

    const prefijo = a.method === 'cash' ? 'CASH' : 'TRF';
    const referencia = a.referenceBase.trim() || `${prefijo}-${Date.now().toString(36).toUpperCase()}`;
    const nota = a.notaOtroMedio?.trim();

    const { data, error } = await db.rpc('register_manual_payments_familia', {
        p_school_id: a.schoolId,
        p_payment_ids: a.paymentIds,
        p_method: a.method,
        p_payment_date: a.paymentDate,
        p_reference_base: referencia,
        p_receipt_url: tieneSoporte ? a.receiptUrl : null,
        p_receipt_fields: tieneSoporte && a.receiptFields ? a.receiptFields : null,
        p_monto_recibido: Math.round(Number(a.recibido) || 0),
        p_ancla_child: a.anclaChild,
        ...(nota ? { p_nota_otro_medio: nota } : {}),
    });
    if (error) throw error;

    // La RPC no recibe notas: la constancia se anota aquí (una lectura + un UPDATE por cobro).
    let constanciaFallo = false;
    if (constancia) {
        try {
            const { data: previas, error: errLectura } = await db
                .from('payments').select('id, notes').in('id', a.paymentIds).eq('school_id', a.schoolId);
            if (errLectura) throw errLectura;
            const porId = new Map<string, string | null>((previas ?? []).map((r: any) => [r.id, r.notes]));
            const res = await Promise.all(a.paymentIds.map((id) =>
                db.from('payments')
                    .update({ notes: notasConRecibido(porId.get(id), constancia) })
                    .eq('id', id).eq('school_id', a.schoolId)));
            constanciaFallo = res.some((r: any) => r.error);
        } catch {
            constanciaFallo = true;
        }
    }

    return { data, total: Number(data?.total) || 0, constanciaFallo };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
