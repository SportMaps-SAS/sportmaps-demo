/**
 * Registro de pagos de convocatoria YA CONFIRMADOS por la escuela (2026-12-01, Monster).
 *
 * Lógica del script `bff/scripts/registrar-pagos-convocatoria.ts`, separada para probarla sin base. Cada entrada
 * (teléfono, nombre, año, ítem, opción, fecha, referencia) termina en un cobro PAGADO del ítem de convocatoria
 * («Convocatoria Sede Suba» …) vía `registrar_pago_servicio_manual`, a nombre del prospecto (lead) de ese teléfono.
 *  · Si el teléfono no tiene prospecto, se crea como inscripción a convocatoria (`source_detail.quiere='convocatoria'`).
 *  · NO marca la inscripción como pagada ni cambia su estado: solo el cobro.
 *  · Simulación por defecto: con `aplicar=false` no llama ninguna dependencia que escriba.
 *  · Idempotente: llave `convocatoria-<referencia normalizada>` (o teléfono+ítem+fecha sin referencia); la RPC
 *    la guarda en `cobros_servicio_movimientos`, y antes de escribir se pregunta si ya existe.
 */
import { claveDeConvocatoria, type ClaveConvocatoria } from './servicio-solo-escuela';
import { telefonoDeLeadWa, variantesTelefonoLead } from './whatsapp-prospecto-lead.service';

export interface EntradaPagoConvocatoria {
    telefono: string;
    nombre: string;
    anio?: number | null;
    /** 'suba' | 'norte' | 'mayores' o el nombre del ítem («Convocatoria Sede Suba»). */
    item: string;
    /** Clave de la opción: 'pago_completo' | 'cyber_lunes'. */
    opcion: string;
    /** YYYY-MM-DD, fecha del pago. */
    fecha: string;
    referencia?: string | null;
    /** Si viene, debe ser el precio de la opción (±$1). */
    monto?: number | null;
    metodo?: 'transfer' | 'cash';
}

export interface ItemConvocatoria {
    id: string;
    name: string;
    active: boolean;
    opciones: { clave: string; etiqueta?: string; precio: number }[] | null;
}

export interface LeadMinimo { id: string; status: string | null; full_name: string | null }

export interface ParamsRegistro {
    itemId: string; leadId: string; monto: number; metodo: 'transfer' | 'cash'; llave: string;
    fecha: string; referencia: string | null; opcion: string;
}

export interface DepsRegistro {
    leadsPorTelefono(variantes: string[]): Promise<LeadMinimo[]>;
    movimientoPorLlave(llave: string): Promise<{ payment_id: string } | null>;
    pagoPorReferencia(refNorm: string): Promise<{ id: string; status: string } | null>;
    /** Escritura: solo con aplicar. */
    crearLead(fila: Record<string, unknown>): Promise<string>;
    /** Escritura: solo con aplicar. Devuelve el jsonb de registrar_pago_servicio_manual. */
    registrar(p: ParamsRegistro): Promise<Record<string, any>>;
    /** Escritura: solo con aplicar (rastro ANTES de escribir). */
    auditar(llave: string, detalle: Record<string, unknown>): Promise<void>;
}

export type EstadoRegistro = 'se_haria' | 'registrado' | 'ya_estaba' | 'bloqueado';

export interface ResultadoRegistro {
    entrada: EntradaPagoConvocatoria;
    estado: EstadoRegistro;
    llave: string | null;
    item: string | null;
    opcion: string | null;
    monto: number | null;
    lead: { id: string | null; nuevo: boolean } | null;
    paymentId: string | null;
    motivos: string[];
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Igual que la RPC: mayúsculas, sin espacios ni guiones. */
export const normalizarReferencia = (r: string | null | undefined): string | null => {
    const n = String(r ?? '').replace(/[\s-]/g, '').toUpperCase();
    return n || null;
};

/** El ítem de convocatoria que nombra la entrada (por la clave suba/norte/mayores). */
export function itemDeEntrada(texto: string, items: readonly ItemConvocatoria[]): ItemConvocatoria | null {
    const t = String(texto ?? '').trim().toLowerCase();
    const clave: ClaveConvocatoria | null = (['suba', 'norte', 'mayores'] as const).find((c) => c === t) ?? claveDeConvocatoria(texto);
    if (!clave) return null;
    const delItem = items.filter((i) => claveDeConvocatoria(i.name) === clave);
    return delItem.length === 1 ? delItem[0] : null;
}

/** Llave de idempotencia: por referencia; sin referencia, teléfono + ítem + fecha. */
export function llaveDePago(e: EntradaPagoConvocatoria, item: ItemConvocatoria): string {
    const ref = normalizarReferencia(e.referencia);
    if (ref) return `convocatoria-${ref}`.slice(0, 200);
    const tel = String(e.telefono ?? '').replace(/\D/g, '');
    return `convocatoria-${tel}-${item.id.slice(0, 8)}-${e.fecha}`;
}

/** Errores de forma de una entrada (antes de mirar la base). Puro. */
export function erroresDeEntrada(e: EntradaPagoConvocatoria, hoy: string): string[] {
    const out: string[] = [];
    if (String(e.telefono ?? '').replace(/\D/g, '').length < 10) out.push('teléfono inválido (mínimo 10 dígitos)');
    if (!String(e.nombre ?? '').trim()) out.push('falta el nombre');
    if (!FECHA.test(String(e.fecha ?? ''))) out.push('fecha inválida (YYYY-MM-DD)');
    else if (e.fecha > hoy) out.push('fecha futura');
    if (!String(e.opcion ?? '').trim()) out.push('falta la opción');
    if (e.metodo && e.metodo !== 'transfer' && e.metodo !== 'cash') out.push('método inválido (transfer|cash)');
    if (e.anio != null && !(Number.isInteger(e.anio) && e.anio > 1930 && e.anio <= Number(hoy.slice(0, 4)))) out.push('año de nacimiento inválido');
    return out;
}

/** Fila del prospecto nuevo: inscripción a convocatoria, como la deja el bot (sin estado de pago). */
export function leadNuevoDeConvocatoria(
    e: EntradaPagoConvocatoria, item: ItemConvocatoria, schoolId: string, slug: string, ahora: string,
): Record<string, unknown> {
    return {
        school_id: schoolId,
        source_slug: slug,
        full_name: e.nombre.trim(),
        phone: telefonoDeLeadWa(String(e.telefono).replace(/\D/g, '')),
        how_heard: 'whatsapp',
        status: 'new',
        notes: 'Inscripción a convocatoria registrada por la escuela junto con su pago (registrar-pagos-convocatoria).',
        source_detail: {
            canal: 'manual',
            origen: 'registrar_pagos_convocatoria',
            quiere: 'convocatoria',
            convocatoria: {
                titulo: item.name,
                ...(e.anio ? { anio: e.anio } : {}),
                estado: 'pendiente',
                registrada_at: ahora,
            },
        },
    };
}

/**
 * Procesa las entradas en orden. Con `aplicar=false` solo lee (deps de lectura). Una entrada bloqueada no frena
 * a las demás. Dos entradas con la misma llave en el archivo: la segunda queda bloqueada.
 */
export async function procesarPagosConvocatoria(
    entradas: readonly EntradaPagoConvocatoria[],
    ctx: { schoolId: string; slug: string; items: readonly ItemConvocatoria[]; hoy: string; ahora: string; aplicar: boolean },
    deps: DepsRegistro,
): Promise<ResultadoRegistro[]> {
    const vistas = new Set<string>();
    const out: ResultadoRegistro[] = [];
    for (const e of entradas) {
        const r: ResultadoRegistro = { entrada: e, estado: 'bloqueado', llave: null, item: null, opcion: null, monto: null, lead: null, paymentId: null, motivos: [] };
        out.push(r);
        r.motivos.push(...erroresDeEntrada(e, ctx.hoy));
        const item = itemDeEntrada(e.item, ctx.items);
        if (!item) { r.motivos.push(`ítem «${e.item}» no es una convocatoria única del catálogo`); continue; }
        r.item = item.name;
        if (!item.active) r.motivos.push('el ítem está inactivo');
        const op = (item.opciones ?? []).find((o) => o.clave === String(e.opcion ?? '').trim());
        if (!op) { r.motivos.push(`opción «${e.opcion}» no existe en ${item.name}`); continue; }
        r.opcion = op.clave;
        r.monto = Number(op.precio);
        if (e.monto != null && Math.abs(Number(e.monto) - r.monto) > 1) r.motivos.push(`monto ${e.monto} ≠ precio de la opción ${r.monto}`);
        if (r.motivos.length) continue;

        const llave = llaveDePago(e, item);
        r.llave = llave;
        if (vistas.has(llave)) { r.motivos.push('entrada repetida en el archivo (misma llave)'); continue; }
        vistas.add(llave);

        const mov = await deps.movimientoPorLlave(llave);
        if (mov) { r.estado = 'ya_estaba'; r.paymentId = mov.payment_id; continue; }
        const ref = normalizarReferencia(e.referencia);
        if (ref) {
            const usado = await deps.pagoPorReferencia(ref);
            if (usado) { r.motivos.push(`la referencia ya está en el pago ${usado.id} (${usado.status})`); continue; }
        }

        const tel = String(e.telefono).replace(/\D/g, '');
        const leads = await deps.leadsPorTelefono(variantesTelefonoLead(tel));
        const lead = leads[0] ?? null;
        if (lead?.status === 'discarded') { r.motivos.push(`el prospecto ${lead.id} está descartado: revisar a mano`); continue; }
        r.lead = { id: lead?.id ?? null, nuevo: !lead };

        if (!ctx.aplicar) { r.estado = 'se_haria'; continue; }

        await deps.auditar(llave, {
            item_id: item.id, opcion: op.clave, monto: r.monto, fecha: e.fecha, referencia: e.referencia ?? null,
            telefono: tel, lead_id: lead?.id ?? null, lead_nuevo: !lead,
        });
        let leadId = lead?.id ?? null;
        if (!leadId) {
            leadId = await deps.crearLead(leadNuevoDeConvocatoria(e, item, ctx.schoolId, ctx.slug, ctx.ahora));
            r.lead = { id: leadId, nuevo: true };
        }
        const res = await deps.registrar({
            itemId: item.id, leadId, monto: r.monto, metodo: e.metodo ?? 'transfer', llave,
            fecha: e.fecha, referencia: e.referencia?.trim() || null, opcion: op.clave,
        });
        if (res?.ok) {
            r.estado = res.idempotente ? 'ya_estaba' : 'registrado';
            r.paymentId = res.payment_id ?? null;
            if (res.estado && res.estado !== 'paid') r.motivos.push(`quedó ${res.estado} (se esperaba paid)`);
        } else {
            r.motivos.push(`registrar_pago_servicio_manual: ${res?.codigo ?? 'sin respuesta'}${res?.candidatos ? ` · candidatos ${JSON.stringify(res.candidatos)}` : ''}`);
        }
    }
    return out;
}
