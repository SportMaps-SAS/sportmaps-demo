/**
 * Plantilla de evaluación del club (U4) — acceso a datos. Lee el catálogo con la sesión del usuario
 * (la RLS deja ver al staff las filas de SportMaps y las de su escuela) y guarda por la RPC
 * `ficha_jugador_ajustar_plantilla`, que valida el alcance de administración adentro.
 */
import { supabase } from '@/integrations/supabase/client';
import {
  plantillaDeFilas, POSICION_COMUN, type FilaAtributoDb, type PlantillaLeida,
} from './plantilla';

// supabase.rpc/from tipado no conoce estas tablas con todos sus campos: un solo cast acá.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const NOMBRE_DEPORTE: Record<string, string> = {
  futbol: 'Fútbol',
  natacion: 'Natación',
  voleibol: 'Voleibol',
  generico: 'Otros deportes (general)',
};
export const nombreDeporte = (key: string): string =>
  NOMBRE_DEPORTE[key] ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export interface PosicionPlantilla { position_key: string; sigla: string; nombre: string; orden: number }

/** Deportes con catálogo visible para la escuela (los de SportMaps y los que el club agregó). */
export async function listarDeportes(schoolId: string): Promise<Array<{ key: string; nombre: string }>> {
  const { data, error } = await db
    .from('ficha_jugador_posiciones')
    .select('sport_key')
    .eq('activo', true)
    .or(`school_id.is.null,school_id.eq.${schoolId}`);
  if (error) throw error;
  const keys = [...new Set(((data ?? []) as Array<{ sport_key: string }>).map((r) => r.sport_key))];
  return keys.map((key) => ({ key, nombre: nombreDeporte(key) })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/** Posiciones del deporte; si el club tiene la suya para esa clave, gana la del club. */
export async function listarPosicionesDeporte(schoolId: string, sportKey: string): Promise<PosicionPlantilla[]> {
  const { data, error } = await db
    .from('ficha_jugador_posiciones')
    .select('school_id, position_key, sigla, nombre, orden')
    .eq('sport_key', sportKey)
    .eq('activo', true)
    .or(`school_id.is.null,school_id.eq.${schoolId}`);
  if (error) throw error;
  const porClave = new Map<string, { delClub: boolean; p: PosicionPlantilla }>();
  for (const r of (data ?? []) as Array<PosicionPlantilla & { school_id: string | null }>) {
    const delClub = r.school_id === schoolId;
    const previa = porClave.get(r.position_key);
    if (!previa || (delClub && !previa.delClub)) {
      porClave.set(r.position_key, { delClub, p: { position_key: r.position_key, sigla: r.sigla, nombre: r.nombre, orden: r.orden } });
    }
  }
  return [...porClave.values()].map((x) => x.p).sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es'));
}

/** Atributos vigentes para (deporte, posición o 'comun') y de quién son. */
export async function leerPlantilla(schoolId: string, sportKey: string, positionKey: string): Promise<PlantillaLeida> {
  const { data, error } = await db
    .from('ficha_jugador_atributos')
    .select('school_id, sport_key, position_key, attr_key, nombre, descripcion, peso, orden, activo, tipo, fijo_en_todas, guia_por_nivel')
    .eq('sport_key', sportKey)
    .eq('position_key', positionKey)
    .or(`school_id.is.null,school_id.eq.${schoolId}`);
  if (error) throw error;
  return plantillaDeFilas((data ?? []) as FilaAtributoDb[], schoolId, sportKey, positionKey);
}

export const leerComunes = (schoolId: string, sportKey: string) => leerPlantilla(schoolId, sportKey, POSICION_COMUN);

/** Reemplaza la lista del club para (deporte, posición). Lista vacía = volver a la de SportMaps. */
export async function ajustarPlantilla(
  schoolId: string, sportKey: string, positionKey: string, atributos: Array<Record<string, unknown>>,
): Promise<number> {
  const { data, error } = await db.rpc('ficha_jugador_ajustar_plantilla', {
    p_school_id: schoolId, p_sport_key: sportKey, p_position_key: positionKey, p_atributos: atributos,
  });
  if (error) throw error;
  return Number(data ?? 0);
}
