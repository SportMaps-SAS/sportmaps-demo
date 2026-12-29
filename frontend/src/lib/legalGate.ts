/**
 * Lógica pura de la reaceptación legal (sin React ni red), para poder probarla.
 * Ver docs/specs/legal-acceptances-plan.md §7.
 */
import { LEGAL_DOCS, LEGAL_VERSIONS, type LegalDoc } from '@/lib/legalVersions';

export interface FilaAceptacion {
  document: string;
  version: string;
}

/** Rutas donde se puede LEER el texto antes de aceptar: el modal no se muestra ahí. */
const RUTAS_LEGALES = ['/terminos-y-condiciones', '/politica-de-privacidad', '/terms', '/privacy'];

export function esRutaLegal(pathname: string): boolean {
  const limpia = pathname.replace(/\/+$/, '') || '/';
  return RUTAS_LEGALES.includes(limpia);
}

/** Documentos cuya versión VIGENTE no figura entre las filas aceptadas por la persona. */
export function calcularPendientes(filas: FilaAceptacion[]): LegalDoc[] {
  return LEGAL_DOCS.filter(
    (doc) => !filas.some((f) => f.document === doc && f.version === LEGAL_VERSIONS[doc]),
  );
}

/** Menor de 18 años a la fecha dada. Sin fecha válida NO se asume menor (se le muestra el modal). */
export function esMenorDeEdad(fechaNacimiento: string | null | undefined, hoy: Date = new Date()): boolean {
  if (!fechaNacimiento) return false;
  const nac = new Date(fechaNacimiento);
  if (Number.isNaN(nac.getTime())) return false;
  let edad = hoy.getFullYear() - nac.getFullYear();
  const m = hoy.getMonth() - nac.getMonth();
  if (m < 0 || (m === 0 && hoy.getDate() < nac.getDate())) edad -= 1;
  return edad < 18;
}

export const CLAVE_CACHE_PREFIJO = 'legal-ok:';

/** Clave de caché por usuario y versiones vigentes: al subir de versión la caché deja de valer sola. */
export function claveCache(userId: string): string {
  return `${CLAVE_CACHE_PREFIJO}${userId}:${LEGAL_DOCS.map((d) => `${d}${LEGAL_VERSIONS[d]}`).join('-')}`;
}

export function reaceptacionHabilitada(): boolean {
  return String(import.meta.env.VITE_LEGAL_REACCEPT_ENABLED ?? '').toLowerCase() === 'true';
}
