/**
 * Ficha del deportista — PDF (U5). Las descargas piden el archivo al BFF con la sesión.
 *
 * Quién baja qué (decisión del 2026-12-30, la hace cumplir el BFF):
 *  - Entrenador y administración: la ficha del deportista.
 *  - Solo la administración: el resumen del equipo.
 *  - La familia NO descarga: ve la ficha en la app y el PDF le llega por correo o WhatsApp si está al día.
 */
import { bffClient, BFFError } from '@/lib/api/bffClient';
import type { SubjectType } from './types';

export function rutaPdfFicha(subjectType: SubjectType, subjectId: string, schoolId: string, periodoId?: string | null): string {
  const q = new URLSearchParams({ school_id: schoolId });
  if (periodoId) q.set('periodo', periodoId);
  return `/api/v1/fichas/${subjectType}/${subjectId}/pdf?${q.toString()}`;
}

export function rutaPdfCategoria(periodoId: string, schoolId: string): string {
  return `/api/v1/fichas/periodo/${periodoId}/categoria/pdf?${new URLSearchParams({ school_id: schoolId }).toString()}`;
}

/** Nombre de archivo sin tildes ni símbolos: «ficha-mateo-herrera-t3-2026.pdf». */
export function nombreArchivoPdf(...partes: Array<string | null | undefined>): string {
  const base = partes.filter(Boolean).join('-').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return `${base || 'ficha'}.pdf`;
}

/** Mensaje para el usuario según lo que respondió el BFF. */
export function mensajePdf(e: unknown): string {
  if (e instanceof BFFError) {
    if (e.status === 403) return 'Tu rol no puede descargar este PDF.';
    if (e.status === 404) return 'Todavía no hay una evaluación para descargar en este periodo.';
  }
  return 'No se pudo descargar el PDF. Inténtalo de nuevo en un rato.';
}

export async function descargarPdf(ruta: string, nombreArchivo: string): Promise<void> {
  const blob = await bffClient.getBlob(ruta);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
