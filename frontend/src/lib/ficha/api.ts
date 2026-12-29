/**
 * Ficha del deportista — lectura por el BFF (`GET /api/v1/fichas/:tipo/:id`).
 * El BFF decide el nivel (admin | coach | familia) con la sesión de quien consulta.
 *
 * `null` = no hay ficha que mostrar (ficha apagada para el club, o sin acceso): el
 * componente se oculta en vez de mostrar un error. Cualquier otro fallo sí se lanza.
 */
import { bffClient, BFFError } from '@/lib/api/bffClient';
import type { FichaJugador, SubjectType } from './types';

export function rutaFicha(subjectType: SubjectType, subjectId: string, schoolId: string, periodoId?: string | null): string {
  const q = new URLSearchParams({ school_id: schoolId });
  if (periodoId) q.set('periodo', periodoId);
  return `/api/v1/fichas/${subjectType}/${subjectId}?${q.toString()}`;
}

export async function obtenerFicha(
  subjectType: SubjectType,
  subjectId: string,
  schoolId: string,
  periodoId?: string | null,
): Promise<FichaJugador | null> {
  try {
    return await bffClient.get<FichaJugador>(rutaFicha(subjectType, subjectId, schoolId, periodoId));
  } catch (e) {
    if (e instanceof BFFError && e.status === 404) return null;
    throw e;
  }
}
