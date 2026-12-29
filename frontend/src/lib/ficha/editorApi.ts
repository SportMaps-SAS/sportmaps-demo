/**
 * Editor del entrenador (U4) — acceso a datos. Lectura del tablero por el BFF; escritura por las RPC
 * `ficha_jugador_*` con la sesión del usuario (ahí vive el control de alcance y de periodo).
 */
import { bffClient } from '@/lib/api/bffClient';
import { supabase } from '@/integrations/supabase/client';
import type { SubjectType } from './types';
import type { TableroPeriodo, PeriodoLista } from './editor';

// supabase.rpc/from tipado no conoce estas tablas/RPC con todos sus campos: un solo cast acá.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** Tablero del periodo (equipo + plantilla + evaluaciones). El BFF autoriza con la sesión. */
export async function obtenerTablero(periodoId: string, schoolId: string): Promise<TableroPeriodo> {
  const q = new URLSearchParams({ school_id: schoolId });
  return bffClient.get<TableroPeriodo>(`/api/v1/fichas/periodo/${periodoId}/tablero?${q.toString()}`);
}

/** Periodos del equipo en los que se califica (la RLS deja ver solo los del entrenador / admin). */
export async function listarPeriodos(teamId: string): Promise<PeriodoLista[]> {
  const { data, error } = await db
    .from('ficha_jugador_periodos')
    .select('id, nombre, tipo, inicio, fin, ventana_abre, ventana_cierra, califica, estado')
    .eq('team_id', teamId)
    .eq('califica', true)
    .order('inicio', { ascending: false });
  if (error) throw error;
  return (data ?? []) as PeriodoLista[];
}

export interface RespuestaGuardado { id: string; version: number; status: string }

export async function guardarEvaluacion(payload: Record<string, unknown>): Promise<RespuestaGuardado> {
  const { data, error } = await db.rpc('ficha_jugador_guardar_evaluacion', { p_payload: payload });
  if (error) throw error;
  return data as RespuestaGuardado;
}

export async function firmarEvaluacion(evaluacionId: string, version: number): Promise<void> {
  const { error } = await db.rpc('ficha_jugador_firmar', { p_evaluacion_id: evaluacionId, p_version: version });
  if (error) throw error;
}

/** Un periodo de un equipo con deportistas por calificar (solo conteos; viene del BFF). */
export interface PendienteFicha {
  periodo_id: string;
  periodo_nombre: string;
  team_id: string;
  equipo: string;
  ventana_cierra: string;
  vencido: boolean;
  total: number;
  firmadas: number;
  borradores: number;
  faltan: number;
}

/** «Qué me falta calificar» (tarjetas del Hoy). El BFF filtra por lo que el usuario puede ver. */
export async function obtenerPendientes(schoolId: string): Promise<PendienteFicha[]> {
  const q = new URLSearchParams({ school_id: schoolId });
  const r = await bffClient.get<{ pendientes?: PendienteFicha[] }>(`/api/v1/fichas/pendientes?${q.toString()}`);
  return r?.pendientes ?? [];
}

export async function guardarPosicion(
  schoolId: string, subjectType: SubjectType, subjectId: string, sportKey: string, positionKey: string,
): Promise<void> {
  const { error } = await db.rpc('ficha_jugador_guardar_perfil', {
    p_subject_type: subjectType, p_subject_id: subjectId, p_school_id: schoolId,
    p_datos: { sport_key: sportKey, position_key: positionKey },
  });
  if (error) throw error;
}

export type CadenciaCalendario = 'mensual' | 'bimestral' | 'trimestral' | 'semestral' | 'anual';

/** Solo administración. Devuelve cuántos periodos creó (idempotente). */
export async function generarCalendario(teamId: string, cadencia: CadenciaCalendario, temporada: number): Promise<number> {
  const { data, error } = await db.rpc('ficha_jugador_generar_calendario', { p_team: teamId, p_cadencia: cadencia, p_temporada: temporada });
  if (error) throw error;
  return Number(data ?? 0);
}
