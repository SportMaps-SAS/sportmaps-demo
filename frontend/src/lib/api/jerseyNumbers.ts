/**
 * Dorsales por pool — cliente del BFF (/api/v1/jersey-numbers).
 * Spec docs/specs/numeros-de-dorsal.md. La autorización la hacen las RPC con la identidad
 * de quien pregunta: aquí solo se llama y se traducen los errores a texto para la persona.
 */
import { bffClient, BFFError } from './bffClient';

export type DorsalKind = 'child' | 'member' | 'unregistered';

export interface CasillaDorsal {
  n: number;
  taken: boolean;
  /** Es el número de este deportista. */
  mine: boolean;
  /** Ocupado por la escuela (importado del Excel), sin dueño: solo administración lo asigna. */
  reserved: boolean;
}

export type DorsalesDelGrupo =
  | { has_pool: false }
  | {
      has_pool: true;
      pool_id: string;
      name: string;
      min: number;
      max: number;
      locked: boolean;
      mine: number | null;
      numbers: CasillaDorsal[];
    };

export interface PoolResumen {
  id: string;
  name: string;
  season: string;
  min_number: number;
  max_number: number;
  locked: boolean;
  team_ids: string[];
  ocupados: number;
  reservados: number;
}

export interface CategoriaPlan {
  name: string;
  numbers: number[];
  duplicados: number[];
  sugeridos: Array<{ teamId: string; name: string; score: number }>;
}
export interface PoolSugerido {
  name: string;
  categorias: number[];
  numbers: number[];
  teamIds: string[];
}
export interface PlanImportacion {
  teams: Array<{ id: string; name: string }>;
  plan: { categorias: CategoriaPlan[]; pools: PoolSugerido[] };
}

const base = '/api/v1/jersey-numbers';

export const dorsalesApi = {
  disponibles: (teamId: string, kind?: DorsalKind, athleteId?: string) => {
    const q = kind && athleteId ? `?kind=${kind}&athleteId=${athleteId}` : '';
    return bffClient.get<DorsalesDelGrupo>(`${base}/teams/${teamId}/available${q}`);
  },
  reservar: (teamId: string, kind: DorsalKind, athleteId: string, number: number) =>
    bffClient.post<{ ok: boolean; number: number; previous: number | null; changed: boolean }>(`${base}/claim`, {
      teamId, kind, athleteId, number,
    }),
  liberar: (teamId: string, kind: DorsalKind, athleteId: string) =>
    bffClient.post<{ ok: boolean; released: boolean }>(`${base}/release`, { teamId, kind, athleteId }),

  pools: (schoolId: string) => bffClient.get<{ pools: PoolResumen[] }>(`${base}/pools?schoolId=${schoolId}`),
  guardarPool: (b: { schoolId: string; name: string; season: string; teamIds: string[]; min?: number; max?: number }) =>
    bffClient.post<{ poolId: string }>(`${base}/pools`, b),
  bloquear: (poolId: string, locked: boolean) => bffClient.post<{ ok: boolean }>(`${base}/pools/${poolId}/lock`, { locked }),
  liberarNumero: (poolId: string, n: number) =>
    bffClient.delete<{ ok: boolean; cleared: boolean }>(`${base}/pools/${poolId}/numbers/${n}`),

  planImportacion: (schoolId: string, categories: Array<{ name: string; numbers: number[] }>) =>
    bffClient.post<PlanImportacion>(`${base}/import/plan`, { schoolId, categories }),
  aplicarImportacion: (b: {
    schoolId: string;
    season: string;
    pools: Array<{ name: string; teamIds: string[]; numbers: number[] }>;
  }) => bffClient.post<{ pools: Array<{ name: string; poolId: string; reservados: number }> }>(`${base}/import/apply`, b),
};

/** Texto para la persona. El BFF ya manda el mensaje escrito para ella en los casos de negocio. */
export function mensajeErrorDorsal(e: unknown): string {
  if (e instanceof BFFError) {
    const body = e.body as { error?: string; message?: string } | undefined;
    if (body?.message && ['dorsal_tomado', 'dorsal_reservado', 'pool_bloqueado', 'dato_invalido'].includes(body.error ?? '')) {
      return body.message;
    }
    if (e.status === 403) return 'No tienes permiso para escoger este dorsal.';
    if (e.status === 404) return 'No encontramos el grupo o la numeración.';
    if (e.status === 429) return 'Demasiados intentos. Espera un momento e intenta de nuevo.';
  }
  return 'No pudimos guardar el dorsal. Intenta de nuevo.';
}
