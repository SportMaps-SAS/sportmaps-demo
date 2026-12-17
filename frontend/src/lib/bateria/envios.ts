/**
 * Batería de pruebas — entrega del informe por WhatsApp a quien no tiene cuenta
 * (aspirantes de convocatoria). El envío lo hace el BFF
 * (POST /api/v1/bateria/aspirantes/:id/whatsapp); aquí está el cliente y lo puro
 * que pinta la pantalla. El registro (`bateria_envios`) se lee con la RLS del
 * admin o del metodólogo: no trae teléfonos.
 */
import { supabase } from '@/integrations/supabase/client';
import { bffClient, BFFError } from '@/lib/api/bffClient';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type ViaEnvio = 'ventana' | 'plantilla' | 'manual';

export interface Envio {
  resultado_id: string;
  aspirante_id: string | null;
  via: ViaEnvio;
  estado: 'enviado' | 'fallido';
  created_at: string;
}

/** Lo que responde el BFF cuando el canal no puede: la pantalla ofrece mandarlo a mano. */
export interface EnvioManual {
  motivo: string;
  motivo_texto: string;
  /** Texto listo para acompañar el PDF. */
  texto: string;
  /** Chat de WhatsApp ya abierto con ese texto; null si el aspirante no tiene celular. */
  wa_me: string | null;
  resultado_id: string;
}

export type RespuestaEnvio =
  | { tipo: 'enviado'; via: ViaEnvio }
  | { tipo: 'manual'; manual: EnvioManual }
  | { tipo: 'ya_enviado' }
  | { tipo: 'error'; mensaje: string };

/** Envíos de la jornada, el más reciente primero. Si la tabla aún no existe, lista vacía. */
export async function listarEnvios(jornadaId: string): Promise<Envio[]> {
  const { data, error } = await db
    .from('bateria_envios')
    .select('resultado_id, aspirante_id, via, estado, created_at')
    .eq('jornada_id', jornadaId)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) return [];
  return (data ?? []) as Envio[];
}

const MENSAJES: Record<string, string> = {
  no_cerrado: 'Cierra el resultado antes de enviarlo.',
  sin_resultado: 'Este aspirante todavía no tiene pruebas anotadas.',
  no_visible_familia: 'La batería está configurada para que la familia no vea el informe.',
  solo_metodologo_o_admin: 'El informe lo envían el metodólogo o un admin.',
  no_encontrado: 'No encontramos a este aspirante.',
};

function mensajeDe(e: unknown): string {
  if (e instanceof BFFError) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cuerpo = e.body as any;
    if (e.status === 429) return String(cuerpo?.error ?? 'Muchos envíos seguidos. Espera unos minutos.');
    return MENSAJES[String(cuerpo?.error)] ?? cuerpo?.detalle ?? 'No se pudo enviar. Inténtalo de nuevo.';
  }
  return 'Sin conexión. Inténtalo de nuevo.';
}

export async function enviarInformeWhatsApp(aspiranteId: string, reenviar = false): Promise<RespuestaEnvio> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = await bffClient.post<any>(`/api/v1/bateria/aspirantes/${aspiranteId}/whatsapp`, reenviar ? { reenviar: true } : {});
    if (r?.ok) return { tipo: 'enviado', via: r.via as ViaEnvio };
    if (r?.via === 'manual') {
      return {
        tipo: 'manual',
        manual: {
          motivo: String(r.motivo ?? ''), motivo_texto: String(r.motivo_texto ?? ''), texto: String(r.texto ?? ''),
          wa_me: typeof r.wa_me === 'string' ? r.wa_me : null, resultado_id: String(r.resultado_id ?? ''),
        },
      };
    }
    return { tipo: 'error', mensaje: 'No se pudo enviar. Inténtalo de nuevo.' };
  } catch (e) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (e instanceof BFFError && e.status === 409 && (e.body as any)?.error === 'ya_enviado') return { tipo: 'ya_enviado' };
    return { tipo: 'error', mensaje: mensajeDe(e) };
  }
}

/** Deja constancia de que alguien del club lo mandó desde su propio WhatsApp. */
export async function marcarEnvioManual(aspiranteId: string): Promise<string | null> {
  try {
    await bffClient.post(`/api/v1/bateria/aspirantes/${aspiranteId}/whatsapp/manual`, {});
    return null;
  } catch (e) {
    return mensajeDe(e);
  }
}

// ---------------------------------------------------------------- puro

/** Último envío BUENO de cada aspirante. */
export function ultimoEnvioPorAspirante(envios: Envio[]): Map<string, Envio> {
  const out = new Map<string, Envio>();
  for (const e of [...envios].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    if (e.estado !== 'enviado' || !e.aspirante_id || out.has(e.aspirante_id)) continue;
    out.set(e.aspirante_id, e);
  }
  return out;
}

const fechaCorta = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', timeZone: 'America/Bogota' });

/** «Enviado por WhatsApp el 17 dic» / «Enviado a mano el 17 dic». */
export function textoEnvio(e: Envio): string {
  const dia = fechaCorta.format(new Date(e.created_at)).replace('.', '');
  return e.via === 'manual' ? `Enviado a mano el ${dia}` : `Enviado por WhatsApp el ${dia}`;
}

/** Los que se pueden enviar en lote: resultado cerrado y sin envío bueno todavía. */
export function pendientesDeEnvio<T extends { aspirante: { id: string }; fila: { estado: string } | null }>(
  lista: T[], enviados: Map<string, Envio>,
): T[] {
  return lista.filter((x) => x.fila?.estado === 'cerrado' && !enviados.has(x.aspirante.id));
}

/** «3 enviados, 2 para enviar a mano y 1 con problema.» */
export function resumenDeLote(r: { enviados: number; manuales: number; errores: number }): string {
  const partes: string[] = [];
  if (r.enviados) partes.push(r.enviados === 1 ? '1 enviado' : `${r.enviados} enviados`);
  if (r.manuales) partes.push(`${r.manuales} para enviar a mano`);
  if (r.errores) partes.push(`${r.errores} con problema`);
  if (!partes.length) return 'No había informes por enviar.';
  const texto = partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}` : partes[0];
  return `${texto.charAt(0).toUpperCase()}${texto.slice(1)}.`;
}
