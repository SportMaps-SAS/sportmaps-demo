/**
 * Ficha del deportista — ARMADOR de datos (plan docs/specs/ficha-y-progreso-unificado.md
 * U3; spec docs/specs/ficha-tecnica-global.md §6.1).
 *
 * Un solo armador para la ficha viva, el PDF (U5) y el enlace compartido (U7).
 *
 * NO autoriza: quien lo llama ya decidió con `ficha_jugador_puede_ver` (sesión del
 * USUARIO) qué nivel tiene ('admin' | 'coach' | 'familia') y si la familia puede
 * ver la media, y solo entonces le pasa el cliente service_role.
 *
 * LISTA BLANCA: cada lectura pide columnas explícitas y cada salida se arma campo
 * por campo, nunca con spread de una fila. Nunca salen documento, teléfono, salud,
 * pagos, contacto del acudiente ni LESIONES (ni el motivo «lesión» de una excusa).
 *
 * Nada de N+1: una lectura por tabla, con `.in()`; nada corre por cron.
 *
 * Dos capas (§6 del plan):
 *   - vista viva: lo cargado hasta hoy. El staff ve también los borradores (marcados);
 *   - evaluación firmada: la familia SOLO ve `firmada`.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { calcularStatsTemporada, type StatJugador } from './football-season-stats.service';

export type SubjectType = 'child' | 'profile' | 'unregistered';
export type NivelFicha = 'admin' | 'coach' | 'familia';
export type Banda = 'Inicial' | 'En proceso' | 'Logrado' | 'Destacado';

// ---------------------------------------------------------------------------
// Lógica pura (sin base de datos): se prueba sola.
// ---------------------------------------------------------------------------

/** Banda con palabra (D2 del plan): 0–24 Inicial · 25–49 En proceso · 50–74 Logrado · 75–100 Destacado. */
export function bandaDe(v: number): Banda {
    if (v >= 75) return 'Destacado';
    if (v >= 50) return 'Logrado';
    if (v >= 25) return 'En proceso';
    return 'Inicial';
}

export interface Puntaje {
    attr_key: string;
    nombre: string;
    peso: number;
    orden: number;
    /** null = «no evaluado». */
    puntaje: number | null;
}

/**
 * Media ponderada (PAR-1 §4.4): `round(Σ puntaje·peso ÷ Σ peso)` sobre los atributos con puntaje y
 * peso > 0. Solo se muestra con ≥ 4 atributos puntuados y ≥ 2/3 del peso total cubierto.
 * Es la MISMA regla que `ficha_jugador_calcular_media` (la guardada al firmar manda; esta
 * sirve para borradores y para el roll-up).
 */
export function mediaPonderada(ps: Puntaje[]): { media: number | null; completa: boolean } {
    const conPeso = ps.filter((p) => p.peso > 0);
    const pesoTotal = conPeso.reduce((s, p) => s + p.peso, 0);
    const puntuados = conPeso.filter((p) => p.puntaje !== null);
    const pesoCubierto = puntuados.reduce((s, p) => s + p.peso, 0);
    if (puntuados.length < 4 || pesoTotal <= 0 || pesoCubierto * 3 < pesoTotal * 2) {
        return { media: null, completa: false };
    }
    const suma = puntuados.reduce((s, p) => s + (p.puntaje as number) * p.peso, 0);
    return { media: Math.round(suma / pesoCubierto), completa: true };
}

export interface EvaluacionLeve {
    id: string;
    periodo_fin: string;
    status: 'borrador' | 'firmada';
    puntajes: Puntaje[];
}

/**
 * Roll-up semestral / anual CALCULADO (nunca se captura): por atributo, el promedio de sus
 * puntajes en las evaluaciones FIRMADAS del rango (entero), con peso y nombre de la más reciente.
 * Los borradores no entran. Sin evaluaciones → null. Una sola evaluación → ella misma.
 */
export function rollup(evals: EvaluacionLeve[]): Puntaje[] | null {
    const firmadas = evals.filter((e) => e.status === 'firmada').sort((a, b) => (a.periodo_fin < b.periodo_fin ? -1 : 1));
    if (firmadas.length === 0) return null;
    const ultima = firmadas[firmadas.length - 1];
    const acum = new Map<string, number[]>();
    for (const e of firmadas) {
        for (const p of e.puntajes) {
            if (p.puntaje === null) continue;
            acum.set(p.attr_key, [...(acum.get(p.attr_key) ?? []), p.puntaje]);
        }
    }
    // Plantilla = la de la evaluación más reciente; un atributo que ya no está no se arrastra.
    return ultima.puntajes.map((p) => {
        const v = acum.get(p.attr_key);
        return { ...p, puntaje: v && v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null };
    });
}

export interface PuntoSerie {
    periodo_id: string;
    nombre: string;
    tipo: string;
    inicio: string;
    fin: string;
    /** null = sin evaluar (no se interpola). */
    media: number | null;
    /** Hay evaluación pero es borrador (solo staff). */
    borrador: boolean;
}

export interface CambioAtributo {
    attr_key: string;
    nombre: string;
    actual: number | null;
    /** vs el periodo anterior con datos */
    vs_anterior: number | null;
    /** vs el primer periodo con datos de la temporada */
    vs_inicio: number | null;
}

export interface Avance {
    anterior: { periodo_id: string; nombre: string } | null;
    inicio: { periodo_id: string; nombre: string } | null;
    media_vs_anterior: number | null;
    media_vs_inicio: number | null;
    cambios: CambioAtributo[];
    /** Hasta 2 atributos con mayor mejora (solo cambios > 0, contra el inicio si no hay anterior). */
    mas_mejoro: string[];
    /** Hasta 2 atributos con menor puntaje actual. */
    a_trabajar: string[];
}

/**
 * Avance: deltas por atributo contra el periodo anterior con datos y contra el primero de la
 * temporada. `base` y `referencias` son mapas attr_key → puntaje. Un atributo sin dato en la
 * referencia no tiene delta (no se inventa 0).
 */
export function calcularAvance(
    actual: Puntaje[],
    anterior: { id: string; nombre: string; puntajes: Puntaje[]; media: number | null } | null,
    inicio: { id: string; nombre: string; puntajes: Puntaje[]; media: number | null } | null,
    mediaActual: number | null,
): Avance {
    const mapa = (ps: Puntaje[] | undefined) => new Map((ps ?? []).map((p) => [p.attr_key, p.puntaje]));
    const mAnt = mapa(anterior?.puntajes);
    const mIni = mapa(inicio?.puntajes);
    const cambios: CambioAtributo[] = actual.map((p) => {
        const a = mAnt.get(p.attr_key);
        const i = mIni.get(p.attr_key);
        return {
            attr_key: p.attr_key,
            nombre: p.nombre,
            actual: p.puntaje,
            vs_anterior: p.puntaje !== null && a !== null && a !== undefined ? p.puntaje - a : null,
            vs_inicio: p.puntaje !== null && i !== null && i !== undefined ? p.puntaje - i : null,
        };
    });
    const contra = (c: CambioAtributo) => c.vs_anterior ?? c.vs_inicio;
    const mas_mejoro = cambios
        .filter((c) => (contra(c) ?? 0) > 0)
        .sort((x, y) => (contra(y) as number) - (contra(x) as number))
        .slice(0, 2).map((c) => c.nombre);
    const a_trabajar = actual
        .filter((p) => p.puntaje !== null && p.peso > 0)
        .sort((x, y) => (x.puntaje as number) - (y.puntaje as number))
        .slice(0, 2).map((p) => p.nombre);
    const delta = (ref: { media: number | null } | null) =>
        mediaActual !== null && ref && ref.media !== null ? mediaActual - ref.media : null;
    return {
        anterior: anterior ? { periodo_id: anterior.id, nombre: anterior.nombre } : null,
        inicio: inicio ? { periodo_id: inicio.id, nombre: inicio.nombre } : null,
        media_vs_anterior: delta(anterior),
        media_vs_inicio: delta(inicio),
        cambios, mas_mejoro, a_trabajar,
    };
}

export interface Asistencia {
    presentes: number;
    tarde: number;
    excusadas: number;
    ausentes: number;
    /** Excusas por lesión: salen del denominador (D12) y NO se identifican como tales. */
    fuera_del_calculo: number;
    total: number;
    /** (presentes + tarde) ÷ (total − lesión). null sin registros. Misma regla que «Día por día». */
    pct: number | null;
}

/** Misma fórmula que AttendanceHistoryPage (`(P+T)/total`), con la excusa por lesión fuera del total. */
export function calcularAsistencia(filas: { status: string; excuse_reason: string | null }[]): Asistencia {
    let presentes = 0, tarde = 0, excusadas = 0, ausentes = 0, lesion = 0;
    for (const f of filas) {
        if (f.status === 'excused' && f.excuse_reason === 'lesion') { lesion++; continue; }
        if (f.status === 'present') presentes++;
        else if (f.status === 'late') tarde++;
        else if (f.status === 'excused') excusadas++;
        else if (f.status === 'absent') ausentes++;
    }
    const total = presentes + tarde + excusadas + ausentes;
    return {
        presentes, tarde, excusadas, ausentes, fuera_del_calculo: lesion, total,
        pct: total > 0 ? Math.round(((presentes + tarde) / total) * 100) : null,
    };
}

export function edadEn(nacimiento: string | null, hoy: string): number | null {
    if (!nacimiento) return null;
    const [y, m, d] = nacimiento.split('-').map(Number);
    const [Y, M, D] = hoy.split('-').map(Number);
    if (!y || !m || !d) return null;
    let e = Y - y;
    if (M < m || (M === m && D < d)) e--;
    return e >= 0 ? e : null;
}

export type NivelPrueba = 'bajo' | 'medio' | 'bueno' | 'excelente';

export interface Baremo {
    school_id: string | null;
    metric_key: string;
    sexo: 'M' | 'F' | 'todos';
    edad_min: number;
    edad_max: number;
    corte_medio: number;
    corte_bueno: number;
    corte_excelente: number;
}

export function normalizarSexo(g: string | null | undefined): 'M' | 'F' | null {
    const x = (g ?? '').trim().toLowerCase();
    if (['m', 'male', 'masculino', 'hombre', 'niño', 'nino', 'h'].includes(x)) return 'M';
    if (['f', 'female', 'femenino', 'mujer', 'niña', 'nina'].includes(x)) return 'F';
    return null;
}

/**
 * Nivel de una prueba con el baremo de su edad y sexo. Misma regla que la función SQL
 * `ficha_jugador_nivel_prueba`: el baremo del club gana al de SportMaps y el de su sexo al de
 * «todos»; la dirección la dan los cortes (crecientes = más es mejor). Sin baremo → null:
 * NUNCA se inventa un nivel.
 */
export function nivelPrueba(
    schoolId: string, metricKey: string, valor: number | null, edad: number | null, sexo: string | null,
    baremos: Baremo[],
): NivelPrueba | null {
    if (valor === null || edad === null) return null;
    const s = normalizarSexo(sexo);
    const b = baremos
        .filter((x) => x.metric_key === metricKey && edad >= x.edad_min && edad <= x.edad_max
            && (x.sexo === 'todos' || x.sexo === s) && (x.school_id === null || x.school_id === schoolId))
        .sort((a, z) => Number(a.school_id === null) - Number(z.school_id === null) || Number(a.sexo === 'todos') - Number(z.sexo === 'todos'))[0];
    if (!b) return null;
    if (b.corte_excelente > b.corte_medio) {
        return valor >= b.corte_excelente ? 'excelente' : valor >= b.corte_bueno ? 'bueno' : valor >= b.corte_medio ? 'medio' : 'bajo';
    }
    return valor <= b.corte_excelente ? 'excelente' : valor <= b.corte_bueno ? 'bueno' : valor <= b.corte_medio ? 'medio' : 'bajo';
}

export interface DefEstadistica { stat_key: string; nombre: string; fuente: string; orden: number; position_key: string; sport_key: string }
export interface Estadistica { key: string; nombre: string; valor: number | null; unidad: string | null }

/** Las 4 definiciones que le tocan: (deporte, posición) → (deporte, '*') → genérico. */
export function elegirDefiniciones(defs: DefEstadistica[], sport: string | null, position: string | null): DefEstadistica[] {
    const por = (sk: string, pk: string) => defs.filter((d) => d.sport_key === sk && d.position_key === pk).sort((a, b) => a.orden - b.orden);
    if (sport && position && por(sport, position).length) return por(sport, position);
    if (sport && por(sport, '*').length) return por(sport, '*');
    return por('generico', '*');
}

const UNIDAD_STAT: Record<string, string> = { minutos: 'min', asistencia_pct: '%', antiguedad: 'meses' };

/**
 * Valor de cada estadística de temporada. Todo se LEE de lo ya capturado. Lo que no hay
 * (fuente sin construir, dato no cargado) queda en null = «Sin datos todavía»; nunca 0 inventado,
 * salvo los conteos de un jugador que sí tiene alineaciones.
 */
export function valoresEstadisticas(
    defs: DefEstadistica[],
    ctx: { futbol: StatJugador | null; lineupCode: string | null; asistenciaTemporada: Asistencia; evaluacionesFirmadas: number; antiguedadMeses: number | null },
): Estadistica[] {
    return defs.map((d) => {
        let valor: number | null = null;
        const f = ctx.futbol;
        switch (d.stat_key) {
            case 'partidos': valor = d.fuente.startsWith('futbol') ? (f ? f.matches_played : 0) : null; break;
            case 'minutos': valor = f ? f.minutes_played : 0; break;
            case 'goles': valor = f ? f.goals : 0; break;
            case 'asistencias': valor = f ? f.assists : 0; break;
            case 'vallas_invictas': valor = f ? (ctx.lineupCode === 'defensa' ? f.clean_sheets_def : f.clean_sheets_gk) : 0; break;
            case 'atajadas': valor = f ? f.saves : null; break;
            case 'asistencia_pct': valor = ctx.asistenciaTemporada.pct; break;
            case 'sesiones': valor = ctx.asistenciaTemporada.presentes + ctx.asistenciaTemporada.tarde; break;
            case 'evaluaciones': valor = ctx.evaluacionesFirmadas; break;
            case 'antiguedad': valor = ctx.antiguedadMeses; break;
            default: valor = null; // competencias (natación) y partido_stats: llegan en U6
        }
        return { key: d.stat_key, nombre: d.nombre, valor, unidad: UNIDAD_STAT[d.stat_key] ?? null };
    });
}

export interface PruebaFisica { metric_key: string; nombre: string; unidad: string | null; valor: number; fecha: string; nivel: NivelPrueba | null }

const CLAVES_PRUEBA = ['velocidad_30m', 'salto_vertical_cmj', 'agilidad_t_test', 'yoyo_ir1', 'salto_largo_cm', 'course_navette_etapas', 'fuerza_prension_kg'];
const CLAVES_MEDIDA = ['estatura_cm', 'peso_kg', 'envergadura_cm'];

/** Último resultado de cada clave con fecha ≤ hasta (lo vigente en ese periodo). */
export function ultimoPorClave<T extends { metric_key: string; fecha: string }>(filas: T[], hasta: string): Map<string, T> {
    const m = new Map<string, T>();
    for (const f of [...filas].filter((x) => x.fecha <= hasta).sort((a, b) => (a.fecha < b.fecha ? -1 : 1))) m.set(f.metric_key, f);
    return m;
}

// ---------------------------------------------------------------------------
// Forma de salida
// ---------------------------------------------------------------------------

export interface AtributoFicha {
    attr_key: string;
    nombre: string;
    peso: number;
    puntaje: number | null;
    banda: Banda | null;
}

export interface FichaJugador {
    nivel: NivelFicha;
    /** Vista viva (incluye borrador solo si el staff lo pide) o evaluación firmada. */
    modo: 'firmada' | 'borrador' | 'calculada' | 'sin_evaluacion';
    deportista: {
        nombre: string;
        edad: number | null;
        foto_url: string | null;
        numero: number | null;
        categoria: string | null;
        deporte: string | null;
        posicion: { key: string; sigla: string; nombre: string; zona_texto: string | null } | null;
        lado_habil: string | null;
        /** Última medición vigente en el periodo (performance_entries). Lo que no hay no se muestra. */
        medidas: { estatura_cm: number | null; peso_kg: number | null; envergadura_cm: number | null };
    };
    periodo: {
        id: string; nombre: string; tipo: string; inicio: string; fin: string; estado: string; califica: boolean;
    } | null;
    /** Periodos del equipo para el selector (todos, ordenados por inicio). */
    periodos: { id: string; nombre: string; tipo: string; inicio: string; fin: string; califica: boolean }[];
    atributos: AtributoFicha[];
    /** null si la familia no puede ver la media (menor de 10, o el club la apagó) o la evaluación está incompleta. */
    media: { valor: number; banda: Banda } | null;
    media_oculta: boolean;
    serie: PuntoSerie[];
    avance: Avance | null;
    asistencia: Asistencia;
    /** Las 4 de su deporte y posición, de la temporada del periodo. null = «Sin datos todavía». */
    estadisticas: Estadistica[];
    temporada: number;
    pruebas: PruebaFisica[];
    historial_manual: { anio: number; club: string; categoria: string | null; rol: string | null; partidos: number | null }[];
    textos: { fortalezas: string | null; a_mejorar: string | null; objetivos: string | null } | null;
    /** Solo admin/coach. */
    observaciones_club: string | null;
    firmas: { nombre: string; cargo: string; firmado_en: string }[];
    firmada_en: string | null;
}

export interface OpcionesFicha {
    schoolId: string;
    subjectType: SubjectType;
    subjectId: string;
    nivel: NivelFicha;
    /** Decidido por la ficha_jugador_familia_ve_media con la sesión del usuario. Staff: siempre true. */
    verMedia: boolean;
    periodoId?: string | null;
    /** AAAA-MM-DD, para pruebas. */
    hoy?: string;
}

type Fila = Record<string, any>;

/** Evaluación con sus puntajes y media ya resueltos (lo que usa el armador). */
interface EvaluacionCompleta extends EvaluacionLeve {
    periodo_id: string | null;
    periodo_inicio: string;
    fortalezas: string | null;
    a_mejorar: string | null;
    objetivos: string | null;
    firmada_en: string | null;
    media: number | null;
}
const num = (v: any): number | null => (v === null || v === undefined ? null : Number(v));

async function leer(q: PromiseLike<{ data: any; error: any }>, que: string): Promise<Fila[]> {
    const { data, error } = await q;
    if (error) throw new Error(`ficha-jugador: ${que}: ${error.message ?? error}`);
    return (data ?? []) as Fila[];
}

const SUJETO_TABLA: Record<SubjectType, string> = { child: 'children', profile: 'profiles', unregistered: 'unregistered_athletes' };
const ASIST_COL: Record<SubjectType, string> = { child: 'child_id', profile: 'user_id', unregistered: 'unregistered_athlete_id' };

function aPuntajes(filas: Fila[]): Puntaje[] {
    return filas
        .map((f) => ({ attr_key: String(f.attr_key), nombre: String(f.nombre), peso: Number(f.peso), orden: Number(f.orden ?? 0), puntaje: num(f.puntaje) }))
        .sort((a, b) => a.orden - b.orden);
}

/**
 * Arma la ficha de UN deportista para UN periodo (o el más reciente con datos).
 * Devuelve null si el deportista no existe en la escuela.
 */
export async function armarFicha(db: SupabaseClient, o: OpcionesFicha): Promise<FichaJugador | null> {
    const esStaff = o.nivel !== 'familia';
    const hoy = o.hoy ?? new Date().toISOString().slice(0, 10);

    // 1. Deportista (columnas explícitas; nunca documento, salud ni contacto).
    const colsSujeto = o.subjectType === 'profile' ? 'id, full_name, avatar_url, date_of_birth, gender' : 'id, full_name, avatar_url, date_of_birth, gender, school_id';
    const suj = (await leer((db as any).from(SUJETO_TABLA[o.subjectType]).select(colsSujeto).eq('id', o.subjectId), 'sujeto'))[0];
    if (!suj) return null;
    if (o.subjectType !== 'profile' && suj.school_id !== o.schoolId) return null;

    // 2. Perfil deportivo + inscripción activa (equipo, número) en paralelo.
    const colInscr = o.subjectType === 'child' ? 'child_id' : o.subjectType === 'unregistered' ? 'unregistered_athlete_id' : 'user_id';
    const [perfiles, inscr] = await Promise.all([
        leer((db as any).from('ficha_jugador_perfiles')
            .select('sport_key, position_key, lado_habil, visible_familia')
            .eq('school_id', o.schoolId).eq('subject_type', o.subjectType).eq('subject_id', o.subjectId), 'perfil'),
        leer((db as any).from('enrollments')
            .select('team_id, jersey_number, status, created_at')
            .eq('school_id', o.schoolId).eq(colInscr, o.subjectId), 'inscripcion'),
    ]);
    const perfil = perfiles[0] ?? null;
    if (!esStaff && perfil && perfil.visible_familia === false) return null;
    const activa = inscr
        .filter((e) => e.team_id && (e.status === null || e.status === 'active' || e.status === 'paused'))
        .sort((a, b) => (String(a.created_at) < String(b.created_at) ? 1 : -1))[0] ?? null;
    const teamId: string | null = activa?.team_id ?? (o.subjectType === 'child' ? suj.team_id ?? null : null);

    // 3. Equipo, posición y periodos.
    const [equipos, posiciones, periodosDb] = await Promise.all([
        teamId ? leer((db as any).from('teams').select('id, name, sport').eq('id', teamId), 'equipo') : Promise.resolve([]),
        perfil?.sport_key && perfil?.position_key
            ? leer((db as any).from('ficha_jugador_posiciones')
                .select('school_id, position_key, sigla, nombre, zona_texto, lineup_code')
                .eq('sport_key', perfil.sport_key).eq('position_key', perfil.position_key).eq('activo', true), 'posicion')
            : Promise.resolve([]),
        teamId
            ? leer((db as any).from('ficha_jugador_periodos')
                .select('id, nombre, tipo, inicio, fin, califica, estado')
                .eq('school_id', o.schoolId).eq('team_id', teamId).order('inicio', { ascending: true }), 'periodos')
            : Promise.resolve([]),
    ]);
    const equipo = equipos[0] ?? null;
    const posFila = posiciones.find((p) => p.school_id === o.schoolId) ?? posiciones.find((p) => p.school_id === null) ?? null;

    // 4. Evaluaciones del deportista (todas las no anuladas; la familia solo firmadas) y sus hijas.
    const evalsDb = (await leer((db as any).from('ficha_jugador_evaluaciones')
        .select('id, periodo_id, periodo_tipo, periodo_inicio, periodo_fin, status, fortalezas, a_mejorar, objetivos, firmada_en')
        .eq('school_id', o.schoolId).eq('subject_type', o.subjectType).eq('subject_id', o.subjectId)
        .in('status', esStaff ? ['borrador', 'firmada'] : ['firmada']), 'evaluaciones'));
    const ids = evalsDb.map((e) => e.id);
    const [puntajesDb, mediasDb, firmasDb] = ids.length
        ? await Promise.all([
            leer((db as any).from('ficha_jugador_evaluacion_puntajes').select('evaluacion_id, attr_key, nombre, peso, orden, puntaje').in('evaluacion_id', ids), 'puntajes'),
            leer((db as any).from('ficha_jugador_evaluacion_medias').select('evaluacion_id, media, completa').in('evaluacion_id', ids), 'medias'),
            leer((db as any).from('ficha_jugador_evaluacion_firmas').select('evaluacion_id, nombre_impreso, cargo, firmado_en').in('evaluacion_id', ids), 'firmas'),
        ])
        : [[], [], []];
    const evals: EvaluacionCompleta[] = evalsDb.map((e) => {
        const puntajes = aPuntajes(puntajesDb.filter((p) => p.evaluacion_id === e.id));
        const m = mediasDb.find((x) => x.evaluacion_id === e.id);
        // La media congelada manda; en borrador se calcula con la misma fórmula.
        const mediaCalc = e.status === 'firmada' && m ? { media: num(m.media), completa: !!m.completa } : mediaPonderada(puntajes);
        return { ...e, puntajes, media: mediaCalc.media, status: e.status as 'borrador' | 'firmada' } as EvaluacionCompleta;
    });

    // 5. Periodo elegido: el pedido; si no, el más reciente CON evaluación; si no, el que contiene hoy.
    const periodos = periodosDb as Fila[];
    let periodo: Fila | null = o.periodoId ? periodos.find((p) => p.id === o.periodoId) ?? null : null;
    if (o.periodoId && !periodo) return null;
    if (!periodo) {
        const conEval = periodos.filter((p) => evals.some((e) => e.periodo_id === p.id));
        periodo = conEval.length ? conEval[conEval.length - 1]
            : periodos.find((p) => p.inicio <= hoy && hoy <= p.fin) ?? periodos[periodos.length - 1] ?? null;
    }

    // 6. Qué puntajes se muestran: la evaluación del periodo; o el roll-up si es semestre/año/sin evaluación directa.
    const delPeriodo = periodo ? evals.filter((e) => e.periodo_id === periodo!.id) : [];
    const directa = delPeriodo.sort((a, b) => (a.status === 'firmada' ? -1 : 1) - (b.status === 'firmada' ? -1 : 1))[0] ?? null;
    let modo: FichaJugador['modo'] = 'sin_evaluacion';
    let puntajes: Puntaje[] = [];
    let mediaPeriodo: number | null = null;
    let evalMostrada: Fila | null = null;
    const esAgregado = periodo && (periodo.tipo === 'semestre' || periodo.tipo === 'anual');
    if (directa && !esAgregado) {
        puntajes = directa.puntajes; mediaPeriodo = directa.media; evalMostrada = directa;
        modo = directa.status === 'firmada' ? 'firmada' : 'borrador';
    } else if (periodo) {
        const enRango = evals.filter((e) => e.periodo_fin >= periodo!.inicio && e.periodo_fin <= periodo!.fin);
        const r = rollup(enRango);
        if (r) { puntajes = r; mediaPeriodo = mediaPonderada(r).media; modo = 'calculada'; }
        else if (directa) { puntajes = directa.puntajes; mediaPeriodo = directa.media; evalMostrada = directa; modo = directa.status === 'firmada' ? 'firmada' : 'borrador'; }
    }

    // 7. Serie de la media y avance (periodos del MISMO tipo que califican).
    const mismoTipo = periodo ? periodos.filter((p) => p.tipo === periodo!.tipo && p.califica) : [];
    const serie: PuntoSerie[] = mismoTipo.map((p) => {
        const e = evals.filter((x) => x.periodo_id === p.id).sort((a, b) => (a.status === 'firmada' ? -1 : 1) - (b.status === 'firmada' ? -1 : 1))[0];
        return { periodo_id: p.id, nombre: p.nombre, tipo: p.tipo, inicio: p.inicio, fin: p.fin, media: e ? e.media : null, borrador: !!e && e.status === 'borrador' };
    });
    const conDatos = mismoTipo
        .map((p) => ({ p, e: evals.find((x) => x.periodo_id === p.id && x.puntajes.some((q) => q.puntaje !== null)) }))
        .filter((x) => x.e && x.p.id !== periodo?.id) as { p: Fila; e: any }[];
    const previos = conDatos.filter((x) => x.p.inicio < (periodo?.inicio ?? '9999'));
    const ref = (x: { p: Fila; e: any } | undefined) => (x ? { id: x.p.id as string, nombre: x.p.nombre as string, puntajes: x.e.puntajes as Puntaje[], media: x.e.media as number | null } : null);
    const avance = puntajes.length ? calcularAvance(puntajes, ref(previos[previos.length - 1]), ref(previos[0]), mediaPeriodo) : null;

    // 8. Visibilidad de la media: la familia solo si la base lo permite.
    const verMedia = esStaff || o.verMedia;
    const mediaOculta = !verMedia && mediaPeriodo !== null;

    // 9. Asistencia: una sola lectura de la temporada; el periodo (mismo rango que «Día por día»)
    //    y la temporada se calculan en memoria sobre las mismas filas.
    const desde = periodo?.inicio ?? `${hoy.slice(0, 4)}-01-01`;
    const hasta = periodo?.fin ?? `${hoy.slice(0, 4)}-12-31`;
    const temporada = Number(hasta.slice(0, 4));
    const tIni = `${temporada}-01-01`, tFin = `${temporada}-12-31`;
    const asistFilas = await leer((db as any).from('attendance_records')
        .select('status, excuse_reason, attendance_date')
        .eq('school_id', o.schoolId).eq(ASIST_COL[o.subjectType], o.subjectId)
        .gte('attendance_date', desde < tIni ? desde : tIni).lte('attendance_date', hasta > tFin ? hasta : tFin), 'asistencia');
    const aAsist = (f: Fila) => ({ status: String(f.status), excuse_reason: f.excuse_reason ?? null });
    const asistencia = calcularAsistencia(asistFilas.filter((f) => f.attendance_date >= desde && f.attendance_date <= hasta).map(aAsist));
    const asistenciaTemporada = calcularAsistencia(asistFilas.filter((f) => f.attendance_date >= tIni && f.attendance_date <= tFin).map(aAsist));

    // 9b. Estadísticas de temporada (las 4 de su deporte y posición) y pruebas físicas.
    const sportKey: string | null = perfil?.sport_key ?? equipo?.sport ?? null;
    const defsDb = await leer((db as any).from('ficha_jugador_estadisticas_def')
        .select('sport_key, position_key, stat_key, nombre, fuente, orden').in('sport_key', [sportKey ?? 'generico', 'generico']), 'estadisticas_def');
    const defs = elegirDefiniciones(defsDb as any, sportKey, perfil?.position_key ?? null);
    const usaFutbol = defs.some((d) => d.fuente.startsWith('futbol_')) && !!teamId;
    const futbol = usaFutbol
        ? (await calcularStatsTemporada(db, { schoolId: o.schoolId, teamId: teamId!, from: tIni, to: tFin }))
            .stats.find((x) => x.subject_type === o.subjectType && x.subject_id === o.subjectId) ?? null
        : null;
    const evaluacionesFirmadas = evals.filter((e) => e.status === 'firmada').length;
    const primeraInscripcion = inscr.map((e) => String(e.created_at ?? '')).filter(Boolean).sort()[0];
    const antiguedadMeses = primeraInscripcion
        ? Math.max(0, (Number(hoy.slice(0, 4)) - Number(primeraInscripcion.slice(0, 4))) * 12 + Number(hoy.slice(5, 7)) - Number(primeraInscripcion.slice(5, 7)))
        : null;
    const estadisticas = valoresEstadisticas(defs, { futbol, lineupCode: posFila?.lineup_code ?? null, asistenciaTemporada, evaluacionesFirmadas, antiguedadMeses });

    const clavesFisicas = [...CLAVES_PRUEBA, ...CLAVES_MEDIDA];
    const entradas = (await leer((db as any).from('performance_entries')
        .select('metric_key, value, recorded_at, context_type')
        .eq('school_id', o.schoolId).eq('subject_type', o.subjectType).eq('subject_id', o.subjectId)
        .in('metric_key', clavesFisicas), 'pruebas'))
        .filter((e) => e.value !== null && e.value !== undefined)
        .map((e) => ({ metric_key: String(e.metric_key), valor: Number(e.value), fecha: String(e.recorded_at).slice(0, 10), contexto: String(e.context_type ?? '') }));
    const vigentes = ultimoPorClave(entradas, hasta);
    const clavesConPrueba = CLAVES_PRUEBA.filter((k) => vigentes.has(k) && vigentes.get(k)!.contexto !== 'ficha');
    const [defsMetricas, baremosDb] = clavesConPrueba.length
        ? await Promise.all([
            leer((db as any).from('sport_metric_definitions').select('metric_key, display_name, unit').in('metric_key', clavesConPrueba), 'metricas'),
            leer((db as any).from('ficha_jugador_baremos')
                .select('school_id, metric_key, sexo, edad_min, edad_max, corte_medio, corte_bueno, corte_excelente').in('metric_key', clavesConPrueba), 'baremos'),
        ])
        : [[], []];
    const baremos: Baremo[] = baremosDb.map((b) => ({
        school_id: b.school_id ?? null, metric_key: String(b.metric_key), sexo: b.sexo, edad_min: Number(b.edad_min), edad_max: Number(b.edad_max),
        corte_medio: Number(b.corte_medio), corte_bueno: Number(b.corte_bueno), corte_excelente: Number(b.corte_excelente),
    }));
    const pruebas: PruebaFisica[] = clavesConPrueba.map((k) => {
        const v = vigentes.get(k)!;
        const d = defsMetricas.find((x) => x.metric_key === k);
        return {
            metric_key: k, nombre: String(d?.display_name ?? k), unidad: d?.unit ?? null, valor: v.valor, fecha: v.fecha,
            // Edad cumplida a la FECHA de la prueba, no a hoy.
            nivel: nivelPrueba(o.schoolId, k, v.valor, edadEn(suj.date_of_birth ?? null, v.fecha), suj.gender ?? null, baremos),
        };
    });
    const medida = (k: string) => vigentes.get(k)?.valor ?? null;

    // 10. Historial declarado por el club, observaciones del club, firmas.
    const [historial, extra] = await Promise.all([
        leer((db as any).from('ficha_jugador_historial_manual')
            .select('anio, club_nombre, categoria, rol, partidos')
            .eq('school_id', o.schoolId).eq('subject_type', o.subjectType).eq('subject_id', o.subjectId)
            .order('anio', { ascending: false }), 'historial'),
        esStaff && periodo
            ? leer((db as any).from('ficha_jugador_periodo_extra').select('observaciones_club')
                .eq('periodo_id', periodo.id).eq('subject_type', o.subjectType).eq('subject_id', o.subjectId), 'extra')
            : Promise.resolve([]),
    ]);

    const atributos: AtributoFicha[] = puntajes.map((p) => ({
        attr_key: p.attr_key, nombre: p.nombre, peso: p.peso, puntaje: p.puntaje,
        banda: p.puntaje === null ? null : bandaDe(p.puntaje),
    }));
    const firmas = evalMostrada
        ? firmasDb.filter((f) => f.evaluacion_id === evalMostrada!.id)
            .map((f) => ({ nombre: String(f.nombre_impreso), cargo: String(f.cargo), firmado_en: String(f.firmado_en) }))
            .sort((a, b) => (a.firmado_en < b.firmado_en ? -1 : 1))
        : [];

    return {
        nivel: o.nivel,
        modo,
        deportista: {
            nombre: String(suj.full_name ?? ''),
            edad: edadEn(suj.date_of_birth ?? null, hoy),
            foto_url: suj.avatar_url ?? null,
            numero: num(activa?.jersey_number),
            categoria: equipo?.name ?? null,
            deporte: perfil?.sport_key ?? equipo?.sport ?? null,
            posicion: posFila ? { key: String(posFila.position_key), sigla: String(posFila.sigla), nombre: String(posFila.nombre), zona_texto: posFila.zona_texto ?? null } : null,
            lado_habil: perfil?.lado_habil ?? null,
            medidas: { estatura_cm: medida('estatura_cm'), peso_kg: medida('peso_kg'), envergadura_cm: medida('envergadura_cm') },
        },
        periodo: periodo ? {
            id: periodo.id, nombre: periodo.nombre, tipo: periodo.tipo, inicio: periodo.inicio, fin: periodo.fin,
            estado: periodo.estado, califica: !!periodo.califica,
        } : null,
        periodos: periodos.map((p) => ({ id: p.id, nombre: p.nombre, tipo: p.tipo, inicio: p.inicio, fin: p.fin, califica: !!p.califica })),
        atributos,
        media: verMedia && mediaPeriodo !== null ? { valor: mediaPeriodo, banda: bandaDe(mediaPeriodo) } : null,
        media_oculta: mediaOculta,
        // Sin permiso para la media, la línea de medias y sus deltas tampoco salen.
        serie: verMedia ? serie : serie.map((s) => ({ ...s, media: null })),
        avance: avance && !verMedia ? { ...avance, media_vs_anterior: null, media_vs_inicio: null } : avance,
        asistencia,
        estadisticas,
        temporada,
        pruebas,
        historial_manual: historial.map((h) => ({
            anio: Number(h.anio), club: String(h.club_nombre), categoria: h.categoria ?? null, rol: h.rol ?? null, partidos: num(h.partidos),
        })),
        textos: evalMostrada
            ? { fortalezas: evalMostrada.fortalezas ?? null, a_mejorar: evalMostrada.a_mejorar ?? null, objetivos: evalMostrada.objetivos ?? null }
            : null,
        observaciones_club: esStaff ? extra[0]?.observaciones_club ?? null : null,
        firmas,
        firmada_en: evalMostrada?.status === 'firmada' ? evalMostrada.firmada_en ?? null : null,
    };
}
