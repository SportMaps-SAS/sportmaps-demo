/**
 * Lecturas que la cancha necesita y que no están en lib/bateria/api.ts:
 *  - la definición de la batería DE LA JORNADA (cortes), que puede no ser la activa;
 *  - posición (ficha del jugador) y sexo de cada persona ANTES de tener resultado,
 *    para pintar los chips «Elegir posición» / sexo y qué filas aplican.
 * Todo en tandas con .in() (nada de N+1). Si una lectura falla por RLS se sigue
 * sin ese dato: la base es la que valida al guardar.
 */
import { supabase } from '@/integrations/supabase/client';
import { normalizarSexo } from '@/lib/bateria/calculo';
import type { Aspirante, Bateria, Evaluado, Sexo } from '@/lib/bateria/types';
import { claveSujeto } from './canchaModel';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Q = any;
const TANDA = 100;

export async function obtenerBateria(bateriaId: string): Promise<Bateria | null> {
  const { data, error } = await db.from('bateria_definiciones').select('*').eq('id', bateriaId).maybeSingle();
  if (error) throw new Error(error.message || 'error_desconocido');
  return (data as Bateria) ?? null;
}

/** ¿La escuela tiene encendida la batería? null = no se pudo saber (se sigue). */
export async function bateriaHabilitada(schoolId: string): Promise<boolean | null> {
  try {
    const { data, error } = await db.from('school_settings').select('bateria_enabled').eq('school_id', schoolId).maybeSingle();
    if (error || !data) return null;
    return typeof data.bateria_enabled === 'boolean' ? data.bateria_enabled : null;
  } catch {
    return null;
  }
}

async function enTandas<T>(ids: string[], leer: (lote: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += TANDA) {
    try {
      out.push(...(await leer(ids.slice(i, i + TANDA))));
    } catch { /* sin permiso: se sigue sin ese dato */ }
  }
  return out;
}

export interface PersonaFicha { posicionKey: string | null; sexo: Sexo | null }

export async function cargarPersonas(
  schoolId: string, evaluados: Evaluado[], aspirantes: Aspirante[],
): Promise<Record<string, PersonaFicha>> {
  const ids = (t: string) => evaluados.filter((e) => e.subject_type === t).map((e) => e.subject_id);
  const deportistas = evaluados.filter((e) => e.subject_type !== 'aspirante').map((e) => e.subject_id);
  const sel = async (tabla: string, cols: string, lote: string[], extra?: (q: Q) => Q) => {
    let q: Q = db.from(tabla).select(cols).in(tabla === 'ficha_jugador_perfiles' ? 'subject_id' : 'id', lote);
    if (extra) q = extra(q);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as Array<Record<string, string | null>>;
  };
  const [perfiles, ninos, sinCuenta, adultos] = await Promise.all([
    enTandas(deportistas, (l) => sel('ficha_jugador_perfiles', 'subject_type, subject_id, position_key', l, (q: Q) => q.eq('school_id', schoolId))),
    enTandas(ids('child'), (l) => sel('children', 'id, gender', l)),
    enTandas(ids('unregistered'), (l) => sel('unregistered_athletes', 'id, gender', l)),
    enTandas(ids('profile'), (l) => sel('profiles', 'id, gender', l)),
  ]);
  const out: Record<string, PersonaFicha> = {};
  const poner = (k: string, p: Partial<PersonaFicha>) => { out[k] = { posicionKey: null, sexo: null, ...out[k], ...p }; };
  for (const p of perfiles) if (p.subject_type && p.subject_id) poner(claveSujeto(p.subject_type as Evaluado['subject_type'], p.subject_id), { posicionKey: p.position_key ?? null });
  for (const n of ninos) if (n.id) poner(claveSujeto('child', n.id), { sexo: normalizarSexo(n.gender) });
  for (const n of sinCuenta) if (n.id) poner(claveSujeto('unregistered', n.id), { sexo: normalizarSexo(n.gender) });
  for (const n of adultos) if (n.id) poner(claveSujeto('profile', n.id), { sexo: normalizarSexo(n.gender) });
  for (const a of aspirantes) poner(claveSujeto('aspirante', a.id), { posicionKey: a.posicion_key, sexo: a.sexo });
  return out;
}
