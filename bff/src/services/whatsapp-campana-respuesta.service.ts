/**
 * whatsapp-campana-respuesta.service — lo que pasa cuando la persona toca un
 * botón de la campaña o contesta «no me interesa» (plan B5 T4).
 *
 * Los tres botones de la plantilla traen `smc:<campana_id>:si|luego|baja` en
 * `button.payload` (whatsapp.service lo deja en `msg.botonId`). El webhook
 * (`handleBotTurn`, routes/whatsapp.ts) llama acá ANTES de `debeAtender`, solo
 * si `esPosibleRespuestaDeCampana` (gratis: el prefijo `smc:` o la frase). Lo
 * demás sigue por el camino de siempre.
 *
 *  - «No recibir más» → baja de PROMOCIONES (`wa_registrar_baja_promos`; no corta
 *    cobranza ni avisos), fuera de la audiencia, envío 'baja' y confirmación. La confirmación sale SIEMPRE, aun
 *    con la escuela escribiendo (es una instrucción al sistema, no una charla).
 *  - «Más adelante» → 'respondio_luego' y un texto corto.
 *  - «Sí» → 'respondio_si'; el texto que la escuela aprobó (`respuesta_si`)
 *    sale directo por la ventana recién abierta aunque el bot esté en asistido
 *    (respeta conversación tomada y modo discreto); queda el lead en
 *    Deportistas (`registrarLeadDeProspecto`), la conversación abierta en el
 *    buzón y el aviso «X respondió Sí» a la administración. Si la oferta de la
 *    campaña ya terminó (su servicio no está vigente o sus fechas pasaron,
 *    2026-11-25), NO sale ese texto: una línea neutra y a la escuela.
 *  - Texto libre «no me interesa / no más / no me escriban» con la plantilla de
 *    la campaña como último saliente (< 72 h) → `excluido='no_interesa'` (A-06
 *    de la auditoría 10-28: la baja de la ingesta reconoce 6 palabras exactas).
 *
 * Los textos salen por `sendTextMessage` y no por `deliver`: en modo asistido
 * `deliver` deja borrador, y una baja o la respuesta que la escuela ya aprobó
 * no pueden esperar a que alguien apruebe. Nunca lanza.
 */

import { supabase } from '../config/supabase';
import { sendInteractiveButtons, sendTextMessage, type ParsedInboundMessage, type WhatsAppIntegration } from './whatsapp.service';
import { conversacionTomada } from './whatsapp-tomada.service';
import { registrarBajaDePromos } from './whatsapp-optin.service';
import { escuelaActiva, modoDiscreto } from './whatsapp-modo-discreto';
import { modoDiscretoEfectivo } from './whatsapp-ajustes-escuela.service';
import { puedeEscribirleAFamilias } from './whatsapp-interruptor';
import { registrarLeadDeProspecto } from './whatsapp-prospecto-lead.service';
import { etiquetaDeContacto } from './avisos-correo.service';
import { nombreDeEscuela } from './plataforma-wa.service';
import {
    ACCIONES_CAMPANA, PREFIJO_BOTON_CAMPANA, avisarAdministracion, type AccionCampana,
} from './whatsapp-campanas.service';
import { entranteConIntencion } from './whatsapp-audiencias.service';
import {
    motivoDeServicio, serviciosDeAnuncio, serviciosNoVigentes, textoVentaCerrada, ventaCerradaDeItem, type ItemConFicha,
} from './whatsapp-anuncio-destino';
import { MARCA_VENTA, itemNombradoEn } from './whatsapp-venta-contexto';
import {
    BOTONES_DE_ENTRADA, MAX_CUERPO_CON_BOTONES, botonesDeVenta, lineaDeSaludoDeVenta, type BotonDeVenta,
} from './whatsapp-venta-servicio';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Horas en que un «no me interesa» se lee como respuesta a la campaña. */
export const HORAS_RESPUESTA_TEXTO = 72;

/** Pasos de los salientes de este archivo (los lee el bot para el seguimiento, T7). */
export const PASO_CAMPANA = 'campana';
export const PASO_RESPUESTA_SI = 'campana_respuesta_si';
export const PASO_RESPUESTA_LUEGO = 'campana_respuesta_luego';
export const PASO_BAJA = 'opt_out_confirmado';
/** Paso del mensaje fijo de una venta cerrada (el bot lo usa en el chat y la campaña). */
export const PASO_VENTA_CERRADA = 'venta_cerrada';
export const PASO_NO_INTERESA = 'campana_no_interesa';
/** «Sí» a una campaña cuya oferta ya terminó: línea neutra y a la escuela (2026-11-25). */
export const PASO_CAMPANA_TERMINADA = 'campana_si_oferta_terminada';

export const TEXTO_LUEGO = '¡Entendido! 🙌 Cuando quieras, escríbenos por aquí y te contamos.';
/**
 * La respuesta al «Sí» de una campaña cuya oferta ya terminó. Neutra a propósito: no nombra el servicio, ni fechas,
 * ni precios (Monster 2026-11-25, «la clínica tampoco debe salir»). Sale igual que el mensaje fijo de una venta
 * cerrada (quien toca un botón espera respuesta; el silencio lo hace tocar otra vez o escribir de nuevo).
 */
export const TEXTO_CAMPANA_TERMINADA = '¡Gracias por escribirnos! 🙌 La escuela te responde por aquí.';
export const TEXTO_NO_INTERESA = 'Entendido, no te escribiremos más sobre esto. ¡Gracias por avisarnos! 🙏';
export const TEXTO_QUE_QUIERES = '¿Qué quieres hacer? 👇';
export const textoBaja = (escuela: string) =>
    `Listo, no volverás a recibir promociones de ${escuela} por este medio. `
    + 'Si tienes pagos con la escuela, esos avisos sí te siguen llegando. '
    + 'Si cambias de opinión, escríbenos *ACTIVAR*. 👋';

/** `smc:<uuid>:si|luego|baja` → partes; lo demás null. Pura. */
export function parsearBotonDeCampana(botonId: string | null | undefined): { campanaId: string; accion: AccionCampana } | null {
    if (typeof botonId !== 'string' || !botonId.startsWith(PREFIJO_BOTON_CAMPANA)) return null;
    const [campanaId, accion, ...resto] = botonId.slice(PREFIJO_BOTON_CAMPANA.length).split(':');
    if (resto.length || !UUID.test(campanaId ?? '') || !(ACCIONES_CAMPANA as readonly string[]).includes(accion)) return null;
    return { campanaId, accion: accion as AccionCampana };
}

const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const NO_INTERESA = [
    /\bno (me|nos) interesa\b/,
    /\bno (estoy|estamos) interesad[oa]s?\b/,
    /\bno me (escriban|escribas|escriba|manden|mandes|envien|envies)\b/,
    /\bno (quiero|queremos) (recibir|mas|que me escriban)\b/,
    /\bdejen de (escribir|enviar|mandar)/,
    /^no mas\b/,
    /^no,? gracias$/,
];

/**
 * ¿Es un «no me interesa» corto? Hasta 8 palabras: «No me interesa la clínica
 * pero sí las clases para mi hija» NO lo es (sigue el bot). Pura.
 */
export function esNoMeInteresa(texto: string | null | undefined): boolean {
    const t = plano(String(texto ?? ''));
    if (!t || t.split(' ').length > 8) return false;
    return NO_INTERESA.some((re) => re.test(t));
}

/** Filtro gratis del webhook: ¿vale la pena preguntarle a la base? Pura. */
export function esPosibleRespuestaDeCampana(msg: Pick<ParsedInboundMessage, 'type' | 'textBody' | 'botonId'>): boolean {
    if (typeof msg.botonId === 'string' && msg.botonId.startsWith(PREFIJO_BOTON_CAMPANA)) return true;
    return msg.type === 'text' && esNoMeInteresa(msg.textBody);
}

export type ResultadoRespuesta = 'no_aplica' | 'baja' | 'luego' | 'si' | 'no_interesa' | 'repetido';

interface CampanaMin {
    id: string; school_id: string; integration_id: string; nombre: string; respuesta_si: string | null;
    /** (2026-11-25) Para saber si la oferta ya terminó. Pueden no venir (base vieja). */
    estado?: string | null; vence_at?: string | null; servicio_id?: string | null;
    /** (2026-11-26) `destino: 'convocatorias'`: el «Sí» arranca la convocatoria guiada del bot. */
    filtro?: { destino?: string | null } | null;
    /** (2026-11-27, R05) Para vencer una campaña sin `vence_at`. Pueden no venir (base vieja). */
    aprobada_at?: string | null; created_at?: string | null;
}

/**
 * (2026-11-27, R05) Una campaña SIN fecha de vencimiento deja de responder su oferta pasados estos días desde que se
 * aprobó (o se creó): su `respuesta_si` (precios, fechas, cupos) envejece, y un «Sí» semanas después recibía la oferta
 * vieja.
 */
export const DIAS_OFERTA_SIN_VENCIMIENTO = 30;

/** ¿El «Sí» de esta campaña arranca la convocatoria guiada? Pura. */
export function esCampanaDeConvocatorias(c: Pick<CampanaMin, 'filtro'> | null | undefined): boolean {
    return c?.filtro?.destino === 'convocatorias';
}

/**
 * Manda un texto fuera de `deliver` y lo deja en el buzón. Respeta la
 * conversación tomada y (salvo la baja) el modo discreto. Nunca lanza.
 */
async function enviarDirecto(a: {
    integration: WhatsAppIntegration; conversationId: string; contactWaId: string; texto: string;
    step: string; campanaId: string | null; aunConLaEscuela?: boolean;
    /** Más claves para el payload del saliente (p. ej. la marca de la venta de un servicio). */
    extra?: Record<string, unknown>;
    /** Botones de respuesta (la venta de un servicio). Si Meta no los acepta, sale el texto solo. */
    botones?: BotonDeVenta[];
}): Promise<boolean> {
    try {
        if (!a.aunConLaEscuela && await conversacionTomada(a.conversationId)) return false;
        // El modo discreto de ESA escuela (B6), no solo la variable global.
        if (!a.aunConLaEscuela && await modoDiscretoEfectivo(a.integration.school_id, modoDiscreto())
            && await escuelaActiva(a.conversationId)) return false;
        let conBotones = false;
        let sent = a.botones?.length ? await sendInteractiveButtons(a.integration, a.contactWaId, a.texto, a.botones) : null;
        if (sent?.ok) conBotones = true;
        else sent = await sendTextMessage(a.integration, a.contactWaId, a.texto);
        const id = sent.waMessageId || `local-${crypto.randomUUID()}`;
        await supabase.rpc('wa_record_outbound_message', {
            p_conversation_id: a.conversationId,
            p_integration_id: a.integration.id,
            p_wa_message_id: id,
            p_type: conBotones ? 'interactive' : 'text',
            p_text_body: a.texto,
            // `step` + `automatico`: no es una persona de la escuela (modo discreto).
            p_payload: {
                ...(a.extra ?? {}), step: a.step, campana_id: a.campanaId, automatico: true,
                // Botones que no salieron (Meta los rechazó; o simulación): quedan a la vista para auditar.
                ...(conBotones ? { botones: a.botones } : a.botones?.length ? { botones_intentados: a.botones } : {}),
            },
            p_ai_generated: false,
            p_to_wa_id: a.contactWaId,
        });
        if (!sent.ok) {
            await supabase.from('whatsapp_messages')
                .update({ status: 'failed', error_detail: String(sent.error ?? 'envío rechazado').slice(0, 500) })
                .eq('wa_message_id', id);
        }
        return sent.ok;
    } catch {
        return false;
    }
}

/**
 * El servicio vigente que vende la campaña: el que nombra su respuesta al «Sí» (o
 * su nombre). null = la campaña no es la venta de un servicio. Nunca lanza.
 */
async function servicioDeLaCampana(schoolId: string, campana: CampanaMin): Promise<ItemConFicha | null> {
    try {
        const items = await serviciosDeAnuncio(schoolId, Date.now(), { ventaAbierta: true });
        if (!items.length) return null;
        return itemNombradoEn(campana.respuesta_si, items) ?? itemNombradoEn(campana.nombre, items);
    } catch {
        return null;
    }
}

/** El servicio vigente de la campaña cuya venta YA cerró (null si no es de un servicio o sigue en venta). Nunca lanza. */
async function servicioCerradoDeLaCampana(schoolId: string, campana: CampanaMin): Promise<ItemConFicha | null> {
    try {
        const cerrados = (await serviciosDeAnuncio(schoolId)).filter((it) => ventaCerradaDeItem(it));
        if (!cerrados.length) return null;
        return itemNombradoEn(campana.respuesta_si, cerrados) ?? itemNombradoEn(campana.nombre, cerrados);
    } catch {
        return null;
    }
}

/**
 * (2026-11-25) ¿La campaña ya terminó, se canceló o venció (`vence_at`: cuando las fechas de su texto pasan)?
 * Entonces su `respuesta_si` NUNCA sale: era de una oferta que ya pasó (precios, fechas, descuentos). Pura.
 */
export function campanaYaNoVigente(
    c: Pick<CampanaMin, 'estado' | 'vence_at'> & Partial<Pick<CampanaMin, 'aprobada_at' | 'created_at'>>, ahora = Date.now(),
): boolean {
    if (c.estado === 'terminada' || c.estado === 'cancelada') return true;
    const vence = c.vence_at ? new Date(c.vence_at).getTime() : NaN;
    if (Number.isFinite(vence)) return vence <= ahora;
    // (R05) Sin vencimiento: vence sola a los DIAS_OFERTA_SIN_VENCIMIENTO días.
    const desde = new Date(String(c.aprobada_at ?? c.created_at ?? '')).getTime();
    return Number.isFinite(desde) && ahora - desde > DIAS_OFERTA_SIN_VENCIMIENTO * 86_400_000;
}

/**
 * (2026-11-25) ¿La oferta de la campaña ya terminó? null = sigue (con su servicio en venta, o el camino de
 * siempre). Nunca lanza. Se pregunta después de buscar el servicio EN VENTA que nombra (`enVenta`) y la venta cerrada:
 *  (a) el servicio que la campaña declara (`servicio_id`) ya no está vigente (inactivo o terminado), aunque su
 *      texto calce con otro servicio en venta (el texto era de aquel);
 *  (b) sin servicio en venta: su texto o su nombre nombran un servicio que ya no está vigente;
 *  (c) sin servicio en venta: la campaña ya no está vigente (`campanaYaNoVigente`).
 * Con su servicio EN VENTA (sin `servicio_id` distinto) no se lee nada más: si la campaña ya no está vigente, quien
 * llama manda el saludo genérico de la venta en lugar de su `respuesta_si`.
 *
 * Monster 2026-11-25: cuatro campañas de la clínica (21–22 nov, `active=false`) contestaban su «Sí» con el texto de
 * venta de la clínica, aun con el bot apagado (la respuesta a una campaña no depende del asistente).
 */
async function ofertaTerminadaDeLaCampana(
    schoolId: string, campana: CampanaMin, enVenta: ItemConFicha | null, ahora = Date.now(),
): Promise<{ razon: 'servicio_no_vigente' | 'vencida'; item: ItemConFicha | null } | null> {
    try {
        if (enVenta && (!campana.servicio_id || campana.servicio_id === enVenta.id)) return null;
        const noVigentes = await serviciosNoVigentes(schoolId, ahora);
        const declarado = campana.servicio_id ? noVigentes.find((it) => it.id === campana.servicio_id) ?? null : null;
        if (declarado) return { razon: 'servicio_no_vigente', item: declarado };
        if (enVenta) return null;
        const nombrado = noVigentes.length
            ? itemNombradoEn(campana.respuesta_si, noVigentes) ?? itemNombradoEn(campana.nombre, noVigentes)
            : null;
        if (nombrado) return { razon: 'servicio_no_vigente', item: nombrado };
        return campanaYaNoVigente(campana, ahora) ? { razon: 'vencida', item: null } : null;
    } catch {
        return null;
    }
}

async function campanaPorId(id: string): Promise<CampanaMin | null> {
    const leer = (cols: string) => supabase.from('whatsapp_campanas').select(cols).eq('id', id).maybeSingle();
    const base = 'id, school_id, integration_id, nombre, respuesta_si';
    let { data, error } = await leer(`${base}, estado, vence_at, servicio_id, filtro, aprobada_at, created_at`);
    if (error) ({ data, error } = await leer(`${base}, estado, vence_at, servicio_id, filtro`));
    // Base vieja sin alguna de esas columnas: las de siempre (la campaña se atiende igual).
    if (error) ({ data, error } = await leer(base));
    return error ? null : ((data as unknown as CampanaMin) ?? null);
}

async function envioDe(campanaId: string, contactWaId: string): Promise<{ id: string; estado: string } | null> {
    const { data, error } = await supabase.from('whatsapp_campana_envios')
        .select('id, estado').eq('campana_id', campanaId).eq('contact_wa_id', contactWaId).maybeSingle();
    return error ? null : ((data as any) ?? null);
}

async function marcarEnvio(envioId: string | null | undefined, estado: string, motivo?: string): Promise<void> {
    if (!envioId) return;
    const ahora = new Date().toISOString();
    await supabase.from('whatsapp_campana_envios')
        .update({ estado, respondido_at: ahora, updated_at: ahora, ...(motivo ? { motivo } : {}) })
        .eq('id', envioId);
}

async function excluirDeAudiencia(integrationId: string, contactWaId: string, motivo: 'baja' | 'no_interesa'): Promise<void> {
    await supabase.from('whatsapp_audiencia').update({ excluido: motivo })
        .eq('integration_id', integrationId).eq('contact_wa_id', contactWaId);
}

/** Respuesta a una campaña: botón `smc:` o «no me interesa» tras la plantilla. Nunca lanza. */
export async function atenderRespuestaDeCampana(p: {
    integration: WhatsAppIntegration;
    conversationId: string;
    msg: ParsedInboundMessage;
    /**
     * (2026-11-26) Arranca la convocatoria guiada del bot (lo inyecta el webhook: este módulo no importa el bot, por
     * el ciclo). true = salió la primera pregunta o la convocatoria; false = la escuela no tiene preguntas u ofertas
     * vigentes, y sale la respuesta de siempre.
     */
    iniciarConvocatoria?: () => Promise<boolean>;
}): Promise<ResultadoRespuesta> {
    try {
        const boton = parsearBotonDeCampana(p.msg.botonId);
        // (2026-11-27, F2) Interruptor único: con el asistente apagado (o la integración inactiva) no se le contesta
        // nada a nadie. Lo único que se hace es registrar la baja («No recibir más» se respeta siempre), sin
        // confirmarla por mensaje. Lo demás sigue el camino de siempre (que, apagado, tampoco responde).
        if (!(await puedeEscribirleAFamilias(p.integration as { id: string; status?: string | null })).ok) {
            if (boton?.accion === 'baja') {
                await registrarBajaDePromos(p.integration, p.msg.contactWaId, p.msg.waMessageId);
                await excluirDeAudiencia(p.integration.id, p.msg.contactWaId, 'baja');
                const campana = await campanaPorId(boton.campanaId);
                if (campana && campana.integration_id === p.integration.id) {
                    const envio = await envioDe(campana.id, p.msg.contactWaId);
                    if (envio?.estado !== 'baja') await marcarEnvio(envio?.id, 'baja');
                }
                return 'baja';
            }
            return 'no_aplica';
        }
        if (boton) return await atenderBoton(p, boton);
        if (p.msg.type === 'text' && esNoMeInteresa(p.msg.textBody)) return await atenderNoMeInteresa(p);
        return 'no_aplica';
    } catch (err: any) {
        console.error('[campana-respuesta] falló', { conversationId: p.conversationId, err: err?.message || err });
        return 'no_aplica';
    }
}

async function atenderBoton(
    p: { integration: WhatsAppIntegration; conversationId: string; msg: ParsedInboundMessage; iniciarConvocatoria?: () => Promise<boolean> },
    boton: { campanaId: string; accion: AccionCampana },
): Promise<ResultadoRespuesta> {
    const { integration, conversationId, msg } = p;
    const campana = await campanaPorId(boton.campanaId);
    // Un payload `smc:` que no es de esta escuela no se atiende como campaña.
    if (campana && campana.integration_id !== integration.id) return 'no_aplica';

    if (boton.accion === 'baja') {
        // La baja vale aunque la campaña no se encuentre: pedir que no le
        // escriban se respeta siempre.
        // Baja de PROMOCIONES, no baja total: sigue recibiendo sus avisos de pago
        // (spec whatsapp-autoservicio D4). La baja total es escribir BAJA.
        await registrarBajaDePromos(integration, msg.contactWaId, msg.waMessageId);
        await excluirDeAudiencia(integration.id, msg.contactWaId, 'baja');
        const envio = campana ? await envioDe(campana.id, msg.contactWaId) : null;
        if (envio?.estado === 'baja') return 'repetido';
        await marcarEnvio(envio?.id, 'baja');
        await enviarDirecto({
            integration, conversationId, contactWaId: msg.contactWaId,
            texto: textoBaja(await nombreDeEscuela(integration.school_id)),
            step: PASO_BAJA, campanaId: campana?.id ?? null, aunConLaEscuela: true,
        });
        return 'baja';
    }

    if (!campana) return 'no_aplica';
    const envio = await envioDe(campana.id, msg.contactWaId);

    if (boton.accion === 'luego') {
        if (envio?.estado === 'respondio_luego') return 'repetido';
        await marcarEnvio(envio?.id, 'respondio_luego');
        await enviarDirecto({
            integration, conversationId, contactWaId: msg.contactWaId, texto: TEXTO_LUEGO,
            step: PASO_RESPUESTA_LUEGO, campanaId: campana.id,
        });
        return 'luego';
    }

    // «Sí».
    if (envio?.estado === 'respondio_si') return 'repetido';
    await marcarEnvio(envio?.id, 'respondio_si');
    // ¿La campaña es la venta de un servicio vigente (la clínica, un torneo)? Entonces
    // la respuesta lleva la marca de la venta y lo que escriba después lo atiende la
    // venta (frente A, Monster 2026-11-08).
    // (2026-11-26, auditoría Monster) La retoma de convocatorias (`filtro.destino = 'convocatorias'`) NO es la venta de
    // un servicio: no se busca ninguno por su texto. Su «Sí» («…tu experiencia en el voleibol…») calzaba con el
    // «Vacacional de voleibol» y salía como esa venta (o como su venta cerrada / su oferta terminada) en lugar de la
    // convocatoria guiada.
    const deConvocatorias = esCampanaDeConvocatorias(campana);
    const item = deConvocatorias ? null : await servicioDeLaCampana(integration.school_id, campana);
    // (2026-11-20) La campaña es la de un servicio cuya VENTA ya cerró: un mensaje fijo (sin ficha, botones ni
    // cotización) y a la escuela. Quien ya abonó sigue con su saldo y sus comprobantes por el camino de siempre.
    if (!item && !deConvocatorias) {
        const cerrado = await servicioCerradoDeLaCampana(integration.school_id, campana);
        if (cerrado) {
            await enviarDirecto({
                integration, conversationId, contactWaId: msg.contactWaId, texto: textoVentaCerrada(cerrado),
                step: PASO_VENTA_CERRADA, campanaId: campana.id,
                extra: { venta_cerrada: cerrado.id, pendiente_escuela: `venta cerrada: ${cerrado.name}`.slice(0, 300) },
            });
            await supabase.from('whatsapp_conversations')
                .update({ status: 'open', updated_at: new Date().toISOString() }).eq('id', conversationId);
            await avisarAdministracion({
                schoolId: integration.school_id,
                clave: `wa_campana_si:${campana.id}:${msg.contactWaId}`,
                titulo: `${etiquetaDeContacto(msg.contactName, msg.contactWaId)} respondió «Sí» a una venta cerrada`,
                mensaje: `A la campaña «${campana.nombre}», cuya venta ya cerró. Se le dijo que la escuela le responde: escríbele.`,
                link: `/whatsapp?conversacion=${conversationId}`,
                data: { tipo: 'whatsapp_campana_si', campana_id: campana.id, conversation_id: conversationId },
            });
            return 'si';
        }
    }
    // (2026-11-25) La oferta de la campaña ya terminó (su servicio ya no está vigente, o sus fechas pasaron): NO sale
    // su respuesta al «Sí» (era la venta de algo que ya no existe), ni botones, ni lead, ni esperado. Una línea
    // neutra, la conversación abierta para la escuela y el aviso a la administración, como en la venta cerrada.
    // Convocatorias: solo cuenta que la campaña misma haya terminado o vencido (sin mirar servicios).
    const terminada = deConvocatorias
        ? (campanaYaNoVigente(campana) ? { razon: 'vencida' as const, item: null } : null)
        : await ofertaTerminadaDeLaCampana(integration.school_id, campana, item);
    if (terminada) {
        await enviarDirecto({
            integration, conversationId, contactWaId: msg.contactWaId, texto: TEXTO_CAMPANA_TERMINADA,
            step: PASO_CAMPANA_TERMINADA, campanaId: campana.id,
            extra: {
                oferta_terminada: terminada.razon,
                ...(terminada.item ? { servicio_no_vigente: terminada.item.id } : {}),
                pendiente_escuela: `respondió «Sí» a una campaña que ya terminó: ${campana.nombre}`.slice(0, 300),
            },
        });
        await supabase.from('whatsapp_conversations')
            .update({ status: 'open', updated_at: new Date().toISOString() }).eq('id', conversationId);
        const que = terminada.item ? `«${terminada.item.name}» ya no está vigente` : 'la campaña ya terminó o venció';
        await avisarAdministracion({
            schoolId: integration.school_id,
            clave: `wa_campana_si:${campana.id}:${msg.contactWaId}`,
            titulo: `${etiquetaDeContacto(msg.contactName, msg.contactWaId)} respondió «Sí» a una campaña que ya terminó`,
            mensaje: `A la campaña «${campana.nombre}» (${que}). No se le envió la respuesta de la campaña; se le dijo que la escuela le responde: escríbele.`,
            link: `/whatsapp?conversacion=${conversationId}`,
            data: { tipo: 'whatsapp_campana_si', campana_id: campana.id, conversation_id: conversationId, oferta_terminada: terminada.razon },
        });
        return 'si';
    }
    // (2026-11-25) Campaña terminada, cancelada o vencida con su servicio EN VENTA: nunca su `respuesta_si` (fechas,
    // precios o descuentos que ya pasaron); el saludo genérico de la venta con los mismos botones.
    const vieja = campanaYaNoVigente(campana);
    const marca: Record<string, unknown> | undefined = item
        ? { [MARCA_VENTA]: item.id, ...(vieja ? { respuesta_campana_omitida: true } : {}) } : undefined;
    // Venta de un servicio (Monster 2026-11-09, «que todo sea más fácil y concreto, vender
    // más rápido»): la respuesta va con [Separar mi cupo] [Ver detalles] [Hablar con alguien];
    // los datos de pago salen al tocar «Separar mi cupo» (los atiende el bot: id `vs:`).
    // Texto largo (Meta no deja botones bajo más de 1024 caracteres): el texto y los botones aparte.
    const textoSi = (!vieja && campana.respuesta_si?.trim()) || (item ? lineaDeSaludoDeVenta(item) : '');
    // (2026-11-26) Retoma de convocatorias: la respuesta de la campaña (si hay) y enseguida la conversación guiada
    // del bot (género → año → … → la convocatoria que le aplica, con botones). Sin ofertas vigentes, lo de siempre.
    if (!vieja && !item && esCampanaDeConvocatorias(campana) && p.iniciarConvocatoria) {
        if (textoSi) {
            await enviarDirecto({
                integration, conversationId, contactWaId: msg.contactWaId, texto: textoSi,
                step: PASO_RESPUESTA_SI, campanaId: campana.id,
            });
        }
        let guiada = false;
        try { guiada = await p.iniciarConvocatoria(); } catch { guiada = false; }
        if (!guiada && !textoSi) {
            await enviarDirecto({
                integration, conversationId, contactWaId: msg.contactWaId, texto: TEXTO_CAMPANA_TERMINADA,
                step: PASO_RESPUESTA_SI, campanaId: campana.id,
                extra: { pendiente_escuela: `respondió «Sí» a «${campana.nombre}» y no hay convocatorias vigentes`.slice(0, 300) },
            });
        }
    } else if (textoSi) {
        const botones = item ? botonesDeVenta(item, BOTONES_DE_ENTRADA) : undefined;
        const caben = !botones || textoSi.length <= MAX_CUERPO_CON_BOTONES;
        await enviarDirecto({
            integration, conversationId, contactWaId: msg.contactWaId, texto: textoSi,
            step: PASO_RESPUESTA_SI, campanaId: campana.id, extra: marca, botones: caben ? botones : undefined,
        });
        if (!caben) {
            await enviarDirecto({
                integration, conversationId, contactWaId: msg.contactWaId, texto: TEXTO_QUE_QUIERES,
                step: PASO_RESPUESTA_SI, campanaId: campana.id, extra: marca, botones,
            });
        }
    }

    // Lead en Deportistas con los mensajes que dieron la intención.
    const { data: entrantes } = await supabase.from('whatsapp_messages')
        .select('text_body, created_at')
        .eq('conversation_id', conversationId).eq('direction', 'inbound')
        .order('created_at', { ascending: false }).limit(30);
    const conIntencion = ((entrantes as any[]) ?? []).reverse()
        .map((m) => String(m.text_body ?? '')).filter((t) => entranteConIntencion(t));
    const lead = await registrarLeadDeProspecto({
        schoolId: integration.school_id,
        conversationId,
        contactWaId: msg.contactWaId,
        nombre: msg.contactName,
        textos: conIntencion.length ? conIntencion : [`Respondió «Sí» a la campaña «${campana.nombre}»`],
        estado: 'nuevo',
        ...(item ? { servicio: { id: item.id, nombre: item.name, tipo: String(item.kind) } } : {}),
    });

    // El comprobante puede llegar sin tocar ningún botón: el esperado B4 queda desde el «Sí»
    // (así el comprobante crea el cobro del servicio, no se pregunta «¿de qué es?»).
    if (item) {
        try {
            const { registrarConceptoEsperado } = await import('./wa-concepto-esperado.service');
            await registrarConceptoEsperado(integration.school_id, msg.contactWaId, {
                motivo: motivoDeServicio(item), leadId: lead?.leadId ?? null, venceEn: item.ends_at ?? item.starts_at ?? null,
            });
        } catch (err: any) {
            console.warn('[campana-respuesta] no quedó el esperado del servicio', { conversationId, err: err?.message || err });
        }
    }

    // Buzón + aviso a la administración (id determinístico: un toque, un aviso).
    await supabase.from('whatsapp_conversations')
        .update({ status: 'open', updated_at: new Date().toISOString() }).eq('id', conversationId);
    const quien = etiquetaDeContacto(msg.contactName, msg.contactWaId);
    await avisarAdministracion({
        schoolId: integration.school_id,
        clave: `wa_campana_si:${campana.id}:${msg.contactWaId}`,
        titulo: `${quien} respondió «Sí»`,
        mensaje: `A la campaña «${campana.nombre}». Escríbele ahora: tienes 24 horas para responderle por WhatsApp.`,
        link: `/whatsapp?conversacion=${conversationId}`,
        data: { tipo: 'whatsapp_campana_si', campana_id: campana.id, conversation_id: conversationId },
    });
    return 'si';
}

async function atenderNoMeInteresa(
    p: { integration: WhatsAppIntegration; conversationId: string; msg: ParsedInboundMessage },
): Promise<ResultadoRespuesta> {
    // ¿Lo último que salió fue la plantilla de una campaña, hace < 72 h?
    const { data } = await supabase.from('whatsapp_messages')
        .select('payload, created_at')
        .eq('conversation_id', p.conversationId).eq('direction', 'outbound')
        .order('created_at', { ascending: false }).limit(1);
    const ultimo = (data as any[] | null)?.[0];
    if (!ultimo || ultimo.payload?.step !== PASO_CAMPANA) return 'no_aplica';
    if (Date.now() - new Date(ultimo.created_at).getTime() > HORAS_RESPUESTA_TEXTO * 3600_000) return 'no_aplica';
    const campanaId = typeof ultimo.payload?.campana_id === 'string' ? ultimo.payload.campana_id : null;

    await excluirDeAudiencia(p.integration.id, p.msg.contactWaId, 'no_interesa');
    if (campanaId) {
        const envio = await envioDe(campanaId, p.msg.contactWaId);
        if (envio) {
            const ahora = new Date().toISOString();
            await supabase.from('whatsapp_campana_envios')
                .update({ motivo: 'no_interesa', respondido_at: ahora, updated_at: ahora }).eq('id', envio.id);
        }
    }
    await enviarDirecto({
        integration: p.integration, conversationId: p.conversationId, contactWaId: p.msg.contactWaId,
        texto: TEXTO_NO_INTERESA, step: PASO_NO_INTERESA, campanaId,
    });
    return 'no_interesa';
}
