/**
 * whatsapp-queue.service — encolar lo que el acudiente manda al chat.
 *
 * El webhook NO procesa el comprobante: lo encola y retorna. Procesarlo ahí es
 * imposible — el OCR tarda segundos, Meta reintenta el webhook si no
 * respondemos rápido, y el resultado sería el mismo comprobante procesado
 * varias veces. El worker (`whatsapp-queue.job`) hace el trabajo.
 *
 * Plan: docs/specs/whatsapp-cola-de-comprobantes-plan.md §4.1
 */

import { supabase } from '../config/supabase';
import type { WhatsAppIntegration, ParsedInboundMessage } from './whatsapp.service';

type Logger = { info?: (...a: any[]) => void; warn?: (...a: any[]) => void; error?: (...a: any[]) => void };

/**
 * Lo que se acepta como comprobante. Mismo conjunto que `downloadMedia()`, a
 * propósito: rechazar acá lo que allá tampoco se podría bajar evita encolar algo
 * que el worker solo puede fallar.
 *
 * `application/pdf` está adentro porque varios bancos colombianos exportan el
 * comprobante en PDF — verificado el 2026-09-11 de punta a punta.
 */
const MIME_ACEPTADOS = new Set([
    'image/jpeg', 'image/png', 'image/webp', 'application/pdf',
]);

import { ESPERAR_RAFAGA_COMPROBANTE_MS, TOPE_RAFAGA_COMPROBANTE_MS } from './whatsapp-cola-espera';
export { ESPERAR_RAFAGA_COMPROBANTE_MS, TOPE_RAFAGA_COMPROBANTE_MS };

/** Tipos de mensaje que pueden traer un comprobante. */
const TIPOS_CON_ARCHIVO = new Set(['image', 'document']);

export type ResultadoEncolado =
    | 'encolado'
    | 'duplicado'      // reintento de Meta: la fila ya existía
    | 'no_aplica'      // no es un tipo con archivo
    | 'mime_rechazado'
    | 'error';

/**
 * Encola un adjunto entrante. Devuelve qué pasó, para que el llamador decida.
 *
 * Ya NO le escribe a nadie (P6, análisis 2026-10-06). Antes mandaba acá «Recibí
 * tu comprobante 📄 Lo estoy revisando y te confirmo en un momento» con
 * `sendTextMessage` pelado: antes de `debeAtender` (le llegaba a contactos
 * personales y salía con el bot apagado), sin registrarse en whatsapp_messages
 * y llamando «comprobante» a una captura o a una hoja de matrícula. El acuse
 * ahora lo manda el webhook con `acusarAdjunto` (whatsapp-bot.service), y solo
 * cuando esto devuelve 'encolado' —un reintento de Meta ('duplicado') no se
 * acusa dos veces—.
 */
export async function encolarAdjunto(
    integration: WhatsAppIntegration,
    msg: ParsedInboundMessage,
    log?: Logger,
): Promise<ResultadoEncolado> {
    if (!TIPOS_CON_ARCHIVO.has(msg.type) || !msg.mediaId) return 'no_aplica';

    // El mime del webhook puede venir con parámetros ("image/jpeg; codecs=...").
    const mime = (msg.mediaMimeType ?? '').split(';')[0].trim().toLowerCase();
    if (!MIME_ACEPTADOS.has(mime)) {
        log?.info?.({ waMessageId: msg.waMessageId, mime }, '[wa-queue] mime no aceptado, no se encola');
        // Un audio o un video no es un comprobante: no se encola para que el
        // worker no lo falle cinco veces. El aviso al acudiente lo da el webhook
        // por `deliver`, después de `debeAtender`.
        return 'mime_rechazado';
    }

    // (H3, Monster 2026-11-18) Una imagen o un PDF SIN pie no se procesa de inmediato: la familia suele escribir
    // de qué es y de quién un minuto después («Sara Valentina … mensualidad y camisetas»), y el worker decidía en
    // el mismo segundo sin ese texto. `next_retry_at` la deja ESPERAR_RAFAGA_COMPROBANTE_MS (wa_queue_claim no
    // toma una fila pendiente antes de su `next_retry_at`); los textos de la ventana se leen al procesar. Con pie,
    // como siempre.
    //
    // (M-1, 2026-11-27) La espera es POR CONTACTO y cuenta desde su ÚLTIMA imagen: las fotos del mismo contacto que
    // siguen esperando corren su `next_retry_at` a la de esta (4 fotos a t0, +20, +40 y +55 s salen juntas a los
    // +145 s, en un solo tick y un solo resumen). Y una foto CON pie no se adelanta a una sin pie anterior del mismo
    // contacto que sigue esperando: espera con ella (el orden y la respuesta única se conservan).
    const sinPie = !String(msg.mediaCaption ?? '').trim();
    const enEspera = await filasEsperandoDelContacto(integration.id, msg.contactWaId);
    // (D8, auditoría 5) Con tope: nunca más de TOPE_RAFAGA_COMPROBANTE_MS desde la PRIMERA imagen que sigue esperando.
    const ahoraMs = Date.now();
    const primera = enEspera.reduce((m, f) => Math.min(m, Number.isFinite(f.creada) ? f.creada : ahoraMs), ahoraMs);
    const esperaHasta = sinPie || enEspera.length
        ? new Date(Math.max(Math.min(ahoraMs + ESPERAR_RAFAGA_COMPROBANTE_MS, primera + TOPE_RAFAGA_COMPROBANTE_MS), ahoraMs)).toISOString()
        : null;

    // `ignoreDuplicates` => ON CONFLICT DO NOTHING. Con `.select()`, `data` trae
    // SOLO las filas realmente insertadas: ese es el RETURNING que decide si
    // acusamos recibo.
    const { data, error } = await supabase
        .from('whatsapp_inbound_queue')
        .upsert(
            {
                integration_id: integration.id,
                school_id: integration.school_id,
                wa_phone_number: msg.contactWaId,
                wa_message_id: msg.waMessageId,
                wa_timestamp: msg.waTimestamp,
                message_type: msg.type,
                media_id: msg.mediaId,
                media_mime_type: mime,
                media_caption: msg.mediaCaption,
                text_body: msg.textBody,
                status: 'pending',
                ...(esperaHasta ? { next_retry_at: esperaHasta } : {}),
            },
            { onConflict: 'wa_message_id', ignoreDuplicates: true },
        )
        .select('id');

    if (error) {
        log?.error?.({ err: error.message, code: error.code, waMessageId: msg.waMessageId },
            '[wa-queue] no se pudo encolar');
        return 'error';
    }

    if (!data || data.length === 0) {
        log?.info?.({ waMessageId: msg.waMessageId }, '[wa-queue] ya estaba encolado (reintento de Meta)');
        return 'duplicado';
    }

    if (esperaHasta && enEspera.length) {
        // Las anteriores del mismo contacto esperan hasta la nueva marca (solo si siguen esperando: el worker no las
        // tomó todavía y no son reintentos con su propio backoff).
        await supabase.from('whatsapp_inbound_queue')
            .update({ next_retry_at: esperaHasta })
            .in('id', enEspera.map((f) => f.id))
            .eq('status', 'pending')
            .gt('next_retry_at', new Date().toISOString())
            .then(undefined, () => undefined);
    }

    log?.info?.({ queueId: data[0].id, waMessageId: msg.waMessageId }, '[wa-queue] encolado');
    return 'encolado';
}

/**
 * (M-1) Las filas del contacto que siguen esperando la ráfaga: `pending`, sin reintentos y con `next_retry_at` en
 * el futuro. Una lectura acotada por integración + teléfono + estado (pocas filas). Nunca lanza: ante un error, [].
 */
async function filasEsperandoDelContacto(integrationId: string, waPhone: string): Promise<{ id: string; creada: number }[]> {
    try {
        const { data, error } = await supabase.from('whatsapp_inbound_queue')
            .select('id, created_at')
            .eq('integration_id', integrationId)
            .eq('wa_phone_number', waPhone)
            .eq('status', 'pending')
            .eq('retries', 0)
            .gt('next_retry_at', new Date().toISOString())
            .limit(20);
        if (error || !Array.isArray(data)) return [];
        return (data as { id: string; created_at?: string | null }[])
            .filter((f) => !!f.id)
            .map((f) => ({ id: f.id, creada: f.created_at ? Date.parse(f.created_at) : NaN }));
    } catch {
        return [];
    }
}
