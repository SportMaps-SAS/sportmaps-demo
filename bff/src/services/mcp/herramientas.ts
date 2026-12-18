/**
 * herramientas — catálogo del conector MCP (spec §5). SOLO LECTURA y AGREGADOS.
 *
 * Reglas que cumple cada herramienta:
 *   · Ningún parámetro de escuela, usuario o rol: todo sale del Alcance del grant (`a.schoolId`).
 *   · Entrada validada con zod `.strict()` además del esquema JSON (el servidor no le cree al modelo).
 *   · Salida acotada; sin nombres de menores, teléfono, correo, documento, salud ni texto libre
 *     sin envolver (`wrapUntrustedForLlm`).
 *   · Toda consulta a tabla lleva `.eq('school_id', a.schoolId)` EN CÓDIGO: el BFF usa service_role
 *     y salta RLS. La matriz de aislamiento (aislamiento.test.ts) lo vigila.
 *
 * NO se usa `list_school_plans` (falla con service_role) y `finance_income_summary` se llama con
 * p_owner_id = la escuela del grant (con service_role su gate interno no corre).
 */

import { z } from 'zod';
import { supabase } from '../../config/supabase';
import { ocupacionYCrecimiento } from '../../routes/reports';
import { armarInformeCartera, etiquetaMes, fmtCop } from '../informe-cartera.service';
import { wrapUntrustedForLlm } from '../../utils/sanitize';
import { TOOLS_VERSION } from './oauth';
import { recaudoDeEscuela, planesDeEscuela } from '../mapi-agente/herramientas/analitica';
import { RechazoHerramienta } from '../mapi-agente/tipos';
import type { AlcanceMcp } from './alcance-mcp';
import { claveDeCache, conCache } from './cache';

/** Rechazo que se le explica al asistente tal cual (no es un fallo del servidor). */
export class RechazoMcp extends Error {
    constructor(mensaje: string) { super(mensaje); this.name = 'RechazoMcp'; }
}

export interface HerramientaMcp<A = any> {
    nombre: string;
    titulo: string;
    descripcion: string;
    inputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
    zod: z.ZodType<A>;
    ejecutar: (a: AlcanceMcp, args: A) => Promise<unknown>;
}

// ─── Utilidades ─────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UMBRAL_CELDA_PEQUENA = 5; // D5
const TOPE_FILAS = 60;
const TOPE_REGISTROS_ASISTENCIA = 40_000;
const TOPE_INSCRIPCIONES = 20_000;

/** El informe de cartera se arma una vez por escuela y lo comparten «cartera_resumen» y «pagos_por_validar». */
const informeDeCartera = async (a: AlcanceMcp) =>
    (await conCache(claveDeCache(a.schoolId, '__informe_cartera', {}, a.hoy), () => armarInformeCartera(a.schoolId))).valor;

/**
 * Inscritos activos por grupo. Paginado: PostgREST entrega 1.000 filas por consulta aunque se pida más, y con
 * el conteo cortado un grupo grande parecía de «menos de 5» y perdía sus cifras.
 */
async function inscritosPorGrupo(a: AlcanceMcp): Promise<Map<string, number>> {
    const { filas, truncado } = await todas<{ team_id: string | null }>((d) =>
        supabase.from('enrollments').select('team_id').eq('school_id', a.schoolId).eq('status', 'active').order('id').range(d, d + 999), TOPE_INSCRIPCIONES);
    if (truncado) throw new Error('enrollments: más inscripciones activas que el tope del conector');
    const m = new Map<string, number>();
    for (const e of filas) if (e.team_id) m.set(String(e.team_id), (m.get(String(e.team_id)) ?? 0) + 1);
    return m;
}

export const esFecha = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const dias = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000);
const redondearADecena = (n: number) => Math.round(n / 10) * 10;
const pct = (parte: number, todo: number) => (todo > 0 ? Number(((parte / todo) * 100).toFixed(1)) : null);

const fecha = z.string().trim().refine(esFecha, 'Fecha inválida: usa AAAA-MM-DD.');
const vacio = z.object({}).strict();
const esquemaVacio: HerramientaMcp['inputSchema'] = { type: 'object', properties: {}, required: [], additionalProperties: false };

/** Lee una consulta paginada completa (el tope de PostgREST es 1000 por página). */
async function todas<T>(pagina: (desde: number) => PromiseLike<{ data: any; error: any }>, tope: number): Promise<{ filas: T[]; truncado: boolean }> {
    const filas: T[] = [];
    for (let d = 0; d < tope; d += 1000) {
        const { data, error } = await pagina(d);
        if (error) throw new Error(`consulta: ${error.message}`);
        const lote = (data as T[]) ?? [];
        filas.push(...lote);
        if (lote.length < 1000) return { filas, truncado: false };
    }
    return { filas, truncado: true };
}

// ─── info_conector ──────────────────────────────────────────────────────────

const infoConector: HerramientaMcp<Record<string, never>> = {
    nombre: 'info_conector',
    titulo: 'Escuela conectada',
    descripcion: 'Dice a qué escuela de SportMaps está conectado este asistente, la fecha de hoy y qué herramientas hay. Úsala primero para confirmar la escuela.',
    inputSchema: esquemaVacio,
    zod: vacio as any,
    async ejecutar(a) {
        const { data } = await supabase.from('schools').select('name').eq('id', a.schoolId).maybeSingle();
        return {
            escuela: { nombre: wrapUntrustedForLlm('escuela', (data as any)?.name ?? 'Escuela', 80) },
            fecha_hoy: a.hoy,
            version_herramientas: TOOLS_VERSION,
            herramientas: herramientasActivas().map((h) => h.nombre),
            alcance: 'Solo lectura, solo datos agregados de ESTA escuela. Sin nombres de deportistas, contactos, documentos ni datos de salud.',
        };
    },
};

// ─── recaudo ────────────────────────────────────────────────────────────────

const AGRUPAR = { mes: 'month', concepto: 'concept', metodo: 'method' } as const;

const recaudo: HerramientaMcp<{ desde: string; hasta: string; agrupar: keyof typeof AGRUPAR }> = {
    nombre: 'recaudo',
    titulo: 'Recaudo (ingresos cobrados)',
    descripcion: 'Dinero cobrado por la escuela en un rango de fechas (máximo 24 meses), agrupado por mes, por concepto o por método de pago. Misma fórmula que Finanzas. Montos en pesos colombianos.',
    inputSchema: {
        type: 'object',
        properties: {
            desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD' },
            hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD (incluida)' },
            agrupar: { type: 'string', enum: ['mes', 'concepto', 'metodo'] },
        },
        required: ['desde', 'hasta', 'agrupar'],
        additionalProperties: false,
    },
    zod: z.object({ desde: fecha, hasta: fecha, agrupar: z.enum(['mes', 'concepto', 'metodo']) }).strict(),
    async ejecutar(a, { desde, hasta, agrupar }) {
        if (hasta < desde) throw new RechazoMcp('«hasta» no puede ser anterior a «desde».');
        // Misma implementación que la herramienta `recaudo` de Mapi (mapi-agente/herramientas/analitica.ts):
        // p_owner_id = la escuela del grant; con service_role el gate interno de la RPC NO corre.
        try {
            const r = await recaudoDeEscuela(a.schoolId, desde, hasta, agrupar);
            const { sin_fecha, ...resto } = r;
            return {
                ...resto,
                ...(sin_fecha ? { sin_fecha, nota_sin_fecha: 'Hay cobros sin fecha de pago; no se asignan a ningún mes ni entran en el total.' } : {}),
            };
        } catch (e) {
            if (e instanceof RechazoHerramienta) throw new RechazoMcp(e.message);
            throw e;
        }
    },
};

// ─── resumen_escuela ────────────────────────────────────────────────────────

const resumenEscuela: HerramientaMcp<Record<string, never>> = {
    nombre: 'resumen_escuela',
    titulo: 'Resumen de la escuela',
    descripcion: 'Deportistas con inscripción activa, cupos, ocupación por grupo y crecimiento de los últimos 6 meses (nuevos y retiros). Solo cifras, sin nombres de personas.',
    inputSchema: esquemaVacio,
    zod: vacio as any,
    async ejecutar(a) {
        const r = await ocupacionYCrecimiento(a.schoolId, null);
        return {
            inscripciones_activas: r.totalStudents,
            cupos_total: r.realTotalCapacity,
            ocupacion_pct: pct(r.totalStudents, r.realTotalCapacity),
            nuevos_este_mes: r.netGrowthThisMonth,
            ocupacion_por_grupo: r.occupancyData.map((g) => ({
                grupo: wrapUntrustedForLlm('grupo', g.name, 60), ocupados: g.occupied, cupos: g.total_capacity, vacantes: g.vacant,
            })),
            crecimiento_mensual: r.growthDataList.map((g, i) => ({ mes: r.meses[i] ?? g.month, nuevos: g.nuevos, retiros: g.retiros })),
            nota: 'Cuenta inscripciones activas (un deportista en dos grupos cuenta dos veces). Los ingresos se consultan con la herramienta «recaudo».',
        };
    },
};

// ─── cartera_resumen ────────────────────────────────────────────────────────

const carteraResumen: HerramientaMcp<{ mes?: string }> = {
    nombre: 'cartera_resumen',
    titulo: 'Cartera (resumen)',
    descripcion: 'Cuánto se debe (vencido), por mes y por antigüedad, lo que está por vencer y los comprobantes en revisión. Solo totales: no lista familias ni deportistas.',
    inputSchema: {
        type: 'object',
        properties: { mes: { type: 'string', description: 'Opcional: AAAA-MM para ver solo lo que se debe de ese mes' } },
        required: [],
        additionalProperties: false,
    },
    zod: z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mes inválido: AAAA-MM.').optional() }).strict(),
    async ejecutar(a, { mes }) {
        const inf = await informeDeCartera(a);
        const m = inf.morosos;
        const porMes = mes ? m.porMes.filter((x) => x.mes === mes) : m.porMes;
        const delMes = porMes.reduce((s, x) => ({ cobros: s.cobros + x.cobros, total: s.total + x.total }), { cobros: 0, total: 0 });
        // Sin lista de familias ni conteo de deportistas: combinado con el filtro por mes puede señalar un caso.
        return {
            corte: inf.hoy,
            // Con «mes», lo único filtrado es por_mes: se dice el total de ese mes y que el resto es de toda la cartera.
            ...(mes ? {
                mes_consultado: { mes, etiqueta: etiquetaMes(mes), cobros: delMes.cobros, total: Math.round(delMes.total), total_texto: fmtCop(delMes.total) },
                nota_mes: 'Solo «mes_consultado» y «por_mes» son de ese mes. «vencido», «por_antiguedad», «por_vencer» y «comprobantes_en_revision» son de toda la cartera.',
            } : {}),
            vencido: { total: Math.round(m.total), total_texto: fmtCop(m.total), familias: m.familias, cobros: m.cobros, mensualidades: Math.round(m.mensualidades), otros_conceptos: Math.round(m.otros) },
            por_mes: porMes.map((x) => ({ mes: x.mes, etiqueta: etiquetaMes(x.mes), cobros: x.cobros, total: Math.round(x.total), total_texto: fmtCop(x.total) })),
            por_antiguedad: m.porAntiguedad.map((x) => ({ tramo: x.tramo, cobros: x.cobros, total: Math.round(x.total), total_texto: fmtCop(x.total) })),
            por_vencer: { total: Math.round(inf.pendientes.porVencerTotal), total_texto: fmtCop(inf.pendientes.porVencerTotal), familias: inf.pendientes.porVencerFamilias },
            comprobantes_en_revision: { cobros: inf.pendientes.enRevision.length, total: Math.round(inf.pendientes.enRevisionTotal), total_texto: fmtCop(inf.pendientes.enRevisionTotal) },
            ...(inf.excluidos.duplicados ? { excluidos_por_duplicado: inf.excluidos.duplicados } : {}),
        };
    },
};

// ─── pagos_por_validar (v1.1, solo agregados — D4) ──────────────────────────

const pagosPorValidar: HerramientaMcp<Record<string, never>> = {
    nombre: 'pagos_por_validar',
    titulo: 'Comprobantes por validar (resumen)',
    descripcion: 'Cuántos comprobantes de pago están recibidos y esperan que la escuela los valide, por cuánto dinero y hace cuánto esperan. Solo agregados: sin nombre del pagador ni del deportista. La herramienta describe; no aprueba nada.',
    inputSchema: esquemaVacio,
    zod: vacio as any,
    async ejecutar(a) {
        const inf = await informeDeCartera(a);
        const hoy = Date.parse(`${inf.hoy}T00:00:00Z`);
        const tramos = { '0 a 2 dias': { cobros: 0, total: 0 }, '3 a 7 dias': { cobros: 0, total: 0 }, 'mas de 7 dias': { cobros: 0, total: 0 } };
        for (const f of inf.pendientes.enRevision) {
            const d = f.desde ? Math.max(0, Math.round((hoy - Date.parse(`${String(f.desde).slice(0, 10)}T00:00:00Z`)) / 86_400_000)) : 0;
            const t = d <= 2 ? tramos['0 a 2 dias'] : d <= 7 ? tramos['3 a 7 dias'] : tramos['mas de 7 dias'];
            t.cobros += 1; t.total += f.saldo;
        }
        return {
            corte: inf.hoy,
            recibidos_por_validar: inf.pendientes.enRevision.length,
            total: Math.round(inf.pendientes.enRevisionTotal), total_texto: fmtCop(inf.pendientes.enRevisionTotal),
            espera: Object.entries(tramos).map(([tramo, v]) => ({ tramo, cobros: v.cobros, total: Math.round(v.total), total_texto: fmtCop(v.total) })),
            nota: 'Están «recibidos»: la validación la hace la escuela en SportMaps.',
        };
    },
};

// ─── listar_grupos ──────────────────────────────────────────────────────────

const listarGrupos: HerramientaMcp<Record<string, never>> = {
    nombre: 'listar_grupos',
    titulo: 'Grupos de la escuela',
    descripcion: 'Grupos (equipos) activos con su deporte, categoría, cupo e inscritos activos. Devuelve el id de cada grupo para usarlo en «asistencia_por_grupo».',
    inputSchema: esquemaVacio,
    zod: vacio as any,
    async ejecutar(a) {
        const [{ data: equipos, error }, inscritos] = await Promise.all([
            supabase.from('teams').select('id, name, sport, age_group, max_students, status').eq('school_id', a.schoolId).eq('status', 'active').limit(300),
            inscritosPorGrupo(a),
        ]);
        if (error) throw new Error(`teams: ${error.message}`);
        const todos = (equipos as any[]) ?? [];
        const grupos = todos
            .map((t) => ({
                id: String(t.id),
                nombre: wrapUntrustedForLlm('grupo', t.name ?? 'Grupo', 60),
                ...(t.sport ? { deporte: wrapUntrustedForLlm('deporte', t.sport, 40) } : {}),
                ...(t.age_group ? { categoria: wrapUntrustedForLlm('categoria', t.age_group, 40) } : {}),
                cupo: t.max_students ?? null,
                inscritos_activos: inscritos.get(String(t.id)) ?? 0,
            }))
            .slice(0, TOPE_FILAS);
        // `total` es el real; si se recortó la lista, se dice.
        return {
            total: todos.length, grupos,
            ...(todos.length > grupos.length ? { truncado: true, nota: `Se muestran ${grupos.length} de ${todos.length} grupos.` } : {}),
        };
    },
};

// ─── asistencia_por_grupo (solo conteos) ────────────────────────────────────

const asistenciaPorGrupo: HerramientaMcp<{ desde: string; hasta: string; grupo_id?: string }> = {
    nombre: 'asistencia_por_grupo',
    titulo: 'Asistencia por grupo (conteos)',
    descripcion: 'Asistencia agregada por grupo en un rango de fechas (máximo 92 días): vino, tarde, faltó, excusa y porcentaje. Sin nombres de deportistas. En grupos de menos de 5 deportistas solo se da el porcentaje redondeado a decenas.',
    inputSchema: {
        type: 'object',
        properties: {
            desde: { type: 'string', description: 'AAAA-MM-DD' },
            hasta: { type: 'string', description: 'AAAA-MM-DD (incluida)' },
            grupo_id: { type: 'string', description: 'Opcional: id de «listar_grupos»' },
        },
        required: ['desde', 'hasta'],
        additionalProperties: false,
    },
    zod: z.object({ desde: fecha, hasta: fecha, grupo_id: z.string().regex(UUID, 'grupo_id inválido.').optional() }).strict(),
    async ejecutar(a, { desde, hasta, grupo_id }) {
        if (hasta < desde) throw new RechazoMcp('«hasta» no puede ser anterior a «desde».');
        if (dias(desde, hasta) > 92) throw new RechazoMcp('El rango máximo es de 92 días.');

        // Un grupo_id ajeno NO se usa: se verifica que sea de ESTA escuela.
        if (grupo_id) {
            const { data } = await supabase.from('teams').select('id').eq('school_id', a.schoolId).eq('id', grupo_id.toLowerCase()).maybeSingle();
            if (!data) throw new RechazoMcp('No encontré ese grupo en esta escuela.');
        }
        const [{ data: equipos }, inscritos] = await Promise.all([
            supabase.from('teams').select('id, name').eq('school_id', a.schoolId).limit(300),
            inscritosPorGrupo(a),
        ]);
        const nombre = new Map<string, string>(((equipos as any[]) ?? []).map((t) => [String(t.id), String(t.name ?? 'Grupo')]));

        const { filas, truncado } = await todas<{ team_id: string | null; status: string }>((d) => {
            let q = supabase.from('attendance_records').select('team_id, status')
                .eq('school_id', a.schoolId).gte('attendance_date', desde).lte('attendance_date', hasta);
            if (grupo_id) q = q.eq('team_id', grupo_id.toLowerCase());
            return q.order('attendance_date').range(d, d + 999);
        }, TOPE_REGISTROS_ASISTENCIA);
        if (truncado) throw new RechazoMcp('Ese rango tiene demasiados registros. Pide un rango más corto o un solo grupo.');

        const por = new Map<string, { present: number; late: number; absent: number; excused: number }>();
        for (const r of filas) {
            const k = r.team_id ?? 'sin_grupo';
            const c = por.get(k) ?? { present: 0, late: 0, absent: 0, excused: 0 };
            if (r.status === 'present') c.present++; else if (r.status === 'late') c.late++;
            else if (r.status === 'absent') c.absent++; else if (r.status === 'excused') c.excused++;
            por.set(k, c);
        }
        const todos = [...por.entries()].map(([id, c]) => {
            const marcas = c.present + c.late + c.absent + c.excused;
            const tasa = pct(c.present + c.late, marcas);
            const base = { grupo_id: id === 'sin_grupo' ? null : id, nombre: id === 'sin_grupo' ? 'Sin grupo' : wrapUntrustedForLlm('grupo', nombre.get(id) ?? 'Grupo', 60) };
            // «Sin grupo» no tiene inscritos contra los que medir el umbral: nunca lleva conteos.
            if (id === 'sin_grupo') {
                return { ...base, tasa_asistencia_pct: tasa == null ? null : redondearADecena(tasa), nota: 'Marcas sin grupo asignado: cifra aproximada, sin conteos.' };
            }
            // Celda pequeña: un conteo de 1 o 2 identifica a una persona. Solo % a decenas.
            if ((inscritos.get(id) ?? 0) < UMBRAL_CELDA_PEQUENA) {
                return { ...base, tasa_asistencia_pct: tasa == null ? null : redondearADecena(tasa), nota: 'Grupo de menos de 5 deportistas: cifra aproximada, sin conteos.' };
            }
            return { ...base, vino: c.present, tarde: c.late, falto: c.absent, excusa: c.excused, marcas, tasa_asistencia_pct: tasa };
        }).sort((x, y) => String(x.nombre).localeCompare(String(y.nombre), 'es'));
        const grupos = todos.slice(0, TOPE_FILAS);
        return {
            desde, hasta, total: todos.length, grupos,
            ...(todos.length > grupos.length ? { truncado: true, nota: `Se muestran ${grupos.length} de ${todos.length} grupos. Pide un solo grupo con «grupo_id».` } : {}),
            como_se_cuenta: 'Porcentaje = vino + tarde sobre todas las marcas del rango (la excusa cuenta como no asistió), igual que el Histórico de asistencia.',
        };
    },
};

// ─── listar_planes ──────────────────────────────────────────────────────────


const listarPlanes: HerramientaMcp<Record<string, never>> = {
    nombre: 'listar_planes',
    titulo: 'Planes y tarifas',
    descripcion: 'Planes de pago vigentes de la escuela (membresías, paquetes de clases y clase suelta) con su precio y periodo.',
    inputSchema: esquemaVacio,
    zod: vacio as any,
    async ejecutar(a) {
        // Misma implementación que `planes_de_la_escuela` de Mapi (lectura directa filtrada por escuela).
        const r = await planesDeEscuela(a.schoolId);
        return { total: r.planes.length, ...r };
    },
};

// ─── Catálogo ───────────────────────────────────────────────────────────────

export const HERRAMIENTAS: HerramientaMcp[] = [
    infoConector, recaudo, resumenEscuela, carteraResumen, pagosPorValidar, listarGrupos, asistenciaPorGrupo, listarPlanes,
];
export const HERRAMIENTAS_NOMBRES = () => HERRAMIENTAS.map((h) => h.nombre);

/**
 * Interruptor por herramienta: MCP_TOOLS_DISABLED=recaudo,cartera_resumen la saca de `tools/list` y de la
 * pantalla de consentimiento sin desplegar código. «info_conector» no se puede apagar (confirma la escuela).
 */
export function herramientasApagadas(): Set<string> {
    return new Set((process.env.MCP_TOOLS_DISABLED ?? '').split(',').map((s) => s.trim()).filter((s) => s && s !== 'info_conector'));
}
export const herramientasActivas = () => { const off = herramientasApagadas(); return HERRAMIENTAS.filter((h) => !off.has(h.nombre)); };
export const herramientaPorNombre = (n: string) => HERRAMIENTAS.find((h) => h.nombre === n) ?? null;
