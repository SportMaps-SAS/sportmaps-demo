/**
 * Retoma tras el silencio por la escuela (Monster's Volley Club, 2026-12-01).
 *
 * Caso real: el club le escribió a una mamá a las 22:42; a las 08:06 ella preguntó el valor y si podía pagar
 * en la tarde. El modo discreto calló al bot (la escuela había escrito hace menos de 12 h) y nadie del club
 * contestó. Decisión del dueño del producto: **si la familia escribe y nadie del club le contesta en
 * RETOMA_MIN minutos (15), el bot retoma y responde ESE mensaje**. Mientras el club esté escribiendo de
 * verdad (escribió después del mensaje de la familia, o en los últimos RETOMA_MIN), el bot no se mete.
 *
 * Cómo funciona:
 *  1. El turno del entrante se calla como siempre (nada cambia en el webhook).
 *  2. Un tick cada 2 minutos (maintenance.job) busca, SOLO en las integraciones de
 *     `WHATSAPP_RETOMA_INTEGRACIONES`, las conversaciones cuyo último mensaje es una pregunta de la familia que
 *     quedó sin dueño dentro de un silencio (`entrantesSinDuenoEnSilencio`, la misma regla del vigilante) y
 *     lleva ≥ RETOMA_MIN sin respuesta. Con 2 min de tick, la retoma sale entre los 15 y los 17 min.
 *  3. Reserva la retoma con un UPDATE condicional sobre el entrante (`payload.retoma_silencio_at`): una sola
 *     por mensaje, aunque corran varios BFF.
 *  4. Corre el turno NORMAL del bot sobre ese mensaje (`runBotTurn`, o `atenderDesconocido` para un
 *     desconocido) dentro de `correrComoRetoma`. Mientras ese contexto está puesto, las verificaciones de
 *     silencio por la escuela (inicio del turno, `deliver`, diálogo del equipo) solo callan si el club
 *     escribió DESPUÉS del entrante o en los últimos RETOMA_MIN (`clubSigueEnLaCharla`). Todo lo demás del
 *     turno (dinero solo desde datos, nunca «aprobado», tomada, bot apagado…) queda igual.
 *
 * Disk IO: sin `WHATSAPP_RETOMA_INTEGRACIONES` no se lee nada. Con la env, en estado estable sin candidatas
 * son 2 consultas por vuelta (ajustes + conversaciones): lo ya descartado queda en un caché en memoria por
 * `conversación|last_inbound_at` y no se vuelve a leer hasta que la familia escriba otra vez.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { supabase } from '../config/supabase';
import { esCierreSuelto, esHumanoDeLaEscuela, type FilaReciente } from './whatsapp-reglas-turno';
import { escritoPorLaEscuela } from './whatsapp-modo-discreto';
import {
    entrantesSinDuenoEnSilencio, esAvisoDePago, esMensajeHumanoReal, esPreguntaQueEsperaRespuesta,
} from './whatsapp-silencio-conversacion';
import { esMarcaNoFamilia } from './whatsapp-tipo-contacto';
import type { WhatsAppIntegration } from './whatsapp.service';

// ─── Configuración ───────────────────────────────────────────────────────────

/** Integraciones con la retoma prendida (`WHATSAPP_RETOMA_INTEGRACIONES`, ids separados por coma). */
export function integracionesConRetoma(env: NodeJS.ProcessEnv = process.env): string[] {
    return [...new Set(String(env.WHATSAPP_RETOMA_INTEGRACIONES ?? '')
        .split(',').map((s) => s.trim()).filter(Boolean))];
}

/**
 * Minutos sin respuesta del club antes de retomar (`WHATSAPP_RETOMA_DISCRETO_MIN`, 15 por defecto).
 * NO es `WHATSAPP_RETOMA_MIN`: ese nombre ya lo usa la retoma vieja del modo completo (whatsapp-reglas-turno,
 * `RETOMA_MIN`, 30 min) y compartirlo movería las dos a la vez.
 */
export function minutosDeRetoma(env: NodeJS.ProcessEnv = process.env): number {
    const n = Number(env.WHATSAPP_RETOMA_DISCRETO_MIN);
    return Number.isFinite(n) && n >= 5 ? n : 15;
}

/** Solo se retoman entrantes de estas últimas horas (y la ventana de 24 h de Meta queda holgada). */
export const RETOMA_SILENCIO_VENTANA_HORAS = 6;
/** Tope de retomas por vuelta: cada una puede esperar el candado de la conversación. */
const MAX_RETOMAS_POR_VUELTA = 5;
/** Marca en el payload del entrante: la retoma de este mensaje ya se hizo (o se intentó). */
export const MARCA_RETOMA = 'retoma_silencio_at';

// ─── Contexto del turno de retoma ────────────────────────────────────────────

export interface RetomaEnCurso {
    waMessageId: string;
    /** Momento (ms) del entrante que se retoma. */
    entranteMs: number;
    minutos: number;
}

const retomaDelTurno = new AsyncLocalStorage<RetomaEnCurso>();

/** La retoma en curso (dentro de `correrComoRetoma`), o undefined en un turno normal. */
export function retomaEnCurso(): RetomaEnCurso | undefined {
    return retomaDelTurno.getStore();
}

/** Corre `fn` como el turno de retoma de un entrante. */
export function correrComoRetoma<T>(r: RetomaEnCurso, fn: () => Promise<T>): Promise<T> {
    return retomaDelTurno.run(r, fn);
}

const momento = (f: FilaReciente) => new Date(f.wa_timestamp || f.created_at || 0).getTime();

/**
 * ¿Este saliente lo escribió una persona del club? La unión de las tres lecturas que usa el bot
 * (P4 `esHumanoDeLaEscuela`, modo discreto `escritoPorLaEscuela`, diálogo del equipo `esMensajeHumanoReal`):
 * en la retoma, ante la duda, es el club.
 */
export function esDelClubParaRetoma(f: FilaReciente, filas: readonly FilaReciente[]): boolean {
    return esHumanoDeLaEscuela(f) || escritoPorLaEscuela(f, filas) || esMensajeHumanoReal(f, filas);
}

/**
 * La verificación de silencio RELAJADA de la retoma, pura: el club está escribiendo de verdad si escribió
 * DESPUÉS del entrante que se retoma, o en los últimos `minutos`. Entonces el bot no se mete.
 */
export function clubSigueEnLaCharla(
    filas: readonly FilaReciente[], r: Pick<RetomaEnCurso, 'entranteMs' | 'minutos'>, ahora = Date.now(),
): boolean {
    const desde = ahora - r.minutos * 60_000;
    return filas.some((f) => {
        if (!esDelClubParaRetoma(f, filas)) return false;
        const t = momento(f);
        return t > r.entranteMs || t >= desde;
    });
}

// ─── La decisión, pura ───────────────────────────────────────────────────────

export interface ConversacionRetoma {
    id: string;
    integration_id: string;
    contact_wa_id: string;
    parent_id: string | null;
    contact_kind: string | null;
    tomada_por?: string | null;
    tomada_hasta?: string | null;
    last_inbound_at?: string | null;
}

export type DecisionRetoma =
    | { retomar: true; fila: FilaReciente; entranteMs: number }
    | { retomar: false; motivo: string };

/** Marcas de una campaña en el payload de un saliente (la plantilla y las respuestas de su flujo). */
function esDeCampana(f: FilaReciente): boolean {
    const p = f.payload ?? {};
    return Boolean(p.campana || p.campana_id || p.campaign_id || p.campaign)
        || /^campana/.test(String(p.step ?? ''));
}

const TIPOS_SIN_CONVERSACION = new Set(['reaction', 'sticker']);
const esAutomatico = (f: FilaReciente) => f.payload?.automatico === true || f.payload?.automatico === 'true';

/**
 * ¿Este mensaje cuenta para saber «quién habló último»? Se ignoran reacciones y stickers, y el saludo
 * automático de la app (automático SIN `step`). Un saliente con `step` —del bot, de un job o del flujo de una
 * campaña, aunque vaya marcado `automatico`— SÍ cuenta: es una respuesta.
 */
function cuentaParaElUltimo(f: FilaReciente): boolean {
    if (TIPOS_SIN_CONVERSACION.has(String(f.type ?? ''))) return false;
    if (f.direction === 'outbound' && esAutomatico(f) && !f.payload?.step) return false;
    return true;
}

/** El último mensaje que cuenta (ver `cuentaParaElUltimo`). Pura. */
function ultimoQueCuenta(filas: readonly FilaReciente[]): FilaReciente | undefined {
    let u: FilaReciente | undefined;
    for (const f of filas) if (cuentaParaElUltimo(f) && (!u || momento(f) >= momento(u))) u = f;
    return u;
}

/**
 * Filtro barato (sin la historia del silencio): ¿el último mensaje que cuenta es un entrante de texto de la
 * familia, con id, sin marcar, que pide algo (pregunta o aviso de pago), dentro de [minutos, ventana]?
 * Devuelve el motivo para descartar, o null si pasa. Pura.
 */
export function prefiltroRetoma(filas: readonly FilaReciente[], ahora: number, minutos: number): string | null {
    const u = ultimoQueCuenta(filas);
    if (!u || u.direction !== 'inbound') return 'ultimo_no_es_de_la_familia';
    if (String(u.type ?? 'text') !== 'text') return 'no_es_texto';
    if (!u.wa_message_id) return 'sin_id';
    if (u.payload?.[MARCA_RETOMA]) return 'ya_retomado';
    const texto = (u.text_body || '').trim();
    if (!texto || esCierreSuelto(texto)) return 'cierre_suelto';
    if (!esPreguntaQueEsperaRespuesta(texto) && !esAvisoDePago(u)) return 'no_pide_nada';
    const edad = ahora - momento(u);
    if (edad > RETOMA_SILENCIO_VENTANA_HORAS * 3600_000) return 'viejo';
    if (edad < minutos * 60_000) return 'muy_pronto';
    return null;
}

/**
 * ¿Se retoma esta conversación ahora? Pura. `filas`: sus mensajes recientes (las últimas
 * RETOMA_SILENCIO_VENTANA_HORAS más las horas del silencio hacia atrás), en cualquier orden.
 *
 * Se retoma el ÚLTIMO entrante de la familia cuando: es texto; es una pregunta o un aviso de pago que llegó
 * dentro de un silencio por la escuela (12 h familia / 72 h desconocido, `entrantesSinDuenoEnSilencio`) y
 * nadie —ni el club, ni el bot, ni un flujo automático con `step`— le contestó después; lleva ≥ `minutos` y
 * menos de la ventana; no es un cierre suelto; llegó con el bot ya encendido; no responde a una campaña; no se
 * retomó antes; la conversación no está tomada, no es de staff ni personal, y el contacto no está dado de baja.
 */
export function decidirRetomaTrasSilencio(p: {
    conv: ConversacionRetoma;
    filas: readonly FilaReciente[];
    ahora: number;
    minutos: number;
    /** Desde cuándo está encendido el bot (ms), o null si no se sabe. */
    encendidoDesde?: number | null;
    dadoDeBaja?: boolean;
}): DecisionRetoma {
    const no = (motivo: string): DecisionRetoma => ({ retomar: false, motivo });
    const { conv, ahora, minutos } = p;
    if (conv.tomada_por && (!conv.tomada_hasta || new Date(conv.tomada_hasta).getTime() > ahora)) return no('tomada');
    if (esMarcaNoFamilia(conv.contact_kind) || conv.contact_kind === 'staff') return no('no_es_cliente');
    if (p.dadoDeBaja) return no('dado_de_baja');

    const orden = p.filas.slice().sort((a, b) => momento(a) - momento(b));
    const previo = prefiltroRetoma(orden, ahora, minutos);
    if (previo) return no(previo);
    const ultimo = ultimoQueCuenta(orden)!;

    const sueltos = entrantesSinDuenoEnSilencio(orden, ahora, { desconocido: !conv.parent_id, minutosDeGracia: minutos });
    const elegido = sueltos[sueltos.length - 1];
    if (!elegido) return no('sin_pregunta_en_silencio');
    const fila = elegido.fila;
    if (fila !== ultimo) return no('escribio_algo_despues');

    const t = momento(fila);
    if (ahora - t >= 24 * 3600_000 - 10 * 60_000) return no('ventana_cerrada');
    if (p.encendidoDesde && t < p.encendidoDesde) return no('antes_de_encender');

    // Respuesta a una campaña: la atiende su propio flujo. Se mira el saliente anterior INCLUIDOS los
    // automáticos (la plantilla de la campaña y las respuestas de su flujo se graban `automatico: true`).
    const salienteAnterior = orden.filter((f) => f.direction === 'outbound' && momento(f) <= t).pop();
    if (salienteAnterior && esDeCampana(salienteAnterior)) return no('campana');

    if (clubSigueEnLaCharla(orden, { entranteMs: t, minutos }, ahora)) return no('club_atendiendo');
    return { retomar: true, fila, entranteMs: t };
}

/** Motivos que no cambian para ESE entrante: se recuerdan para no releer la historia cada vuelta. */
const MOTIVOS_ESTABLES = new Set([
    'ultimo_no_es_de_la_familia', 'no_es_texto', 'sin_id', 'ya_retomado', 'cierre_suelto', 'no_pide_nada', 'viejo',
    'sin_pregunta_en_silencio', 'escribio_algo_despues', 'ventana_cerrada', 'antes_de_encender', 'campana',
    'club_atendiendo', 'no_es_cliente', 'ya_no_es_el_ultimo', 'reservada_por_otro',
]);

// ─── El tick ─────────────────────────────────────────────────────────────────

export type FilaConConversacion = FilaReciente & { conversation_id: string };

export interface DepsRetomaSilencio {
    /** Ajustes del bot por integración: encendido y desde cuándo (ms, `updated_at` de los ajustes). */
    ajustes: (integrationIds: string[]) => Promise<Map<string, { encendido: boolean; desde: number | null }>>;
    /** Conversaciones de esas integraciones con último entrante dentro de [desde, hasta], las más nuevas primero. */
    conversaciones: (integrationIds: string[], desdeIso: string, hastaIso: string) => Promise<ConversacionRetoma[]>;
    /** Mensajes de esas conversaciones desde `desdeIso` (una consulta). */
    mensajes: (conversationIds: string[], desdeIso: string) => Promise<FilaConConversacion[]>;
    /** Contactos dados de baja (clave `integration_id|contact_wa_id`). */
    bajas: (convs: ConversacionRetoma[]) => Promise<Set<string>>;
    /** wa_message_id del último entrante de la conversación (re-verificación justo antes de correr). */
    ultimoEntrante: (conversationId: string) => Promise<string | null>;
    /** Reserva la retoma del entrante (relee el payload y UPDATE condicional). true = esta vuelta la hace. */
    reservar: (conversationId: string, fila: FilaReciente, ahora: number) => Promise<boolean>;
    /** Corre el turno normal del bot sobre el entrante (ya dentro de `correrComoRetoma`). */
    correr: (conv: ConversacionRetoma, fila: FilaReciente) => Promise<'familia' | 'desconocido' | 'no_atiende'>;
    /** ¿Salió algún mensaje con `payload.retoma_de` = ese entrante? */
    salioRetoma: (conversationId: string, waMessageId: string) => Promise<boolean>;
}

export interface ResumenRetomaSilencio {
    /** Conversaciones devueltas por la consulta y no descartadas antes (caché). */
    revisadas: number;
    candidatas: number;
    retomadas: number;
    motivos: Record<string, number>;
}

let corriendo = false;

/**
 * Caché negativo en memoria (TTL = la ventana): clave `conversación|last_inbound_at` → descartada. Mientras la
 * familia no escriba de nuevo, `last_inbound_at` no cambia y la conversación no se vuelve a leer.
 */
const descartadas = new Map<string, number>();
const claveCache = (c: ConversacionRetoma) => `${c.id}|${c.last_inbound_at ?? ''}`;
function recordarDescarte(c: ConversacionRetoma, ahora: number): void {
    descartadas.set(claveCache(c), ahora + RETOMA_SILENCIO_VENTANA_HORAS * 3600_000);
    if (descartadas.size > 5000) for (const [k, v] of descartadas) if (v <= ahora) descartadas.delete(k);
}
function descartadaAntes(c: ConversacionRetoma, ahora: number): boolean {
    const v = descartadas.get(claveCache(c));
    if (v === undefined) return false;
    if (v <= ahora) { descartadas.delete(claveCache(c)); return false; }
    return true;
}

/** Arranque de este proceso (ms): lo anterior a un deploy o reinicio no se retoma de golpe. */
const ARRANQUE_DEL_PROCESO = Date.now() - Math.round(process.uptime() * 1000);

/**
 * Una vuelta (cada 2 min). Sin `WHATSAPP_RETOMA_INTEGRACIONES` no lee nada. En estado estable sin candidatas:
 * ajustes + conversaciones; los mensajes de las 6 h solo de las conversaciones con un entrante NUEVO (no
 * descartado antes), y la historia del silencio hacia atrás solo para las que pasan el prefiltro barato.
 * Nunca lanza.
 */
export async function revisarRetomasTrasSilencio(
    opciones: { ahora?: number; env?: NodeJS.ProcessEnv; deps?: Partial<DepsRetomaSilencio>; arranque?: number } = {},
): Promise<ResumenRetomaSilencio> {
    const r: ResumenRetomaSilencio = { revisadas: 0, candidatas: 0, retomadas: 0, motivos: {} };
    const env = opciones.env ?? process.env;
    const ids = integracionesConRetoma(env);
    if (!ids.length || corriendo) return r;
    corriendo = true;
    try {
        const d: DepsRetomaSilencio = { ...DEPS, ...(opciones.deps ?? {}) };
        const ahora = opciones.ahora ?? Date.now();
        const arranque = opciones.arranque ?? ARRANQUE_DEL_PROCESO;
        const minutos = minutosDeRetoma(env);
        const contar = (m: string) => { r.motivos[m] = (r.motivos[m] ?? 0) + 1; };
        const descartar = (c: ConversacionRetoma, m: string) => {
            contar(m);
            if (MOTIVOS_ESTABLES.has(m)) recordarDescarte(c, ahora);
        };

        const ajustes = await d.ajustes(ids);
        const encendidas = ids.filter((id) => ajustes.get(id)?.encendido === true);
        if (!encendidas.length) return r;

        const desdeVentana = ahora - RETOMA_SILENCIO_VENTANA_HORAS * 3600_000;
        const convs = (await d.conversaciones(encendidas, new Date(desdeVentana).toISOString(),
            new Date(ahora - minutos * 60_000).toISOString())).filter((c) => !descartadaAntes(c, ahora));
        r.revisadas = convs.length;
        if (!convs.length) return r;

        // 1. Prefiltro barato con las 6 h (una consulta por lote): reglas puras que no necesitan la historia.
        const recientes = agrupar(await d.mensajes(convs.map((c) => c.id), new Date(desdeVentana).toISOString()));
        const preliminares = convs.filter((c) => {
            const m = prefiltroRetoma(recientes.get(c.id) ?? [], ahora, minutos);
            if (m) descartar(c, m);
            return !m;
        });
        if (!preliminares.length) return r;

        // 2. Para esas pocas: la historia del silencio hacia atrás (72 h si hay algún desconocido) y las bajas.
        const horasAtras = preliminares.some((c) => !c.parent_id) ? 72 : 12;
        const historia = agrupar(await d.mensajes(preliminares.map((c) => c.id),
            new Date(desdeVentana - horasAtras * 3600_000).toISOString()));
        const bajas = await d.bajas(preliminares);

        for (const conv of preliminares) {
            if (r.retomadas >= MAX_RETOMAS_POR_VUELTA) break;
            try {
                const desde = ajustes.get(conv.integration_id)?.desde ?? null;
                const dec = decidirRetomaTrasSilencio({
                    conv, filas: historia.get(conv.id) ?? [], ahora, minutos,
                    // Encendido desde: lo más reciente entre el último cambio de ajustes y el arranque del proceso.
                    encendidoDesde: Math.max(desde ?? 0, arranque) || null,
                    dadoDeBaja: bajas.has(`${conv.integration_id}|${conv.contact_wa_id}`),
                });
                if (!dec.retomar) { descartar(conv, dec.motivo); continue; }
                r.candidatas++;
                const waMessageId = String(dec.fila.wa_message_id);
                // Con `inmediato` no se mira si hay un entrante más nuevo: se re-verifica acá.
                if ((await d.ultimoEntrante(conv.id)) !== waMessageId) { descartar(conv, 'ya_no_es_el_ultimo'); continue; }
                // Una sola retoma por entrante, aunque corran varios BFF: se reserva ANTES de correr.
                if (!(await d.reservar(conv.id, dec.fila, ahora))) { descartar(conv, 'reservada_por_otro'); continue; }
                recordarDescarte(conv, ahora);
                const quien = await correrComoRetoma({ waMessageId, entranteMs: dec.entranteMs, minutos },
                    () => d.correr(conv, dec.fila));
                if (quien === 'no_atiende') { contar('no_atiende'); continue; }
                // Solo cuenta si de verdad salió algo marcado con `retoma_de` (el turno puede callar o dejar borrador).
                if (!(await d.salioRetoma(conv.id, waMessageId))) { contar('turno_sin_envio'); continue; }
                r.retomadas++;
                console.info('[wa-retoma-silencio] el club no contestó; el bot retomó el mensaje',
                    { conversationId: conv.id, quien, minutos: Math.floor((ahora - dec.entranteMs) / 60_000) });
            } catch (err: any) {
                console.warn('[wa-retoma-silencio] no se pudo retomar una conversación', { conversationId: conv.id, err: err?.message });
            }
        }
    } catch (err: any) {
        console.warn('[wa-retoma-silencio] la vuelta falló', { err: err?.message });
    } finally {
        corriendo = false;
    }
    return r;
}

function agrupar(filas: readonly FilaConConversacion[]): Map<string, FilaReciente[]> {
    const m = new Map<string, FilaReciente[]>();
    for (const f of filas) {
        const l = m.get(f.conversation_id);
        if (l) l.push(f); else m.set(f.conversation_id, [f]);
    }
    return m;
}

const COLUMNAS_MENSAJE = 'conversation_id, wa_message_id, direction, type, text_body, payload, ai_generated, wa_timestamp, created_at';

const DEPS: DepsRetomaSilencio = {
    async ajustes(integrationIds) {
        const { data, error } = await supabase.from('whatsapp_settings')
            .select('integration_id, ai_enabled, updated_at').in('integration_id', integrationIds);
        const m = new Map<string, { encendido: boolean; desde: number | null }>();
        if (error || !Array.isArray(data)) return m;
        for (const a of data as any[]) {
            // `updated_at` de los ajustes como «encendido desde» (no hay columna propia; sin migración): un cambio
            // cualquiera de los ajustes también lo mueve, y eso solo deja de retomar lo anterior. Conservador.
            const desde = a.updated_at ? new Date(a.updated_at).getTime() : null;
            m.set(a.integration_id, { encendido: a.ai_enabled === true, desde: Number.isFinite(desde) ? desde : null });
        }
        return m;
    },
    async conversaciones(integrationIds, desdeIso, hastaIso) {
        const { data, error } = await supabase.from('whatsapp_conversations')
            .select('id, integration_id, contact_wa_id, parent_id, contact_kind, tomada_por, tomada_hasta, last_inbound_at')
            .in('integration_id', integrationIds)
            .gte('last_inbound_at', desdeIso)
            .lte('last_inbound_at', hastaIso)
            .order('last_inbound_at', { ascending: false })
            .limit(200);
        return error || !Array.isArray(data) ? [] : (data as ConversacionRetoma[]);
    },
    async mensajes(conversationIds, desdeIso) {
        if (!conversationIds.length) return [];
        const { data, error } = await supabase.from('whatsapp_messages')
            .select(COLUMNAS_MENSAJE)
            .in('conversation_id', conversationIds)
            .gte('created_at', desdeIso)
            .order('created_at', { ascending: false })
            .limit(3000);
        return error || !Array.isArray(data) ? [] : (data as FilaConConversacion[]);
    },
    async bajas(convs) {
        const s = new Set<string>();
        if (!convs.length) return s;
        const { data, error } = await supabase.from('whatsapp_optins')
            .select('integration_id, contact_wa_id, opted_in_at, opted_out_at')
            .in('integration_id', [...new Set(convs.map((c) => c.integration_id))])
            .in('contact_wa_id', [...new Set(convs.map((c) => c.contact_wa_id))]);
        // Ante el error, como si todos estuvieran de baja: la retoma es un extra, no se arriesga.
        if (error || !Array.isArray(data)) {
            for (const c of convs) s.add(`${c.integration_id}|${c.contact_wa_id}`);
            return s;
        }
        for (const o of data as any[]) {
            if (!o.opted_out_at) continue;
            if (!o.opted_in_at || new Date(o.opted_out_at) >= new Date(o.opted_in_at)) s.add(`${o.integration_id}|${o.contact_wa_id}`);
        }
        return s;
    },
    async ultimoEntrante(conversationId) {
        const { data, error } = await supabase.from('whatsapp_messages')
            .select('wa_message_id, type')
            .eq('conversation_id', conversationId)
            .eq('direction', 'inbound')
            .order('created_at', { ascending: false })
            .limit(5);
        if (error || !Array.isArray(data)) return null;
        // Reacciones y stickers no cuentan como mensaje nuevo.
        const u = (data as any[]).find((m) => !TIPOS_SIN_CONVERSACION.has(String(m.type ?? '')));
        return (u?.wa_message_id as string | undefined) ?? null;
    },
    async reservar(conversationId, fila, ahora) {
        if (!fila.wa_message_id) return false;
        // El payload se relee JUSTO antes (no el leído al inicio de la vuelta) para no pisar lo que otro proceso le
        // haya agregado. Residual sin migración: una escritura de otro proceso entre esta lectura y el UPDATE
        // (milisegundos) se perdería; sin jsonb_set por PostgREST no hay forma de cerrarlo del todo.
        const { data: actual, error: errLeer } = await supabase.from('whatsapp_messages')
            .select('payload')
            .eq('conversation_id', conversationId)
            .eq('wa_message_id', fila.wa_message_id)
            .maybeSingle();
        if (errLeer || !actual) return false;
        const payload = ((actual as any).payload ?? {}) as Record<string, unknown>;
        if (payload[MARCA_RETOMA]) return false;
        const { data, error } = await supabase.from('whatsapp_messages')
            .update({ payload: { ...payload, [MARCA_RETOMA]: new Date(ahora).toISOString() } })
            .eq('conversation_id', conversationId)
            .eq('wa_message_id', fila.wa_message_id)
            .is(`payload->>${MARCA_RETOMA}`, null)
            .select('id');
        return !error && Array.isArray(data) && data.length > 0;
    },
    async correr(conv, fila) {
        const { data: integ } = await supabase.from('school_whatsapp_integrations')
            .select('*').eq('id', conv.integration_id).eq('status', 'active').maybeSingle();
        if (!integ) return 'no_atiende';
        const integration = integ as WhatsAppIntegration;
        const [{ debeAtender }, bot, { correrTurnoAgrupado }, { conContextoLlm }] = await Promise.all([
            import('./whatsapp-atencion.service'),
            import('./whatsapp-bot.service'),
            import('./whatsapp-turno-agrupado.service'),
            import('./llm-usage.service'),
        ]);
        // El mismo filtro del webhook: a quién le contesta el asistente (staff y personal nunca).
        const dec = await debeAtender(integration, conv.id, conv.contact_wa_id);
        const texto = (fila.text_body || '').trim();
        const waMessageId = String(fila.wa_message_id);
        return conContextoLlm({ schoolId: integration.school_id, conversationId: conv.id, feature: 'bot' }, async () => {
            if (dec.atender) {
                // Sin espera de ráfaga (ya pasó) y con el candado de la conversación. El «¿hay un entrante más
                // nuevo?» que se salta `inmediato` lo re-verifica el tick justo antes (`ultimoEntrante`).
                await correrTurnoAgrupado({
                    conversationId: conv.id, waMessageId, inmediato: true,
                    correr: () => bot.runBotTurn(integration, conv.id, conv.contact_wa_id, texto, waMessageId, false, null, { origen: 'texto' }),
                });
                return 'familia' as const;
            }
            if (dec.botEncendido && !dec.tomada && dec.tipo === 'desconocido') {
                await correrTurnoAgrupado({
                    conversationId: conv.id, waMessageId, inmediato: true,
                    correr: async () => { await bot.atenderDesconocido(integration, conv.id, conv.contact_wa_id, texto, null); },
                });
                return 'desconocido' as const;
            }
            return 'no_atiende' as const;
        });
    },
    async salioRetoma(conversationId, waMessageId) {
        const { data, error } = await supabase.from('whatsapp_messages')
            .select('id')
            .eq('conversation_id', conversationId)
            .eq('direction', 'outbound')
            .eq('payload->>retoma_de', waMessageId)
            .limit(1);
        return !error && Array.isArray(data) && data.length > 0;
    },
};

/** Solo tests. */
export function _reiniciarRetomaSilencio(): void { corriendo = false; descartadas.clear(); }
