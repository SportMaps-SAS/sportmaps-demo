/**
 * Batería de pruebas — entrega del informe por WhatsApp a quien NO tiene cuenta
 * (aspirantes de convocatoria). Lo puro: a qué número, por qué vía y con qué
 * payload. La ruta (routes/bateria-envios.routes.ts) autoriza, lee y registra.
 *
 * Tres vías, en este orden:
 *   1. 'ventana'   — la persona le escribió al canal de la escuela en las últimas
 *                    24 h: sale el PDF como documento, sin plantilla.
 *   2. 'plantilla' — ventana cerrada: plantilla UTILITY `informe_pruebas_listo`
 *                    (encabezado DOCUMENTO) aprobada en la WABA de la escuela Y
 *                    consentimiento vigente (`wa_can_send_template`). Son las
 *                    mismas reglas del resto del canal: no se inventan otras.
 *   3. 'manual'    — nada de lo anterior se cumple. NO se envía: la pantalla le
 *                    deja a la persona del club el PDF y el chat abierto para
 *                    mandarlo desde su propio WhatsApp, y lo marca como enviado.
 *
 * El PDF viaja como archivo subido a Meta (uploadMedia), nunca como enlace
 * público: es el informe de un menor.
 */
import { armarPayloadPlantilla, limpiarParametro } from './whatsapp-plantillas.service';

export const PLANTILLA_INFORME = 'informe_pruebas_listo';
export const VENTANA_MS = 24 * 3600_000;

export type ViaEnvio = 'ventana' | 'plantilla' | 'manual';

export type MotivoManual =
    | 'sin_integracion'
    | 'sin_telefono'
    | 'contacto_personal'
    | 'sin_plantilla'
    | 'sin_consentimiento'
    | 'dado_de_baja'
    | 'bloqueado'
    | 'consulta_fallida'
    | 'envio_fallido';

export const TEXTO_MOTIVO_MANUAL: Record<MotivoManual, string> = {
    sin_integracion: 'La escuela no tiene WhatsApp conectado en SportMaps.',
    sin_telefono: 'Este aspirante no tiene un celular guardado.',
    contacto_personal: 'Ese chat está marcado como personal: el canal de la escuela no le escribe.',
    sin_plantilla: 'La persona no ha escrito en las últimas 24 horas y la plantilla «informe_pruebas_listo» '
        + 'todavía no está aprobada en el WhatsApp de la escuela.',
    sin_consentimiento: 'La persona no ha escrito en las últimas 24 horas ni ha aceptado recibir avisos de la escuela por WhatsApp.',
    dado_de_baja: 'Esta persona pidió no recibir más mensajes de la escuela (escribió BAJA o STOP).',
    bloqueado: 'Este número está bloqueado para el canal de la escuela.',
    consulta_fallida: 'No se pudo confirmar el consentimiento. Intenta de nuevo en un momento.',
    envio_fallido: 'WhatsApp no aceptó el envío.',
};

/** Solo dígitos (o null si lo guardado no es un número: «wau-…» es un alias, no un celular). */
export function soloDigitos(tel: string | null | undefined): string | null {
    const t = String(tel ?? '').trim();
    if (!t || /[A-Za-z]/.test(t)) return null;
    const d = t.replace(/\D/g, '');
    return d.length >= 7 && d.length <= 15 ? d : null;
}

/** Número en el formato de WhatsApp (sin +). Un celular colombiano de 10 dígitos lleva el 57. */
export function aWaId(tel: string | null | undefined): string | null {
    const d = soloDigitos(tel);
    if (!d) return null;
    if (d.length === 10 && d.startsWith('3')) return `57${d}`;
    return d.length >= 11 ? d : null;
}

/**
 * Con qué `contact_wa_id` puede estar la conversación de esta persona: el
 * celular del aspirante, el de la inscripción del bot y, si el bot no tuvo
 * número, el alias («wau-…») tal cual. Sin repetidos, en ese orden.
 */
export function candidatosDeConversacion(telefonoAspirante: string | null | undefined, telefonoLead: string | null | undefined): string[] {
    const out: string[] = [];
    const poner = (v: string | null) => { if (v && !out.includes(v)) out.push(v); };
    poner(aWaId(telefonoAspirante));
    poner(aWaId(telefonoLead));
    const alias = String(telefonoLead ?? '').trim();
    if (/^wau-/i.test(alias)) poner(alias);
    return out;
}

export function ventanaAbierta(lastInboundAt: string | null | undefined, ahora: number = Date.now()): boolean {
    if (!lastInboundAt) return false;
    const t = new Date(lastInboundAt).getTime();
    return Number.isFinite(t) && ahora - t < VENTANA_MS;
}

export interface ContextoVia {
    integracionActiva: boolean;
    /** Destino resuelto (el de la conversación si existe; si no, el celular). */
    toWaId: string | null;
    conversacion: { lastInboundAt: string | null; personal: boolean } | null;
    plantillaAprobada: boolean;
    consentimiento: 'ok' | 'sin_consentimiento' | 'dado_de_baja' | 'bloqueado' | 'consulta_fallida';
}

/** Por dónde sale. Pura: toda la decisión está aquí para probarla sin red ni base. */
export function elegirVia(c: ContextoVia, ahora: number = Date.now()):
    { via: 'ventana' | 'plantilla' } | { via: 'manual'; motivo: MotivoManual } {
    if (!c.integracionActiva) return { via: 'manual', motivo: 'sin_integracion' };
    if (!c.toWaId) return { via: 'manual', motivo: 'sin_telefono' };
    if (c.conversacion?.personal) return { via: 'manual', motivo: 'contacto_personal' };
    // Una baja se respeta también con la ventana abierta.
    if (c.consentimiento === 'dado_de_baja' || c.consentimiento === 'bloqueado') return { via: 'manual', motivo: c.consentimiento };
    if (c.conversacion && ventanaAbierta(c.conversacion.lastInboundAt, ahora)) return { via: 'ventana' };
    if (!c.plantillaAprobada) return { via: 'manual', motivo: 'sin_plantilla' };
    if (c.consentimiento !== 'ok') return { via: 'manual', motivo: c.consentimiento };
    return { via: 'plantilla' };
}

export interface DatosMensaje { deportista: string; escuela: string; jornada: string }

/** Las tres variables del cuerpo de la plantilla, limpias para Meta. */
export function variablesDePlantilla(d: DatosMensaje): string[] {
    return [d.deportista, d.escuela, d.jornada].map((v) => limpiarParametro(String(v ?? '')).slice(0, 120) || '—');
}

/** El texto que acompaña al PDF (pie del documento y mensaje del envío manual). */
export function textoDelInforme(d: DatosMensaje): string {
    const [dep, esc, jor] = variablesDePlantilla(d);
    return `Hola. Te compartimos el informe de ${dep} en las pruebas de ${esc} (${jor}). `
        + 'Va adjunto en PDF. Si tienes alguna duda, responde por aquí.';
}

/** `type: document` con el archivo ya subido a Meta. Pura. */
export function payloadDeDocumento(toWaId: string, mediaId: string, nombreArchivo: string, pie: string): Record<string, unknown> {
    return {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toWaId,
        type: 'document',
        document: { id: mediaId, filename: nombreArchivo, caption: pie.slice(0, 1024) },
    };
}

/** La plantilla con el PDF en el encabezado. Pura. */
export function payloadDePlantillaInforme(p: {
    toWaId: string; idioma: string; variables: string[]; mediaId: string; nombreArchivo: string;
}): Record<string, unknown> {
    const base = armarPayloadPlantilla({
        toWaId: p.toWaId, plantilla: PLANTILLA_INFORME, idioma: p.idioma, variables: p.variables, tokenBoton: null,
    });
    base.template.components.unshift({
        type: 'header',
        parameters: [{ type: 'document', document: { id: p.mediaId, filename: p.nombreArchivo } }],
    });
    return base;
}

/** ¿Los componentes aprobados son los que este envío sabe llenar? (encabezado DOCUMENTO + 3 variables) */
export function plantillaCompatible(components: any[] | null | undefined): boolean {
    const comps = components ?? [];
    const header = comps.find((c: any) => String(c?.type).toUpperCase() === 'HEADER');
    const body = comps.find((c: any) => String(c?.type).toUpperCase() === 'BODY');
    const nums = [...String(body?.text ?? '').matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
    return String(header?.format).toUpperCase() === 'DOCUMENT' && nums.length > 0 && Math.max(...nums) === 3;
}

/** Enlace para abrir el chat desde el WhatsApp de quien lo manda a mano (null sin celular). */
export function enlaceWaMe(tel: string | null | undefined, texto: string): string | null {
    const wa = aWaId(tel);
    return wa ? `https://wa.me/${wa}?text=${encodeURIComponent(texto)}` : null;
}

// ─── Freno de abuso (en memoria, por proceso) ───────────────────────────────
// Contra el dedo pegado o un script; el tope real lo pone Meta en la WABA.

export const LIMITES_ENVIO = {
    porUsuario: { max: 120, ventanaMs: 10 * 60_000 },
    porEscuela: { max: 300, ventanaMs: 60 * 60_000 },
};

const eventos = new Map<string, number[]>();

export function tomarCupoEnvio(userId: string, schoolId: string, ahora = Date.now()): string | null {
    const claves: [string, { max: number; ventanaMs: number }, string][] = [
        [`u:${userId}`, LIMITES_ENVIO.porUsuario, 'Enviaste muchos informes seguidos. Espera unos minutos.'],
        [`e:${schoolId}`, LIMITES_ENVIO.porEscuela, 'La escuela envió muchos informes en la última hora. Intenta más tarde.'],
    ];
    for (const [k, lim, texto] of claves) {
        const vivos = (eventos.get(k) ?? []).filter((t) => ahora - t < lim.ventanaMs);
        eventos.set(k, vivos);
        if (vivos.length >= lim.max) return texto;
    }
    for (const [k] of claves) eventos.get(k)!.push(ahora);
    return null;
}

/** Para pruebas. */
export function reiniciarCuposEnvio(): void { eventos.clear(); }
