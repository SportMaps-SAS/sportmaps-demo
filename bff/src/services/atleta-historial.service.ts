/**
 * Histórico de UN deportista para el entrenador y la administración: sus
 * informes mensuales (con lo que dice cada uno) y sus evaluaciones (mediciones
 * por métrica a lo largo del tiempo).
 *
 * Lo comparten la pantalla (GET /school/athletes/:tipo/:id/historial) y Mapi
 * (`informes_del_atleta`, `evaluaciones_del_atleta`), para que las dos digan lo
 * mismo. NO decide quién puede ver al deportista: el BFF corre con service role
 * y ese gate lo hace quien llama (ver `puedeVerDeportista`).
 *
 * Datos mínimos: nada de teléfonos, correos, documentos ni datos médicos.
 */

import { supabase } from '../config/supabase';
import { limitesDelMes } from './mapi-agente/fechas';

export type SujetoTipo = 'child' | 'profile' | 'unregistered';

const dia = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
const mesIso = (anio: number, mes: number) => `${anio}-${String(mes).padStart(2, '0')}`;

// ─── Informes ───────────────────────────────────────────────────────────────

export interface LineaMetrica { etiqueta: string; valor: string; cambio: string | null }

export interface InformeHistorial {
    mes: string; // AAAA-MM
    estado: string;
    equipo: string | null;
    asistencia_pct: number | null;
    sesiones: { presentes: number; total: number } | null;
    destacadas: LineaMetrica[];
    por_trabajar: LineaMetrica[];
    nota_del_entrenador: string | null;
    notas_del_equipo: { equipo: string; texto: string }[];
    publicado: string | null;
    enviado: string | null;
    visto_por_la_familia: string | null;
    sin_acudiente_con_cuenta: boolean;
}

function lineas(arr: unknown, tope: number): LineaMetrica[] {
    if (!Array.isArray(arr)) return [];
    return arr.slice(0, tope).map((m: any) => {
        const unidad = m?.unit ? ` ${m.unit}` : '';
        const delta = typeof m?.delta === 'number' && Number.isFinite(m.delta) ? m.delta : null;
        return {
            etiqueta: String(m?.label ?? m?.metric_key ?? 'Métrica').slice(0, 60),
            valor: `${m?.value ?? '—'}${unidad}`,
            cambio: delta === null || delta === 0 ? null : `${delta > 0 ? '+' : ''}${Math.round(delta * 100) / 100}${unidad}`,
        };
    });
}

const recorte = (t: unknown, n: number): string | null => {
    const s = String(t ?? '').replace(/\s+/g, ' ').trim();
    return s ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : null;
};

/** De la fila de athlete_reports (con su snapshot) al resumen que se muestra. Pura. */
export function resumirInforme(r: any, equipos: Map<string, string>): InformeHistorial {
    const s = r?.snapshot ?? null;
    const a = s?.attendance ?? null;
    return {
        mes: mesIso(Number(r.period_year), Number(r.period_month)),
        estado: String(r.status),
        equipo: (r.team_id && equipos.get(r.team_id)) || s?.governing_team?.name || null,
        asistencia_pct: typeof a?.pct === 'number' ? a.pct : null,
        sesiones: a && Number.isFinite(Number(a.total)) ? { presentes: Number(a.present ?? 0), total: Number(a.total) } : null,
        destacadas: lineas(s?.highlights, 4),
        por_trabajar: lineas(s?.to_work_on, 4),
        nota_del_entrenador: recorte(r.coach_note ?? s?.coach_note, 400),
        notas_del_equipo: (Array.isArray(s?.team_notes) ? s.team_notes : []).slice(0, 3)
            .map((n: any) => ({ equipo: String(n?.team_name ?? 'Equipo').slice(0, 60), texto: recorte(n?.body, 300) ?? '' }))
            .filter((n: { texto: string }) => n.texto),
        publicado: dia(r.published_at),
        enviado: dia(r.sent_at),
        visto_por_la_familia: dia(r.viewed_at),
        sin_acudiente_con_cuenta: r.status === 'publicado' && !r.recipient_id,
    };
}

/**
 * Informes del deportista, del más nuevo al más viejo. `visible` deja al
 * llamador filtrar (el coach solo ve los meses en que el deportista entrenó
 * con él: misma regla que `coach_can_see_report`).
 */
export async function informesDelAtleta(
    schoolId: string,
    sujeto: SujetoTipo,
    id: string,
    opts: { limite?: number; visible?: (r: { period_year: number; period_month: number }) => boolean } = {},
): Promise<InformeHistorial[]> {
    const limite = Math.min(Math.max(opts.limite ?? 24, 1), 36);
    const { data, error } = await supabase.from('athlete_reports')
        .select('period_year, period_month, status, team_id, coach_note, snapshot, published_at, sent_at, viewed_at, recipient_id')
        .eq('school_id', schoolId).eq('subject_type', sujeto).eq('subject_id', id)
        .order('period_year', { ascending: false }).order('period_month', { ascending: false }).limit(limite);
    if (error) throw new Error(`athlete_reports: ${error.message}`);
    const filas = ((data as any[]) ?? []).filter((r) => (opts.visible ? opts.visible(r) : true));

    const ids = [...new Set(filas.map((r) => r.team_id).filter(Boolean))] as string[];
    const nombres = new Map<string, string>();
    if (ids.length) {
        const { data: ts } = await supabase.from('teams').select('id, name').eq('school_id', schoolId).in('id', ids);
        for (const t of (ts as any[]) ?? []) nombres.set(t.id, t.name);
    }
    return filas.map((r) => resumirInforme(r, nombres));
}

/**
 * Para el coach: solo los meses en que el deportista estuvo inscrito en alguno
 * de SUS equipos (misma regla que `coach_can_see_report`, la RLS de la pantalla
 * de Informe mensual), no solo los del equipo actual.
 */
export async function visibleParaCoach(
    schoolId: string,
    columna: 'child_id' | 'user_id' | 'unregistered_athlete_id',
    id: string,
    teamIds: string[],
): Promise<(r: { period_year: number; period_month: number }) => boolean> {
    if (!teamIds.length) return () => false;
    const { data, error } = await supabase.from('enrollments').select('start_date, end_date, status')
        .eq('school_id', schoolId).eq(columna, id).in('team_id', teamIds);
    if (error) throw new Error(`enrollments: ${error.message}`);
    const ins = ((data as any[]) ?? []).filter((e) => String(e.status) !== 'cancelled');
    return (r) => {
        const { desde, hasta } = limitesDelMes(mesIso(Number(r.period_year), Number(r.period_month)));
        return ins.some((e) => (!e.start_date || String(e.start_date) <= hasta) && (!e.end_date || String(e.end_date) >= desde));
    };
}

// ─── Evaluaciones ───────────────────────────────────────────────────────────

export interface PuntoMedicion { fecha: string; valor: number }

export interface EvaluacionMetrica {
    clave: string;
    etiqueta: string;
    unidad: string | null;
    /** true = subir es mejorar; false = bajar es mejorar; null = no se sabe. */
    sube_es_mejor: boolean | null;
    mediciones: number;
    primera: PuntoMedicion;
    ultima: PuntoMedicion;
    /** ultima − primera (null si hay una sola medición). */
    cambio: number | null;
    tendencia: 'mejora' | 'baja' | 'estable' | 'sin_comparar';
    /** Hasta 12 puntos, del más viejo al más nuevo. */
    serie: PuntoMedicion[];
    nota_reciente: string | null;
}

export interface EvaluacionesHistorial {
    desde: string;
    mediciones_total: number;
    primera_fecha: string | null;
    ultima_fecha: string | null;
    metricas: EvaluacionMetrica[];
}

interface DefMetrica { label: string; unit: string | null; higher: boolean | null }

const redondear = (n: number) => Math.round(n * 100) / 100;

/** Agrupa filas de performance_entries por métrica y calcula la tendencia. Pura. */
export function resumirEvaluaciones(filas: any[], defs: Map<string, DefMetrica>, desde: string): EvaluacionesHistorial {
    const porMetrica = new Map<string, any[]>();
    for (const f of filas) {
        const v = Number(f.value);
        if (!f.metric_key || !Number.isFinite(v)) continue;
        const l = porMetrica.get(f.metric_key) ?? [];
        l.push(f);
        porMetrica.set(f.metric_key, l);
    }
    const metricas: EvaluacionMetrica[] = [];
    for (const [clave, fs] of porMetrica) {
        fs.sort((x, y) => String(x.recorded_at).localeCompare(String(y.recorded_at)));
        const pts: PuntoMedicion[] = fs.map((f) => ({ fecha: String(f.recorded_at).slice(0, 10), valor: redondear(Number(f.value)) }));
        const d = defs.get(clave);
        const primera = pts[0];
        const ultima = pts[pts.length - 1];
        const cambio = pts.length > 1 ? redondear(ultima.valor - primera.valor) : null;
        const margen = Math.max(Math.abs(primera.valor) * 0.02, 0.01);
        let tendencia: EvaluacionMetrica['tendencia'] = 'sin_comparar';
        if (cambio !== null) {
            if (Math.abs(cambio) <= margen) tendencia = 'estable';
            else if (d?.higher != null) tendencia = (cambio > 0) === d.higher ? 'mejora' : 'baja';
        }
        metricas.push({
            clave,
            etiqueta: d?.label ?? clave.replace(/_/g, ' '),
            unidad: d?.unit ?? null,
            sube_es_mejor: d?.higher ?? null,
            mediciones: pts.length,
            primera,
            ultima,
            cambio,
            tendencia,
            serie: pts.slice(-12),
            nota_reciente: recorte(fs[fs.length - 1]?.notes, 200),
        });
    }
    // Lo medido más recientemente primero.
    metricas.sort((a, b) => b.ultima.fecha.localeCompare(a.ultima.fecha) || b.mediciones - a.mediciones);
    const fechas = metricas.flatMap((m) => [m.primera.fecha, m.ultima.fecha]).sort();
    return {
        desde,
        mediciones_total: metricas.reduce((s, m) => s + m.mediciones, 0),
        primera_fecha: fechas[0] ?? null,
        ultima_fecha: fechas[fechas.length - 1] ?? null,
        metricas,
    };
}

/** Nombres y unidades de las métricas: las de la escuela mandan sobre las del catálogo. */
async function definiciones(schoolId: string, claves: string[]): Promise<Map<string, DefMetrica>> {
    const mapa = new Map<string, DefMetrica>();
    if (!claves.length) return mapa;
    const [{ data: cat }, { data: esc }] = await Promise.all([
        supabase.from('sport_metric_definitions').select('metric_key, display_name, parent_label, unit, higher_is_better').in('metric_key', claves),
        supabase.from('school_metric_definitions').select('metric_key, display_name, unit').eq('school_id', schoolId).in('metric_key', claves),
    ]);
    for (const c of (cat as any[]) ?? []) {
        if (!mapa.has(c.metric_key)) mapa.set(c.metric_key, { label: c.parent_label || c.display_name, unit: c.unit ?? null, higher: typeof c.higher_is_better === 'boolean' ? c.higher_is_better : null });
    }
    for (const e of (esc as any[]) ?? []) {
        const previo = mapa.get(e.metric_key);
        mapa.set(e.metric_key, { label: e.display_name || previo?.label || e.metric_key, unit: e.unit ?? previo?.unit ?? null, higher: previo?.higher ?? null });
    }
    return mapa;
}

export async function evaluacionesDelAtleta(
    schoolId: string,
    sujeto: SujetoTipo,
    id: string,
    opts: { desde: string },
): Promise<EvaluacionesHistorial> {
    const { data, error } = await supabase.from('performance_entries')
        .select('metric_key, value, recorded_at, notes')
        .eq('school_id', schoolId).eq('subject_type', sujeto).eq('subject_id', id)
        .gte('recorded_at', opts.desde)
        .order('recorded_at', { ascending: true }).limit(3000);
    if (error) throw new Error(`performance_entries: ${error.message}`);
    const filas = (data as any[]) ?? [];
    const defs = await definiciones(schoolId, [...new Set(filas.map((f) => String(f.metric_key)))]);
    return resumirEvaluaciones(filas, defs, opts.desde);
}
