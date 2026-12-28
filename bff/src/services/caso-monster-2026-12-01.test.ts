/**
 * Casos REALES de Monster del 2026-12-01 (bot «todo es todo»): una venta abierta (el Vacacional) solo retiene lo que es
 * de ella. Andamiaje copiado de caso-monster-venta-cede-a-convocatoria.test.ts (datos de Monster de las migraciones,
 * Supabase encadenable, Meta y el modelo mockeados). Teléfonos y nombres inventados.
 *
 *  1. «el día 5 tenemos el campeonato» + «¿Me podrían confirmar el precio del campeonato?» → respondió los precios del
 *     Vacacional. Sin torneo en el catálogo: «eso te lo confirma la escuela» + buzón; con un ítem de torneo: ESE ítem.
 *  2. «Me puedes enviar la dirección» ×2 → solo «Parque Pinar de Suba 2» dos veces. Ahora el lugar + la dirección de la
 *     sede y, la segunda vez, que la escuela comparte la ubicación (sin repetir idéntico).
 * 12. (retoma, 10:42) «…Me puedes enviar nuevamente la información para empezar a mediados de enero» → contestó el
 *     Vacacional (termina el 11-dic). Pide empezar en enero: la venta del Vacacional no lo retiene.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => {
    type Ops = [string, any[]][];
    const state: {
        resolve: (table: string, ops: Ops) => any;
        rpc: (fn: string, args: any) => any;
        inserts: { table: string; row: any }[];
        rpcCalls: { fn: string; args: any }[];
    } = { resolve: () => ({ data: null, error: null }), rpc: () => ({ data: null, error: null }), inserts: [], rpcCalls: [] };
    function makeBuilder(table: string) {
        const ops: Ops = [];
        const b: any = {};
        const chain = (name: string) => (...args: any[]) => { ops.push([name, args]); return b; };
        for (const m of ['select', 'eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte', 'or', 'order', 'limit', 'is', 'not', 'ilike', 'contains', 'filter', 'range']) b[m] = chain(m);
        b.insert = (row: any) => { state.inserts.push({ table, row }); ops.push(['insert', [row]]); return b; };
        b.upsert = (row: any) => { state.inserts.push({ table, row }); ops.push(['upsert', [row]]); return b; };
        b.update = (row: any) => { ops.push(['update', [row]]); return b; };
        b.delete = () => { ops.push(['delete', []]); return b; };
        b.maybeSingle = () => Promise.resolve(state.resolve(table, ops));
        b.single = () => Promise.resolve(state.resolve(table, ops));
        b.then = (res: any, rej: any) => Promise.resolve(state.resolve(table, ops)).then(res, rej);
        return b;
    }
    return {
        state,
        supabase: {
            from: (t: string) => makeBuilder(t),
            rpc: (fn: string, args: any) => { state.rpcCalls.push({ fn, args }); return Promise.resolve(state.rpc(fn, args)); },
        },
        debeAtender: vi.fn(),
        botEncendido: vi.fn(),
        chatWithTools: vi.fn(),
        sendToUser: vi.fn(),
        sendTextMessage: vi.fn(async () => ({ ok: true, waMessageId: 'wamid.txt' })),
        sendInteractiveButtons: vi.fn(async () => ({ ok: true, waMessageId: 'wamid.btn' })),
    };
});

vi.mock('../config/supabase', () => ({ supabase: h.supabase }));
vi.mock('./whatsapp-atencion.service', async () => {
    const real = await vi.importActual<typeof import('./whatsapp-atencion.service')>('./whatsapp-atencion.service');
    return { ...real, debeAtender: h.debeAtender, botEncendido: h.botEncendido };
});
vi.mock('./llm.service', () => ({ chatWithTools: h.chatWithTools }));
vi.mock('./whatsapp.service', () => ({
    sendTextMessage: h.sendTextMessage,
    sendInteractiveButtons: h.sendInteractiveButtons,
    sendInteractiveList: vi.fn(async () => ({ ok: true, waMessageId: 'wamid.lst' })),
    aFormatoWhatsApp: (t: string) => t,
    verifyWebhookSignature: vi.fn(),
    resolveIntegration: vi.fn(),
    parseInboundMessages: vi.fn(() => []),
    parseStatuses: vi.fn(() => []),
    markAsRead: vi.fn(),
}));
vi.mock('./whatsapp-optin.service', () => ({
    estaDadoDeBaja: vi.fn(async () => false), AVISO_DADO_DE_BAJA: '', registrarBajaDePromos: vi.fn(async () => undefined), leerOptinsDeContactos: vi.fn(async () => []),
}));
vi.mock('./whatsapp-horario.service', () => ({
    estadoDeHorario: vi.fn(async () => ({ fueraDeHorario: false })),
    mensajeDeEscalamiento: vi.fn(() => 'En breve te contactan.'),
}));
vi.mock('./push.service', () => ({ sendToUser: h.sendToUser }));
vi.mock('./whatsapp-medios-de-pago.service', () => ({ mediosDePago: vi.fn(async () => ({ cuentas: [] })) }));
vi.mock('./whatsapp-info-escuela.service', () => ({ infoDeEscuela: vi.fn(async () => null), fallbackInfoEscuela: vi.fn() }));
vi.mock('./whatsapp-respuesta-de-cobro.service', () => ({ resolverRespuestaDeCobro: vi.fn(async () => false) }));
vi.mock('../utils/emailClient', () => ({ emailClient: { send: vi.fn() } }));
vi.mock('./avisos-correo.service', async () => {
    const real = await vi.importActual<any>('./avisos-correo.service');
    return {
        ...real,
        avisarEscalamientoPorCorreo: vi.fn(async () => {}),
        destinatariosDeEscuela: vi.fn(async () => ({ escuela: 'Monster', correos: [] })),
        enviarConReserva: vi.fn(async () => 'enviado'),
    };
});
vi.mock('./whatsapp-queue.service', () => ({ encolarAdjunto: vi.fn() }));
vi.mock('./whatsapp-coexistence.service', () => ({
    procesarEchos: vi.fn(), procesarHistorial: vi.fn(), registrarAppState: vi.fn(),
}));

import { handleBotTurn } from '../routes/whatsapp';
import { runBotTurn, atenderDesconocido, _olvidarReservasDePaso, _limpiarCacheVocativos } from './whatsapp-bot.service';
import { correrComoRetoma } from './whatsapp-retoma-silencio';
import { ventaActiva } from './whatsapp-venta-contexto';
import { BOTON_CC } from './whatsapp-clase-cortesia.service';
import { BOTON_PUERTA } from './whatsapp-puerta-desconocido';
import { BOTON_EMBUDO } from './whatsapp-embudo-prospecto';
import { invalidarCacheOfertas } from './bot-ofertas.service';
import { TEXTO_DECISION_DE_LA_ESCUELA, pideDecisionDeLaEscuela } from './whatsapp-decision-de-la-escuela';
import { pideAcademiaRegular, textoAcademiaRegular } from './whatsapp-academia-regular';
import { servicioAjenoALaVenta, TEXTO_SERVICIO_AJENO, textoDireccionDelServicio, sedeDelServicio, ventaFueraDeSusFechas } from './whatsapp-venta-servicio';

// ─── Datos de Monster (de las migraciones) ──────────────────────────────────

const MONSTER = 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
const DYNASTY = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CLINICA_ID = '16766d2e-f8b0-4285-88e3-b1e67dda6d45';
const CAMPANA_CLINICA = 'c1a1c1a1-0000-4000-8000-000000000001';
const CONV = 'conv-m';
const req = { log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } } as any;
const DESCONOCIDO = { atender: false, tipo: 'desconocido', botEncendido: true } as const;

const BLOQUEO = { tipo: 'clase_prueba', desde: '2026-12-01', hasta: '2027-01-31', motivo: 'En diciembre y enero no hay clases de prueba' };
const PREGUNTAS = `¡Queremos conocerte y conocer tu experiencia en el voleibol!
Para orientarte hacia la convocatoria que mejor se adapte a tu perfil, cuéntanos:
- *Año de nacimiento:*
- *Trayectoria deportiva:* ¿En qué clubes has entrenado y en qué torneos has participado?
- *Posición de juego:* ¿En qué posición juegas habitualmente?
- *Género:* ¿Masculino o femenino?`;
const NOTA = 'Durante las convocatorias realizaremos una evaluación objetiva de tus habilidades técnicas.';
const PROMO = '¡Este *viernes 27 de noviembre* tenemos una oportunidad especial para ti! *BLACK FRIDAY* 10% de descuento.';
const OFERTAS = [
    { id: 'norte', tipo: 'convocatoria', titulo: 'Convocatorias Sede Norte — grupos de formación', sede: 'Sede Norte', estado: 'activa',
        vigente_desde: '2026-11-25', vigente_hasta: '2026-12-12', prioridad: 30, requiere_inscripcion: true,
        publico: 'Grupos de formación, todas las categorías',
        descripcion: '¡Tenemos una oportunidad para que sigas creciendo en el voleibol!\nPor tu edad y perfil, te invitamos a participar en las *convocatorias de los grupos de formación de nuestra sede norte*.',
        cta: '¡Anímate a participar y comienza a construir tu camino en Monster’s Volley!' },
    { id: 'mayores', tipo: 'convocatoria', titulo: 'Convocatorias equipos mayores de competencia — Superliga', sede: 'Sede Norte', estado: 'activa',
        vigente_desde: '2026-11-25', vigente_hasta: '2026-12-11', prioridad: 20, requiere_inscripcion: true,
        descripcion: 'Por tu trayectoria y perfil deportivo, te invitamos a participar en las *convocatorias de los equipos mayores de competencia de Monster’s Volley*.',
        cta: '¡Queremos conocer tu talento!\nEl valor de participación es de *$145.000*.',
        anio_nacimiento_hasta: 2008, requiere_trayectoria: true, requiere_pago: true, valor: 145000 },
    { id: 'suba', tipo: 'convocatoria', titulo: 'Convocatorias Sede Suba (Parque Pinar de Suba)', sede: 'Sede Suba', genero: 'mixto', estado: 'activa',
        vigente_desde: '2026-11-25', vigente_hasta: '2026-12-13', prioridad: 10, requiere_inscripcion: true,
        publico: 'Grupos de proyección, nacidas y nacidos de 2009 a 2022',
        descripcion: 'Por tu año de nacimiento, te invitamos a participar en las *convocatorias de los grupos de proyección de nuestra sede Suba*.',
        cta: 'El valor de participación en las convocatorias para los grupos de proyección es de *$145.000*.\n\n*¿Qué incluye?*\n• Las jornadas de diciembre y enero\n• Las pruebas\n• El informe final',
        anio_nacimiento_desde: 2009, anio_nacimiento_hasta: 2022, requiere_pago: true, valor: 145000 },
];
const SESIONES = [
    ...['2026-12-05', '2026-12-06'].map((f, i) => ({ id: `n${i}`, oferta_id: 'norte', fecha: f, hora_inicio: '07:00:00', hora_fin: '09:00:00', lugar: 'Locos por Pádel' })),
    { id: 'n9', oferta_id: 'norte', fecha: '2026-12-12', hora_inicio: '08:00:00', hora_fin: '10:00:00', lugar: 'Universidad ECCI' },
    ...['2026-12-01', '2026-12-03', '2026-12-09', '2026-12-11'].flatMap((f, i) => [
        { id: `mf${i}`, oferta_id: 'mayores', fecha: f, hora_inicio: '19:00:00', hora_fin: '21:00:00', lugar: 'Universidad ECCI', genero: 'femenino' },
        { id: `mm${i}`, oferta_id: 'mayores', fecha: f, hora_inicio: f === '2026-12-09' ? '20:00:00' : '19:00:00', hora_fin: f === '2026-12-09' ? '22:00:00' : '21:00:00', lugar: 'Universidad ECCI', genero: 'masculino' },
    ]),
    ...['2026-12-04', '2026-12-11'].flatMap((f, i) => [
        { id: `sv${i}a`, oferta_id: 'suba', fecha: f, hora_inicio: '13:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos entre 2017 y 2022' },
        { id: `sv${i}b`, oferta_id: 'suba', fecha: f, hora_inicio: '15:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2013 y 2014' },
        { id: `sv${i}c`, oferta_id: 'suba', fecha: f, hora_inicio: '19:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2009 y 2010' },
    ]),
    ...['2026-12-05', '2026-12-06', '2026-12-12', '2026-12-13'].flatMap((f, i) => [
        { id: `ss${i}a`, oferta_id: 'suba', fecha: f, hora_inicio: '09:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2013 y 2014' },
        { id: `ss${i}b`, oferta_id: 'suba', fecha: f, hora_inicio: '11:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2011 y 2012' },
    ]),
];

/** Franjas de clase de prueba: una antes del bloqueo, una dentro, una después. */
const FRANJAS = [
    { id: 'slot-nov', label: 'Iniciación', slot_date: '2026-11-28', start_time: '09:00:00', end_time: '10:30:00', location: 'Sede Norte', spots_left: 4 },
    { id: 'slot-dic', label: 'Iniciación', slot_date: '2026-12-05', start_time: '09:00:00', end_time: '10:30:00', location: 'Sede Norte', spots_left: 4 },
    { id: 'slot-feb', label: 'Iniciación', slot_date: '2027-02-06', start_time: '09:00:00', end_time: '10:30:00', location: 'Sede Norte', spots_left: 4 },
];
const FILAS_SLOTS = FRANJAS.map((f) => ({
    id: f.id, team_id: 'team-1', slot_date: f.slot_date, start_time: f.start_time, end_time: f.end_time,
    location: f.location, max_capacity: 10, reserved_count: 0, label: f.label, is_open: true, school_id: MONSTER,
}));

const CLINICA = {
    id: CLINICA_ID, school_id: MONSTER, name: 'Clínica de armadores y atacantes', kind: 'clinica', price: 180000, active: false,
    event_id: null, starts_at: '2026-12-06T13:00:00Z', ends_at: '2026-12-07T22:00:00Z',
    description: 'Clínica de armadores y atacantes con entrenadores invitados. Preventa $150.000.', capacity: 40, created_at: '2026-11-01T00:00:00Z',
};
/** El Vacacional real (scratchpad/auditoria/fixture.json, `items[0]`), en venta hasta el 11-dic. */
const VACACIONAL_ID = 'fff41827-cd2f-404a-b0ff-f42dc66c59a8';
const VACACIONAL = {
    id: VACACIONAL_ID, school_id: MONSTER, name: 'Vacacional de voleibol — Sede Suba', kind: 'vacacional', price: 100000, active: true,
    event_id: null, starts_at: '2026-11-17T08:00:00-05:00', ends_at: '2026-12-11T11:00:00-05:00', capacity: null,
    description: '🏐 *Vacacional de voleibol · Sede Suba*\n📍 Parque Pinar de Suba 2\n📅 Hasta el 11 de diciembre · martes, miércoles y jueves\n⏰ 8:00 a 11:00 a. m.',
    allow_installments: false, precio_afiliado: null, precios_por_fecha: null, abono_minimo_pct: null, precios_afiliado_por_fecha: null,
    opciones: [
        { clave: '1', precio: 100000, etiqueta: '1 semana', precio_afiliado: 80000 },
        { clave: '2', precio: 140000, etiqueta: '2 semanas', precio_afiliado: 120000 },
        { clave: '3', precio: 170000, etiqueta: '3 semanas', precio_afiliado: 150000 },
    ],
};
const CAMPANA = {
    id: CAMPANA_CLINICA, school_id: MONSTER, integration_id: 'int-m', nombre: 'monster_clinica_cupos_2026',
    respuesta_si: '¡Genial! 🙌 La *Clínica de armadores y atacantes* es el 6 y 7 de diciembre. Valor $180.000. ¿Separamos tu cupo?',
    estado: 'terminada', vence_at: '2026-11-22T00:00:00Z', servicio_id: CLINICA_ID,
};

// ─── Andamiaje ──────────────────────────────────────────────────────────────

interface Escenario {
    schoolId?: string;
    conConfig?: boolean;      // bot_ofertas / bloqueos / ajustes de Monster
    embudo?: boolean;         // wa_preguntas_prospecto (Monster lo tiene)
    ultimoSaliente?: any;
    familia?: boolean;
    /** tool_context de los borradores anteriores (el estado de los flujos de varios turnos). */
    historial?: any[];
    /** Los mensajes recientes de la conversación (`mensajesRecientes`): p. ej. el entrante con el anuncio. */
    recientes?: any[];
    /** El Vacacional de voleibol (fixture real) activo en el catálogo. */
    vacacional?: boolean;
    /** Los mensajes de 7 días que lee la venta (`mensajesParaVenta`): la venta abierta. */
    ventaMensajes?: any[];
    /** (Caso 16) Los entrantes que ve `hayEntranteMasNuevo` (wa_message_id, type, created_at). */
    rafagaEntrantes?: any[];
}

function montar(e: Escenario = {}) {
    const schoolId = e.schoolId ?? MONSTER;
    const conConfig = e.conConfig ?? schoolId === MONSTER;
    h.state.resolve = (table, ops) => {
        const pasoPedido = ops.find(([m, a]) => m === 'eq' && String(a[0]).endsWith('>>step'))?.[1]?.[1];
        if ((table === 'whatsapp_messages' || table === 'whatsapp_message_drafts') && pasoPedido) return { count: 0, data: [], error: null };
        const hist = e.historial ?? [];
        const t0 = Date.now();
        if (hist.length && table === 'whatsapp_messages' && ops.some(([m, a]) => m === 'select' && String(a[0]).startsWith('payload, created_at'))) {
            return { data: [...hist].reverse().map((p, i) => ({ payload: p, created_at: new Date(t0 - (i + 1) * 1000).toISOString(), ai_generated: true })), error: null };
        }
        if (hist.length && table === 'whatsapp_message_drafts' && ops.some(([m, a]) => m === 'select' && String(a[0]).startsWith('tool_context'))) {
            return { data: [...hist].reverse().map((p, i) => ({ tool_context: p, created_at: new Date(t0 - (i + 1) * 1000).toISOString() })), error: null };
        }
        if (e.recientes && table === 'whatsapp_messages'
            && ops.some(([m, a]) => m === 'select' && String(a[0]).startsWith('wa_message_id, direction'))) {
            return { data: e.recientes, error: null };
        }
        if (table === 'whatsapp_messages'
            && ops.some(([m, a]) => m === 'select' && String(a[0]).startsWith('direction, type, text_body'))) {
            return { data: e.ventaMensajes ?? [], error: null };
        }
        // (Caso 16) `hayEntranteMasNuevo`: los entrantes de la ráfaga, con su hora de ingesta.
        if (e.rafagaEntrantes && table === 'whatsapp_messages'
            && ops.some(([m, a]) => m === 'select' && String(a[0]).startsWith('wa_message_id, type, created_at'))) {
            return { data: e.rafagaEntrantes, error: null };
        }
        if (e.recientes && table === 'whatsapp_messages'
            && ops.some(([m, a]) => m === 'select' && String(a[0]).startsWith('text_body, created_at'))) {
            return { data: e.recientes.filter((f: any) => f.direction === 'inbound'), error: null };
        }
        if (table === 'whatsapp_messages' && ops.some(([m]) => m === 'order')) {
            if (!e.ultimoSaliente && hist.length) return { data: { payload: hist.at(-1), created_at: new Date(t0 - 1000).toISOString() }, error: null };
            return { data: e.ultimoSaliente ? { payload: e.ultimoSaliente, created_at: new Date().toISOString() } : null, error: null };
        }
        if (table === 'whatsapp_conversations') {
            return { data: e.familia
                ? { id: CONV, parent_id: 'parent-1', identified: true, status: 'open', contact_name: 'A.' }
                : { id: CONV, parent_id: null, identified: false, status: 'open', contact_name: null }, error: null };
        }
        if (table === 'profiles') return { data: { full_name: 'Acudiente Pérez' }, error: null };
        if (table === 'school_branches') return { data: [{ name: 'Sede Suba', address: 'Cl. 152 #No. 94A 67' }, { name: 'Sede Norte', address: null }], error: null };
        if (table === 'school_join_qr_codes') return { data: [], error: null };
        if (table === 'whatsapp_settings') return { data: { ai_enabled: true, mode: 'assisted' }, error: null };
        if (table === 'schools') return { data: { name: schoolId === MONSTER ? "Monster's Volley" : 'Dynasty', owner_id: 'owner-1', slug: 'escuela' }, error: null };
        if (table === 'school_members') return { data: [], error: null };
        if (table === 'school_signup_leads') return { data: [], error: null };
        if (table === 'school_trial_slots') return { data: FILAS_SLOTS.map((s) => ({ ...s, school_id: schoolId })), error: null };
        if (table === 'school_tournament_items') {
            // `serviciosDeAnuncio` filtra active=true: la clínica está inactiva.
            const soloActivos = ops.some(([m, a]) => m === 'eq' && a[0] === 'active' && a[1] === true);
            if (schoolId !== MONSTER) return { data: [], error: null };
            const vac = e.vacacional ? [VACACIONAL] : [];
            return { data: soloActivos ? vac : [CLINICA, ...vac], error: null };
        }
        if (table === 'whatsapp_campanas') return { data: schoolId === MONSTER ? CAMPANA : null, error: null };
        if (table === 'whatsapp_campana_envios') return { data: { id: 'env-1', estado: 'enviado' }, error: null };
        if (table === 'bot_oferta_bloqueos') return { data: conConfig ? [BLOQUEO] : [], error: null };
        if (table === 'bot_ofertas') return { data: conConfig ? OFERTAS : [], error: null };
        if (table === 'bot_oferta_sesiones') return { data: conConfig ? SESIONES : [], error: null };
        if (table === 'bot_ofertas_ajustes') {
            return { data: conConfig ? {
                mensaje_sin_ofertas: 'En este momento no tenemos convocatorias abiertas; la escuela te escribe con las próximas fechas.',
                preguntas_ofertas: PREGUNTAS, nota_ofertas: NOTA, promo_texto: PROMO, promo_desde: '2026-11-25', promo_hasta: '2026-11-27',
            } : null, error: null };
        }
        if (e.embudo && table === 'school_settings') {
            return { data: { wa_modo_cortesia: 'clase', wa_preguntas_prospecto: [
                { clave: 'nombre', texto: '¿Cuál es el nombre completo del deportista?', tipo: 'texto' }] }, error: null };
        }
        return { data: null, error: null };
    };
    h.state.rpc = (fn) => {
        if (fn === 'list_open_trial_slots_public') return { data: FRANJAS, error: null };
        if (fn === 'wa_identify_by_phone') {
            return { data: e.familia ? { estado: 'identificado', parent_id: 'parent-1' } : { estado: 'desconocido' }, error: null };
        }
        if (fn === 'submit_school_lead') return { data: { ok: true, lead_id: 'lead-9', duplicate: false }, error: null };
        return { data: null, error: null };
    };
    h.debeAtender.mockResolvedValue(e.familia
        ? { atender: true, tipo: 'familia', botEncendido: true, parentId: 'parent-1' }
        : DESCONOCIDO);
    h.botEncendido.mockResolvedValue(true);
    // El modelo, si lo llaman, contesta algo neutro: lo que se revisa es su PROMPT.
    h.chatWithTools.mockResolvedValue({ text: 'Con gusto te ayudo.', toolCalls: [], provider: 'test' });
}

/** Todo lo que salió (o quedó en borrador) hacia el contacto, y los prompts que vio el modelo. */
function salidas() {
    const textos: string[] = [];
    const botones: { id: string; title: string }[] = [];
    for (const i of h.state.inserts) {
        if (i.table === 'whatsapp_message_drafts') {
            textos.push(String(i.row.proposed_text ?? ''));
            botones.push(...(i.row.tool_context?.botones ?? []));
            for (const f of i.row.tool_context?.filas ?? i.row.tool_context?.lista ?? []) botones.push(f);
        }
    }
    for (const c of h.state.rpcCalls) if (c.fn === 'wa_record_outbound_message') textos.push(String(c.args?.p_text_body ?? ''));
    for (const c of h.sendTextMessage.mock.calls as any[]) textos.push(String(c[2] ?? ''));
    for (const c of h.sendInteractiveButtons.mock.calls as any[]) { textos.push(String(c[2] ?? '')); botones.push(...(c[3] ?? [])); }
    const prompts = (h.chatWithTools.mock.calls as any[]).map((c) => String(c[0]?.system ?? ''));
    return { texto: textos.join('\n---\n'), textos, botones, ids: botones.map((b) => String(b.id ?? '')), prompts };
}

/** Señales de que se OFRECE / agenda / lista / cotiza la clase de prueba. */
const IDS_DE_CLASE = /^(sm_cc_f:|sm_cc_mas|sm_cc_datos_si|sm_cc_confirmar|sm_em_f:|sm_em_mas|sm_pd_cortesia)/;
const TEXTO_DE_CLASE = new RegExp([
    'Iniciación',                                             // etiqueta de la franja
    'próximas franjas',
    '¿Cuál te reservo',
    'tu clase de (prueba|cortesía) (quedó|está)',
    '(agendar|agenda|reservar|separar|apartar)( tu| una| la)? clase',
    'clase (de prueba|de cortesía|gratis)[^.\\n]{0,40}(\\$|gratis|sin costo|vale)',
    '(quieres|puedes|te invito a|te invitamos a|anímate a) (venir a |tomar |hacer |agendar )?(una|la|tu) clase',
    'dejar(me)? tus datos',
].join('|'), 'i');
const TEXTO_DE_CLINICA = /cl[ií]nica|armadores|atacantes|180\.000|150\.000/i;
/** Lo que el prompt del modelo NO puede traer si hoy no hay clase. */
const PROMPT_QUE_OFRECE_CLASE = /y agenda paso a paso|agendar la CLASE DE CORTESIA|que te escriba el día que quiere venir/;

function sinClaseNiClinica(s: ReturnType<typeof salidas>, o: { mudoVale?: boolean } = {}) {
    const err = `\nSALIDAS:\n${s.texto}\nBOTONES: ${JSON.stringify(s.ids)}`;
    if (process.env.VER_SALIDAS) console.log(`${expect.getState().currentTestName}${err}\nPROMPTS: ${s.prompts.length}`);
    // Algo tiene que salir (un turno mudo no prueba nada): texto al contacto o borrador.
    if (!o.mudoVale) expect(s.textos.filter((t) => t.trim()).length, `turno mudo${err}`).toBeGreaterThan(0);
    expect(s.ids.filter((id) => IDS_DE_CLASE.test(id)), err).toEqual([]);
    expect(s.texto, err).not.toMatch(TEXTO_DE_CLASE);
    expect(s.texto, err).not.toMatch(TEXTO_DE_CLINICA);
    for (const p of s.prompts) {
        expect(p, 'prompt del modelo ofrece la clase').not.toMatch(PROMPT_QUE_OFRECE_CLASE);
        expect(p, 'prompt del modelo').toMatch(/NO HAY CLASES DE PRUEBA|NO TIENE CLASES DE PRUEBA/);
    }
    expect(h.state.rpcCalls.map((c) => c.fn), err).not.toContain('submit_school_lead');
    expect(h.state.rpcCalls.map((c) => c.fn), err).not.toContain('tomar_cupo_clase_prueba');
}

const INTEG = (schoolId = MONSTER) => ({ id: schoolId === MONSTER ? 'int-m' : 'int-d', school_id: schoolId }) as any;
let n = 0;
const mensaje = (over: Record<string, any> = {}) => ({
    phoneNumberId: 'pn-1', contactWaId: '573209998877', contactName: null,
    waMessageId: `wamid.m${n++}`, type: 'text', textBody: 'hola', raw: {}, waTimestamp: null, ...over,
}) as any;

async function turno(e: Escenario, texto: string, botonId: string | null = null) {
    invalidarCacheOfertas();
    _olvidarReservasDePaso();
    _limpiarCacheVocativos();
    montar(e);
    await handleBotTurn(req, INTEG(e.schoolId), CONV, mensaje({
        type: botonId ? 'interactive' : 'text', textBody: texto, botonId,
    }));
    return salidas();
}

const DIA = {
    dic02: '2026-12-02T15:00:00Z',   // 10:00 Bogotá
    dic20: '2026-12-20T15:00:00Z',   // ya no quedan convocatorias, sigue el bloqueo
    nov26: '2026-11-26T15:00:00Z',
    feb01: '2027-02-01T15:00:00Z',
};
const enFecha = (iso: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) });

beforeEach(() => {
    vi.clearAllMocks();
    h.state.inserts = [];
    h.state.rpcCalls = [];
    invalidarCacheOfertas();
});
afterEach(() => { vi.useRealTimers(); invalidarCacheOfertas(); });

// ─── Escenarios ─────────────────────────────────────────────────────────────

/** La ficha del Vacacional salió hace 2 días (marca de la venta, 7 días de vigencia): la venta está ABIERTA. */
const ventaAbierta = (extra: any[] = []) => {
    const t = new Date(Date.now() - 2 * 86_400_000).toISOString();
    return [
        { direction: 'inbound', type: 'text', text_body: '¡Hola! Quiero inscribirme al vacacional de fin de año', ai_generated: false, created_at: t, wa_timestamp: t },
        { direction: 'outbound', type: 'text', text_body: '🏐 *Vacacional de voleibol · Sede Suba* 📍 Parque Pinar de Suba 2. Valor $100.000.',
            ai_generated: true, created_at: t, wa_timestamp: t, venta_servicio_id: VACACIONAL_ID, step: 'venta_servicio_ficha' },
        ...extra,
    ];
};
const VALORES_DEL_VACACIONAL = /100\.000|140\.000|170\.000|1 semana|2 semanas/i;

describe('caso 1 — «¿precio del campeonato?» con el Vacacional abierto', () => {
    it('sin torneo en el catálogo: NO los valores del Vacacional; «eso te lo confirma la escuela» y al buzón', async () => {
        enFecha(DIA.dic02);
        const s = await turno({ vacacional: true, ventaMensajes: ventaAbierta() },
            'el día 5 tenemos el campeonato\n¿Me podrían confirmar el precio del campeonato?');
        const err = `\n${s.texto}`;
        expect(s.texto, err).not.toMatch(VALORES_DEL_VACACIONAL);
        expect(s.texto, err).toContain(TEXTO_SERVICIO_AJENO);
        expect(s.texto, err).not.toMatch(/aprobad/i);
    });

    it('control: «¿cuánto vale el vacacional?» sigue en la venta', async () => {
        enFecha(DIA.dic02);
        const s = await turno({ vacacional: true, ventaMensajes: ventaAbierta() }, '¿cuánto vale el vacacional?');
        expect(s.texto, s.texto).toMatch(/Vacacional|100\.000/i);
    });
});

describe('servicioAjenoALaVenta (pura)', () => {
    const vac = VACACIONAL as any;
    const TORNEO = { id: 'tor-1', school_id: MONSTER, name: 'Torneo Copa Navidad', kind: 'torneo', price: 85000, active: true,
        description: 'Copa Navidad del 5 de diciembre' } as any;
    it('pregunta por el campeonato sin torneo en el catálogo → sin_item (a la escuela)', () => {
        expect(servicioAjenoALaVenta(['¿Me podrían confirmar el precio del campeonato?'], vac, [vac]))
            .toEqual({ tipo: 'sin_item', familia: 'torneo' });
    });
    it('con un ítem de torneo vigente → ESE ítem (nunca el Vacacional)', () => {
        expect(servicioAjenoALaVenta(['el día 5 tenemos el campeonato', '¿Me podrían confirmar el precio del campeonato?'], vac, [vac, TORNEO]))
            .toEqual({ tipo: 'item', item: TORNEO });
    });
    it('H4 (auditoría): «¿hay partido el sábado? mi hijo puede ir» NO cambia la venta al torneo', () => {
        expect(servicioAjenoALaVenta(['¿hay partido el sábado? mi hijo puede ir'], vac, [vac, TORNEO])).toBeNull();
        expect(servicioAjenoALaVenta(['¿hay torneo?'], vac, [vac, TORNEO])).toBeNull();
        expect(servicioAjenoALaVenta(['puedo ir al torneo'], vac, [vac, TORNEO])).toBeNull();
        expect(servicioAjenoALaVenta(['¿cuánto vale el torneo?'], vac, [vac, TORNEO])).toEqual({ tipo: 'item', item: TORNEO });
    });
    it('lo que es de la venta, o un dato de pasada, no cambia nada', () => {
        expect(servicioAjenoALaVenta(['¿cuánto vale el vacacional?'], vac, [vac])).toBeNull();
        expect(servicioAjenoALaVenta(['jugué torneos intercolegiados'], vac, [vac])).toBeNull();
        expect(servicioAjenoALaVenta(['¿el vacacional incluye el torneo?'], vac, [vac])).toBeNull();
    });
});

describe('caso 2 — «Me puedes enviar la dirección» ×2', () => {
    it('la primera vez: el lugar de la ficha y la dirección de la sede', () => {
        expect(sedeDelServicio(VACACIONAL as any)).toBe('Sede Suba');
        expect(textoDireccionDelServicio(VACACIONAL as any, { nombre: 'Sede Suba', direccion: 'Cl. 152 #No. 94A 67' }))
            .toBe('📍 El Vacacional de voleibol es en *Parque Pinar de Suba 2*, Cl. 152 #No. 94A 67 (Sede Suba).');
    });
    it('sin dirección registrada: solo el lugar (no se inventa)', () => {
        expect(textoDireccionDelServicio(VACACIONAL as any, { nombre: 'Sede Suba', direccion: null }))
            .toBe('📍 El Vacacional de voleibol es en *Parque Pinar de Suba 2* (Sede Suba).');
    });
    it('en el turno: la primera vez la dirección; la segunda NO repite, la escuela comparte la ubicación', async () => {
        enFecha(DIA.dic02);
        const s1 = await turno({ vacacional: true, ventaMensajes: ventaAbierta() }, 'Me puedes enviar la dirección');
        expect(s1.texto, s1.texto).toMatch(/Parque Pinar de Suba 2\*, Cl\. 152 #No\. 94A 67/);
        const t = new Date(Date.now() - 60_000).toISOString();
        const previa = [
            { direction: 'inbound', type: 'text', text_body: 'Me puedes enviar la dirección', ai_generated: false, created_at: t, wa_timestamp: t },
            { direction: 'outbound', type: 'text', text_body: s1.textos.find((x) => /Pinar/.test(x)) ?? '', ai_generated: true, created_at: t,
                wa_timestamp: t, payload: { fija_de_venta: 'direccion', venta_servicio_id: VACACIONAL_ID, step: 'venta_servicio_respuesta' } },
        ];
        h.state.inserts = []; h.state.rpcCalls = []; vi.clearAllMocks();
        const s2 = await turno({ vacacional: true, recientes: previa, ventaMensajes: ventaAbierta([
            { direction: 'inbound', type: 'text', text_body: 'Me puedes enviar la dirección', ai_generated: false, created_at: t, wa_timestamp: t },
            { direction: 'outbound', type: 'text', text_body: s1.textos.find((x) => /Pinar/.test(x)) ?? '', ai_generated: true, created_at: t,
                wa_timestamp: t, payload: { fija_de_venta: 'direccion', venta_servicio_id: VACACIONAL_ID } },
        ]) }, 'Me puedes enviar la dirección');
        expect(s2.texto, s2.texto).toMatch(/ubicación exacta/);
        expect(s2.texto, s2.texto).not.toMatch(/📍 El Vacacional/);
    });
});

describe('caso 12 — «información para empezar a mediados de enero» con el Vacacional abierto', () => {
    const TEXTO = 'Buenos días, estoy interesada en que mi hijo participe, ahora estoy algo congestionada de trabajo... '
        + 'Me puedes enviar nuevamente la información para empezar a mediados de enero';
    it('la venta del Vacacional (hasta el 11-dic) no lo retiene: nada del Vacacional', async () => {
        enFecha(DIA.dic02);
        const s = await turno({ vacacional: true, ventaMensajes: ventaAbierta() }, TEXTO);
        expect(s.texto, s.texto).not.toMatch(/Vacacional|Pinar de Suba 2|100\.000/i);
    });
    it('ventaFueraDeSusFechas (pura)', () => {
        const vac = VACACIONAL as any;
        expect(ventaFueraDeSusFechas([TEXTO], vac, '2026-12-01')).toBe(true);
        expect(ventaFueraDeSusFechas(['¿el vacacional sigue en enero?'], vac, '2026-12-01')).toBe(false);   // lo nombra
        expect(ventaFueraDeSusFechas(['¿hay cupo para la semana del 9 de diciembre?'], vac, '2026-12-01')).toBe(false);
        expect(ventaFueraDeSusFechas(['ya pagué lo de noviembre'], vac, '2026-12-01')).toBe(false);
        expect(ventaFueraDeSusFechas(['me puedes enviar la información'], vac, '2026-12-01')).toBe(false);  // sin meses
    });
    it('H3 (auditoría): un pago o una confirmación, o un mes pasado, NO sueltan la venta', () => {
        const vac = VACACIONAL as any;
        expect(ventaFueraDeSusFechas(['ya pagué el 30 de noviembre, confirmar'], vac, '2026-12-01')).toBe(false);
        expect(ventaFueraDeSusFechas(['te envío el comprobante de la transferencia de enero'], vac, '2026-12-01')).toBe(false);
        expect(ventaFueraDeSusFechas(['en octubre fue muy bueno'], vac, '2026-12-01')).toBe(false);          // pasado
        expect(ventaFueraDeSusFechas(['¿y para empezar en febrero?'], vac, '2026-12-01')).toBe(true);        // futuro
    });
});

/** Un eco del club (celular, ai_generated=false, sin step) hace `min` minutos. */
const ecoDelClub = (min: number, texto: string) => {
    const t = new Date(Date.now() - min * 60_000).toISOString();
    return { wa_message_id: `wamid.club${min}`, direction: 'outbound', type: 'text', text_body: texto, payload: { from: '573188682241' },
        ai_generated: false, created_at: t, wa_timestamp: t };
};
const entrante = (min: number, texto: string) => {
    const t = new Date(Date.now() - min * 60_000).toISOString();
    return { wa_message_id: `wamid.in${min}`, direction: 'inbound', type: 'text', text_body: texto, payload: {}, ai_generated: false, created_at: t, wa_timestamp: t };
};
const PRESENTACION = /Soy \*?Mapi|soy Mapi|Pol[ií]tica de (tratamiento de )?datos/i;

describe('caso 5 — contacto con historia con el club dice «Buenos días» (escuela sin modo discreto)', () => {
    beforeEach(() => { process.env.WHATSAPP_MODO_DISCRETO = 'false'; });
    afterEach(() => { delete process.env.WHATSAPP_MODO_DISCRETO; });
    it('el club le escribió hace 19 h: ni bienvenida de prospecto ni las 5 preguntas', async () => {
        enFecha(DIA.dic02);
        const club = ecoDelClub(19 * 60, 'Hola, por favor llena el formulario del grupo');
        const s = await turno({ embudo: true, recientes: [club], ventaMensajes: [club] },
            'Buenos días profe, espero te encuentres bien. El día de hoy se inicia el torneo');
        const err = `\n${s.texto}`;
        expect(s.texto, err).not.toMatch(PRESENTACION);
        expect(s.texto, err).not.toMatch(/nombre completo del deportista|¿Cuál es su \*?fecha de nacimiento/i);
    });
    it('control: un contacto nuevo sí recibe la bienvenida', async () => {
        enFecha(DIA.dic02);
        const s = await turno({ embudo: true }, 'Buenos días, quiero información');
        expect(s.textos.filter((t) => t.trim()).length).toBeGreaterThan(0);
    });
});

describe('caso 6 — «¿puedo ir hoy a la Superliga? el profe ya me vio jugar»', () => {
    it('una sola vez «Le aviso a la escuela y te responde por aquí», sin dar vueltas', async () => {
        enFecha(DIA.dic02);
        // Con historia: ya había dicho que es del club (Carlos, 09:16 «ya estoy inscrito en monster…»).
        const s = await turno({ recientes: [entrante(3, 'Es que ya estoy inscrito en monster y juego con la categoría de mayores mixtos formativo')] },
            'Entonces si podria ir a la sesión del dia de hoy en la ecci?');
        expect(s.texto, s.texto).toContain(TEXTO_DECISION_DE_LA_ESCUELA);
        expect(s.texto, s.texto).not.toMatch(/escr[ií]bele (aqu[ií] mismo )?a la escuela/i);
    });
    it('si insiste, no repite (solo buzón)', async () => {
        enFecha(DIA.dic02);
        const t = new Date(Date.now() - 60_000).toISOString();
        const ya = { wa_message_id: 'wamid.dec', direction: 'outbound', type: 'text', text_body: TEXTO_DECISION_DE_LA_ESCUELA,
            payload: { step: 'decision_de_la_escuela' }, ai_generated: true, created_at: t, wa_timestamp: t };
        const s = await turno({ recientes: [ya] }, 'Pero lo decia por que Felipe me habia visto jugar y era para ver si el me daba el visto bueno');
        expect(s.texto, s.texto).not.toContain(TEXTO_DECISION_DE_LA_ESCUELA);
        expect(s.texto, s.texto).not.toMatch(/escr[ií]bele (aqu[ií] mismo )?a la escuela/i);
    });
    it('pideDecisionDeLaEscuela (pura): las frases reales sí; una ausencia o una pregunta de horario no', () => {
        // Señal fuerte: siempre.
        for (const t of [
            'Pero lo decia por que Felipe me habia visto jugar y era para ver si el me daba el visto bueno',
            'Por eso entonces que hago? A quien le escribo para saber si puedo ir?',
        ]) expect(pideDecisionDeLaEscuela(t), t).toBe(true);
        // «¿Puedo ir hoy a la sesión?»: solo con historia con el club.
        for (const t of ['Felipe una pregunta, sera que puedo ir hoy a los mayores masculinos de eso de la super liga?',
            'Entonces si podria ir a la sesión del dia de hoy en la ecci?']) {
            expect(pideDecisionDeLaEscuela(t, { conHistoria: true }), t).toBe(true);
            expect(pideDecisionDeLaEscuela(t), t).toBe(false);
        }
        for (const t of ['hoy no puede asistir, está enferma', '¿a qué hora es el entreno?', 'quiero inscribirme a la convocatoria']) {
            expect(pideDecisionDeLaEscuela(t, { conHistoria: true }), t).toBe(false);
        }
    });
    it('H1 (auditoría): preguntas normales de un interesado NO son «decisión de la escuela», ni con historia', () => {
        for (const t of ['¿Puedo ir mañana a la clase de prueba?', 'puedo asistir hoy a un entrenamiento de prueba',
            'hola, puedo ir a ver la sesión mañana', 'Necesito permiso para llevar a mi hijo?']) {
            expect(pideDecisionDeLaEscuela(t), t).toBe(false);
            expect(pideDecisionDeLaEscuela(t, { conHistoria: true }), t).toBe(false);
        }
    });
    it('H1: un interesado NUEVO que pregunta si puede ir mañana a la clase de prueba no recibe «Le aviso a la escuela»', async () => {
        enFecha(DIA.dic02);
        for (const t of ['¿Puedo ir mañana a la clase de prueba?', 'hola, puedo ir a ver la sesión mañana', 'Necesito permiso para llevar a mi hijo?']) {
            h.state.inserts = []; h.state.rpcCalls = []; vi.clearAllMocks();
            const s = await turno({}, t);
            expect(s.texto, `${t}
${s.texto}`).not.toContain(TEXTO_DECISION_DE_LA_ESCUELA);
        }
    });
});

describe('caso 8 — quiere la academia regular, no la convocatoria', () => {
    it('sedes con dirección y la escuela confirma la mensualidad (sin precios en los datos); nada de convocatoria', async () => {
        enFecha(DIA.dic02);
        const s = await turno({}, 'Hola, no quiero la convocatoria, quiero entrar a la academia regular para mi hijo');
        const err = `\n${s.texto}`;
        expect(s.texto, err).toMatch(/academia regular/);
        expect(s.texto, err).toMatch(/Sede Suba\* — Cl\. 152 #No\. 94A 67/);
        expect(s.texto, err).toMatch(/te los confirma la escuela/);
        expect(s.texto, err).not.toMatch(/¿La convocatoria es para|¿En qué año nació|145\.000/i);
    });
    it('H2 (auditoría): escuela SIN convocatorias (Dynasty) → nunca «Además de las convocatorias…»; lo de siempre', async () => {
        enFecha(DIA.dic02);
        for (const t of ['¿cuánto vale la mensualidad de las clases?', 'quiero clases normales para mi hijo',
            'Hola, no quiero la convocatoria, quiero entrar a la academia regular para mi hijo']) {
            h.state.inserts = []; h.state.rpcCalls = []; vi.clearAllMocks();
            const s = await turno({ schoolId: DYNASTY }, t);
            expect(s.texto, `${t}
${s.texto}`).not.toMatch(/academia regular|Además de las convocatorias/);
        }
    });
    it('pura: detecta y arma el texto con precios SOLO si vienen de los datos', () => {
        expect(pideAcademiaRegular('¿cuánto vale la mensualidad de las clases?')).toBe(true);
        expect(pideAcademiaRegular('quiero clases normales, no convocatorias')).toBe(true);
        expect(pideAcademiaRegular('quiero inscribirme a la convocatoria de suba')).toBe(false);
        expect(textoAcademiaRegular({ sedes: [], precios: 'Mensualidad: $145.000' })).toContain('Mensualidad: $145.000');
        expect(textoAcademiaRegular({ sedes: [], precios: null })).not.toMatch(/\$/);
    });
});

describe('caso 10 — retoma: «¿el valor de las convocatorias incluye algo más?» de quien ya habló con el club', () => {
    beforeEach(() => { process.env.WHATSAPP_MODO_DISCRETO = 'false'; });   // Monster: wa_modo_discreto='no'
    afterEach(() => { delete process.env.WHATSAPP_MODO_DISCRETO; });
    it('contesta QUÉ INCLUYE (de los datos), sin re-presentarse ni re-preguntar el año', async () => {
        enFecha(DIA.dic02);
        const recientes = [
            entrante(40, 'Soy del año 2009, he competido en interclubes y torneos'),
            ecoDelClub(30, 'Hola! Gracias por escribir, te cuento de las convocatorias de mayores'),
            entrante(5, 'el valor de las convocatorias incluye algo mas?'),
        ];
        // La retoma real: el turno del desconocido dentro de `correrComoRetoma` (el entrante de hace 5 min).
        invalidarCacheOfertas(); _olvidarReservasDePaso(); _limpiarCacheVocativos();
        montar({ recientes, ventaMensajes: recientes });
        await correrComoRetoma({ waMessageId: 'wamid.in5', entranteMs: Date.now() - 5 * 60_000, minutos: 15 },
            () => atenderDesconocido(INTEG(), CONV, '573209998877', 'el valor de las convocatorias incluye algo mas?', null));
        const s = salidas();
        const err = `\n${s.texto}`;
        expect(s.texto, err).not.toMatch(PRESENTACION);
        expect(s.texto, err).not.toMatch(/¿En qué año (exactamente )?naci/i);
        expect(s.texto, err).toMatch(/Qué incluye/);
        expect(s.texto, err).not.toMatch(/aprobad/i);
    });
});

describe('caso 14 — una venta vieja y sin respuesta NO retiene mensajes en el turno del bot', () => {
    const AHORA = Date.parse('2026-12-01T15:42:00Z');   // 10:42 Bogotá, la retoma real
    const f = (iso: string, direction: 'inbound' | 'outbound', text_body: string, extra: Record<string, any> = {}) =>
        ({ direction, type: extra.type ?? 'text', text_body, ai_generated: extra.ai ?? (direction === 'inbound' ? false : true),
            created_at: iso, wa_timestamp: iso, payload: extra.payload ?? {} }) as any;
    const VTA = { venta_servicio_id: VACACIONAL_ID };
    /** La historia real de la conversación 19302c2a (textos acortados). */
    const HISTORIA = [
        f('2026-11-19T15:22:45Z', 'inbound', '¡Hola! Quiero inscribirme al vacacional de fin de año'),
        f('2026-11-19T15:22:57Z', 'outbound', 'Para separar tu cupo en el Vacacional de voleibol — Sede Suba: …', { payload: { ...VTA, step: 'venta_servicio_pago' } }),
        f('2026-11-20T13:07:55Z', 'outbound', 'Hola 👋 ¿Pudiste hacer el pago del Vacacional…?', { payload: { ...VTA, step: 'prospecto_seguimiento_20h' } }),
        f('2026-11-28T00:12:36Z', 'outbound', '¡HOY ES BLACK FRIDAY EN MONSTER\'S VOLLEY! inscríbete a nuestras convocatorias', { ai: false, type: 'template', payload: { campana_id: 'c-1' } }),
        f('2026-11-30T00:13:40Z', 'outbound', 'Hola, espero que estés muy bien. Te escribo para darte continuidad al proceso de inscripción para las convocatorias', { ai: false }),
        f('2026-12-01T03:15:18Z', 'outbound', 'Hola, ¡feliz inicio de semana! Te escribo rápido porque estamos asignando los cupos con los entrenadores', { ai: false }),
        f('2026-12-01T15:25:48Z', 'inbound', 'Buenos días, estoy interesada en que mi hijo participe… Me puedes enviar nuevamente la información para empezar a mediados de enero'),
    ];
    const items = [VACACIONAL as any];
    it('la secuencia exacta: sin venta en el turno del bot (antes la sostenía el lead del teléfono)', () => {
        expect(ventaActiva(HISTORIA, items, { ahora: AHORA, leadServicioId: VACACIONAL_ID, cerrarConConvocatoria: true, turnoDelBot: true })).toBeNull();
        // La raíz: sin la regla, el lead del teléfono mantenía la venta abierta 12 días después.
        expect(ventaActiva(HISTORIA, items, { ahora: AHORA, leadServicioId: VACACIONAL_ID })?.item.id).toBe(VACACIONAL_ID);
    });
    it('una venta de hace 4 días sin actividad ya no retiene; una de ayer sí', () => {
        const vieja = [f('2026-11-27T15:00:00Z', 'outbound', 'ficha', { payload: { ...VTA, step: 'venta_servicio_ficha' } }),
            f('2026-12-01T15:25:00Z', 'inbound', '¿y cuánto vale?')];
        expect(ventaActiva(vieja, items, { ahora: AHORA, turnoDelBot: true })).toBeNull();
        const viva = [f('2026-11-30T15:00:00Z', 'outbound', 'ficha', { payload: { ...VTA, step: 'venta_servicio_ficha' } }),
            f('2026-12-01T15:25:00Z', 'inbound', '¿y cuánto vale?')];
        expect(ventaActiva(viva, items, { ahora: AHORA, turnoDelBot: true })?.item.id).toBe(VACACIONAL_ID);
    });
    it('el club escribió a mano después del último paso de la venta: se suelta (cambió de tema)', () => {
        const m = [f('2026-11-30T15:00:00Z', 'outbound', 'ficha', { payload: { ...VTA, step: 'venta_servicio_ficha' } }),
            f('2026-12-01T03:15:18Z', 'outbound', 'Te escribo porque estamos asignando los cupos con los entrenadores', { ai: false }),
            f('2026-12-01T15:25:00Z', 'inbound', '¿me envías la información?')];
        expect(ventaActiva(m, items, { ahora: AHORA, turnoDelBot: true })).toBeNull();
        // El saludo automático de la app no cuenta como «el club escribió».
        const auto = [m[0], f('2026-12-01T03:15:18Z', 'outbound', 'Gracias por escribir a Monster', { ai: false, payload: { automatico: 'true' } }), m[2]];
        expect(ventaActiva(auto, items, { ahora: AHORA, turnoDelBot: true })?.item.id).toBe(VACACIONAL_ID);
        // La cola de comprobantes (sin `turnoDelBot`) no cambia.
        expect(ventaActiva(m, items, { ahora: AHORA })?.item.id).toBe(VACACIONAL_ID);
    });
});

describe('caso 15 — el club escribió y la familia pide el servicio: el bot NO habla encima; la retoma contesta', () => {
    const PIDE = 'Ok entonces realizo el pago por un valor de $200.000 y eso cubre entrenamientos de enero y vacacional';
    const CLUB = 'Hola! Para enero la mensualidad es de $145.000 y el vacacional de diciembre tiene su valor aparte';
    beforeEach(() => { process.env.WHATSAPP_MODO_DISCRETO = 'false'; });   // Monster: wa_modo_discreto='no'
    afterEach(() => { delete process.env.WHATSAPP_MODO_DISCRETO; delete process.env.WHATSAPP_RETOMA_INTEGRACIONES; });

    it('con la retoma prendida: club 12:03 → familia 12:11 → el bot calla (ni ficha ni datos de pago)', async () => {
        process.env.WHATSAPP_RETOMA_INTEGRACIONES = 'int-m';
        enFecha(DIA.dic02);
        const recientes = [ecoDelClub(8, CLUB)];
        const s = await turno({ familia: true, embudo: true, vacacional: true, recientes, ventaMensajes: recientes }, PIDE);
        expect(s.texto, s.texto).not.toMatch(/Vacacional|Nequi|comprobante|afiliado/i);
    });

    it('control (reproduce el bug de hoy): SIN la retoma, la excepción manda la ficha encima del club', async () => {
        enFecha(DIA.dic02);
        const recientes = [ecoDelClub(8, CLUB)];
        const s = await turno({ familia: true, embudo: true, vacacional: true, recientes, ventaMensajes: recientes }, PIDE);
        expect(s.texto, s.texto).toMatch(/Vacacional/i);
    });

    it('sin la retoma (otras integraciones): idéntico a hoy, la excepción de Monster del 11-nov sigue', async () => {
        const { puedeResponderServicioConEscuela } = await import('./whatsapp-bot.service');
        expect(puedeResponderServicioConEscuela({ discreto: false, texto: PIDE, botonId: null })).toBe(true);
        expect(puedeResponderServicioConEscuela({ discreto: false, texto: PIDE, botonId: null, retomaConClubActivo: true })).toBe(false);
    });

    it('nadie del club contestó en 15 min: la retoma SÍ responde el servicio', async () => {
        process.env.WHATSAPP_RETOMA_INTEGRACIONES = 'int-m';
        enFecha(DIA.dic02);
        const recientes = [ecoDelClub(25, CLUB), entrante(16, PIDE)];
        invalidarCacheOfertas(); _olvidarReservasDePaso(); _limpiarCacheVocativos();
        montar({ familia: true, embudo: true, vacacional: true, recientes, ventaMensajes: recientes });
        await correrComoRetoma({ waMessageId: 'wamid.in16', entranteMs: Date.now() - 16 * 60_000, minutos: 15 },
            () => runBotTurn(INTEG(), CONV, '573209998877', PIDE, 'wamid.in16', false, null, { origen: 'texto' } as any));
        const s = salidas();
        expect(s.textos.filter((t) => t.trim()).length, s.texto).toBeGreaterThan(0);
        expect(s.texto, s.texto).not.toMatch(/aprobad/i);
    });
});

describe('caso 16 — ráfaga de 3 mensajes en 8 s de un desconocido nuevo: UNA respuesta, al último', () => {
    const T = ['Hola', 'Me interesa ser parte del equipo de competencia', 'Me podrías dar más información por favor'];
    it('los dos primeros se retiran (los absorbe el más nuevo) y el último contesta con todo, sin repetir', async () => {
        enFecha(DIA.dic02);
        const base = Date.now() - 20_000;
        const filas = T.map((t, i) => ({ wa_message_id: `wamid.r${i}`, type: 'text', text_body: t, direction: 'inbound',
            ai_generated: false, payload: {}, created_at: new Date(base + i * 4000).toISOString(), wa_timestamp: new Date(base + i * 4000).toISOString() }));
        invalidarCacheOfertas(); _olvidarReservasDePaso(); _limpiarCacheVocativos();
        const e = { embudo: true, recientes: filas, rafagaEntrantes: filas };
        const porTurno: number[] = [];
        for (let i = 0; i < 3; i++) {
            const antes = salidas().textos.filter((x) => x.trim()).length;
            montar(e);
            await handleBotTurn(req, INTEG(), CONV, mensaje({ type: 'text', textBody: T[i], waMessageId: `wamid.r${i}` }));
            porTurno.push(salidas().textos.filter((x) => x.trim()).length - antes);
        }
        const s = salidas();
        const err = `\n${JSON.stringify(porTurno)}\n${s.texto}`;
        expect(porTurno[0], err).toBe(0);
        expect(porTurno[1], err).toBe(0);
        expect(porTurno[2], err).toBeGreaterThan(0);
        // Nada sale dos veces.
        const textos = s.textos.filter((x) => x.trim());
        expect(new Set(textos).size, err).toBe(textos.length);
    });
    it('recordarEmbudoTrasEntregas (pura): si ya se le preguntó algo, no va el menú de sedes encima', async () => {
        const { recordarEmbudoTrasEntregas } = await import('./whatsapp-bot.service');
        expect(recordarEmbudoTrasEntregas(['¡Qué bueno que te interese! ¿En qué año naciste?'])).toBe(false);
        expect(recordarEmbudoTrasEntregas(['Esa pregunta se la pasé a la escuela 🙌'])).toBe(true);
    });
});
