/**
 * Dorsales — filas de la pantalla de la escuela: quién juega en los grupos de un pool y qué
 * número tiene. PURO (la pantalla hace las consultas y le pasa las filas), para probarlo sin red.
 */
import type { DorsalKind } from '@/lib/api/jerseyNumbers';

export interface InscripcionFila {
  team_id: string | null;
  child_id: string | null;
  user_id: string | null;
  unregistered_athlete_id: string | null;
}
export interface NumeroFila {
  number: number;
  athlete_kind: DorsalKind | null;
  athlete_id: string | null;
}
export interface MiembroFila {
  id: string;
  profile_id: string;
}

export interface FilaDeportista {
  /** Clave estable para React: kind + id + grupo. */
  key: string;
  kind: DorsalKind;
  athleteId: string;
  teamId: string;
  nombre: string;
  numero: number | null;
}

interface Entrada {
  inscripciones: InscripcionFila[];
  hijos: Record<string, string>;            // children.id → nombre
  noRegistrados: Record<string, string>;    // unregistered_athletes.id → nombre
  miembros: MiembroFila[];                  // school_members de los adultos inscritos
  perfiles: Record<string, string>;         // profiles.id → nombre
  numeros: NumeroFila[];
}

export function armarFilas({ inscripciones, hijos, noRegistrados, miembros, perfiles, numeros }: Entrada): FilaDeportista[] {
  const miembroDe = new Map(miembros.map((m) => [m.profile_id, m.id]));
  const numeroDe = new Map<string, number>();
  for (const n of numeros) {
    if (n.athlete_kind && n.athlete_id) numeroDe.set(`${n.athlete_kind}:${n.athlete_id}`, n.number);
  }

  const filas: FilaDeportista[] = [];
  const vistas = new Set<string>();
  for (const e of inscripciones) {
    if (!e.team_id) continue;
    let kind: DorsalKind | null = null;
    let id: string | null = null;
    let nombre: string | undefined;
    if (e.child_id) {
      kind = 'child'; id = e.child_id; nombre = hijos[id];
    } else if (e.unregistered_athlete_id) {
      kind = 'unregistered'; id = e.unregistered_athlete_id; nombre = noRegistrados[id];
    } else if (e.user_id) {
      const m = miembroDe.get(e.user_id);
      if (m) { kind = 'member'; id = m; nombre = perfiles[e.user_id]; }
    }
    if (!kind || !id) continue;
    const key = `${kind}:${id}:${e.team_id}`;
    if (vistas.has(key)) continue; // dos inscripciones al mismo grupo no duplican la fila
    vistas.add(key);
    filas.push({
      key, kind, athleteId: id, teamId: e.team_id,
      nombre: nombre ?? 'Sin nombre',
      numero: numeroDe.get(`${kind}:${id}`) ?? null,
    });
  }
  return filas.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/** Números reservados por la escuela (importados) y todavía sin dueño. */
export function reservadosSinDueno(numeros: NumeroFila[]): number[] {
  return numeros.filter((n) => n.athlete_id === null).map((n) => n.number).sort((a, b) => a - b);
}
