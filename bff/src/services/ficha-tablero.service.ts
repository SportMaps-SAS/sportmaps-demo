/**
 * Ficha del deportista — tablero del periodo para el entrenador (U4).
 *
 * Arma, en UNA lectura, lo que el editor necesita para calificar a todo un equipo en un periodo:
 * la lista de deportistas del equipo, la plantilla efectiva de cada uno (posición + atributos
 * comunes + contenido de la etapa), su evaluación en el periodo (borrador o firmada) y los
 * puntajes de la evaluación firmada anterior (para «copiar del periodo anterior»).
 *
 * Por qué vive en el BFF y no en el navegador: la plantilla efectiva la resuelve
 * `_ficha_jugador_plantilla_periodo`, que NO tiene EXECUTE para authenticated. Aquí se
 * replica su regla en una función pura (`plantillaEfectiva`) con pruebas.
 *
 * La ESCRITURA no pasa por aquí: el navegador llama a las RPC `ficha_jugador_guardar_evaluacion`
 * y `ficha_jugador_firmar` con la sesión del usuario (ahí vive el control de alcance).
 * Este servicio solo LEE, con service_role, DESPUÉS de que la ruta autorizó con la sesión.
 *
 * Nunca sale documento, salud, contacto ni fecha de nacimiento.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { mediaPonderada } from './ficha-jugador.service';

type Fila = Record<string, any>;
export type SubjectType = 'child' | 'profile' | 'unregistered';

// ---------------------------------------------------------------------------
// Lógica pura
// ---------------------------------------------------------------------------

export interface AtributoPlantilla {
    attr_key: string;
    nombre: string;
    descripcion: string | null;
    peso: number;
    orden: number;
    tipo: string;
    guia_por_nivel: Record<string, string> | null;
}

/**
 * Misma regla que `_ficha_jugador_plantilla` + `_ficha_jugador_plantilla_periodo`:
 *  · de (deporte, posición) y de 'comun' se usan las filas del club si el club tiene ALGUNA fila
 *    (aunque esté apagada) para ese par; si no, las de SportMaps (school_id nulo);
 *  · solo atributos activos;
 *  · entran los `fijo_en_todas`, los listados en `attrKeys` y, si el periodo no trae `attrKeys`,
 *    los de la posición (no los 'comun' opcionales);
 *  · orden: `orden`, luego `attr_key`.
 * `filas` debe traer TAMBIÉN las inactivas del club (la regla del «alguna fila» las cuenta).
 */
export function plantillaEfectiva(
    filas: Fila[],
    o: { schoolId: string; sport: string; position: string; attrKeys: string[] | null },
): AtributoPlantilla[] {
    const delPar = (pos: string): Fila[] => {
        const base = filas.filter((a) => a.sport_key === o.sport && a.position_key === pos);
        const clubTiene = base.some((a) => a.school_id === o.schoolId);
        return base.filter((a) => a.activo !== false && (clubTiene ? a.school_id === o.schoolId : a.school_id === null || a.school_id === undefined));
    };
    const vistos = new Set<string>();
    const cand = [...delPar(o.position), ...(o.position === 'comun' ? [] : delPar('comun'))];
    return cand
        .filter((a) => a.fijo_en_todas === true
            || (o.attrKeys === null && a.position_key !== 'comun')
            || (o.attrKeys !== null && o.attrKeys.includes(a.attr_key)))
        .sort((a, b) => (Number(a.orden ?? 0) - Number(b.orden ?? 0)) || String(a.attr_key).localeCompare(String(b.attr_key)))
        .filter((a) => (vistos.has(a.attr_key) ? false : (vistos.add(a.attr_key), true)))
        .map((a) => ({
            attr_key: String(a.attr_key),
            nombre: String(a.nombre),
            descripcion: (a.descripcion as string) ?? null,
            peso: Number(a.peso ?? 1),
            orden: Number(a.orden ?? 0),
            tipo: String(a.tipo ?? 'otro'),
            guia_por_nivel: a.guia_por_nivel && typeof a.guia_por_nivel === 'object' ? (a.guia_por_nivel as Record<string, string>) : null,
        }));
}

/** 'Fútbol sala' → 'futbol_sala'. */
export function normalizarDeporte(s: string | null | undefined): string {
    return String(s ?? '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** Deporte de la ficha para un equipo: el suyo si el catálogo tiene posiciones, si no 'generico'. */
export function deporteDelEquipo(teamSport: string | null | undefined, deportesConPosiciones: Set<string>): string {
    const k = normalizarDeporte(teamSport);
    if (k === 'futbol' || k === 'futbol_11' || k === 'futbol_base') return deportesConPosiciones.has('futbol') ? 'futbol' : 'generico';
    return deportesConPosiciones.has(k) ? k : 'generico';
}

export interface EstadoTablero { total: number; firmadas: number; borradores: number; sin_empezar: number; sin_posicion: number }

export function resumirTablero(ds: Array<{ posicion_pendiente: boolean; evaluacion: { status: string } | null }>): EstadoTablero {
    let firmadas = 0, borradores = 0, sinPos = 0;
    for (const d of ds) {
        if (d.evaluacion?.status === 'firmada') firmadas++;
        else if (d.evaluacion?.status === 'borrador') borradores++;
        if (d.posicion_pendiente && !d.evaluacion) sinPos++;
    }
    return { total: ds.length, firmadas, borradores, sin_empezar: ds.length - firmadas - borradores, sin_posicion: sinPos };
}

// ---------------------------------------------------------------------------
// Armado
// ---------------------------------------------------------------------------

export interface DeportistaTablero {
    subject_type: SubjectType;
    subject_id: string;
    nombre: string;
    avatar_url: string | null;
    sport_key: string;
    position_key: string | null;
    /** true = el deportista aún no tiene posición: el entrenador la elige al abrirlo. */
    posicion_pendiente: boolean;
    atributos: AtributoPlantilla[];
    evaluacion: {
        id: string; version: number; status: 'borrador' | 'firmada';
        fortalezas: string | null; a_mejorar: string | null; objetivos: string | null;
        puntajes: Record<string, number | null>;
        media: number | null; firmada_en: string | null;
    } | null;
    anterior: { periodo_id: string | null; nombre: string; inicio: string; puntajes: Record<string, number | null> } | null;
}

export interface PosicionCatalogo { sport_key: string; position_key: string; sigla: string; nombre: string }

export interface TableroPeriodo {
    periodo: {
        id: string; nombre: string; tipo: string; inicio: string; fin: string;
        ventana_abre: string; ventana_cierra: string; califica: boolean; estado: 'abierto' | 'cerrado';
        attr_keys: string[] | null;
    };
    equipo: { id: string; name: string; sport: string | null };
    sport_key: string;
    posiciones: PosicionCatalogo[];
    resumen: EstadoTablero;
    deportistas: DeportistaTablero[];
}

const num = (v: any): number | null => (v === null || v === undefined ? null : Number(v));
const TABLA: Record<SubjectType, string> = { child: 'children', profile: 'profiles', unregistered: 'unregistered_athletes' };

async function leer(q: PromiseLike<{ data: any; error: any }>, que: string): Promise<Fila[]> {
    const { data, error } = await q;
    if (error) throw new Error(`ficha-tablero: ${que}: ${error.message ?? error}`);
    return (data ?? []) as Fila[];
}

/** Quién está en el equipo — la misma regla que `_ficha_jugador_sujeto_en_equipo`. */
export function sujetosDeInscripciones(
    inscr: Fila[], hijosDelEquipo: Fila[],
): Array<{ subject_type: SubjectType; subject_id: string }> {
    const out = new Map<string, { subject_type: SubjectType; subject_id: string }>();
    const poner = (t: SubjectType, id: unknown) => { if (id) out.set(`${t}:${id}`, { subject_type: t, subject_id: String(id) }); };
    for (const e of inscr) {
        if (e.status !== null && e.status !== undefined && e.status !== 'active' && e.status !== 'paused') continue;
        if (e.child_id) poner('child', e.child_id);
        else if (e.unregistered_athlete_id) poner('unregistered', e.unregistered_athlete_id);
        else if (e.user_id) poner('profile', e.user_id);
    }
    for (const c of hijosDelEquipo) poner('child', c.id);
    return [...out.values()];
}

export async function armarTablero(
    db: SupabaseClient,
    o: { schoolId: string; periodo: Fila },
): Promise<TableroPeriodo> {
    const d = db as any;
    const teamId: string = o.periodo.team_id;

    const [equipos, inscr, hijos] = await Promise.all([
        leer(d.from('teams').select('id, name, sport').eq('id', teamId).eq('school_id', o.schoolId), 'equipo'),
        leer(d.from('enrollments')
            .select('child_id, user_id, unregistered_athlete_id, status, team_id, scheduling_team_id')
            .eq('school_id', o.schoolId).or(`team_id.eq.${teamId},scheduling_team_id.eq.${teamId}`), 'inscripciones'),
        leer(d.from('children').select('id').eq('school_id', o.schoolId).eq('team_id', teamId), 'hijos_del_equipo'),
    ]);
    const equipo = equipos[0];
    if (!equipo) throw new Error('ficha-tablero: equipo no encontrado en la escuela');

    const sujetos = sujetosDeInscripciones(inscr, hijos);
    const idsDe = (t: SubjectType) => sujetos.filter((s) => s.subject_type === t).map((s) => s.subject_id);

    // Nombres (columnas explícitas), perfiles y catálogo, en paralelo.
    const nombres = new Map<string, Fila>();
    const lecturas: Promise<void>[] = [];
    for (const t of ['child', 'profile', 'unregistered'] as SubjectType[]) {
        const ids = idsDe(t);
        if (!ids.length) continue;
        lecturas.push(leer(d.from(TABLA[t]).select('id, full_name, avatar_url').in('id', ids), `nombres_${t}`)
            .then((fs) => { for (const f of fs) nombres.set(`${t}:${f.id}`, f); }));
    }
    const ids = sujetos.map((s) => s.subject_id);
    const [perfiles, posicionesDb] = await Promise.all([
        ids.length
            ? leer(d.from('ficha_jugador_perfiles').select('subject_type, subject_id, sport_key, position_key')
                .eq('school_id', o.schoolId).in('subject_id', ids), 'perfiles')
            : Promise.resolve([] as Fila[]),
        leer(d.from('ficha_jugador_posiciones').select('school_id, sport_key, position_key, sigla, nombre, orden')
            .eq('activo', true).or(`school_id.is.null,school_id.eq.${o.schoolId}`).order('orden', { ascending: true }), 'posiciones'),
        ...lecturas,
    ]);

    // Catálogo: la fila del club pisa a la de SportMaps para la misma (deporte, posición).
    const cat = new Map<string, Fila>();
    for (const p of posicionesDb) {
        const k = `${p.sport_key}:${p.position_key}`;
        if (!cat.has(k) || p.school_id) cat.set(k, p);
    }
    const catalogo = [...cat.values()];
    const deportesConPosiciones = new Set(catalogo.map((p) => String(p.sport_key)));
    const sportEquipo = deporteDelEquipo(equipo.sport, deportesConPosiciones);

    const perfilDe = new Map(perfiles.map((p) => [`${p.subject_type}:${p.subject_id}`, p]));
    const posDe = (st: SubjectType, id: string): { sport: string; pos: string | null } => {
        const pf = perfilDe.get(`${st}:${id}`);
        const sport = pf?.sport_key ?? sportEquipo;
        const pos = pf?.position_key ?? (sport === 'generico' ? 'general' : null);
        return { sport: String(sport), pos: pos ? String(pos) : null };
    };

    // Atributos de los deportes y posiciones en uso (incluye 'comun' y las filas inactivas del club).
    const usos = sujetos.map((s) => posDe(s.subject_type, s.subject_id));
    const deportes = [...new Set(usos.map((u) => u.sport))];
    const atributos = deportes.length
        ? await leer(d.from('ficha_jugador_atributos')
            .select('school_id, sport_key, position_key, attr_key, nombre, descripcion, peso, orden, activo, tipo, fijo_en_todas, guia_por_nivel')
            .in('sport_key', deportes).or(`school_id.is.null,school_id.eq.${o.schoolId}`), 'atributos')
        : [];

    // Evaluaciones del periodo y la firmada anterior de cada deportista.
    const [evsPeriodo, evsPrevias] = await Promise.all([
        leer(d.from('ficha_jugador_evaluaciones')
            .select('id, subject_type, subject_id, version, status, fortalezas, a_mejorar, objetivos, firmada_en')
            .eq('school_id', o.schoolId).eq('periodo_id', o.periodo.id).in('status', ['borrador', 'firmada']), 'evaluaciones'),
        ids.length
            ? leer(d.from('ficha_jugador_evaluaciones')
                .select('id, subject_type, subject_id, periodo_id, periodo_inicio, periodo_fin')
                .eq('school_id', o.schoolId).eq('status', 'firmada').in('subject_id', ids)
                .lt('periodo_fin', o.periodo.inicio).order('periodo_fin', { ascending: false }), 'evaluaciones_previas')
            : Promise.resolve([] as Fila[]),
    ]);
    const previaDe = new Map<string, Fila>();
    for (const e of evsPrevias) {
        const k = `${e.subject_type}:${e.subject_id}`;
        if (!previaDe.has(k)) previaDe.set(k, e);
    }
    const idsEval = [...evsPeriodo.map((e) => e.id), ...[...previaDe.values()].map((e) => e.id)];
    const [puntajesDb, mediasDb, periodosPrevios] = idsEval.length
        ? await Promise.all([
            leer(d.from('ficha_jugador_evaluacion_puntajes').select('evaluacion_id, attr_key, peso, orden, puntaje').in('evaluacion_id', idsEval), 'puntajes'),
            leer(d.from('ficha_jugador_evaluacion_medias').select('evaluacion_id, media').in('evaluacion_id', evsPeriodo.map((e) => e.id)), 'medias'),
            leer(d.from('ficha_jugador_periodos').select('id, nombre')
                .in('id', [...new Set([...previaDe.values()].map((e) => e.periodo_id).filter(Boolean))]), 'periodos_previos'),
        ])
        : [[], [], []] as Fila[][];
    const puntajesDe = new Map<string, Fila[]>();
    for (const p of puntajesDb) {
        const l = puntajesDe.get(p.evaluacion_id) ?? [];
        l.push(p);
        puntajesDe.set(p.evaluacion_id, l);
    }
    const mapaPuntajes = (evId: string): Record<string, number | null> =>
        Object.fromEntries((puntajesDe.get(evId) ?? []).map((p) => [String(p.attr_key), num(p.puntaje)]));
    const mediaDe = new Map(mediasDb.map((m) => [m.evaluacion_id, num(m.media)]));
    const nombrePeriodo = new Map(periodosPrevios.map((p) => [p.id, String(p.nombre)]));
    const evDe = new Map(evsPeriodo.map((e) => [`${e.subject_type}:${e.subject_id}`, e]));

    const deportistas: DeportistaTablero[] = sujetos.map((s) => {
        const k = `${s.subject_type}:${s.subject_id}`;
        const { sport, pos } = posDe(s.subject_type, s.subject_id);
        const attrs = pos
            ? plantillaEfectiva(atributos, { schoolId: o.schoolId, sport, position: pos, attrKeys: o.periodo.attr_keys ?? null })
            : [];
        const ev = evDe.get(k);
        let evaluacion: DeportistaTablero['evaluacion'] = null;
        if (ev) {
            const filas = puntajesDe.get(ev.id) ?? [];
            const media = ev.status === 'firmada'
                ? (mediaDe.get(ev.id) ?? null)
                : mediaPonderada(filas.map((p) => ({ attr_key: p.attr_key, nombre: '', peso: Number(p.peso), orden: Number(p.orden ?? 0), puntaje: num(p.puntaje) }))).media;
            evaluacion = {
                id: ev.id, version: Number(ev.version), status: ev.status,
                fortalezas: ev.fortalezas ?? null, a_mejorar: ev.a_mejorar ?? null, objetivos: ev.objetivos ?? null,
                puntajes: mapaPuntajes(ev.id), media, firmada_en: ev.firmada_en ?? null,
            };
        }
        const prev = previaDe.get(k);
        return {
            subject_type: s.subject_type,
            subject_id: s.subject_id,
            nombre: String(nombres.get(k)?.full_name ?? 'Deportista'),
            avatar_url: (nombres.get(k)?.avatar_url as string) ?? null,
            sport_key: sport,
            position_key: pos,
            posicion_pendiente: !pos,
            atributos: attrs,
            evaluacion,
            anterior: prev
                ? { periodo_id: prev.periodo_id ?? null, nombre: nombrePeriodo.get(prev.periodo_id) ?? 'Periodo anterior', inicio: String(prev.periodo_inicio), puntajes: mapaPuntajes(prev.id) }
                : null,
        };
    }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

    const p = o.periodo;
    return {
        periodo: {
            id: p.id, nombre: p.nombre, tipo: p.tipo, inicio: p.inicio, fin: p.fin,
            ventana_abre: p.ventana_abre, ventana_cierra: p.ventana_cierra,
            califica: p.califica, estado: p.estado, attr_keys: p.attr_keys ?? null,
        },
        equipo: { id: equipo.id, name: equipo.name, sport: equipo.sport ?? null },
        sport_key: sportEquipo,
        posiciones: catalogo.map((c) => ({ sport_key: c.sport_key, position_key: c.position_key, sigla: c.sigla, nombre: c.nombre })),
        resumen: resumirTablero(deportistas),
        deportistas,
    };
}
