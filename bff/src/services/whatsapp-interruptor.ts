/**
 * Interruptor único (2026-11-27): con el asistente APAGADO (`whatsapp_settings.ai_enabled = false`, o sin fila de
 * ajustes) o con la integración en un estado distinto de `active`, NINGÚN proceso automático le escribe a una
 * familia: avisos de pago (whatsapp-payment-outcome.job), plantillas de cobro (recordatorios, cobro creado/vencido,
 * estado de cuenta: `enviarCobroPorPlantilla`), respuestas a campañas (whatsapp-campana-respuesta) y el aviso de
 * excusas de Mapi (mapi-agente/aviso-familia).
 *
 * Antes cada camino decidía solo (fugas F1–F5 del informe del 2026-11-27): Monster con el bot apagado recibió una
 * plantilla de cobro y tenía 1 aviso de pago armado; Dynasty 24.
 *
 * Misma lectura que `whatsapp-atencion.service#ajustesDeAtencion` (sin fila = apagado), en un módulo chico para que
 * los jobs lo importen sin arrastrar el bot. Nunca lanza: ante un error de lectura, APAGADO (no se escribe).
 */

import { supabase } from '../config/supabase';

/** ¿El asistente de esta integración está encendido? Sin fila o ante error: false. */
export async function asistenteEncendido(integrationId: string | null | undefined): Promise<boolean> {
    if (!integrationId) return false;
    try {
        const { data, error } = await supabase.from('whatsapp_settings')
            .select('ai_enabled').eq('integration_id', integrationId).maybeSingle();
        if (error) return false;
        return (data as { ai_enabled?: boolean } | null)?.ai_enabled === true;
    } catch {
        return false;
    }
}

/**
 * ¿Se le puede escribir a una familia por esta integración? `status` (si viene) tiene que ser `active` y el asistente
 * encendido. Devuelve el motivo para dejarlo en el log.
 */
export async function puedeEscribirleAFamilias(
    integracion: { id: string; status?: string | null } | null | undefined,
): Promise<{ ok: true } | { ok: false; motivo: 'sin_integracion' | 'integracion_inactiva' | 'bot_apagado' }> {
    if (!integracion?.id) return { ok: false, motivo: 'sin_integracion' };
    if (integracion.status !== undefined && integracion.status !== null && integracion.status !== 'active') {
        return { ok: false, motivo: 'integracion_inactiva' };
    }
    if (!(await asistenteEncendido(integracion.id))) return { ok: false, motivo: 'bot_apagado' };
    return { ok: true };
}
