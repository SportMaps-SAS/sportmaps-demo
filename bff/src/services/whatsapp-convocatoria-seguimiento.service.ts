/**
 * Seguimiento a quien RECIBIÓ la convocatoria y no contestó (2026-12-01, embudo de convocatorias de Monster:
 * 244 personas, 7 comprobantes, 4 pagos; 66 de 90 que recibieron el precio nunca vieron «cómo pagar»).
 *
 * El seguimiento de ~20 h existente (`whatsapp-prospecto-seguimiento.service`) trabaja sobre LEADS
 * (`school_signup_leads`), y quien solo recibió la convocatoria no es lead hasta que da su nombre al inscribirse:
 * no lo cubría. Este va sobre la CONVERSACIÓN, dentro de la ventana de 24 h (texto libre, sin plantilla):
 *
 *  - Etapa 2 h: el último mensaje de la persona tiene entre 2 y 6 h. Etapa 20 h: entre 19 y 23 h (la ventana sigue
 *    abierta). Una vez por etapa (la marca es el propio saliente con su `step`, que se lee en la misma consulta).
 *  - SOLO si lo último que el bot le mandó fue la pregunta de la acción de la convocatoria («¿Qué quieres hacer?»,
 *    con [Quiero inscribirme][Cómo pagar][Hablar con alguien]) o uno de estos recordatorios, y la persona no ha
 *    escrito después. Cualquier otro mensaje del bot (la inscripción, «la escuela te escribe», una respuesta)
 *    quiere decir que la conversación siguió y no se le recuerda nada.
 *  - Nunca si el club escribió en la conversación (una persona atiende), si está tomada, el bot apagado o el número
 *    dado de baja («No recibir más»).
 *  - Horario de la Ley 2300 (`dentroDeHorarioDeCobranza`): lun–vie 7–19, sáb 8–15, nunca domingos ni festivos.
 *  - Solo si la convocatoria que vio sigue vigente en los datos; el texto no trae valores ni promete cupo.
 *
 * Disk IO: una lectura de conversaciones por corrida y UNA de mensajes con `in(conversation_id)` (sin N+1); solo los
 * finalistas (pocos) leen bot encendido / tomada / baja. Tope por corrida. Nunca lanza.
 */
import { supabase } from '../config/supabase';
import type { WhatsAppIntegration } from './whatsapp.service';
import { dentroDeHorarioDeCobranza } from './whatsapp-plantillas.service';
import {
    FLUJO_PUERTA, PASO_PUERTA_OFERTA, PASO_SEGUIMIENTO_CONVOCATORIA_2H, PASO_SEGUIMIENTO_CONVOCATORIA_20H,
} from './whatsapp-puerta-desconocido';

export type EtapaConvocatoria = '2h' | '20h';

/** Rangos (horas desde su último mensaje) de cada etapa. */
export const ETAPAS: Record<EtapaConvocatoria, { desdeH: number; hastaH: number }> = {
    '2h': { desdeH: 2, hastaH: 6 },
    '20h': { desdeH: 19, hastaH: 23 },
};
const TOPE_POR_CORRIDA = 25;

/** Un saliente de la conversación, con solo lo que hace falta. */
export interface SalienteLigero {
    created_at: string;
    ai_generated: boolean | null;
    type: string | null;
    step: string | null;
    flujo: string | null;
    paso_puerta: string | null;
    /** `datos_puerta.ultimoPaso`: en qué iba la convocatoria cuando salió. */
    ultimo_paso: string | null;
    automatico?: string | null;
}

export interface ConversacionCandidata {
    id: string;
    integrationId: string;
    contactWaId: string;
    lastInboundAt: string | null;
}

const t = (f: SalienteLigero) => new Date(f.created_at || 0).getTime();

/**
 * ¿Toca un recordatorio y de cuál etapa? Pura. `salientes`: los de las últimas 24 h, en cualquier orden.
 * Motivo en texto para el log cuando no.
 */
export function etapaQueToca(
    conv: Pick<ConversacionCandidata, 'lastInboundAt'>, salientes: SalienteLigero[], ahora: Date,
): { etapa: EtapaConvocatoria | null; motivo: string } {
    if (!dentroDeHorarioDeCobranza(ahora)) return { etapa: null, motivo: 'fuera_de_horario' };
    const ultimo = conv.lastInboundAt ? new Date(conv.lastInboundAt).getTime() : NaN;
    if (Number.isNaN(ultimo)) return { etapa: null, motivo: 'sin_entrante' };
    const edadH = (ahora.getTime() - ultimo) / 3600_000;
    const ordenados = [...salientes].sort((a, b) => t(b) - t(a));
    // Una persona del club escribió (celular o buzón; no un automático ni una plantilla): la conversación es suya.
    if (ordenados.some((f) => f.ai_generated === false && f.type !== 'template' && !f.step
        && !(f.automatico === 'true'))) return { etapa: null, motivo: 'escuela_atendiendo' };
    const vio2h = ordenados.some((f) => f.step === PASO_SEGUIMIENTO_CONVOCATORIA_2H);
    const vio20h = ordenados.some((f) => f.step === PASO_SEGUIMIENTO_CONVOCATORIA_20H);
    // El seguimiento de ~20 h de leads (`prospecto_seguimiento_20h`) también cae en esa ventana: si ya salió, este no
    // se suma (dos mensajes de seguimiento a la misma persona el mismo día).
    if (ordenados.some((f) => f.step === 'prospecto_seguimiento_20h')) return { etapa: null, motivo: 'ya_hubo_seguimiento_de_lead' };
    // Lo último del bot (sin contar nuestros recordatorios) debe ser la pregunta de la acción de la convocatoria.
    const ultimoDelBot = ordenados.find((f) => f.step && f.step !== PASO_SEGUIMIENTO_CONVOCATORIA_2H
        && f.step !== PASO_SEGUIMIENTO_CONVOCATORIA_20H);
    const esAccion = !!ultimoDelBot && ultimoDelBot.step === PASO_PUERTA_OFERTA && ultimoDelBot.flujo === FLUJO_PUERTA
        && ultimoDelBot.paso_puerta === 'oferta' && ultimoDelBot.ultimo_paso === 'accion';
    if (!esAccion) return { etapa: null, motivo: 'no_espera_la_accion' };
    // La persona no ha escrito después de esa pregunta (5 s de holgura por el orden de ingesta).
    if (ultimo > t(ultimoDelBot!) + 5000) return { etapa: null, motivo: 'ya_respondio' };
    if (vio20h) return { etapa: null, motivo: 'ya_enviado' };
    if (edadH >= ETAPAS['20h'].desdeH && edadH <= ETAPAS['20h'].hastaH) return { etapa: '20h', motivo: 'ok' };
    if (edadH >= ETAPAS['2h'].desdeH && edadH < ETAPAS['2h'].hastaH) {
        return vio2h ? { etapa: null, motivo: 'ya_enviado' } : { etapa: '2h', motivo: 'ok' };
    }
    return { etapa: null, motivo: 'fuera_de_rango' };
}

export interface DepsSeguimientoConvocatoria {
    /** Conversaciones sin identificar cuyo último entrante cae entre `desde` y `hasta` (ISO). */
    conversaciones: (desde: string, hasta: string) => Promise<ConversacionCandidata[]>;
    /** Salientes de las últimas 24 h de TODAS esas conversaciones, en UNA consulta. */
    salientes: (conversationIds: string[]) => Promise<Map<string, SalienteLigero[]>>;
    /**
     * De estas conversaciones, las que ALGUNA VEZ mandaron un comprobante o un pago (cualquier entrante imagen o
     * documento en los últimos 45 días), en UNA consulta. Ante un error, TODAS (no se escribe).
     */
    conComprobante: (conversationIds: string[]) => Promise<Set<string>>;
    puedeHablar: (integrationId: string, conversationId: string, waId: string) => Promise<boolean>;
    integracion: (integrationId: string) => Promise<WhatsAppIntegration | null>;
    /** ¿Es un prospecto (desconocido)? Excluye staff, proveedores y contactos personales. Solo se llama a los finalistas. */
    esProspecto: (integ: WhatsAppIntegration, conversationId: string, waId: string) => Promise<boolean>;
    /** Marca de envío antes de mandar (una vez por etapa y conversación, 24 h): false = otra corrida/instancia ya la tomó. */
    reservar: (conversationId: string, etapa: EtapaConvocatoria) => Promise<boolean>;
    /** false = el estado o la convocatoria ya no aplican. */
    enviar: (integ: WhatsAppIntegration, conversationId: string, waId: string, etapa: EtapaConvocatoria) => Promise<boolean>;
}

const DEPS: DepsSeguimientoConvocatoria = {
    async conversaciones(desde, hasta) {
        // Se parte de los salientes recientes con la pregunta de la acción de la convocatoria (UNA consulta acotada
        // por `created_at`, la más nueva primero) y de ahí, en UNA consulta más, las conversaciones (sin N+1).
        // Riesgo: `payload->>step` no tiene índice; lo acota `created_at` (24 h) y el límite. Si la tabla crece, un
        // índice parcial sobre ese step lo resolvería (requiere migración; no se hizo).
        const { data: msgs, error: errM } = await supabase.from('whatsapp_messages')
            .select('conversation_id')
            .eq('direction', 'outbound').eq('payload->>step', PASO_PUERTA_OFERTA)
            .gte('created_at', new Date(Date.now() - 24 * 3600_000).toISOString())
            .order('created_at', { ascending: false }).limit(600);
        if (errM || !Array.isArray(msgs) || !msgs.length) return [];
        const ids = [...new Set((msgs as any[]).map((m) => String(m.conversation_id)))].slice(0, 400);
        const { data, error } = await supabase.from('whatsapp_conversations')
            .select('id, integration_id, contact_wa_id, last_inbound_at')
            .in('id', ids)
            .is('parent_id', null)
            .gte('last_inbound_at', desde).lte('last_inbound_at', hasta)
            .order('last_inbound_at', { ascending: false })
            .limit(400);
        if (error || !Array.isArray(data)) return [];
        return (data as any[]).map((c) => ({
            id: c.id, integrationId: c.integration_id, contactWaId: c.contact_wa_id, lastInboundAt: c.last_inbound_at,
        }));
    },
    async salientes(ids) {
        const mapa = new Map<string, SalienteLigero[]>();
        if (!ids.length) return mapa;
        const desde = new Date(Date.now() - 24 * 3600_000).toISOString();
        const { data, error } = await supabase.from('whatsapp_messages')
            .select('conversation_id, created_at, ai_generated, type, step:payload->>step, flujo:payload->>flujo, '
                + 'paso_puerta:payload->>paso_puerta, ultimo_paso:payload->datos_puerta->>ultimoPaso, automatico:payload->>automatico')
            .in('conversation_id', ids).eq('direction', 'outbound').gte('created_at', desde)
            .order('created_at', { ascending: false }).limit(3000);
        if (error || !Array.isArray(data)) return mapa;
        for (const f of data as any[]) {
            const lista = mapa.get(f.conversation_id) ?? [];
            lista.push(f as SalienteLigero);
            mapa.set(f.conversation_id, lista);
        }
        return mapa;
    },
    async conComprobante(ids) {
        const con = new Set<string>();
        if (!ids.length) return con;
        const desde = new Date(Date.now() - 45 * 24 * 3600_000).toISOString();
        const { data, error } = await supabase.from('whatsapp_messages')
            .select('conversation_id')
            .in('conversation_id', ids).eq('direction', 'inbound').in('type', ['image', 'document'])
            .gte('created_at', desde).limit(2000);
        if (error || !Array.isArray(data)) return new Set(ids);
        for (const f of data as any[]) con.add(String(f.conversation_id));
        return con;
    },
    async puedeHablar(integrationId, conversationId, waId) {
        const [atencion, { conversacionTomada }, { estaDadoDeBaja }] = await Promise.all([
            import('./whatsapp-atencion.service'), import('./whatsapp-tomada.service'), import('./whatsapp-optin.service'),
        ]);
        if (!(await atencion.botEncendido(integrationId)) || await conversacionTomada(conversationId)
            || await estaDadoDeBaja(integrationId, waId)) return false;
        return true;
    },
    // Solo los finalistas: el staff, un proveedor o un contacto personal NO reciben recordatorios. Un desconocido (el
    // prospecto) sí; ante un error de clasificación, no se envía.
    async esProspecto(integ, conversationId, waId) {
        const { debeAtender } = await import('./whatsapp-atencion.service');
        const dec = await debeAtender(integ, conversationId, waId).catch(() => null);
        return !!dec && dec.tipo === 'desconocido';
    },
    async reservar(conversationId, etapa) {
        const { reservarPasoUnaVez } = await import('./whatsapp-bot.service');
        return reservarPasoUnaVez(conversationId,
            etapa === '2h' ? PASO_SEGUIMIENTO_CONVOCATORIA_2H : PASO_SEGUIMIENTO_CONVOCATORIA_20H, 24);
    },
    async integracion(integrationId) {
        const { data } = await supabase.from('school_whatsapp_integrations')
            .select('*').eq('id', integrationId).eq('status', 'active').maybeSingle();
        return (data as WhatsAppIntegration | null) ?? null;
    },
    async enviar(integ, conversationId, waId, etapa) {
        const { enviarRecordatorioDeConvocatoria } = await import('./whatsapp-bot.service');
        return enviarRecordatorioDeConvocatoria(integ, conversationId, waId, etapa);
    },
};

export interface ResumenSeguimientoConvocatoria { candidatas: number; enviados: number; omitidos: number; fallidos: number }

export async function runSeguimientoConvocatorias(
    opciones: { ahora?: Date; deps?: Partial<DepsSeguimientoConvocatoria> } = {},
): Promise<ResumenSeguimientoConvocatoria> {
    const d: DepsSeguimientoConvocatoria = { ...DEPS, ...(opciones.deps ?? {}) };
    const ahora = opciones.ahora ?? new Date();
    const r: ResumenSeguimientoConvocatoria = { candidatas: 0, enviados: 0, omitidos: 0, fallidos: 0 };
    // Fuera del horario de la ley no se lee nada.
    if (!dentroDeHorarioDeCobranza(ahora)) return r;
    try {
        const desde = new Date(ahora.getTime() - ETAPAS['20h'].hastaH * 3600_000).toISOString();
        const hasta = new Date(ahora.getTime() - ETAPAS['2h'].desdeH * 3600_000).toISOString();
        const convs = await d.conversaciones(desde, hasta);
        r.candidatas = convs.length;
        if (!convs.length) return r;
        const salientes = await d.salientes(convs.map((c) => c.id));
        // Una persona que alguna vez mandó un comprobante o un pago no recibe recordatorios de la convocatoria
        // (…0810 el 2026-12-01). Una sola consulta, solo de las que tocan.
        const tocan = convs.filter((c) => etapaQueToca(c, salientes.get(c.id) ?? [], ahora).etapa).map((c) => c.id);
        const conPago = tocan.length ? await d.conComprobante(tocan) : new Set<string>();
        for (const conv of convs) {
            if (r.enviados >= TOPE_POR_CORRIDA) break;
            try {
                const { etapa } = etapaQueToca(conv, salientes.get(conv.id) ?? [], ahora);
                if (!etapa) { r.omitidos++; continue; }
                if (conPago.has(conv.id)) { r.omitidos++; continue; }
                if (!(await d.puedeHablar(conv.integrationId, conv.id, conv.contactWaId))) { r.omitidos++; continue; }
                const integ = await d.integracion(conv.integrationId);
                if (!integ) { r.omitidos++; continue; }
                if (!(await d.esProspecto(integ, conv.id, conv.contactWaId))) { r.omitidos++; continue; }
                if (!(await d.reservar(conv.id, etapa))) { r.omitidos++; continue; }
                if (await d.enviar(integ, conv.id, conv.contactWaId, etapa)) r.enviados++;
                else r.omitidos++;
            } catch (e: any) {
                r.fallidos++;
                console.warn('[wa-seguimiento-convocatoria] falló', { conversationId: conv.id, err: e?.message });
            }
        }
    } catch (e: any) {
        console.warn('[wa-seguimiento-convocatoria] falló la corrida', { err: e?.message });
    }
    return r;
}
