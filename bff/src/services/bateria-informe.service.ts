/**
 * Batería de pruebas técnicas y físicas — armador de datos del INFORME (spec
 * docs/specs/bateria-de-pruebas.md §7.3, §8.1, §8.2 y §8.3).
 *
 * Lo comparten los dos PDFs (individual y resumen de la jornada) y, más adelante,
 * la ficha técnica global (§8.3). NO autoriza: quien lo llama ya decidió con
 * `bateria_puede_ver` / la RLS del usuario que puede ver ESE resultado o ESA
 * jornada, y solo entonces le pasa el cliente service_role.
 *
 * LISTA BLANCA (§8.1): cada lectura pide columnas explícitas (`COLUMNAS`) y cada
 * salida se arma campo por campo, nunca con spread de una fila. Nunca salen
 * documento, teléfono, salud, pagos ni contacto del acudiente; tampoco las
 * observaciones POR PRUEBA (en cancha se anotan cosas como «lesión»), solo la
 * observación general del cierre. bateria-informe.test (en las rutas) lo vigila.
 *
 * Nada de N+1: una lectura por tabla, con `.in()` en tandas.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type SubjectType = 'child' | 'profile' | 'unregistered' | 'aspirante';
export type Calificacion = 'alto' | 'medio' | 'bajo';
export type NivelBateria = Calificacion | 'sin_baremo' | 'falta_datos';
export type Tendencia = 'sube' | 'baja' | 'igual';

/** Una prueba en el informe. `valor`: fracción 0–1 en técnicas; número en físicas y medidas. */
export interface LineaPrueba {
    clave: string;
    nombre: string;
    unidad: string;
    valor: number | null;
    nivel: NivelBateria | null;
    /** Valor de la misma prueba en la jornada anterior CERRADA (null si no hay). */
    anterior: number | null;
    tendencia: Tendencia | null;
}

export interface LineaFisica extends LineaPrueba {
    /** Nivel solo orientativo (flexiones, R3). */
    orientativo: boolean;
}

export interface LineaMedida extends LineaPrueba {
    /** 'medida' (estatura, alcance) o 'diferencia' (saltos: valor = cm saltados). */
    calculo: string;
    /** Alcance: alcance sobre la estatura. Saltos: la marca que tocó. */
    derivado: number | null;
}

export interface InformeBateria {
    resultado_id: string;
    estado: 'borrador' | 'cerrado';
    borrador: boolean;
    bateria: { nombre: string };
    jornada: { nombre: string; tipo: string; temporada: number | null; fecha_prueba: string };
    deportista: { nombre: string; categoria: string | null; posicion: string | null; edad: number | null };
    tecnico: { pct: number | null; calificacion: Calificacion | null };
    fisico: { pct: number | null; calificacion: Calificacion | null };
    tecnicas: LineaPrueba[];
    fisicas: LineaFisica[];
    medidas: LineaMedida[];
    fortalezas: string[];
    a_mejorar: string[];
    observacion_general: string | null;
    cierre: { por: string | null; en: string } | null;
    /** Jornada contra la que se calcularon las flechas. */
    anterior: { jornada: string; fecha_prueba: string } | null;
    /**
     * Asistencia a ESTA jornada (`bateria_asistencias`, la marca el personal). null = nadie la marcó.
     * La tabla no la lee la familia por RLS: llega solo dentro del informe ya cerrado.
     */
    asistencia?: { asistio: boolean } | null;
    /**
     * Asistencia sesión por sesión (`bateria_sesiones` + `bateria_asistencias_dia`, migración 20261229122337).
     * Una fila por sesión proyectada de la jornada; sin marca = no asistió. Vacío si la jornada no tiene sesiones.
     */
    asistencia_dias?: { fecha: string; asistio: boolean }[];
}

/**
 * Las sesiones de la jornada con la marca de este deportista. Si fue admitido desde una convocatoria
 * también cuentan las marcas hechas a nombre del aspirante que era. Nunca tumba el informe.
 */
async function asistenciaPorDia(db: Db, r: { jornada_id: string; subject_type: string; subject_id: string }): Promise<{ fecha: string; asistio: boolean }[]> {
    try {
        const { data: ses } = await db.from('bateria_sesiones').select('fecha').eq('jornada_id', r.jornada_id).limit(100);
        const fechas = [...new Set(((ses ?? []) as any[]).map((s) => String(s.fecha).slice(0, 10)))].sort();
        if (!fechas.length) return [];
        const sujetos = [{ st: r.subject_type, sid: r.subject_id }];
        if (r.subject_type !== 'aspirante') {
            const { data: asp } = await db.from('bateria_aspirantes').select('id')
                .eq('jornada_id', r.jornada_id).eq('convertido_a->>subject_id', r.subject_id).limit(1);
            const aspId = ((asp ?? []) as any[])[0]?.id;
            if (aspId) sujetos.push({ st: 'aspirante', sid: String(aspId) });
        }
        const { data: marcas } = await db.from('bateria_asistencias_dia').select('fecha, subject_type, subject_id, asistio, no_aplica')
            .eq('jornada_id', r.jornada_id).in('subject_id', sujetos.map((s) => s.sid)).limit(400);
        const fue = new Set<string>();
        const noAplica = new Set<string>();
        let propias = 0;
        for (const m of (marcas ?? []) as any[]) {
            if (!sujetos.some((s) => s.st === m.subject_type && s.sid === m.subject_id)) continue;
            propias += 1;
            const f = String(m.fecha).slice(0, 10);
            if (m.asistio === true) fue.add(f);
            else if (m.no_aplica === true) noAplica.add(f);
        }
        // Sin ninguna marca a su nombre no estaba en la planilla: no se le inventan faltas.
        if (propias === 0) return [];
        // «No aplicaba» (la sesión no era para su grupo) no cuenta ni como asistencia ni como falta.
        return fechas.filter((f) => fue.has(f) || !noAplica.has(f)).map((fecha) => ({ fecha, asistio: fue.has(fecha) }));
    } catch {
        return [];
    }
}

/**
 * ¿Asistió a la jornada? Se busca por el sujeto del resultado y, si fue admitido desde una
 * convocatoria, por el aspirante que era ese día (la asistencia se marcó a nombre del aspirante).
 * Nunca tumba el informe: ante cualquier error devuelve null.
 */
async function asistenciaDe(db: Db, r: { jornada_id: string; subject_type: string; subject_id: string }): Promise<{ asistio: boolean } | null> {
    try {
        const leer = async (st: string, sid: string) => {
            const { data } = await db.from('bateria_asistencias').select('asistio')
                .eq('jornada_id', r.jornada_id).eq('subject_type', st).eq('subject_id', sid).maybeSingle();
            return data ? { asistio: (data as any).asistio === true } : null;
        };
        const propia = await leer(r.subject_type, r.subject_id);
        if (propia || r.subject_type === 'aspirante') return propia;
        const { data: asp } = await db.from('bateria_aspirantes').select('id')
            .eq('jornada_id', r.jornada_id).eq('convertido_a->>subject_id', r.subject_id).limit(1);
        const aspId = ((asp ?? []) as any[])[0]?.id;
        return aspId ? await leer('aspirante', String(aspId)) : null;
    } catch {
        return null;
    }
}

export interface FilaResumen {
    resultado_id: string;
    nombre: string;
    posicion: string | null;
    categoria: string | null;
    edad: number | null;
    estado: 'borrador' | 'cerrado';
    /** prueba_clave → % (fracción) y su calificación. */
    tecnicas: Record<string, { pct: number | null; nivel: NivelBateria | null }>;
    tecnico: { pct: number | null; calificacion: Calificacion | null };
    fisico: { pct: number | null; calificacion: Calificacion | null };
    /** prueba_clave → cm saltados. */
    saltos: Record<string, number | null>;
}

export interface ResumenJornada {
    bateria: { nombre: string };
    jornada: { nombre: string; tipo: string; temporada: number | null; fecha_inicio: string; fecha_fin: string | null };
    columnas: { tecnicas: { clave: string; nombre: string }[]; saltos: { clave: string; nombre: string }[] };
    filas: FilaResumen[];
    pagina: number;
    paginas: number;
    total: number;
    /** Posición (1-based) del primer y último deportista de esta página. */
    desde: number;
    hasta: number;
}

/** Tope de deportistas por PDF de resumen (§8.2). */
export const TOPE_RESUMEN = 60;
const TANDA = 100;

/** Pruebas cuyo nivel es solo orientativo (R3: la referencia de flexiones marca ritmo). */
const ORIENTATIVAS = new Set(['flexiones']);

/** LISTA BLANCA de columnas por tabla. Ninguna lectura de este archivo pide otra cosa. */
export const COLUMNAS = {
    resultado:
        'id, jornada_id, school_id, subject_type, subject_id, posicion_key, edad, categoria, fecha_prueba, '
        + 'pct_tecnico, calif_tecnico, pct_fisico, calif_fisico, resumen, observacion_general, estado, cerrado_por, cerrado_en',
    resultadoResumen:
        'id, subject_type, subject_id, posicion_key, edad, categoria, pct_tecnico, calif_tecnico, pct_fisico, calif_fisico, estado',
    resultadoAnterior: 'id, jornada_id, fecha_prueba',
    jornada: 'id, school_id, bateria_id, nombre, tipo, temporada, fecha_inicio, fecha_fin',
    jornadaId: 'id, nombre',
    definicion: 'id, nombre, sport_key, visible_familia',
    pruebas: 'clave, nombre, grupo, calculo, unidad, aplica_a, orden, activo',
    mediciones: 'resultado_id, prueba_clave, valor, derivado, nivel',
    posiciones: 'school_id, position_key, nombre',
    nombrePerfil: 'id, full_name',
} as const;

/** Tabla y columna del NOMBRE según el tipo de sujeto. Solo el nombre: nada más de esas tablas. */
const NOMBRE_POR_TIPO: Record<SubjectType, { tabla: string; columna: string }> = {
    child: { tabla: 'children', columna: 'full_name' },
    profile: { tabla: 'profiles', columna: 'full_name' },
    unregistered: { tabla: 'unregistered_athletes', columna: 'full_name' },
    aspirante: { tabla: 'bateria_aspirantes', columna: 'nombre' },
};

type Db = SupabaseClient | any;

function num(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

function calif(v: unknown): Calificacion | null {
    return v === 'alto' || v === 'medio' || v === 'bajo' ? v : null;
}

function nivel(v: unknown): NivelBateria | null {
    return v === 'alto' || v === 'medio' || v === 'bajo' || v === 'sin_baremo' || v === 'falta_datos' ? v : null;
}

function textos(v: unknown): string[] {
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 20) : [];
}

function tendencia(actual: number | null, anterior: number | null): Tendencia | null {
    if (actual === null || anterior === null) return null;
    const d = Math.round((actual - anterior) * 1000) / 1000;
    return d > 0 ? 'sube' : d < 0 ? 'baja' : 'igual';
}

export function enTandas<T>(items: T[], tam = TANDA): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += tam) out.push(items.slice(i, i + tam));
    return out;
}

const claveSujeto = (st: string, sid: string) => `${st}:${sid}`;

/** Nombres de los sujetos: UNA lectura por tipo (en tandas), solo la columna del nombre. */
export async function nombresDeSujetos(db: Db, sujetos: { subject_type: string; subject_id: string }[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const porTipo = new Map<SubjectType, Set<string>>();
    for (const s of sujetos) {
        if (!(s.subject_type in NOMBRE_POR_TIPO)) continue;
        const t = s.subject_type as SubjectType;
        if (!porTipo.has(t)) porTipo.set(t, new Set());
        porTipo.get(t)!.add(s.subject_id);
    }
    for (const [tipo, ids] of porTipo) {
        const { tabla, columna } = NOMBRE_POR_TIPO[tipo];
        for (const tanda of enTandas([...ids])) {
            const { data, error } = await db.from(tabla).select(`id, ${columna}`).in('id', tanda);
            if (error) throw error;
            for (const fila of (data ?? []) as any[]) {
                const nombre = typeof fila[columna] === 'string' ? fila[columna].trim() : '';
                if (nombre) out.set(claveSujeto(tipo, fila.id), nombre);
            }
        }
    }
    return out;
}

/** Nombre que se muestra de cada posición: el del club si lo tiene, si no el de la plantilla. */
async function nombresDePosiciones(db: Db, schoolId: string, sportKey: string, claves: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const unicas = [...new Set(claves.filter(Boolean))];
    if (unicas.length === 0) return out;
    const { data, error } = await db.from('ficha_jugador_posiciones')
        .select(COLUMNAS.posiciones).eq('sport_key', sportKey).in('position_key', unicas);
    if (error) throw error;
    const filas = ((data ?? []) as any[]).filter((p) => p.school_id === null || p.school_id === schoolId);
    // Primero la plantilla, después el club: el del club pisa.
    for (const p of filas.filter((f) => f.school_id === null)) out.set(p.position_key, String(p.nombre));
    for (const p of filas.filter((f) => f.school_id === schoolId)) out.set(p.position_key, String(p.nombre));
    return out;
}

interface PruebaDef {
    clave: string; nombre: string; grupo: string; calculo: string; unidad: string; aplica_a: string[] | null; orden: number;
}

async function leerPruebas(db: Db, bateriaId: string): Promise<PruebaDef[]> {
    const { data, error } = await db.from('bateria_pruebas').select(COLUMNAS.pruebas).eq('bateria_id', bateriaId);
    if (error) throw error;
    return ((data ?? []) as any[])
        .filter((p) => p.activo !== false)
        .map((p) => ({
            clave: String(p.clave), nombre: String(p.nombre), grupo: String(p.grupo), calculo: String(p.calculo),
            unidad: String(p.unidad ?? ''), aplica_a: Array.isArray(p.aplica_a) ? p.aplica_a : null, orden: Number(p.orden ?? 0),
        }))
        .sort((a, b) => a.orden - b.orden || a.clave.localeCompare(b.clave));
}

interface MedicionLeida { valor: number | null; derivado: number | null; nivel: NivelBateria | null }

async function leerMediciones(db: Db, resultadoIds: string[]): Promise<Map<string, Map<string, MedicionLeida>>> {
    const out = new Map<string, Map<string, MedicionLeida>>();
    for (const tanda of enTandas(resultadoIds)) {
        const { data, error } = await db.from('bateria_mediciones').select(COLUMNAS.mediciones).in('resultado_id', tanda);
        if (error) throw error;
        for (const m of (data ?? []) as any[]) {
            if (!out.has(m.resultado_id)) out.set(m.resultado_id, new Map());
            out.get(m.resultado_id)!.set(String(m.prueba_clave), { valor: num(m.valor), derivado: num(m.derivado), nivel: nivel(m.nivel) });
        }
    }
    return out;
}

const aplica = (p: PruebaDef, posicion: string | null) => !p.aplica_a || (posicion !== null && p.aplica_a.includes(posicion));

/**
 * Informe individual de UN resultado (§7.3 / §8.1). Devuelve null si no existe, si
 * está anulado o —con `soloVisibleFamilia`— si no está cerrado o la batería no es
 * visible para la familia (el llamador responde 404 en todos esos casos).
 */
export async function armarInformeResultado(
    db: Db,
    resultadoId: string,
    opts: { soloVisibleFamilia?: boolean } = {},
): Promise<InformeBateria | null> {
    const { data: r, error: errR } = await db.from('bateria_resultados').select(COLUMNAS.resultado).eq('id', resultadoId).maybeSingle();
    if (errR) throw errR;
    if (!r || (r.estado !== 'borrador' && r.estado !== 'cerrado')) return null;
    if (opts.soloVisibleFamilia && r.estado !== 'cerrado') return null;

    const { data: j, error: errJ } = await db.from('bateria_jornadas').select(COLUMNAS.jornada).eq('id', r.jornada_id).maybeSingle();
    if (errJ) throw errJ;
    if (!j) return null;
    const { data: d, error: errD } = await db.from('bateria_definiciones').select(COLUMNAS.definicion).eq('id', j.bateria_id).maybeSingle();
    if (errD) throw errD;
    if (!d) return null;
    if (opts.soloVisibleFamilia && d.visible_familia !== true) return null;

    const pruebas = await leerPruebas(db, d.id);

    // Jornada anterior CERRADA del mismo sujeto y la misma batería (§4.6 «Progreso»).
    let anterior: { id: string; jornada: string; fecha_prueba: string } | null = null;
    const { data: otras, error: errO } = await db.from('bateria_jornadas').select(COLUMNAS.jornadaId)
        .eq('bateria_id', d.id).neq('id', j.id);
    if (errO) throw errO;
    const nombreJornada = new Map<string, string>(((otras ?? []) as any[]).map((x) => [x.id, String(x.nombre)]));
    if (nombreJornada.size > 0) {
        const candidatos: any[] = [];
        for (const tanda of enTandas([...nombreJornada.keys()])) {
            const { data: prev, error: errP } = await db.from('bateria_resultados').select(COLUMNAS.resultadoAnterior)
                .eq('subject_type', r.subject_type).eq('subject_id', r.subject_id).eq('estado', 'cerrado')
                .in('jornada_id', tanda).lt('fecha_prueba', r.fecha_prueba)
                .order('fecha_prueba', { ascending: false }).limit(1);
            if (errP) throw errP;
            candidatos.push(...((prev ?? []) as any[]));
        }
        candidatos.sort((a, b) => String(b.fecha_prueba).localeCompare(String(a.fecha_prueba)));
        if (candidatos[0]) {
            anterior = { id: candidatos[0].id, jornada: nombreJornada.get(candidatos[0].jornada_id) ?? '', fecha_prueba: String(candidatos[0].fecha_prueba) };
        }
    }

    const med = await leerMediciones(db, anterior ? [r.id, anterior.id] : [r.id]);
    const actuales = med.get(r.id) ?? new Map<string, MedicionLeida>();
    const previas = anterior ? (med.get(anterior.id) ?? new Map<string, MedicionLeida>()) : new Map<string, MedicionLeida>();

    const [nombres, posiciones, cerrador] = await Promise.all([
        nombresDeSujetos(db, [{ subject_type: r.subject_type, subject_id: r.subject_id }]),
        nombresDePosiciones(db, r.school_id, d.sport_key, r.posicion_key ? [r.posicion_key] : []),
        r.estado === 'cerrado' && r.cerrado_por
            ? db.from('profiles').select(COLUMNAS.nombrePerfil).eq('id', r.cerrado_por).maybeSingle()
            : Promise.resolve({ data: null, error: null }),
    ]);
    if ((cerrador as any).error) throw (cerrador as any).error;

    const sujetoDeJornada = { jornada_id: String(r.jornada_id), subject_type: String(r.subject_type), subject_id: String(r.subject_id) };
    const asistencia_dias = await asistenciaPorDia(db, sujetoDeJornada);
    const asistencia = await asistenciaDe(db, { jornada_id: String(r.jornada_id), subject_type: String(r.subject_type), subject_id: String(r.subject_id) });

    const posicion: string | null = r.posicion_key ?? null;
    const linea = (p: PruebaDef): LineaPrueba => {
        const m = actuales.get(p.clave);
        const valor = m?.valor ?? null;
        const ant = previas.get(p.clave)?.valor ?? null;
        return { clave: p.clave, nombre: p.nombre, unidad: p.unidad, valor, nivel: m?.nivel ?? null, anterior: ant, tendencia: tendencia(valor, ant) };
    };
    const visible = (p: PruebaDef) => actuales.get(p.clave)?.valor != null || aplica(p, posicion);

    const resumen = (r.resumen ?? {}) as Record<string, unknown>;
    return {
        resultado_id: String(r.id),
        estado: r.estado,
        borrador: r.estado !== 'cerrado',
        bateria: { nombre: String(d.nombre) },
        jornada: { nombre: String(j.nombre), tipo: String(j.tipo), temporada: num(j.temporada), fecha_prueba: String(r.fecha_prueba) },
        deportista: {
            nombre: nombres.get(claveSujeto(r.subject_type, r.subject_id)) ?? 'Deportista',
            categoria: r.categoria ?? null,
            posicion: posicion ? (posiciones.get(posicion) ?? null) : null,
            edad: num(r.edad),
        },
        tecnico: { pct: num(r.pct_tecnico), calificacion: calif(r.calif_tecnico) },
        fisico: { pct: num(r.pct_fisico), calificacion: calif(r.calif_fisico) },
        tecnicas: pruebas.filter((p) => p.grupo === 'tecnica' && visible(p)).map(linea),
        fisicas: pruebas.filter((p) => p.grupo === 'fisica' && visible(p))
            .map((p) => ({ ...linea(p), orientativo: ORIENTATIVAS.has(p.clave) })),
        medidas: pruebas.filter((p) => p.grupo === 'medida' && visible(p))
            .map((p) => ({ ...linea(p), calculo: p.calculo, derivado: actuales.get(p.clave)?.derivado ?? null })),
        fortalezas: textos(resumen.fortalezas),
        a_mejorar: textos(resumen.a_mejorar),
        observacion_general: typeof r.observacion_general === 'string' && r.observacion_general.trim() ? r.observacion_general.trim() : null,
        cierre: r.estado === 'cerrado' && r.cerrado_en
            ? { por: ((cerrador as any).data?.full_name as string | undefined)?.trim() || null, en: String(r.cerrado_en) }
            : null,
        anterior: anterior ? { jornada: anterior.jornada, fecha_prueba: anterior.fecha_prueba } : null,
        asistencia,
        asistencia_dias,
    };
}

/** Lo que la ruta ya leyó con el cliente DEL USUARIO (la RLS decidió qué resultados ve). */
export interface ResultadoVisible {
    id: string; subject_type: string; subject_id: string; posicion_key: string | null; edad: number | null;
    categoria: string | null; pct_tecnico: number | null; calif_tecnico: string | null;
    pct_fisico: number | null; calif_fisico: string | null; estado: string;
}

export interface JornadaVisible {
    id: string; school_id: string; bateria_id: string; nombre: string; tipo: string;
    temporada: number | null; fecha_inicio: string; fecha_fin: string | null;
}

/**
 * Resumen de una jornada (§7.2 / §8.2), ordenado por nombre, de a TOPE_RESUMEN por PDF.
 * Devuelve null si `pagina` se sale del rango (con al menos un resultado).
 */
export async function armarResumenJornada(
    db: Db,
    jornada: JornadaVisible,
    resultados: ResultadoVisible[],
    pagina: number,
): Promise<ResumenJornada | null> {
    const vivos = resultados.filter((r) => r.estado === 'borrador' || r.estado === 'cerrado');
    const total = vivos.length;
    const paginas = Math.max(1, Math.ceil(total / TOPE_RESUMEN));
    if (!Number.isInteger(pagina) || pagina < 1 || pagina > paginas) return null;

    const { data: d, error: errD } = await db.from('bateria_definiciones').select(COLUMNAS.definicion).eq('id', jornada.bateria_id).maybeSingle();
    if (errD) throw errD;
    const pruebas = d ? await leerPruebas(db, d.id) : [];
    const tecnicas = pruebas.filter((p) => p.grupo === 'tecnica');
    const saltos = pruebas.filter((p) => p.grupo === 'medida' && p.calculo === 'diferencia');

    // Nombres de TODOS (hace falta para ordenar antes de paginar): una lectura por tipo.
    const nombres = await nombresDeSujetos(db, vivos);
    const ordenados = vivos
        .map((r) => ({ r, nombre: nombres.get(claveSujeto(r.subject_type, r.subject_id)) ?? 'Deportista' }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
    const inicio = (pagina - 1) * TOPE_RESUMEN;
    const pag = ordenados.slice(inicio, inicio + TOPE_RESUMEN);

    const [med, posiciones] = await Promise.all([
        leerMediciones(db, pag.map((x) => x.r.id)),
        nombresDePosiciones(db, jornada.school_id, d?.sport_key ?? '', pag.map((x) => x.r.posicion_key ?? '')),
    ]);

    const filas: FilaResumen[] = pag.map(({ r, nombre }) => {
        const m = med.get(r.id) ?? new Map<string, MedicionLeida>();
        return {
            resultado_id: String(r.id),
            nombre,
            posicion: r.posicion_key ? (posiciones.get(r.posicion_key) ?? null) : null,
            categoria: r.categoria ?? null,
            edad: num(r.edad),
            estado: r.estado === 'cerrado' ? 'cerrado' : 'borrador',
            tecnicas: Object.fromEntries(tecnicas.map((p) => [p.clave, { pct: m.get(p.clave)?.valor ?? null, nivel: m.get(p.clave)?.nivel ?? null }])),
            tecnico: { pct: num(r.pct_tecnico), calificacion: calif(r.calif_tecnico) },
            fisico: { pct: num(r.pct_fisico), calificacion: calif(r.calif_fisico) },
            saltos: Object.fromEntries(saltos.map((p) => [p.clave, m.get(p.clave)?.valor ?? null])),
        };
    });

    return {
        bateria: { nombre: d ? String(d.nombre) : 'Batería de pruebas' },
        jornada: {
            nombre: String(jornada.nombre), tipo: String(jornada.tipo), temporada: num(jornada.temporada),
            fecha_inicio: String(jornada.fecha_inicio), fecha_fin: jornada.fecha_fin ?? null,
        },
        columnas: {
            tecnicas: tecnicas.map((p) => ({ clave: p.clave, nombre: p.nombre })),
            saltos: saltos.map((p) => ({ clave: p.clave, nombre: p.nombre })),
        },
        filas,
        pagina,
        paginas,
        total,
        desde: total === 0 ? 0 : inicio + 1,
        hasta: inicio + pag.length,
    };
}
