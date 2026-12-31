/**
 * Ficha del deportista — «qué me falta calificar» para el Hoy del entrenador (U4).
 *
 * Por cada periodo abierto con ventana ya abierta devuelve cuántos deportistas tiene el equipo y
 * cuántos ya tienen la evaluación firmada. Solo conteos: ningún nombre ni dato del deportista.
 *
 * Lectura por LOTES (no una consulta por periodo): los tres BFF comparten la base y esta ruta se
 * llama cada vez que el entrenador abre el Hoy. Las filas de `periodos` ya vienen autorizadas por
 * la RLS del usuario (la ruta las leyó con su sesión); aquí solo se lee con service_role lo que
 * hace falta para contar.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { sujetosDeInscripciones, type SubjectType } from './ficha-tablero.service';

type Fila = Record<string, any>;

export interface PendienteFicha {
    periodo_id: string;
    periodo_nombre: string;
    team_id: string;
    equipo: string;
    ventana_cierra: string;
    /** La ventana ya cerró y el periodo sigue abierto (se califica tarde). */
    vencido: boolean;
    total: number;
    firmadas: number;
    borradores: number;
    /** total - firmadas */
    faltan: number;
}

async function leer(q: PromiseLike<{ data: any; error: any }>, que: string): Promise<Fila[]> {
    const { data, error } = await q;
    if (error) throw new Error(`ficha-pendientes: ${que}: ${error.message ?? error}`);
    return (data ?? []) as Fila[];
}

/**
 * @param periodos filas de `ficha_jugador_periodos` ya autorizadas (califica, abiertas, ventana abierta).
 * @param hoy      'YYYY-MM-DD' en hora de Colombia (para marcar los vencidos).
 */
export async function armarPendientes(
    db: SupabaseClient,
    o: { schoolId: string; periodos: Fila[]; hoy: string },
): Promise<PendienteFicha[]> {
    if (o.periodos.length === 0) return [];
    const d = db as any;
    const teamIds = [...new Set(o.periodos.map((p) => String(p.team_id)))];
    const periodoIds = o.periodos.map((p) => String(p.id));

    const [equipos, porEquipo, porHorario, hijos, evs] = await Promise.all([
        leer(d.from('teams').select('id, name').eq('school_id', o.schoolId).in('id', teamIds), 'equipos'),
        leer(d.from('enrollments')
            .select('child_id, user_id, unregistered_athlete_id, status, team_id, scheduling_team_id')
            .eq('school_id', o.schoolId).in('team_id', teamIds), 'inscripciones'),
        leer(d.from('enrollments')
            .select('child_id, user_id, unregistered_athlete_id, status, team_id, scheduling_team_id')
            .eq('school_id', o.schoolId).in('scheduling_team_id', teamIds), 'inscripciones_horario'),
        leer(d.from('children').select('id, team_id').eq('school_id', o.schoolId).in('team_id', teamIds), 'hijos_del_equipo'),
        leer(d.from('ficha_jugador_evaluaciones')
            .select('periodo_id, subject_type, subject_id, status')
            .eq('school_id', o.schoolId).in('periodo_id', periodoIds).in('status', ['borrador', 'firmada']), 'evaluaciones'),
    ]);

    const nombreEquipo = new Map(equipos.map((e) => [String(e.id), String(e.name)]));
    const inscr = [...porEquipo, ...porHorario];

    const salida: PendienteFicha[] = [];
    for (const p of o.periodos) {
        const team = String(p.team_id);
        if (!nombreEquipo.has(team)) continue; // equipo de otra escuela o borrado: no se cuenta
        const sujetos = sujetosDeInscripciones(
            inscr.filter((e) => e.team_id === team || e.scheduling_team_id === team),
            hijos.filter((c) => c.team_id === team),
        );
        const enEquipo = new Set(sujetos.map((s) => `${s.subject_type}:${s.subject_id}`));
        let firmadas = 0;
        let borradores = 0;
        const vistos = new Set<string>();
        for (const e of evs) {
            if (e.periodo_id !== p.id) continue;
            const k = `${e.subject_type as SubjectType}:${e.subject_id}`;
            if (!enEquipo.has(k) || vistos.has(k)) continue; // solo quien sigue en el equipo; una por deportista
            vistos.add(k);
            if (e.status === 'firmada') firmadas++; else borradores++;
        }
        const total = enEquipo.size;
        if (total === 0 || firmadas >= total) continue; // nada que calificar o ya está todo firmado
        salida.push({
            periodo_id: String(p.id),
            periodo_nombre: String(p.nombre),
            team_id: team,
            equipo: nombreEquipo.get(team)!,
            ventana_cierra: String(p.ventana_cierra),
            vencido: String(p.ventana_cierra) < o.hoy,
            total,
            firmadas,
            borradores,
            faltan: total - firmadas,
        });
    }
    // Lo que vence primero, arriba.
    return salida.sort((a, b) => a.ventana_cierra.localeCompare(b.ventana_cierra) || a.equipo.localeCompare(b.equipo, 'es'));
}
