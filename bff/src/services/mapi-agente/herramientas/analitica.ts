/**
 * Analítica de la escuela — consultas AGREGADAS que comparten Mapi y el conector MCP
 * (docs/specs/mcp-sportmaps.md §5.1).
 *
 * Una sola implementación, dos puertas:
 *   · Mapi (app y WhatsApp): las herramientas `recaudo` y `planes_de_la_escuela` de abajo.
 *   · MCP: el servidor llama a `recaudoDeEscuela` / `planesDeEscuela` con la escuela del
 *     grant (nunca la que mande el cliente).
 *
 * Reglas (las del spec §6): salida solo agregada (sin nombres de menores, teléfonos ni
 * correos), texto libre de la escuela envuelto como dato no confiable, topes de rango.
 *
 * OJO con `finance_income_summary`: con service_role `auth.uid()` es nulo y la RPC SALTA su
 * gate (cualquiera con service_role lee los ingresos de cualquier p_owner_id). Por eso estas
 * funciones reciben `schoolId` del alcance y es lo ÚNICO que pasan como dueño.
 */

import { z } from 'zod';
import { supabase } from '../../../config/supabase';
import { wrapUntrustedForLlm } from '../../../utils/sanitize';
import { fmtCop } from '../../informe-cartera.service';
import { esFechaIso, esMes, limitesDelMes, nombreDelMes } from '../fechas';
import { RechazoHerramienta, type HerramientaConsulta } from '../tipos';

const validarCon = <T>(schema: z.ZodType<T>) => (args: unknown): T => {
    const r = schema.safeParse(args ?? {});
    if (!r.success) throw new RechazoHerramienta(`Datos inválidos para la herramienta: ${r.error.issues.map((i) => i.path.join('.') || i.message).join(', ')}`);
    return r.data;
};

// ─── recaudo ────────────────────────────────────────────────────────────────

export const AGRUPACIONES_RECAUDO = ['mes', 'concepto', 'metodo'] as const;
export type AgrupacionRecaudo = (typeof AGRUPACIONES_RECAUDO)[number];
const GRUPO_RPC: Record<AgrupacionRecaudo, string> = { mes: 'month', concepto: 'concept', metodo: 'method' };
export const MAX_MESES_RECAUDO = 24;

export interface FilaRecaudo {
    clave: string;
    ingreso: number;
    ingreso_texto: string;
    cobros: number;
    excedente: number;
}
export interface Recaudo {
    desde: string;
    hasta: string;
    agrupar: AgrupacionRecaudo;
    filas: FilaRecaudo[];
    total: number;
    total_texto: string;
    /** Ingresos sin fecha de pago (no entran en ningún mes). */
    sin_fecha?: { ingreso: number; ingreso_texto: string; cobros: number };
    truncado?: boolean;
}

const MAX_FILAS_RECAUDO = 60;

function mesesEntre(desde: string, hasta: string): number {
    const [y1, m1] = desde.split('-').map(Number);
    const [y2, m2] = hasta.split('-').map(Number);
    return (y2 - y1) * 12 + (m2 - m1) + 1;
}

/** Rango válido: fechas ISO, hasta ≥ desde, máximo 24 meses. Lanza RechazoHerramienta. */
export function validarRango(desde: string, hasta: string): void {
    if (!esFechaIso(desde) || !esFechaIso(hasta)) throw new RechazoHerramienta('Las fechas van como AAAA-MM-DD.');
    if (hasta < desde) throw new RechazoHerramienta('La fecha final es anterior a la inicial.');
    if (mesesEntre(desde, hasta) > MAX_MESES_RECAUDO) throw new RechazoHerramienta(`El rango máximo es de ${MAX_MESES_RECAUDO} meses.`);
}

/**
 * Ingresos de ESTA escuela en un rango, agrupados. `schoolId` sale del alcance (app) o del
 * grant (MCP): es el único dueño que se le pasa a la RPC.
 */
export async function recaudoDeEscuela(schoolId: string, desde: string, hasta: string, agrupar: AgrupacionRecaudo): Promise<Recaudo> {
    validarRango(desde, hasta);
    const { data, error } = await supabase.rpc('finance_income_summary', {
        p_owner_type: 'school',
        p_owner_id: schoolId,
        p_from: desde,
        p_to: hasta,
        p_branch_id: null,
        p_group: GRUPO_RPC[agrupar],
    });
    if (error) throw new Error(`finance_income_summary: ${error.message}`);

    const filas: FilaRecaudo[] = [];
    let sinFecha: Recaudo['sin_fecha'];
    let total = 0;
    for (const r of ((data as any[]) ?? [])) {
        const ingreso = Math.round(Number(r.income_amount ?? 0));
        const cobros = Number(r.tx_count ?? 0);
        if (r.bucket === 'sin_fecha') {
            sinFecha = { ingreso, ingreso_texto: fmtCop(ingreso), cobros };
            continue;
        }
        total += ingreso;
        const bruta = String(r.bucket ?? '');
        const clave = agrupar === 'concepto'
            ? wrapUntrustedForLlm('concepto', bruta, 80)
            // El método también es texto de la escuela (payments.payment_method no tiene CHECK): va envuelto.
            // «sin_metodo» lo pone la RPC cuando el pago no trae método.
            : agrupar === 'metodo' && bruta !== 'sin_metodo' ? wrapUntrustedForLlm('metodo', bruta, 40)
            : agrupar === 'mes' && esMes(bruta) ? nombreDelMes(bruta) : bruta;
        filas.push({ clave, ingreso, ingreso_texto: fmtCop(ingreso), cobros, excedente: Math.round(Number(r.excess_amount ?? 0)) });
    }
    // Por concepto y por método, lo más grande primero; por mes ya viene en orden.
    if (agrupar !== 'mes') filas.sort((x, y) => y.ingreso - x.ingreso);
    const truncado = filas.length > MAX_FILAS_RECAUDO;
    return {
        desde, hasta, agrupar,
        filas: filas.slice(0, MAX_FILAS_RECAUDO),
        total, total_texto: fmtCop(total),
        ...(sinFecha ? { sin_fecha: sinFecha } : {}),
        ...(truncado ? { truncado: true } : {}),
    };
}

interface ArgsRecaudo { desde: string | null; hasta: string | null; mes: string | null; agrupar: AgrupacionRecaudo }

export const recaudo: HerramientaConsulta<ArgsRecaudo> = {
    tipo: 'consulta',
    nombre: 'recaudo',
    descripcion: 'Lo que la escuela ha RECAUDADO (plata que ya entró, no la que se debe: para eso está «cartera»). Agrupa por mes, por concepto (mensualidad, torneo, uniforme…) o por método de pago. Pásale `mes` (AAAA-MM) para un solo mes, o `desde` y `hasta` (AAAA-MM-DD, máximo 24 meses). Sin fechas toma los últimos 6 meses. Solo administración.',
    esquema: {
        type: 'object',
        properties: {
            mes: { type: ['string', 'null'], description: 'Un solo mes, AAAA-MM. Si lo mandas, ignora desde y hasta.' },
            desde: { type: ['string', 'null'], description: 'Inicio del rango, AAAA-MM-DD.' },
            hasta: { type: ['string', 'null'], description: 'Fin del rango, AAAA-MM-DD.' },
            agrupar: { type: 'string', enum: ['mes', 'concepto', 'metodo'], description: 'Cómo agrupar lo recaudado.' },
        },
        required: ['mes', 'desde', 'hasta', 'agrupar'],
        additionalProperties: false,
    },
    roles: ['admin'],
    validar: validarCon(z.object({
        mes: z.string().nullish().transform((v) => v ?? null),
        desde: z.string().nullish().transform((v) => v ?? null),
        hasta: z.string().nullish().transform((v) => v ?? null),
        agrupar: z.enum(AGRUPACIONES_RECAUDO).default('mes'),
    })),
    async ejecutar(a, args) {
        let desde: string;
        let hasta: string;
        if (args.mes) {
            if (!esMes(args.mes)) throw new RechazoHerramienta('El mes va como AAAA-MM (ej. 2026-11).');
            ({ desde, hasta } = limitesDelMes(args.mes));
        } else if (args.desde && args.hasta) {
            desde = args.desde;
            hasta = args.hasta;
        } else if (args.desde || args.hasta) {
            throw new RechazoHerramienta('Para un rango dime las dos fechas, desde y hasta.');
        } else {
            // Sin fechas: los últimos 6 meses, incluido el actual.
            const [y, m] = a.hoy.split('-').map(Number);
            const ini = new Date(Date.UTC(y, m - 6, 1));
            desde = `${ini.getUTCFullYear()}-${String(ini.getUTCMonth() + 1).padStart(2, '0')}-01`;
            hasta = a.hoy;
        }
        const r = await recaudoDeEscuela(a.schoolId, desde, hasta, args.agrupar);
        return {
            ...r,
            como_se_cuenta: 'Es lo efectivamente cobrado (pagos y abonos), por fecha de pago. Lo que se debe está en «cartera».',
            pantalla: { nombre: 'Finanzas › Ingresos', enlace: '/finances' },
        };
    },
};

// ─── planes ─────────────────────────────────────────────────────────────────

const TIPOS_PLAN = ['membership', 'session_pack', 'single_session'];
const PERIODO: Record<number, string> = { 7: 'semanal', 14: 'quincenal', 30: 'mensual', 90: 'trimestral', 180: 'semestral', 365: 'anual' };
const MAX_PLANES = 80;

export interface PlanEscuela {
    id: string;
    nombre: string;
    precio: number | null;
    precio_texto: string | null;
    periodo: string | null;
    sesiones_incluidas: number | null;
    tipo: string;
}

/** Planes activos del catálogo de ESTA escuela (réplica de list_school_plans, que falla con service_role). */
export async function planesDeEscuela(schoolId: string): Promise<{ planes: PlanEscuela[]; truncado?: boolean }> {
    const { data: planes, error } = await supabase.from('offering_plans')
        .select('id, name, price, duration_days, max_sessions, offering_id, sort_order')
        .eq('school_id', schoolId).eq('is_active', true).limit(300);
    if (error) throw new Error(`offering_plans: ${error.message}`);
    const ids = [...new Set(((planes as any[]) ?? []).map((p) => String(p.offering_id)).filter(Boolean))];
    if (!ids.length) return { planes: [] };
    const { data: ofertas, error: errO } = await supabase.from('offerings')
        .select('id, name, offering_type, sort_order').eq('school_id', schoolId).eq('is_active', true).in('id', ids);
    if (errO) throw new Error(`offerings: ${errO.message}`);
    const porId = new Map(((ofertas as any[]) ?? []).filter((o) => TIPOS_PLAN.includes(String(o.offering_type))).map((o) => [String(o.id), o]));

    const filas = ((planes as any[]) ?? [])
        .filter((p) => porId.has(String(p.offering_id)))
        .map((p) => ({ p, o: porId.get(String(p.offering_id)) }))
        .sort((x, y) => (Number(x.o.sort_order) || 0) - (Number(y.o.sort_order) || 0)
            || (Number(x.p.sort_order) || 0) - (Number(y.p.sort_order) || 0)
            || (Number(x.p.price) || 0) - (Number(y.p.price) || 0));
    const salida: PlanEscuela[] = filas.slice(0, MAX_PLANES).map(({ p, o }) => {
        const precio = p.price != null ? Number(p.price) : null;
        const dias = p.duration_days != null ? Number(p.duration_days) : null;
        return {
            id: String(p.id),
            nombre: wrapUntrustedForLlm('plan', `${o.name ?? ''} · ${p.name ?? ''}`, 80),
            precio,
            precio_texto: precio != null ? fmtCop(precio) : null,
            periodo: dias != null ? (PERIODO[dias] ?? `${dias} días`) : null,
            sesiones_incluidas: p.max_sessions != null ? Number(p.max_sessions) : null,
            tipo: String(o.offering_type),
        };
    });
    return { planes: salida, ...(filas.length > MAX_PLANES ? { truncado: true } : {}) };
}

export const planesDeLaEscuela: HerramientaConsulta<Record<string, never>> = {
    tipo: 'consulta',
    nombre: 'planes_de_la_escuela',
    descripcion: 'Planes y tarifas activos de la escuela (mensualidades, paquetes de clases, clase suelta) con precio, periodo y sesiones incluidas. Úsala para responder «¿cuánto cuesta…?» o antes de cambiar un plan. Solo administración.',
    esquema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    roles: ['admin'],
    validar: validarCon(z.object({}).passthrough().transform(() => ({}) as Record<string, never>)),
    async ejecutar(a) {
        const r = await planesDeEscuela(a.schoolId);
        return { ...r, pantalla: { nombre: 'Planes y tarifas', enlace: '/offerings' } };
    },
};

export const HERRAMIENTAS_ANALITICA = [recaudo, planesDeLaEscuela];
