/**
 * Ficha del deportista — que la familia reciba el PDF (U5).
 * La familia ve la ficha en la app pero no la descarga: el BFF le manda por correo, a SU cuenta, un enlace
 * que vence a los 7 días, y solo si está al día con el club (misma regla del paz y salvo).
 * WhatsApp todavía no (falta la plantilla aprobada por Meta).
 */
import { bffClient, BFFError } from '@/lib/api/bffClient';
import type { SubjectType } from './types';

export interface EstadoEnvio {
  /** false = el personal del club (no pasa por este camino). */
  aplica: boolean;
  puede_recibir: boolean;
  motivo: 'cobros_vencidos' | null;
  cobros_vencidos?: number;
}

export interface ResultadoEnvio {
  enviado: true;
  canal: 'correo';
  /** Correo enmascarado: m***@correo.com. */
  destino: string;
  vence_el: string;
  vigencia_dias: number;
}

const consulta = (schoolId: string) => `school_id=${encodeURIComponent(schoolId)}`;

export const rutaEnvio = (t: SubjectType, id: string, schoolId: string) => `/api/v1/fichas/${t}/${id}/envio?${consulta(schoolId)}`;
export const rutaEnviar = (t: SubjectType, id: string, schoolId: string, periodoId?: string | null) =>
  `/api/v1/fichas/${t}/${id}/enviar?${consulta(schoolId)}${periodoId ? `&periodo=${periodoId}` : ''}`;

export const consultarEnvio = (t: SubjectType, id: string, schoolId: string) =>
  bffClient.get<EstadoEnvio>(rutaEnvio(t, id, schoolId));

export const pedirEnvio = (t: SubjectType, id: string, schoolId: string, periodoId?: string | null) =>
  bffClient.post<ResultadoEnvio>(rutaEnviar(t, id, schoolId, periodoId), { canal: 'correo' });

export const TEXTO_NO_AL_DIA = 'Para recibir la ficha en PDF necesitas estar al día con los pagos del club.';

/** Frase para el usuario según lo que contestó el BFF. */
export function mensajeEnvio(e: unknown): string {
  if (e instanceof BFFError) {
    const codigo = (e.body as { error?: string } | undefined)?.error;
    if (e.status === 409 || codigo === 'no_al_dia') return TEXTO_NO_AL_DIA;
    if (e.status === 429) return 'Ya te la enviamos hoy. Revisa tu correo y la carpeta de spam.';
    if (e.status === 404) return 'La ficha de este periodo todavía no está firmada.';
    if (codigo === 'sin_correo') return 'Tu cuenta no tiene un correo registrado.';
  }
  return 'No se pudo enviar la ficha. Inténtalo de nuevo en un rato.';
}

export function textoEnviado(r: Pick<ResultadoEnvio, 'destino' | 'vigencia_dias'>): string {
  return `Te enviamos el enlace a ${r.destino}. Funciona durante ${r.vigencia_dias} días.`;
}
