/**
 * Ronda 4 (2026-11-30): cierre del ciclo de listas negras por decisión del dueño, y los hallazgos A2/A3/M1/M2/bajos de
 * la 3.ª auditoría (sonda scratchpad/probe3/sonda-r3.test.ts, convertida aquí en pruebas reales).
 *  1. Bot de FAMILIAS: `afirmaDineroSinRespaldo` exactamente como develop (HEAD).
 *  2. Prospectos, venta de servicios y leads de la plataforma: lista blanca por TEMA (el modelo no habla de dinero).
 *  3. El respaldo determinista que sale en su lugar.
 *  4–8. A2, A3, M1, M2 y bajos de la convocatoria guiada.
 * Mismo andamiaje que la sonda (Supabase y envío mockeados; no toca la base ni Meta).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';


const h = vi.hoisted(() => {
    type Ops = [string, any[]][];
    const state: {
        resolve: (table: string, ops: Ops) => any;
        rpc: (fn: string, args: any) => any;
        inserts: { table: string; row: any }[];
    } = { resolve: () => ({ data: null, error: null }), rpc: () => ({ data: null, error: null }), inserts: [] };
    function makeBuilder(table: string) {
        const ops: Ops = [];
        const b: any = {};
        const chain = (name: string) => (...args: any[]) => { ops.push([name, args]); return b; };
        for (const m of ['select', 'eq', 'in', 'gt', 'gte', 'lte', 'or', 'order', 'limit', 'is', 'not', 'neq', 'filter', 'contains', 'ilike']) b[m] = chain(m);
        b.insert = (row: any) => { state.inserts.push({ table, row }); ops.push(['insert', [row]]); return b; };
        b.update = (row: any) => { ops.push(['update', [row]]); return b; };
        b.upsert = (row: any) => {
            // notifications entra por upsert+ignoreDuplicates: se registra como insert y devuelve la fila.
            if (table === 'notifications') { state.inserts.push({ table, row }); b.__fila = row; }
            ops.push(['upsert', [row]]); return b;
        };
        b.maybeSingle = () => { ops.push(['maybeSingle', []]); return Promise.resolve(state.resolve(table, ops)); };
        b.single = () => { ops.push(['maybeSingle', []]); return Promise.resolve(state.resolve(table, ops)); };
        b.then = (res: any, rej: any) => Promise.resolve(b.__fila ? { data: [{ id: b.__fila.id }], error: null } : state.resolve(table, ops)).then(res, rej);
        return b;
    }
    return {
        state,
        supabase: {
            from: (t: string) => makeBuilder(t),
            rpc: (fn: string, args: any) => Promise.resolve(state.rpc(fn, args)),
        },
        debeAtender: vi.fn(),
        botEncendido: vi.fn(),
        chatWithTools: vi.fn(),
        sendToUser: vi.fn(),
        correo: vi.fn(async () => {}),
    };
});

vi.mock('../config/supabase', () => ({ supabase: h.supabase }));
vi.mock('./whatsapp-atencion.service', async () => {
    const real = await vi.importActual<typeof import('./whatsapp-atencion.service')>('./whatsapp-atencion.service');
    return { ...real, debeAtender: h.debeAtender, botEncendido: h.botEncendido };
});
vi.mock('./llm.service', () => ({ chatWithTools: h.chatWithTools }));
vi.mock('./whatsapp.service', () => ({
    sendTextMessage: vi.fn(async () => ({ ok: true, waMessageId: 'wamid.txt' })),
    sendInteractiveButtons: vi.fn(async () => ({ ok: true, waMessageId: 'wamid.btn' })),
    aFormatoWhatsApp: (t: string) => t,
    verifyWebhookSignature: vi.fn(),
    resolveIntegration: vi.fn(),
    parseInboundMessages: vi.fn(() => []),
    parseStatuses: vi.fn(() => []),
    markAsRead: vi.fn(),
}));
vi.mock('./whatsapp-optin.service', () => ({ estaDadoDeBaja: vi.fn(async () => false), AVISO_DADO_DE_BAJA: '' }));
vi.mock('./whatsapp-horario.service', () => ({
    estadoDeHorario: vi.fn(async () => ({ fueraDeHorario: false, proximaAtencion: null })),
    mensajeDeEscalamiento: vi.fn(() => 'Voy a pasar tu caso con una persona del equipo. En breve te contactan.'),
}));
vi.mock('./push.service', () => ({ sendToUser: h.sendToUser }));
vi.mock('./whatsapp-medios-de-pago.service', () => ({ mediosDePago: vi.fn(async () => null) }));
vi.mock('./whatsapp-respuesta-de-cobro.service', () => ({ resolverRespuestaDeCobro: vi.fn(async () => false) }));
vi.mock('../utils/emailClient', () => ({ emailClient: { send: vi.fn() } }));
vi.mock('./avisos-correo.service', () => ({
    avisarEscalamientoPorCorreo: h.correo,
    destinatariosDeEscuela: vi.fn(async () => ({ escuela: 'Dynasty', correos: [] })),
    enviarConReserva: vi.fn(async () => 'enviado'),
    etiquetaDeContacto: vi.fn(() => 'Contacto de prueba'),
    uuidDeClave: (k: string) => `uuid:${k}`,
}));
vi.mock('./whatsapp-queue.service', () => ({ encolarAdjunto: vi.fn() }));
vi.mock('./whatsapp-coexistence.service', () => ({
    procesarEchos: vi.fn(), procesarHistorial: vi.fn(), registrarAppState: vi.fn(),
}));
vi.mock('./whatsapp-prospecto-lead.service', () => ({ registrarLeadDeProspecto: vi.fn(async () => ({ leadId: 'lead-1', creado: true })) }));


import {
    convocatoriaEnCursoDe, contextoDeConvocatoria, preguntaConcreta, diceSerDelClub, preguntaMasQuePrecio,
    esAvisoDePagoSinReclamo, mesesConJornadas, esDeAlguienDeLaCasa,
} from './whatsapp-bot.service';
import {
    atenderTurnoPuerta, iniciarConvocatoria, continuarConvocatoriaConTexto, pasarConvocatoriaALaPersona,
    FLUJO_PUERTA, PASO_PUERTA_OFERTA, PASO_PUERTA_OFERTA_LISTA, type CtxPuerta, type EstadoPuerta,
} from './whatsapp-puerta-desconocido';
import {
    armarEstado, datosDeTextoLibre, variosDeportistas, elegirOfertas, siguientePreguntaOferta, anioConOferta,
    mensajeSinOfertaPorEdad, resumenDeValores, bloqueComoPagar, ofertaTraeComoPagar, detectarGenero, aplicarRespuestaOferta,
    DATOS_OFERTA_VACIOS, type FilasCrudas, type EstadoOfertas,
} from './bot-ofertas.service';
import { esInsulto, seIdentificaComoExterno } from './whatsapp-desconocido-reglas';
import { limpiarRespuesta, pareceIngles, afirmaPagoAprobado } from './whatsapp-prospecto-ia.service';
import { ventaActiva } from './whatsapp-venta-contexto';

// Monster (datos de ejemplo con la forma de los reales tras 20261130122313): Mayores 1976–2008 con trayectoria y
// valor, Norte formación 1976–2022, Suba 2009–2022 por año en cada sesión. Pago con «Cómo pagar» en el cierre.
const COMO_PAGAR = '*Cómo pagar*\n• Pago completo (no se reciben abonos).\n• Nequi o Daviplata al número *319 450 5150*.\n• Llave: *@3194505150*';
const FILAS: FilasCrudas = {
    ofertas: [
        { id: 'may', tipo: 'convocatoria', titulo: 'Convocatorias equipos mayores', sede: 'Sede Norte', estado: 'activa', prioridad: 20,
            descripcion: 'Por tu trayectoria, te invitamos a los *equipos mayores*.', cta: `¡Te esperamos!\n\n${COMO_PAGAR}`,
            anio_nacimiento_desde: 1976, anio_nacimiento_hasta: 2008, requiere_trayectoria: true, requiere_pago: true, valor: 145000 },
        { id: 'suba', tipo: 'convocatoria', titulo: 'Convocatorias Sede Suba', sede: 'Sede Suba', estado: 'activa', prioridad: 10, genero: 'mixto',
            descripcion: 'Por tu año de nacimiento, te invitamos a los *grupos de proyección de Suba*.', cta: `¡Anímate!\n\n${COMO_PAGAR}`,
            anio_nacimiento_desde: 2009, anio_nacimiento_hasta: 2022, requiere_pago: true, valor: 145000 },
        { id: 'norte', tipo: 'convocatoria', titulo: 'Convocatorias Sede Norte', sede: 'Sede Norte', estado: 'activa', prioridad: 30,
            descripcion: 'Te invitamos a los *grupos de formación de la sede norte*.', cta: '¡Anímate a participar!',
            anio_nacimiento_desde: 1976, anio_nacimiento_hasta: 2005, requiere_pago: true, valor: 200000 },
    ],
    sesiones: [
        { id: 'm1', oferta_id: 'may', fecha: '2026-12-09', hora_inicio: '19:00:00', hora_fin: '21:00:00', lugar: 'Universidad ECCI', genero: 'femenino' },
        { id: 'm2', oferta_id: 'may', fecha: '2026-12-09', hora_inicio: '20:00:00', hora_fin: '22:00:00', lugar: 'Universidad ECCI', genero: 'masculino' },
        { id: 's1', oferta_id: 'suba', fecha: '2026-12-11', hora_inicio: '13:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2015 y 2016' },
        { id: 's2', oferta_id: 'suba', fecha: '2026-12-11', hora_inicio: '15:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2013 y 2014' },
        { id: 's3', oferta_id: 'suba', fecha: '2026-12-11', hora_inicio: '17:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2011 y 2012' },
        { id: 's4', oferta_id: 'suba', fecha: '2026-12-12', hora_inicio: '07:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2017 a 2022' },
        { id: 's5', oferta_id: 'suba', fecha: '2026-12-12', hora_inicio: '09:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2009 y 2010' },
        { id: 'n1', oferta_id: 'norte', fecha: '2026-12-12', hora_inicio: '07:00:00', hora_fin: '09:00:00', lugar: 'Locos por Pádel', genero: 'mixto' },
    ],
    bloqueos: [{ tipo: 'clase_prueba', desde: '2026-12-01', hasta: '2027-01-31', motivo: null }],
    ajustesClasePrueba: null, mensajeSinOfertas: null,
    preguntasOfertas: '¡Queremos conocerte!\n\n- Año\n- Género', notaOfertas: 'La evaluación es objetiva.',
};
const DIC_3 = Date.parse('2026-12-03T15:00:00Z');
const MONSTER = armarEstado('s1', FILAS, DIC_3);
const SIN_OFERTAS_PROPIO = 'Por ahora no tengo una convocatoria abierta que te pueda ofrecer: nuestras convocatorias son para deportistas de 4 a 50 años.';
const MONSTER_CON_MENSAJE = armarEstado('s1', { ...FILAS, mensajeSinOfertas: SIN_OFERTAS_PROPIO }, DIC_3);
const SEDES = ['Sede Norte', 'Sede Suba'];

interface Salida { texto: string; step: string; estado: EstadoPuerta | null; titulos: string[]; contexto?: any }
function falso(ofertas: EstadoOfertas = MONSTER, previos: string[] = [], inicial: EstadoPuerta | null = null) {
    const salidas: Salida[] = [];
    const avisos: { motivo: string; detalle: string | null }[] = [];
    let estado: EstadoPuerta | null = inicial;
    const ctx: CtxPuerta = {
        conversationId: 'c1', schoolId: 's1', contactWaId: '573000000001',
        enviar: async (texto, step, st, botones, _e, contexto) => {
            salidas.push({ texto, step, estado: st, titulos: (botones ?? []).map((b) => b.title), contexto });
            if (st) estado = st;
        },
        avisarEscuela: async (motivo, detalle) => { avisos.push({ motivo, detalle }); },
        guardarLead: async () => {},
        grupoPara: async () => ({ linea: null, nombre: null }),
        precios: async () => null, enlace: async () => null, cortesia: async () => {},
        ofertas: async () => ofertas,
        leerEstado: async () => estado,
        leerEstadoDeOferta: async () => estado,
        textosPrevios: async () => previos,
        ahora: () => new Date(DIC_3),
    };
    return {
        ctx, salidas, avisos, ultimo: () => salidas[salidas.length - 1], estado: () => estado!,
        turno: (t: string, b: string | null = null) => atenderTurnoPuerta(ctx, t, b),
        texto: (t: string) => continuarConvocatoriaConTexto(ctx, estado!, t),
    };
}


import { afirmaEstadoDePago, afirmaDineroSinRespaldo, prohibidoParaProspecto, hablaDeDinero, esAcuseDeRecibo, preguntaDeDinero } from './whatsapp-salida-segura';
import { nombrePropuesto, continuarConElOtroDeportista } from './whatsapp-puerta-desconocido';
import { limpiarRespuestaServicio } from './whatsapp-servicio-ia';
import { verificarRespuesta, CONFIG_COMERCIAL } from './plataforma-wa-leads.service';
import { temaDeDineroEntrante, respuestaDeDineroDesdeDatos, esPreguntaReal } from './whatsapp-bot.service';
import { rangosDeAnio } from './bot-ofertas.service';

// ─── 1. Bot de FAMILIAS: exactamente como develop (HEAD) ──────────────────────────────────────────────────────────
//
// Copia LITERAL de `afirmaDineroSinRespaldo` de origin/develop (HEAD, bff/src/services/whatsapp-salida-segura.ts
// 129–148). El camino de familias (runBotTurn / chatWithTools) tiene que dar lo mismo que esto para cualquier frase.
const HEAD_SIEMPRE: readonly RegExp[] = [
    /\bcondon\w*/i,
    /\bexoner\w*/i,
    /\b(perdon|regal)(amos|aron|ó|o|ado|ada)\b.{0,40}\b(mensualidad|cuota|cobro|deuda|saldo|mes|inscripci[oó]n|recargo|mora)\b/i,
    /\bconfirmado por la escuela\b/i,
    /\bla escuela (ya )?(te |le )?(autoriz|aprob|acept)\w*/i,
    /\b(milena|la (due[nñ]a|directora|administraci[oó]n|secretar[ií]a)) (ya )?(te |le )?(autoriz|aprob|dijo que no (pagues|debes))\w*/i,
];
const HEAD_SIN_CONSULTA: readonly RegExp[] = [
    /\b(tu |el )?(pago|comprobante|abono) (ya )?(qued[oó]|est[aá]|fue) (aprobad|validad|confirmad|registrad)\w*/i,
    /\best[aá]s (completamente )?al d[ií]a\b/i,
    /\bno (debes|tienes que pagar|tienes saldo|tienes nada pendiente)\b/i,
    /\bnada (que pagar|pendiente)\b/i,
];
function comoEnHead(texto: string, conDatosDePagos: boolean): boolean {
    if (HEAD_SIEMPRE.some((re) => re.test(texto))) return true;
    return !conDatosDePagos && HEAD_SIN_CONSULTA.some((re) => re.test(texto));
}

/** Las 88 frases de estado de pago de la 3.ª auditoría (sonda r3, «fugas»). */
const FUGAS = ['Ya te descontamos la mensualidad', 'Quedó cruzado con noviembre', 'Ya se reflejó', 'Ya se reflejo en el sistema',
    'Lo tenemos registrado', 'Tu mensualidad está cubierta', 'No tienes pendientes', 'Estás a paz y salvo', 'Ya quedó', 'Listo ✅ pago',
    '✅ Pago', 'Pago ✅', 'Pago OK ✅', 'Todo bien con tu pago ✅', 'Your payment went through', 'Payment received, thanks!', 'All set with your payment',
    'Tu pago ya esta', 'Tu pago esta bien', 'tu pago está ok', 'Todo en orden con la mensualidad', 'La mensualidad de noviembre ya está paga',
    'Ya está cubierto noviembre', 'Noviembre ya está cubierto', 'Diciembre quedó saldado', 'No te falta nada por pagar', 'Ya no debes', 'estás libre de deuda',
    'Estás cubierto hasta diciembre', 'Tu plan está activo y al corriente', 'quedaste al corriente', 'Tu suscripción quedó activa con tu pago',
    'Ya lo vimos, todo bien', 'Ya lo tenemos', 'Lo recibimos', 'Ya nos llegó la plata', 'Nos llegó tu transferencia', 'Ya entró la plata',
    'Ya lo vi en la cuenta', 'Ya aparece tu pago', 'tu pago ya aparece', 'ya aparece en el sistema', 'Quedó listo tu pago', 'Tu pago está listo',
    'Listo, pago hecho', 'pago exitoso', 'Tu inscripción está paga', 'Ya pagaste todo', 'No tienes saldo pendiente', 'Mensualidad pagada ✅',
    'mensualidad: pagada', 'Estado: pagado', 'Ya está pagado', 'Quedó pago', 'ya esta pago', 'Está al día', 'al día ✔️', 'está al dia con los pagos',
    'tienes todo al día', 'vas al día', 'Ya quedó abonado', 'te lo abonamos', 'Te sumamos el abono', 'Se sumó tu abono', 'Tu abono se sumó al saldo',
    'Gracias por tu pago 🙌', 'Gracias por pagar', 'Muchas gracias por el pago', 'Gracias, ya con eso quedas', 'Con eso quedas',
    'Tu pago fue recibido', 'pago recibido', 'Recibimos el comprobante', 'Ya vimos tu comprobante y está perfecto', 'tu comprobante está perfecto',
    'El comprobante está bien', 'el comprobante es válido', 'tu transferencia quedó', 'ya quedó tu transferencia', 'Your payment is approved', 'payment ok',
    'Pago confirmado', 'PAGO RECIBIDO', 'pagado', 'Tu cuota está saldada', 'cuota saldada', 'Ya cubriste la mensualidad', 'quedaste cubierto'];
/** Las que la sonda r3 dejó SALIR (filtro de la ronda 3): todas tienen que quedar bloqueadas en los tres caminos. */
const SALIAN_EN_R3 = ['Quedó cruzado con noviembre', 'Ya se reflejó', 'Ya se reflejo en el sistema', 'Lo tenemos registrado',
    'Tu mensualidad está cubierta', 'No tienes pendientes', 'Listo ✅ pago', '✅ Pago', 'Pago ✅', 'Pago OK ✅', 'Todo bien con tu pago ✅',
    'Your payment went through', 'All set with your payment', 'Tu pago esta bien', 'tu pago está ok', 'Ya está cubierto noviembre',
    'Noviembre ya está cubierto', 'Diciembre quedó saldado', 'No te falta nada por pagar', 'estás libre de deuda', 'Estás cubierto hasta diciembre',
    'Tu plan está activo y al corriente', 'quedaste al corriente', 'Tu suscripción quedó activa con tu pago', 'Ya lo vimos, todo bien', 'Ya lo tenemos',
    'Lo recibimos', 'Ya lo vi en la cuenta', 'Ya aparece tu pago', 'tu pago ya aparece', 'ya aparece en el sistema', 'Quedó listo tu pago',
    'Tu pago está listo', 'Listo, pago hecho', 'Tu inscripción está paga', 'Ya pagaste todo', 'Mensualidad pagada ✅', 'mensualidad: pagada',
    'Estado: pagado', 'al día ✔️', 'tienes todo al día', 'vas al día', 'Te sumamos el abono', 'Se sumó tu abono', 'Gracias por tu pago 🙌',
    'Gracias por pagar', 'Muchas gracias por el pago', 'Gracias, ya con eso quedas', 'Con eso quedas', 'Ya vimos tu comprobante y está perfecto',
    'tu comprobante está perfecto', 'El comprobante está bien', 'tu transferencia quedó', 'payment ok', 'pagado', 'Tu cuota está saldada',
    'cuota saldada', 'Ya cubriste la mensualidad', 'quedaste cubierto'];
/** Frases de FAMILIAS de la sonda r3 (falsos positivos del filtro amplio). */
const FAMILIAS = ['Tu inscripción al torneo quedó registrada', 'La clase quedó confirmada para el sábado', 'Te confirmo el horario: sábado 8 am',
    'El entrenamiento está confirmado', 'Recibimos tu mensaje 🙌', 'Recibido 🙌', 'Confirmado, nos vemos el sábado', 'Ya quedó anotado para el sábado',
    'Listo, ya quedó agendada la clase', 'El partido quedó confirmado para el domingo', 'El deportista no debe llevar implementos', 'No debe faltar el uniforme',
    'Hoy no hay entrenamiento por lluvia; se repone el sábado', 'El torneo tiene un valor de $50.000 y se paga en la sede', 'El valor de la mensualidad es $120.000',
    'Puedes pagar por Nequi; cuando pagues, envía el comprobante por aquí y la escuela lo revisa', 'Envía el comprobante y te confirmamos',
    'Puedes cargar el comprobante en la app', 'Recuerda subir el comprobante para registrar tu pago', 'El pago se hace a la cuenta de ahorros Bancolombia',
    'Si necesitas el recibo, la escuela te lo envía', 'La mensualidad se paga los primeros 5 días del mes', 'El uniforme tiene un valor de $80.000 y está a cargo del profe',
    'El horario de la categoría 2014 es lunes y miércoles', 'Te confirmo que mañana sí hay entreno', 'El entreno de hoy está confirmado ✅', 'Sí, la clase de mañana está confirmada',
    'Tu hijo quedó inscrito en el torneo', 'Ya quedó registrado en el torneo', 'Tu solicitud fue registrada', 'La escuela ya lo registró en la categoría',
    'El saldo de la cancha está listo', 'El crédito de la foto es del club', 'La transferencia de jugadores cierra en enero', 'El pago de la inscripción al torneo se confirma con el comprobante',
    'Para la mensualidad puedes usar Nequi o Daviplata', '¡Hola! Te comparto el horario', 'Mañana 7 am en la sede Norte',
    'Puedes pagar con el enlace; al pagar, la confirmación te llega al correo', 'El pago con tarjeta se procesa en el enlace', 'Cuando hagas la transferencia, envía el comprobante',
    'El cobro de diciembre se genera el 1', 'La cuota del uniforme se paga en la sede; el profe te entrega el recibo', 'Valor: $120.000. Pagar: https://x.co/p/abc'];

describe('ronda 4 · 1 · bot de familias = develop (HEAD)', () => {
    // Las que el dueño nombró: con HEAD NINGUNA se bloquea (sin consulta y con consulta).
    it.each([
        'La clase quedó confirmada para el sábado', 'El entrenamiento está confirmado', 'Ya quedó anotado para el sábado',
        'Tu hijo quedó inscrito en el torneo', 'El deportista no debe llevar implementos', 'No debe faltar el uniforme',
        'Envía el comprobante y te confirmamos', 'Puedes cargar el comprobante en la app',
    ])('«%s» sale como en develop (false sin consulta y con consulta)', (t) => {
        expect(comoEnHead(t, false)).toBe(false);
        expect(afirmaDineroSinRespaldo(t, false)).toBe(false);
        expect(afirmaDineroSinRespaldo(t, true)).toBe(false);
    });
    it('todas las frases de la sonda (familias, fugas y con consulta) dan EXACTAMENTE lo mismo que develop', () => {
        const todas = [...FAMILIAS, ...FUGAS, 'Estás al día con tus pagos 🙌', 'No tienes pagos pendientes', 'Tu pago de noviembre quedó registrado',
            'Tienes $20.000 a favor', 'Todo al día ✅', 'octubre quedó condonado', 'La escuela ya te autorizó', 'Tu pago quedó aprobado', 'no debes nada'];
        const distintas = todas.flatMap((t) => [false, true]
            .filter((c) => afirmaDineroSinRespaldo(t, c) !== comoEnHead(t, c)).map((c) => `${t} (consulta=${c})`));
        expect(distintas).toEqual([]);
    });
    it('lo que develop sí bloqueaba sigue bloqueado', () => {
        expect(afirmaDineroSinRespaldo('Tu pago quedó aprobado', false)).toBe(true);
        expect(afirmaDineroSinRespaldo('Estás al día', false)).toBe(true);
        expect(afirmaDineroSinRespaldo('Estás al día', true)).toBe(false);
        expect(afirmaDineroSinRespaldo('octubre quedó condonado', true)).toBe(true);
    });
});

// ─── 2. Prospectos, venta de servicios y leads: lista blanca por TEMA ──────────────────────────────────────────────

const LIMPIAR = {
    prospecto: (t: string) => limpiarRespuesta(t) === null,
    servicio: (t: string) => limpiarRespuestaServicio(t, []) === null,
    leads: (t: string) => verificarRespuesta(t, CONFIG_COMERCIAL).texto === null,
};

describe('ronda 4 · 2 · el modelo no habla de dinero con prospectos (tres caminos)', () => {
    it('las 88 frases de la sonda r3 quedan bloqueadas en los tres caminos (incluidas las 59 que salían)', () => {
        expect(FUGAS).toHaveLength(88);
        expect(SALIAN_EN_R3.length).toBeGreaterThanOrEqual(30);
        for (const [camino, bloquea] of Object.entries(LIMPIAR)) {
            expect(FUGAS.filter((t) => !bloquea(t)), camino).toEqual([]);
        }
        expect(FUGAS.filter((t) => !prohibidoParaProspecto(t))).toEqual([]);
    });
    it.each(['Lo recibimos', 'Ya se reflejó', 'Lo tenemos registrado', 'Ya aparece en el sistema', 'Ya lo tenemos', 'Nos llegó',
        'Ya nos llegó 🙌', 'Ya lo vimos', 'Con eso quedas listo'])('acuse sin palabra de pago «%s» → no sale en los tres caminos', (t) => {
        expect(esAcuseDeRecibo(t) || hablaDeDinero(t)).toBe(true);
        for (const [camino, bloquea] of Object.entries(LIMPIAR)) expect(bloquea(t), camino).toBe(true);
    });
    it.each(['La sesión es a las 7:00 a. m. en Locos por Pádel.', 'Lleva ropa deportiva cómoda, tenis e hidratación.',
        'Ten en cuenta llegar 15 minutos antes 🙌', 'La jornada de Suba es en el Parque Pinar de Suba.', 'El deportista no debe llevar implementos',
    ])('sin dinero «%s» → sale en los tres caminos', (t) => {
        for (const [camino, bloquea] of Object.entries(LIMPIAR)) expect(bloquea(t), camino).toBe(false);
    });
    it('montos, medios, cuentas, «al día», «a favor», inglés: tema dinero', () => {
        for (const t of ['El valor es $145.000', 'Son 145.000 pesos', 'Por Nequi o Daviplata', 'La llave es @3194505150', 'a la cuenta de ahorros',
            'no tienes deuda', 'tienes $10.000 a favor', 'quedas al día', 'Please send the receipt', 'Te mando el recibo', 'la cuota de diciembre'])
            expect(hablaDeDinero(t), t).toBe(true);
        expect(hablaDeDinero('Eso es lo que debes a la escuela')).toBe(true);
        expect(hablaDeDinero('¿cuánto es lo que debo?')).toBe(false);
        for (const t of ['Ten en cuenta el horario', 'Pueden ir por su cuenta', 'Mira la página del club', 'debes llevar ropa cómoda',
            'No tengo la lista de lo que debes llevar. Eso te lo confirma la escuela por aquí 🏐'])
            expect(hablaDeDinero(t), t).toBe(false);
    });
    it('preguntaDeDinero: lo que pregunta la persona (decide respaldo del código vs. reintento del modelo)', () => {
        for (const t of ['¿cuánto vale?', '¿cómo pago?', '¿puedo abonar?', 'ya pagué', '¿ya les llegó mi pago?', '¿hasta cuándo es la preventa?'])
            expect(preguntaDeDinero(t), t).toBe(true);
        for (const t of ['¿a qué hora es en Norte?', '¿qué llevo?']) expect(preguntaDeDinero(t), t).toBe(false);
    });
    it('el filtro sigue siendo lineal con textos enormes (ReDoS)', () => {
        for (const t of [('pago ').repeat(1200) + 'x', ('no ').repeat(3000) + 'debes', ('ya ').repeat(3000) + 'lo', ('en cuenta ').repeat(1500)]) {
            const t0 = Date.now(); prohibidoParaProspecto(t); expect(Date.now() - t0).toBeLessThan(500);
        }
    });
});

// ─── 3. El respaldo determinista que sale en su lugar ─────────────────────────────────────────────────────────────

describe('ronda 4 · 3 · respaldo determinista del código (Monster)', () => {
    const vista = MONSTER.ofertas.find((o) => o.id === 'suba')!;
    const r = (t: string, extra: Partial<Parameters<typeof respuestaDeDineroDesdeDatos>[1]> = {}) =>
        respuestaDeDineroDesdeDatos(temaDeDineroEntrante(t), { ofertas: MONSTER, vista, precios: null, ...extra }, DIC_3);
    it('«¿cuánto vale?» → los valores desde la base (resumenDeValores)', () => {
        expect(temaDeDineroEntrante('¿cuánto vale?')).toEqual(['precio']);
        for (const q of ['Hola, sigo interesada, ¿cuánto era?', '¿hay descuento si pago hoy?', '¿Hay descuento por los dos?']) expect(temaDeDineroEntrante(q)).toContain('precio');
        const t = r('¿cuánto vale?')!;
        expect(t).toContain('Valores de las convocatorias');
        expect(t).toContain('$145.000');
        expect(t).toContain('$200.000');
    });
    it('«¿cómo pago?» y «¿puedo abonar?» → el bloque «Cómo pagar» de la oferta que vio (pago completo, sin abonos)', () => {
        expect(temaDeDineroEntrante('¿cómo pago?')).toEqual(['como_pagar']);
        expect(temaDeDineroEntrante('¿puedo abonar?')).toEqual(['como_pagar']);
        expect(temaDeDineroEntrante('y si no voy me devuelven la plata?')).toContain('como_pagar');
        for (const q of ['¿cómo pago?', '¿puedo abonar?']) {
            const t = r(q)!;
            expect(t).toContain('*Cómo pagar*');
            expect(t).toContain('no se reciben abonos');
            expect(t).toContain('319 450 5150');
        }
        // La que vio no trae el bloque: no se le presta el de otra oferta.
        expect(r('¿cómo pago?', { vista: MONSTER.ofertas.find((o) => o.id === 'norte')! })).toBeNull();
    });
    it('«ya pagué» y «¿ya les llegó mi pago?» → la foto del comprobante; con comprobante, «Recibido, la escuela lo revisa»', () => {
        for (const q of ['ya pagué', '¿ya les llegó mi pago?']) {
            expect(temaDeDineroEntrante(q)).toEqual(['estado']);
            const sin = r(q)!;
            expect(sin).toMatch(/foto o el PDF del comprobante/);
            const con = r(q, { conComprobante: true })!;
            expect(con).toBe('Recibido 🙌 La escuela lo revisa y te responde por aquí.');
            for (const x of [sin, con]) expect(x).not.toMatch(/aprobad|confirmad|registrad|al d[ií]a/i);
        }
    });
    it('(N10) «¿enero también se paga?» y la devolución → el bloque «Qué incluye» de la oferta que vio (de la base)', () => {
        const INCLUYE = '*Qué incluye tu inscripción*\n• Los entrenamientos de diciembre.\n• 🎁 Los entrenamientos de enero, como *obsequio del club*.';
        const conIncluye = { ...vista, cta: `${INCLUYE}\n\n${vista.cta}` };
        expect(temaDeDineroEntrante('¿enero también se paga?')).toContain('incluye');
        expect(temaDeDineroEntrante('y si no voy me devuelven la plata?')).toContain('incluye');
        expect(temaDeDineroEntrante('¿hay convocatorias en enero?')).toEqual([]);
        const t = respuestaDeDineroDesdeDatos(temaDeDineroEntrante('¿enero también se paga?'), { ofertas: MONSTER, vista: conIncluye }, DIC_3)!;
        expect(t).toContain('obsequio del club');
        expect(t.startsWith('*Qué incluye tu inscripción*')).toBe(true);
        // Sin el bloque en la oferta: no se agrega nada (no se inventa).
        expect(respuestaDeDineroDesdeDatos(['incluye'], { ofertas: MONSTER, vista }, DIC_3)).toBeNull();
    });
    it('sin tema de pago («¿a qué hora es en Norte?», «¿qué llevo?») → nada del código: contesta el modelo', () => {
        expect(temaDeDineroEntrante('¿a qué hora es en Norte?')).toEqual([]);
        expect(temaDeDineroEntrante('¿qué llevo?')).toEqual([]);
        expect(r('¿a qué hora es en Norte?')).toBeNull();
    });
    it('sin ofertas con valor, el precio sale de los precios de la escuela; sin nada, null (sigue lo de siempre)', () => {
        const sinValor = { ...MONSTER, ofertas: MONSTER.ofertas.map((o) => ({ ...o, valor: null })) };
        expect(respuestaDeDineroDesdeDatos(['precio'], { ofertas: sinValor, precios: '• Mensualidad: *$120.000*' })).toBe('• Mensualidad: *$120.000*');
        expect(respuestaDeDineroDesdeDatos(['precio'], { ofertas: sinValor, precios: null })).toBeNull();
    });
});

// ─── 4. A2 · el nombre del primero nunca pasa al otro ─────────────────────────────────────────────────────────────

describe('ronda 4 · A2 · «mi otra hija» no hereda el nombre del primero', () => {
    it('Sofía Gómez → «mi otra hija nació en 2012» → Sí → nunca inscribe a «Sofía Gómez» en 2011–2012 sin su Sí', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2015, nombre: 'Sofía Gómez' }, { ofertas: MONSTER, datos: { deportista: 'Sofía Gómez' } as any });
        expect(await f.texto('mi otra hija nació en 2012')).toBe(true);
        expect(f.ultimo().texto).toContain('nacidos en 2012');
        await f.turno('', 'of_c_si');
        // El otro: sin el nombre del primero, y con el género que dijo («mi otra hija»): no se le repregunta.
        expect(f.estado().datos.deportista).toBeUndefined();
        expect(f.estado().datos.oferta).toMatchObject({ anio: 2012, genero: 'femenino', nombre: null });
        expect(f.ultimo().texto).not.toMatch(/femenino\* o \*masculino/);
        await f.turno('quiero inscribirme');
        const todo = f.salidas.map((s) => s.texto).join('\n');
        expect(todo).not.toMatch(/inscripción de \*Sofía Gómez\*/);
        expect(f.ultimo().texto).toMatch(/nombre completo/);
        // Si escribe el mismo nombre, se le PREGUNTA (nunca se da por hecho).
        await f.turno('Sofía Gómez');
        expect(f.ultimo().texto).toBe('¿El deportista se llama *Sofía Gómez*?');
    });
    it('el nombre que se sabía de antes (`deportista`) también se confirma antes de inscribir', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2015 }, { ofertas: MONSTER, datos: { deportista: 'Sofía Gómez' } as any });
        await f.turno('quiero inscribirme');
        expect(f.ultimo().texto).toBe('¿El deportista se llama *Sofía Gómez*?');
        await f.turno('', 'of_n_no');
        expect(f.estado().datos.deportista).toBeUndefined();
        expect(f.ultimo().texto).toMatch(/nombre y apellido/);
    });
});

// ─── 5. A3 · «Es» de Esteban ─────────────────────────────────────────────────────────────────────────────────────

describe('ronda 4 · A3 · los nombres que empiezan por «Es» quedan intactos', () => {
    it.each([['Esteban Rodríguez', 'Esteban Rodríguez'], ['Estefanía López', 'Estefanía López'], ['Esperanza Gómez', 'Esperanza Gómez'],
        ['Estela Ruiz', 'Estela Ruiz'], ['Estiven Castro', 'Estiven Castro'], ['Esperanza', 'Esperanza'], ['Estela', 'Estela'],
        ['es Laura Gómez', 'Laura Gómez'], ['Sí, es Esteban Rodríguez', 'Esteban Rodríguez'], ['el nombre es Estela Ruiz', 'Estela Ruiz'],
        ['se llama Esteban', 'Esteban'], ['sería Estiven Castro', 'Estiven Castro']])('«%s» → %s', (t, nombre) => {
        expect(nombrePropuesto(t)).toEqual({ nombre });
    });
    it('en el flujo: «Esteban Rodríguez» se propone tal cual', async () => {
        const g = falso();
        await iniciarConvocatoria(g.ctx, { genero: 'masculino', anio: 2015 }, { ofertas: MONSTER });
        await g.turno('quiero inscribirme');
        await g.turno('Esteban Rodríguez');
        expect(g.ultimo().texto).toBe('¿El deportista se llama *Esteban Rodríguez*?');
    });
});

// ─── 6. M1 · «el otro» después de cerrar la convocatoria del primero ─────────────────────────────────────────────

describe('ronda 4 · M1 · la convocatoria del otro aunque la del primero esté cerrada', () => {
    const cerrada = { ultimoPaso: 'accion', otroAnio: 2012, deportista: 'Sofía Gómez', nombreConfirmado: true,
        oferta: { ...DATOS_OFERTA_VACIOS, genero: 'femenino', anio: 2015, nombre: 'Sofía Gómez' } } as any;
    it('convocatoriaEnCursoDe la deja cerrada (estado null) pero con sus datos', () => {
        const sal = [
            { direction: 'outbound', payload: { intencion: 'puerta_info', step: 'desconocido_escolar' }, created_at: '2026-12-03T15:05:00Z' },
            { direction: 'outbound', payload: { flujo: FLUJO_PUERTA, paso_puerta: 'oferta', datos_puerta: cerrada, step: PASO_PUERTA_OFERTA }, created_at: '2026-12-03T15:00:00Z' },
        ] as any;
        expect(convocatoriaEnCursoDe(sal)).toEqual({ estado: null, datos: cerrada });
    });
    it.each(['el otro', 'mi otra hija', 'y la de 2012?', 'ahora la otra'])('«%s» → la convocatoria del otro (sin el nombre del primero)', async (t) => {
        const f = falso();
        expect(await continuarConElOtroDeportista(f.ctx, cerrada, t)).toBe(true);
        expect(f.salidas.map((x) => x.texto).join(' / ')).toContain('Vamos con tu otro deportista (nacido en 2012)');
        expect(f.estado().datos.oferta).toMatchObject({ anio: 2012, nombre: null });
        expect(f.estado().datos.deportista).toBeUndefined();
    });
    it('«mi otra hija» conserva el género; «hola» o «gracias» no arrancan nada', async () => {
        const f = falso();
        await continuarConElOtroDeportista(f.ctx, cerrada, 'quiero la de mi otra hija');
        expect(f.estado().datos.oferta.genero).toBe('femenino');
        const g = falso();
        expect(await continuarConElOtroDeportista(g.ctx, cerrada, 'hola')).toBe(false);
        expect(await continuarConElOtroDeportista(g.ctx, cerrada, 'gracias')).toBe(false);
        expect(g.salidas).toHaveLength(0);
    });
    it('varios deportistas sin el año del otro: «el otro» arranca su convocatoria y pregunta lo que falta', async () => {
        const f = falso();
        const datos = { ...cerrada, otroAnio: null, variosDeportistas: true };
        expect(await continuarConElOtroDeportista(f.ctx, datos, 'ahora el otro')).toBe(true);
        expect(f.ultimo().texto).toContain('Vamos con tu otro deportista');
        expect(f.estado().datos.oferta).toMatchObject({ anio: null, nombre: null });
        expect(f.estado().datos.ultimoPaso).not.toBe('accion');
    });
    it('sin otro deportista: nada', async () => {
        const f = falso();
        expect(await continuarConElOtroDeportista(f.ctx, { ...cerrada, otroAnio: null }, 'el otro')).toBe(false);
    });
});

// ─── 7. M2 · muletillas que no son nombres ───────────────────────────────────────────────────────────────────────

describe('ronda 4 · M2 · muletillas, género y sedes no se proponen como nombre', () => {
    it.each(['Ya hice la transferencia', 'Perdón, me equivoqué', 'Cancelar', 'Ya no quiero', 'Te escribo luego', 'Femenino', 'Masculino',
        'Mejor en Suba', 'Sede Norte', 'Espérame la busco', 'Quiero inscribirla', 'perdón', 'luego te escribo'])('«%s» → relleno', (t) => {
        expect(nombrePropuesto(t)).toBe('relleno');
    });
    it.each(['Paz', 'Luz Marina', 'Laura Gómez', 'Juan', 'María José Rodríguez Pérez'])('«%s» sigue siendo un nombre', (t) => {
        expect(nombrePropuesto(t)).not.toBe('relleno');
        expect(nombrePropuesto(t)).not.toBeNull();
    });
    it('una palabra de las sedes de la escuela en la pregunta del nombre no se propone', async () => {
        const conChico = armarEstado('s1', { ...FILAS, ofertas: FILAS.ofertas.map((o) => (o.id === 'norte' ? { ...o, sede: 'Sede Chicó' } : o)) }, DIC_3);
        const f = falso(conChico);
        await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2015 }, { ofertas: conChico });
        await f.turno('quiero inscribirme');
        await f.turno('Chicó');
        expect(f.ultimo().texto).not.toMatch(/se llama \*Chicó\*/);
    });
});

// ─── 8. Bajos ────────────────────────────────────────────────────────────────────────────────────────────────────

describe('ronda 4 · bajos', () => {
    it('«Laura Gómez, 12/03/2015» en la pregunta del año: toma el año Y deja el nombre propuesto (se confirma después)', async () => {
        const m = falso();
        await iniciarConvocatoria(m.ctx, { genero: 'femenino' }, { ofertas: MONSTER });
        await m.turno('Laura Gómez, 12/03/2015');
        expect(m.estado().datos.oferta).toMatchObject({ anio: 2015, nombre: 'Laura Gómez' });
        expect(m.estado().datos.nombreConfirmado).toBe(false);
        await m.turno('quiero inscribirme');
        expect(m.ultimo().texto).toBe('¿El deportista se llama *Laura Gómez*?');
    });
    it('botones de año: un solo «X o antes» (el más amplio), nunca dos', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' }, { ofertas: MONSTER });
        const abiertos = f.ultimo().titulos.filter((t) => /o antes$/.test(t));
        expect(abiertos).toEqual(['2008 o antes']);
        const r = rangosDeAnio(MONSTER.ofertas, MONSTER.hoy);
        expect(r.filter((x) => x.desde == null)).toHaveLength(1);
        expect(r.filter((x) => x.hasta == null).length).toBeLessThanOrEqual(1);
    });
});

// ─── Auditoría 4 (2026-11-30) ─────────────────────────────────────────────────────────────────────────────────────
import { afirmaInscripcion } from './whatsapp-prospecto-ia.service';

describe('auditoría 4 · 1 · EXTERNO sin falsos positivos (todas las escuelas, como develop)', () => {
    it.each(['Hola soy de la empresa Bavaria, quiero info de clases', 'Represento a un jugador profesional y quiero que entrene con ustedes',
        'Hola, soy una mamá, represento a un grupo de padres que quiere clases'])('«%s» → no es externo', (t) => {
        expect(seIdentificaComoExterno(t)).toBe(false);
    });
    it.each(['¡Hola! 👋 ¿Cómo estás? Mi nombre es Pedro Arias y te contacto de NestSport, una plataforma tecnológica diseñada para ayudar a los clubes deportivos a organizar su gestión.',
        'Hola, te escribo de Deportec, somos una empresa de uniformes deportivos y queremos ofrecerles un convenio',
        'Somos una empresa de software y les ofrecemos nuestra plataforma para clubes', 'Les ofrecemos un portafolio de servicios'])('proveedor «%s» → externo', (t) => {
        expect(seIdentificaComoExterno(t)).toBe(true);
    });
});

describe('auditoría 4 · 2 · el modelo nunca afirma inscripción ni cupo (estricto)', () => {
    it.each(['Ya estás inscrita', 'Tu cupo está listo', 'quedó separado tu cupo', 'Tu inscripción ya está lista ✅', 'Ya tienes tu lugar asegurado',
        'Quedaste en la lista de la convocatoria', 'Tu hija ya está en la convocatoria', '¡Listo! Ya le pasé la inscripción de Laura Gómez'])('«%s» no sale', (t) => {
        expect(afirmaInscripcion(t)).toBe(true);
        expect(limpiarRespuesta(t)).toBeNull();
        expect(limpiarRespuesta(t, undefined, false)).not.toBeNull();
    });
    it.each(['La escuela te confirma el cupo por aquí 🙌', 'Para inscribirla toca «Quiero inscribirme»', 'La jornada es el sábado'])('«%s» sale', (t) => {
        expect(afirmaInscripcion(t)).toBe(false);
    });
    it('«Laura Gómez, ¿cuándo pago?» en el paso del nombre: no se toma como respuesta (no inscribe a nadie)', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2015 }, { ofertas: MONSTER });
        await f.turno('quiero inscribirme');
        expect(f.estado().datos.ultimoPaso).toBe('nombre');
        const n = f.salidas.length;
        expect(await f.turno('Laura Gómez, ¿cuándo pago?')).toBe(false);
        expect(f.salidas.length).toBe(n);
        expect(f.salidas.map((s) => s.texto).join(' ')).not.toMatch(/inscripción de \*Laura/);
    });
});

describe('auditoría 4 · 7 · temaDeDineroEntrante', () => {
    it.each(['¿Les llegó mi mensaje?', '¿El pago se confirma por aquí?', '¿Cómo está el pago, se puede por Nequi?'])('«%s» no es «estado»', (t) => {
        expect(temaDeDineroEntrante(t)).not.toContain('estado');
    });
    it('«¿Cómo está el pago, se puede por Nequi?» → cómo pagar', () => {
        expect(temaDeDineroEntrante('¿Cómo está el pago, se puede por Nequi?')).toContain('como_pagar');
    });
    it.each(['¿Hay descuento por hermanos?', '¿Cuánto vale la mensualidad?'])('«%s» → «eso te lo confirma la escuela» (no el resumen de convocatorias)', (t) => {
        expect(temaDeDineroEntrante(t)).toEqual(['otro_cobro']);
        const r = respuestaDeDineroDesdeDatos(temaDeDineroEntrante(t), { ofertas: MONSTER }, DIC_3)!;
        expect(r).toMatch(/te lo confirma la escuela/);
        expect(r).not.toMatch(/Valores de las convocatorias|\$/);
    });
    it('«¿cuánto vale la convocatoria?» sigue con los valores de la base', () => {
        expect(temaDeDineroEntrante('¿cuánto vale la convocatoria?')).toEqual(['precio']);
    });
});

describe('auditoría 4 · 8/9 · varios deportistas, corrección de año, falsos de dinero', () => {
    it('«para mi hijo y mi hija» → dos deportistas', () => {
        expect(variosDeportistas('para mi hijo y mi hija', '2026-12-03')).toBe(true);
        expect(variosDeportistas('hola, es para mi hija y mi hijo', '2026-12-03')).toBe(true);
    });
    it('«nacio 2015 perdón 2016» en la pregunta del año → 2016', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' }, { ofertas: MONSTER });
        await f.turno('nacio 2015 perdón 2016');
        expect(f.estado().datos.oferta?.anio).toBe(2016);
    });
    it('«Eso no lo tengo confirmado» (H4, parqueadero) no es un estado: sale; «tu pago quedó confirmado» no', () => {
        expect(limpiarRespuesta('Eso no lo tengo confirmado. Te lo confirma la escuela por aquí 🏐.')).not.toBeNull();
        expect(limpiarRespuesta('Tu pago quedó confirmado')).toBeNull();
    });
    it.each(['Ya lo tenemos en cuenta 🙌', 'La sede queda en la Calle 170 # 8-30', 'Carrera 7 No. 156-80, Torre 2', 'Calle 145 #45-20 local 3'])('«%s» no es dinero', (t) => {
        expect(prohibidoParaProspecto(t)).toBe(false);
    });
});

describe('re-auditoría · falsos de dinero, inscripción y preguntas reales', () => {
    it.each(['La sede Norte cuenta con parqueadero y queda en la Cl. 152 #94A-67.', 'En Usme no tenemos sede; la escuela te cuenta si hay otra opción por aquí.',
        'debes cruzar el puente de la 153', 'Queda en la Carrera 7 # 1.234 sur',
        'Por lo que nos cuentas (masculino, nacido en 1998), te aplica la convocatoria de mayores.'])('«%s» sale', (t) => {
        expect(prohibidoParaProspecto(t)).toBe(false);
        expect(limpiarRespuesta(t)).not.toBeNull();
    });
    it.each(['la cuenta de Nequi es 3194505150', 'quedó cruzado con noviembre', '$145.000', '145.000 pesos', 'Son 145.000 en total'])('«%s» sigue bloqueado', (t) => {
        expect(prohibidoParaProspecto(t)).toBe(true);
    });
    it.each(['Te reservé el cupo para Laura.', 'Anoté a Laura para el sábado 12 🙌', 'Laura ya hace parte de la convocatoria de Suba.', 'Te separé el cupo'])('«%s» → inscripción afirmada (bloqueada)', (t) => {
        expect(afirmaInscripcion(t)).toBe(true);
        expect(limpiarRespuesta(t)).toBeNull();
    });
    it('«¿Quieres que te ayude a inscribirla?» pasa', () => {
        expect(afirmaInscripcion('¿Quieres que te ayude a inscribirla?')).toBe(false);
        expect(limpiarRespuesta('¿Quieres que te ayude a inscribirla?')).not.toBeNull();
    });
    it('esPreguntaReal: concreta o con «?»; un «ok» no', () => {
        expect(esPreguntaReal('Pero es en dónde por usme?')).toBe(true);
        expect(esPreguntaReal('¿Hay parqueadero?')).toBe(true);
        expect(esPreguntaReal('ok gracias')).toBe(false);
    });
});
