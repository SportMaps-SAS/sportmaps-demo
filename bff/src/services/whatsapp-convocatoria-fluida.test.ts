/**
 * Fluidez del bot de Monster (simulación de 100 conversaciones, 2026-11-30): R1–R19 y edades 4–50.
 * Mismo andamiaje que whatsapp-conversacion-v2.test.ts (Supabase y envío mockeados; no toca la base ni Meta).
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
// (Auditoría 2) Por espacio de nombres: así estas pruebas también corren (y fallan una a una) contra el código de antes.
import * as ofertasMod from './bot-ofertas.service';
import * as puertaMod from './whatsapp-puerta-desconocido';
import * as botMod from './whatsapp-bot.service';
import * as salidaMod from './whatsapp-salida-segura';
import * as servicioMod from './whatsapp-servicio-ia';
import * as leadsMod from './plataforma-wa-leads.service';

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

describe('R8 · datos dichos en texto libre (puro)', () => {
    it('el formulario pegado: género y trayectoria siempre; el año solo si contesta «¿en qué año nació?» (auditoría 2)', () => {
        const form = '2005 / Force, sopo, cundinamarca. / Armador / Masculino  / 1,82';
        expect(datosDeTextoLibre(form, '2026-12-03')).toMatchObject({ genero: 'masculino', trayectoria: true });
        expect(datosDeTextoLibre(form, '2026-12-03').anio).toBeUndefined();
        expect(datosDeTextoLibre(form, '2026-12-03', [], { respuestaAlAnio: true }).anio).toBe(2005);
    });
    it('la corrección toma el año que NO va negado (en la respuesta al año; en texto libre, sin «nació», nada)', () => {
        expect(datosDeTextoLibre('Perdón, es 2014, no 2016', '2026-12-03', [], { respuestaAlAnio: true }).anio).toBe(2014);
        expect(datosDeTextoLibre('Perdón, es 2014, no 2016', '2026-12-03').anio).toBeUndefined();
    });
    it('la edad va aparte y solo se vuelve año claramente fuera de todas las ofertas (auditoría 2, c)', () => {
        expect(datosDeTextoLibre('Buenas, tengo 51 años', '2026-12-03')).toMatchObject({ edad: 51 });
        expect(datosDeTextoLibre('Buenas, tengo 51 años', '2026-12-03').anio).toBeUndefined();
        expect((ofertasMod as any).anioPorEdad(MONSTER, 51)).toBe(1975);
        expect((ofertasMod as any).anioPorEdad(MONSTER, 3)).toBe(2023);
        expect((ofertasMod as any).anioPorEdad(MONSTER, 4)).toBeNull();     // 2022 tiene convocatoria: se pregunta el año
        expect(datosDeTextoLibre('mi hijo tiene 3 años', '2026-12-03').edad).toBe(3);
        expect(datosDeTextoLibre('llevo 4 años jugando', '2026-12-03').edad).toBeUndefined();
    });
    it('la sede por su palabra propia', () => {
        expect(datosDeTextoLibre('Mejor en la sede Norte', '2026-12-03', SEDES).sede).toBe('Sede Norte');
        expect(datosDeTextoLibre('suba', '2026-12-03', SEDES).sede).toBe('Sede Suba');
    });
    it('«mi hija» / «mi hijo» dicen el género', () => {
        expect(detectarGenero('para mi hija')).toBe('femenino');
        expect(detectarGenero('mi hijo tiene 8 años')).toBe('masculino');
        expect(detectarGenero('mi hijo de 8')).toBeNull();     // (auditoría 2) solo «para mi hijo», «mi hijo tiene/nació/es de/quiere jugar»
    });
    it('R19 · dos hijos', () => {
        expect(variosDeportistas('tengo dos hijos, un niño de 2012 y una niña de 2016', '2026-12-03')).toBe(true);
        expect(variosDeportistas('mi hija nació en 2015', '2026-12-03')).toBe(false);
        expect(variosDeportistas('Perdón, es 2014, no 2016', '2026-12-03')).toBe(false);
    });
});

describe('R7 · edades 4–50 y rangos de cada oferta (puro)', () => {
    it.each([[1970], [1975], [2023], [2024]])('nacido en %i: ninguna oferta, nunca «todas las de su género»', (anio) => {
        expect(anioConOferta(MONSTER.ofertas, anio, MONSTER.hoy)).toBe(false);
        expect(elegirOfertas(MONSTER, { anio, genero: 'masculino', trayectoria: true }, MONSTER.hoy).ofertas).toEqual([]);
        const p = siguientePreguntaOferta(MONSTER, { ...DATOS_OFERTA_VACIOS, genero: 'masculino', anio });
        expect(p).toMatchObject({ paso: 'lista', ofertas: [], fueraDeRango: true });
    });
    it('sin `hoy`, un año que ningún rango cubre tampoco recibe todas', () => {
        expect(elegirOfertas(MONSTER, { anio: 1960, genero: null, trayectoria: null }).ofertas).toEqual([]);
    });
    it('«nació en el 2024» escrito en la pregunta del año se entiende (no repregunta)', () => {
        const p = siguientePreguntaOferta(MONSTER, { ...DATOS_OFERTA_VACIOS, genero: 'masculino' });
        expect(aplicarRespuestaOferta(p, { ...DATOS_OFERTA_VACIOS, genero: 'masculino' }, { texto: 'Nació en el 2024' }, MONSTER.hoy)?.anio).toBe(2024);
    });
    it('mensaje: el de la escuela si lo escribió; si no, uno genérico SIN cifras (M4: nadie escribió «4 a 50»)', () => {
        expect(mensajeSinOfertaPorEdad(MONSTER_CON_MENSAJE, 1970)).toBe(SIN_OFERTAS_PROPIO);
        expect(mensajeSinOfertaPorEdad(MONSTER, 1970)).toContain('no tenemos una convocatoria para nacidos en 1970');
        expect(mensajeSinOfertaPorEdad(MONSTER, 1970)).not.toMatch(/\d+ a \d+ años/);
        // Con el límite que la escuela configuró, ese límite.
        expect(mensajeSinOfertaPorEdad({ ...MONSTER, edadesOfertas: { min: 6, max: 40 } }, 1970)).toContain('de 6 a 40 años');
    });
});

describe('puerta · convocatoria guiada fluida', () => {
    it('R7 · «Nació en el 2024» → mensaje de edades y aviso a la escuela, sin lista', async () => {
        const f = falso(MONSTER_CON_MENSAJE);
        await iniciarConvocatoria(f.ctx, { genero: 'masculino' });
        expect(await f.turno('Nació en el 2024')).toBe(true);
        expect(f.ultimo().texto).toContain(SIN_OFERTAS_PROPIO);
        expect(f.salidas.some((s) => s.step === PASO_PUERTA_OFERTA_LISTA)).toBe(false);
        expect(f.avisos[0].detalle).toContain('Ninguna convocatoria le aplica');
    });
    it('R7 · «2008 o antes» sin año escrito → pide el año exacto; 1970 → mensaje de edades', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'masculino' });
        const boton = f.ultimo();
        expect(boton.titulos).toContain('2008 o antes');
        await f.turno('2008 o antes', 'of_a_x_2008');
        expect(f.ultimo().texto).toContain('exactamente');
        await f.turno('1970');
        expect(f.ultimo().texto).toContain('no tenemos una convocatoria para nacidos en 1970');
        expect(f.salidas.some((s) => s.step === PASO_PUERTA_OFERTA_LISTA)).toBe(false);
    });
    it('R7 · «2008 o antes» con el año ya escrito antes (1998) → lo usa y sigue', async () => {
        const f = falso(MONSTER, ['Hola, nací en 1998']);
        await iniciarConvocatoria(f.ctx, { genero: 'masculino' });
        await f.turno('2008 o antes', 'of_a_x_2008');
        expect(f.estado().datos.oferta?.anio).toBe(1998);
        expect(f.ultimo().texto).toContain('¿Ha entrenado en algún club');
    });
    it('R8 · el formulario pegado en la pregunta del género: toma género y clubes; el año se PREGUNTA (auditoría 2, b)', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, {});
        expect(await f.turno('2005 / Force, sopo, cundinamarca. / Armador / Masculino  / 1,82')).toBe(true);
        expect(f.ultimo().texto).toContain('¿En qué año nació');
        expect(f.estado().datos.oferta).toMatchObject({ genero: 'masculino', trayectoria: true, anio: null });
        await f.turno('2005');
        const t = f.salidas.map((s) => s.texto).join('\n');
        expect(t).not.toContain('¿Ha entrenado en algún club');
        expect(t).toContain('equipos mayores');
    });
    it('(f) «¿para 2015 cuándo es?» a mitad del flujo NO se lee como año de nacimiento (lo contesta el modelo)', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        expect(await f.turno('¿para 2015 cuándo es?')).toBe(false);
        expect(await f.texto('Ok, mejor volvamos a la convocatoria, ¿para 2015 cuándo es?')).toBe(false);
        expect(f.estado().datos.oferta?.anio ?? null).toBeNull();
    });
    it('R14 · «¿Mi hijo de 4 años puede?» → se pide el año exacto (4 años cae dentro de un rango)', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, {});
        expect(await f.texto('¿Mi hijo de 4 años puede?')).toBe(true);
        const t = f.ultimo().texto;
        expect(t).toContain('necesito su *año de nacimiento* exacto');
        expect(f.salidas.some((s) => s.step === PASO_PUERTA_OFERTA_LISTA)).toBe(false);
        expect(f.estado().datos.oferta?.anio ?? null).toBeNull();
    });
    it('R14 · «¿mi hijo de 3 años puede?» → mensaje de edades, sin ofertas', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, {});
        expect(await f.texto('¿mi hijo de 3 años puede?')).toBe(true);
        expect(f.ultimo().texto).toContain('no tenemos una convocatoria para nacidos en 2023');
        expect(f.salidas.some((s) => s.step === PASO_PUERTA_OFERTA_LISTA)).toBe(false);
    });
    async function listaSuba2016(f: ReturnType<typeof falso>) {
        await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2016 });
        if (f.ultimo().texto.includes('¿Qué sede')) await f.turno('Sede Suba');
        expect(f.estado().datos.ultimoPaso).toBe('accion');
    }
    it('R17 · «Perdón, es 2014, no 2016» después de la lista → «¿Corrijo a nacida en 2014?» y con el Sí, la de 2014', async () => {
        const f = falso();
        await listaSuba2016(f);
        const n = f.salidas.length;
        expect(await f.texto('Perdón, es 2014, no 2016')).toBe(true);
        expect(f.ultimo().texto).toBe('¿Corrijo a nacida en 2014?');
        expect(f.ultimo().titulos).toEqual(['Sí', 'No']);
        expect(f.estado().datos.oferta?.anio).toBe(2016);     // nada cambia sin el Sí
        await f.turno('Sí', 'of_c_si');
        const t = f.salidas.slice(n).map((s) => s.texto).join('\n');
        expect(t).toContain('¡Listo, lo corrijo!');
        expect(t).toContain('Nacidos en 2013 y 2014');
        expect(t).not.toContain('Nacidos en 2015 y 2016');
        expect(f.estado().datos.oferta?.anio).toBe(2014);
    });
    it('R17 · «Mejor en la sede Norte» sin convocatoria allí para su año → se le dice, y la de Suba sigue', async () => {
        const f = falso();
        await listaSuba2016(f);
        expect(await f.texto('Mejor en la sede Norte')).toBe(true);
        expect(f.ultimo().texto).toContain('En la *Sede Norte* no hay convocatoria para nacidos en 2016');
        expect(f.estado().datos.mostradas).toEqual(['suba']);
    });
    it('R14 · «¿y en la sede Norte a qué hora?» con convocatoria allí → la de Norte con su hora', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'masculino', anio: 2005, trayectoria: false });
        const n = f.salidas.length;
        await f.texto('¿Y en la sede Norte a qué hora sería?');
        expect(f.salidas.slice(0, n).concat(f.salidas.slice(n)).map((s) => s.texto).join('\n')).toContain('7:00 a 9:00 a. m.');
    });
    it('R19 · «¿y la niña de 2016 a qué hora?» tras la lista: el año suelto no cambia nada (lo contesta el modelo)', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'masculino', anio: 2012 });
        const n = f.salidas.length;
        expect(await f.texto('¿Y para la niña de 2016 a qué hora es?')).toBe(false);
        expect(f.salidas.slice(n)).toHaveLength(0);
        expect(f.estado().datos.oferta?.anio).toBe(2012);
    });
    it('R19 · con dos hijos, tras la lista se le ofrece el otro', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'masculino', anio: 2012 }, { datos: { variosDeportistas: true } });
        expect(f.ultimo().texto).toContain('tu otro deportista');
    });
    it('R1b · «quiero hablar con una persona» escrito = el botón [Hablar con alguien]', async () => {
        const f = falso();
        await listaSuba2016(f);
        await pasarConvocatoriaALaPersona(f.ctx, f.estado(), 'Quiero hablar con una persona por favor');
        expect(f.ultimo().texto).toBe('Listo, la escuela te escribe por aquí 🙌');
        expect(f.avisos.at(-1)?.detalle).toContain('Pidió hablar con alguien');
    });
    it('R11 · el cierre de la inscripción no dice «la escuela te indica cómo pagar» si la oferta ya lo dijo; nunca «aprobado»', async () => {
        const f = falso();
        await listaSuba2016(f);
        await f.turno('Quiero inscribirme', 'of_inscribirme');
        await f.turno('Laura Prueba Gómez');
        await f.turno('Sí', 'of_n_si');
        const fin = f.ultimo().texto;
        expect(fin).not.toContain('La escuela te indica cómo pagar');
        expect(fin).toContain('usa los datos de *Cómo pagar*');
        expect(fin.match(/te confirma el cupo/g)).toHaveLength(1);
        expect(fin).not.toMatch(/aprobad|confirmad/i);
    });
    it('«Listo, quiero inscribirla en Suba» después de mirar Norte inscribe en Suba', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2005, trayectoria: false });
        expect(f.estado().datos.mostradas).toEqual(['norte']);
        await f.turno('Listo, quiero inscribirla en la sede Norte');
        expect(f.ultimo().texto).toContain('*nombre completo*');
    });
});

describe('bot · convocatoria en curso y frío (puro)', () => {
    const sal = (payload: any, extra: any = {}) => ({ direction: 'outbound', ai_generated: true, payload, created_at: '2026-12-03T10:00:00Z', ...extra });
    it('el estado de la convocatoria aunque después haya respuestas del modelo o de la venta', () => {
        const r = convocatoriaEnCursoDe([
            sal({ step: 'prospecto_ia' }), sal({ step: 'venta_servicio_pago', flujo: 'venta' }),
            sal({ step: PASO_PUERTA_OFERTA, flujo: FLUJO_PUERTA, paso_puerta: 'oferta', datos_puerta: { ultimoPaso: 'accion' } }),
        ] as any);
        expect(r?.estado?.datos.ultimoPaso).toBe('accion');
    });
    it('solo la lista (sin estado) también cuenta; otro flujo más nuevo o una persona de la escuela, no', () => {
        expect(convocatoriaEnCursoDe([sal({ step: PASO_PUERTA_OFERTA_LISTA })] as any)).toEqual({ estado: null });
        expect(convocatoriaEnCursoDe([sal({ step: 'embudo_x', flujo: 'embudo' }), sal({ step: PASO_PUERTA_OFERTA_LISTA })] as any)).toBeNull();
        expect(convocatoriaEnCursoDe([sal({}, { ai_generated: false }), sal({ step: PASO_PUERTA_OFERTA_LISTA })] as any)).toBeNull();
        expect(convocatoriaEnCursoDe([sal({ step: 'prospecto_ia' })] as any)).toBeNull();
    });
    it('R18 · el modelo recibe lo que la puerta ya sabe y la oferta que vio', () => {
        const c = contextoDeConvocatoria({ paso: 'oferta', datos: { oferta: { ...DATOS_OFERTA_VACIOS, genero: 'femenino', anio: 2015, sede: 'Sede Suba', trayectoria: false }, mostradas: ['suba'] } }, MONSTER);
        expect(c).toContain('género: femenino');
        expect(c).toContain('año de nacimiento: 2015');
        expect(c).toContain('sede: Sede Suba');
        expect(c).toContain('Convocatorias Sede Suba');
    });
    it('R1c · pregunta concreta en frío sí; «información» o un saludo no', () => {
        for (const t of ['Hola cuanto vale', 'Buenas tardes, ¿tienen natación?', 'Hola, ¿tienen clases de voleibol para adultos los lunes en la noche?', 'Pero es en dónde por usme'])
            expect(preguntaConcreta(t)).toBe(true);
        for (const t of ['Hola', 'Hola, información de voleibol por favor', 'Ok gracias']) expect(preguntaConcreta(t)).toBe(false);
    });
    it('R10 · dónde/horarios/inscripción + mensualidad es de interesado; «cuánto debo» o «ya soy del club», no', () => {
        const e10 = 'Me gustaría conocer dónde entrenan, cuáles son los horarios y días de entrenamiento, cuánto cuesta la inscripción y la mensualidad';
        expect(preguntaMasQuePrecio(e10)).toBe(true);
        expect(diceSerDelClub(e10)).toBe(false);
        expect(diceSerDelClub('mi hija ya entrena con ustedes, cuánto es la mensualidad')).toBe(true);
    });
    it('R12 · «ya pagué / hice el pago» es aviso (se pide la foto); un reclamo de deuda no', () => {
        expect(esAvisoDePagoSinReclamo('Listo ya pagué, ahorita le mando el comprobante')).toBe(true);
        expect(esAvisoDePagoSinReclamo('Buenas, ya hice el pago de la convocatoria de mi hija por nequi')).toBe(true);
        expect(esAvisoDePagoSinReclamo('ya pagué y me sigue llegando el cobro')).toBe(false);
        expect(esAvisoDePagoSinReclamo('ya envié el comprobante el mes pasado')).toBe(false);
    });
    it('R13 · el proveedor que llega por un anuncio se reconoce como externo; insultos', () => {
        expect(seIdentificaComoExterno('¡Hola! 👋 ¿Cómo estás? Mi nombre es Pedro Arias y te contacto de NestSport, una plataforma tecnológica diseñada para ayudar a los clubes deportivos a organizar su gestión.')).toBe(true);
        expect(seIdentificaComoExterno('Hola, quiero inscribir a mi hija en la convocatoria')).toBe(false);
        expect(esInsulto('Ustedes son unos ladrones hp, eso es una estafa')).toBe(true);
        expect(esInsulto('¿Cuánto cuesta la convocatoria?')).toBe(false);
    });
    it('«¿cuánto cuesta?» al arrancar: los valores de la base; «Cómo pagar» tal cual', () => {
        const v = resumenDeValores(MONSTER, DIC_3)!;
        expect(v).toContain('Sede Suba: $145.000');
        expect(v).toContain('$200.000');
        expect(bloqueComoPagar(MONSTER.ofertas.find((o) => o.id === 'suba'))).toContain('Pago completo (no se reciben abonos)');
        expect(ofertaTraeComoPagar(MONSTER.ofertas.find((o) => o.id === 'norte'))).toBe(false);
    });
});

describe('modelo · salida en español y sin huecos', () => {
    it('«¡Qué emoción, !» → sin la coma huérfana', () => {
        expect(limpiarRespuesta('¡Qué emoción, ! Para inscribirla necesito su nombre.')).toBe('¡Qué emoción! Para inscribirla necesito su nombre.');
        expect(limpiarRespuesta('Claro, ¿quieres que te cuente?')).toBe('Claro, ¿quieres que te cuente?');
    });
    it('una respuesta en inglés no sale', () => {
        expect(pareceIngles('Hi! The tryouts are on Saturday and you can pay with Nequi.')).toBe(true);
        expect(limpiarRespuesta('Hi! The tryouts are on Saturday and you can pay with Nequi.')).toBeNull();
        expect(pareceIngles('¡Hola! Las convocatorias son el sábado y el valor es $145.000.')).toBe(false);
    });
});

describe('R16 · la venta del vacacional cede a la convocatoria mostrada después', () => {
    const item: any = { id: 'vac', name: 'Vacacional de voleibol — Sede Suba', item_type: 'vacacional', description: null };
    const t = (min: number) => new Date(Date.parse('2026-12-03T15:00:00Z') + min * 60_000).toISOString();
    const msgs: any[] = [
        { direction: 'outbound', ai_generated: true, text_body: 'Vacacional…', payload: { step: 'venta_servicio_pago', venta_servicio_id: 'vac' }, created_at: t(0) },
        { direction: 'outbound', ai_generated: true, text_body: 'Lista', payload: { step: PASO_PUERTA_OFERTA_LISTA }, created_at: t(5) },
    ];
    it('para el turno del bot: cerrada; para la cola de comprobantes: igual que antes', () => {
        const ahora = Date.parse('2026-12-03T15:10:00Z');
        expect(ventaActiva(msgs, [item], { ahora, cerrarConConvocatoria: true })).toBeNull();
        expect(ventaActiva(msgs, [item], { ahora })?.item.id).toBe('vac');
    });
});

describe('ronda 2 (re-simulación de las 100 conversaciones)', () => {
    it('«2008 o antes» que quedó como texto no cuenta como su año: sigue pidiendo el exacto', async () => {
        const f = falso(MONSTER, ['Hola, quiero información de las convocatorias', '2008 o antes']);
        await iniciarConvocatoria(f.ctx, { genero: 'masculino' });
        await f.turno('2008 o antes', 'of_a_x_2008');
        expect(f.ultimo().texto).toContain('exactamente');
    });
    it('«Tengo 55 años»: el mensaje de edades de una vez, sin preguntar el género', async () => {
        const f = falso(MONSTER_CON_MENSAJE);
        await iniciarConvocatoria(f.ctx, { anio: 1971 });
        expect(f.salidas).toHaveLength(1);
        expect(f.ultimo().texto).toContain(SIN_OFERTAS_PROPIO);
        expect(f.ultimo().texto).not.toContain('femenino');
    });
    it('nombre y fecha a mitad del flujo («Laura Gómez, 12/03/2015» en la pregunta de la sede): se anota SIN confirmar, sin «Elige una opción»', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'masculino', anio: 2005 });
        expect(f.ultimo().texto).toContain('¿Ha entrenado');
        await f.turno('Andrés Prueba, 05/04/2005');
        expect(f.ultimo().texto).toContain('Anoté a *Andrés Prueba*');
        expect(f.ultimo().texto).not.toContain('Elige una opción');
        expect(f.estado().datos.oferta?.nombre).toBe('Andrés Prueba');
        expect(f.estado().datos.nombreConfirmado).toBe(false);
    });
    it('tras el cierre de la inscripción, el texto ya no es la respuesta al nombre («A nequi» no se inscribe)', () => {
        const sal = (payload: any) => ({ direction: 'outbound', ai_generated: true, payload, created_at: '2026-12-03T10:00:00Z' });
        const r = convocatoriaEnCursoDe([
            sal({ step: 'desconocido_tema_escolar', intencion: 'puerta_info', pendiente_escuela: 'inscripción: X' }),
            sal({ step: PASO_PUERTA_OFERTA, flujo: FLUJO_PUERTA, paso_puerta: 'oferta', datos_puerta: { ultimoPaso: 'nombre', mostradas: ['suba'] } }),
        ] as any);
        expect(r?.estado).toBeNull();
        expect(r?.datos?.mostradas).toEqual(['suba']);
    });
    it('«¿en enero también hay convocatorias?» al arrancar: sí, de la base', () => {
        expect(mesesConJornadas('Hola, en enero también hay convocatorias? cuándo?', MONSTER)).toBe('En enero no hay jornadas por ahora.');   // el ejemplo no tiene enero
        expect(mesesConJornadas('¿hay convocatorias en diciembre?', MONSTER)).toContain('¡Sí! Hay jornadas de convocatoria en diciembre');
        // (Auditoría 2) Sin «convocatoria / jornada / evaluación / prueba» no se contesta por mes.
        expect(mesesConJornadas('¿y en diciembre?', MONSTER)).toBe('');
        expect(mesesConJornadas('¿hay en febrero?', MONSTER)).toBe('');
    });
    it('espacio huérfano antes del signo', () => {
        expect(limpiarRespuesta('Eso te lo confirma la escuela por aquí . Gracias')).toBe('Eso te lo confirma la escuela por aquí. Gracias');
    });
});

// ─── Auditoría independiente del diff (2026-11-30): un test por hallazgo, con el escenario exacto ─────────────
describe('auditoría 2026-11-30 · C1 · números que no son año de nacimiento', () => {
    it('años de experiencia / jugados no son edad', () => {
        expect(datosDeTextoLibre('Tengo 5 años de experiencia, juego de armador', '2026-12-03').anio).toBeUndefined();
        expect(datosDeTextoLibre('tengo 5 años de experiencia como armador', '2026-12-03').anio).toBeUndefined();
        expect(datosDeTextoLibre('Jugué 3 años en el club Force', '2026-12-03').anio).toBeUndefined();
        expect(datosDeTextoLibre('Mi hija juega hace 2 años, tiene 12 años', '2026-12-03')).toMatchObject({ edad: 12 });
        expect(datosDeTextoLibre('Mi hija juega hace 2 años, tiene 12 años', '2026-12-03').anio).toBeUndefined();
    });
    it('años de trayectoria no son año de nacimiento; entre varios anclados, el ÚLTIMO no negado', () => {
        expect(datosDeTextoLibre('Juego desde 2018 en el club Force, ¿puedo ir a mayores?', '2026-12-03').anio).toBeUndefined();
        expect(datosDeTextoLibre('Ella jugó el torneo distrital 2025, ¿le sirve?', '2026-12-03').anio).toBeUndefined();
        expect(datosDeTextoLibre('mi hija es del 2015, perdón es 2016', '2026-12-03').anio).toBeUndefined();   // sin «nació»
        expect(datosDeTextoLibre('mi hija es del 2015, perdón es 2016', '2026-12-03', [], { respuestaAlAnio: true }).anio).toBe(2016);
        expect(datosDeTextoLibre('nació en 2015, perdón, nació en 2016', '2026-12-03').anio).toBe(2016);
        expect(datosDeTextoLibre('Nací en 1998 y juego desde 2012', '2026-12-03').anio).toBe(1998);
        expect(datosDeTextoLibre('juegos nacionales 2019', '2026-12-03').anio).toBeUndefined();
    });
    it('la respuesta directa a «¿en qué año nació?» sigue tomando el año suelto', () => {
        const p = siguientePreguntaOferta(MONSTER, { ...DATOS_OFERTA_VACIOS, genero: 'femenino' });
        expect(aplicarRespuestaOferta(p, { ...DATOS_OFERTA_VACIOS, genero: 'femenino' }, { texto: '2015' }, MONSTER.hoy)?.anio).toBe(2015);
        // (Auditoría 2, c) «12 años» ya no se vuelve 2014: se pregunta el año exacto (quien llama).
        expect(aplicarRespuestaOferta(p, { ...DATOS_OFERTA_VACIOS, genero: 'femenino' }, { texto: '12 años' }, MONSTER.hoy)).toBeNull();
    });
    it('«tengo 5 años de experiencia como armador» al arrancar: pregunta el año, no muestra Suba infantil', async () => {
        const txt = 'Hola, info de la convocatoria de mayores, tengo 5 años de experiencia como armador, soy hombre';
        const leido = datosDeTextoLibre(txt, MONSTER.hoy, SEDES);
        const f = falso();
        await iniciarConvocatoria(f.ctx, Object.fromEntries(Object.entries(leido).filter(([, v]) => v != null)) as any);
        const t = f.salidas.map((s) => s.texto).join('\n');
        expect(t).toContain('¿En qué año nació');
        expect(t).not.toContain('Suba');
    });
    it('tras la lista de mayores, «Juego desde 2018 en el club Force, ¿puedo ir a mayores?» NO es una corrección', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'masculino' });
        await f.turno('1998');
        await f.turno('Sí', 'of_t_si');
        await f.turno('Club Force, armador');
        expect(f.estado().datos.ultimoPaso).toBe('accion');
        const n = f.salidas.length;
        expect(await f.texto('Juego desde 2018 en el club Force, ¿puedo ir a mayores?')).toBe(false);
        expect(f.salidas.slice(n)).toHaveLength(0);
        expect(f.estado().datos.oferta?.anio).toBe(1998);
    });
    it('tras la lista, «Ella jugó el torneo distrital 2025, ¿le sirve?» NO es una corrección', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('2014');
        const n = f.salidas.length;
        expect(await f.texto('Ella jugó el torneo distrital 2025, ¿le sirve?')).toBe(false);
        expect(f.salidas.slice(n)).toHaveLength(0);
    });
});

describe('auditoría 2026-11-30 · C2 · pago o aplazamiento en el paso del nombre', () => {
    async function enNombre() {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('2014');
        await f.turno('Quiero inscribirme', 'of_inscribirme');
        expect(f.estado().datos.ultimoPaso).toBe('nombre');
        return f;
    }
    it.each(['Listo ya pagué', 'Mañana te confirmo', 'Pago por Nequi', 'Ok gracias', 'Dale, ya transferí', 'Sí señora'])('«%s» no es un nombre: se vuelve a pedir', async (t) => {
        const f = await enNombre();
        const n = f.salidas.length;
        expect(await f.turno(t)).toBe(true);
        const sale = f.salidas.slice(n).map((s) => s.texto).join('\n');
        expect(sale).toContain('*nombre y apellido* del deportista');
        expect(sale).not.toMatch(/¡Listo! ✅|inscripción de|se llama/);
    });
    it('un nombre real se confirma con [Sí] [No, corregir] y solo con el Sí se inscribe', async () => {
        const f = await enNombre();
        await f.turno('Sofía Gómez');
        expect(f.ultimo().texto).toBe('¿El deportista se llama *Sofía Gómez*?');
        await f.turno('Sí', 'of_n_si');
        expect(f.ultimo().texto).toContain('inscripción de *Sofía Gómez*');
    });
    it('el paso del nombre solo revive si es la ÚLTIMA pregunta del bot', () => {
        const sal = (payload: any) => ({ direction: 'outbound', ai_generated: true, payload, created_at: '2026-12-03T10:00:00Z' });
        const nombre = sal({ step: PASO_PUERTA_OFERTA, flujo: FLUJO_PUERTA, paso_puerta: 'oferta', datos_puerta: { ultimoPaso: 'nombre', mostradas: ['suba'] } });
        expect(convocatoriaEnCursoDe([nombre] as any)?.estado?.datos.ultimoPaso).toBe('nombre');
        const despues = convocatoriaEnCursoDe([sal({ step: 'prospecto_ia' }), nombre] as any);
        expect(despues?.estado).toBeNull();
        expect(despues?.datos?.mostradas).toEqual(['suba']);
        // La pregunta de la acción sí sigue viva aunque el bot haya contestado otra cosa (R18).
        const accion = sal({ step: PASO_PUERTA_OFERTA, flujo: FLUJO_PUERTA, paso_puerta: 'oferta', datos_puerta: { ultimoPaso: 'accion' } });
        expect(convocatoriaEnCursoDe([sal({ step: 'prospecto_ia' }), accion] as any)?.estado?.datos.ultimoPaso).toBe('accion');
    });
});

describe('auditoría 2026-11-30 · C3 · el modelo nunca da un pago por aprobado', () => {
    it.each([
        '¡Listo! Tu pago quedó aprobado 🙌',
        'Ya confirmamos tu transferencia, nos vemos el sábado.',
        'Tu comprobante fue validado y el abono quedó acreditado.',
        'El pago ya fue aplicado a la convocatoria.',
        'Tienes saldo a favor de $10.000.',
        'Perfecto, ya está pago. ¡Te esperamos!',
        'Con eso quedó pagado.',
    ])('«%s» no sale', (t) => {
        expect(afirmaPagoAprobado(t)).toBe(true);
        expect(limpiarRespuesta(t)).toBeNull();
    });
    it.each([
        'Valor: $130.500 con el 10 % de descuento aplicado si pagas hasta el martes.',
        'La escuela te confirma el cupo por aquí 🙌',
        'Recibido 🙌 La escuela revisa tu comprobante y te confirma por aquí.',
        'Para pagar, usa Nequi al 319 450 5150 y envía la foto del comprobante.',
    ])('«%s» no es un estado de pago (afirmaPagoAprobado = false)', (t) => {
        expect(afirmaPagoAprobado(t)).toBe(false);
    });
    // (Ronda 4, decisión del dueño: lista blanca por TEMA) Del modelo hacia un interesado solo sale lo que NO toca el
    // dinero; valor, medios y «Recibido, la escuela lo revisa» los pone el código.
    it('sin dinero sale; con valor, medio de pago o comprobante, no (lo pone el código)', () => {
        expect(limpiarRespuesta('La escuela te confirma el cupo por aquí 🙌')).not.toBeNull();
        for (const t of ['Valor: $130.500 con el 10 % de descuento aplicado si pagas hasta el martes.',
            'Recibido 🙌 La escuela revisa tu comprobante y te confirma por aquí.',
            'Para pagar, usa Nequi al 319 450 5150 y envía la foto del comprobante.']) expect(limpiarRespuesta(t)).toBeNull();
    });
});

describe('auditoría 2026-11-30 · A1/A2/M3 · reglas de frío, externos e insultos', () => {
    it('A1 · vocativo de staff o alguien que ya entrena: no es un interesado nuevo', () => {
        const equipo = new Map([['mile', 'Milena'], ['milena', 'Milena']]);
        expect(esDeAlguienDeLaCasa('Profe no tienen respuesta aún si se arranca este fin de semana', equipo)).toBe(true);
        expect(esDeAlguienDeLaCasa('mile voy tenemos entreno?', equipo)).toBe(true);
        expect(esDeAlguienDeLaCasa('mi hijo entrena los sábados, ¿hay clase de hoy?')).toBe(true);
        expect(esDeAlguienDeLaCasa('Buenas tardes, ¿tienen natación?', equipo)).toBe(false);
        expect(esDeAlguienDeLaCasa('Hola cuanto vale', equipo)).toBe(false);
    });
    it.each([
        'Les escribo desde Chía, ¿qué servicios tienen para adultos?',
        'Te escribo desde la app, no me deja entrar',
        'Hola les escribo desde Suba, quisiera saber de la marca de los uniformes',
        'Les escribo de Bogotá, ¿tienen clases para empresa?',
    ])('A2 · «%s» es un prospecto, no un externo', (t) => {
        expect(seIdentificaComoExterno(t)).toBe(false);
    });
    it('A2 · el proveedor sigue siendo externo', () => {
        expect(seIdentificaComoExterno('Hola, te escribo de Deportec, somos una empresa de uniformes deportivos y queremos ofrecerles un convenio')).toBe(true);
        expect(seIdentificaComoExterno('Buenas, les contacto de SportApp, nuestra plataforma ayuda a gestionar pagos')).toBe(true);
    });
    it('M3 · «¿eso es una estafa?» o «qué mierda de lluvia» no son insultos; dirigidos sí', () => {
        expect(esInsulto('eso es una estafa?')).toBe(false);
        expect(esInsulto('qué mierda de lluvia, ¿se cancela el entreno?')).toBe(false);
        expect(esInsulto('Ustedes son unos ladrones')).toBe(true);
        expect(esInsulto('son una estafa')).toBe(true);
        expect(esInsulto('que estafa son')).toBe(true);
        expect(esInsulto('malparidos')).toBe(true);
    });
});

describe('auditoría 2026-11-30 · A3 · inscribirse en una sede sin oferta para su año', () => {
    it('«Listo, quiero inscribirla en Suba» con la lista de Norte (mujer 2000): se le dice y NO pide el nombre', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('2000');
        await f.turno('No', 'of_t_no');
        expect(f.estado().datos.mostradas).toEqual(['norte']);
        const n = f.salidas.length;
        await f.turno('Listo, quiero inscribirla en Suba');
        const t = f.salidas.slice(n).map((s) => s.texto).join('\n');
        expect(t).toContain('En la *Sede Suba* no hay convocatoria para nacidas en 2000');
        expect(t).toContain('*Convocatorias Sede Norte*');
        expect(t).not.toContain('*nombre completo*');
        expect(f.estado().datos.ultimoPaso).toBe('accion');
    });
});

describe('auditoría 2026-11-30 · M1 · meses', () => {
    const CON_ENERO = armarEstado('s1', { ...FILAS, sesiones: [...FILAS.sesiones,
        { id: 'e1', oferta_id: 'suba', fecha: '2027-01-09', hora_inicio: '07:00:00', hora_fin: null, lugar: 'Parque Pinar de Suba', genero: 'mixto', publico: 'Nacidos en 2017 a 2022', notas: 'Obsequio del club 🎁' }] }, DIC_3);
    it('un mes de nacimiento o de pago no dispara «no hay jornadas»', () => {
        expect(mesesConJornadas('mi hija nació en marzo de 2015', MONSTER)).toBe('');
        expect(mesesConJornadas('¿enero también se paga?', MONSTER)).toBe('');
        expect(mesesConJornadas('¿enero también se paga?', CON_ENERO)).toBe('');
    });
    it('si el mes tiene sesiones (enero), nunca «no hay»', () => {
        expect(mesesConJornadas('¿hay convocatorias en enero?', CON_ENERO)).toContain('¡Sí! Hay jornadas de convocatoria en enero');
        expect(mesesConJornadas('¿hay convocatorias en enero?', CON_ENERO)).not.toContain('no hay');
    });
    it('un mes que las ofertas nombran en su texto tampoco es «no hay»', () => {
        const TEXTO_ENERO = armarEstado('s1', { ...FILAS, ofertas: FILAS.ofertas.map((o: any) => o.id === 'suba'
            ? { ...o, descripcion: `${o.descripcion} Los entrenos de enero van de obsequio.` } : o) }, DIC_3);
        expect(mesesConJornadas('¿hay entrenos en enero?', TEXTO_ENERO)).not.toContain('no hay');
    });
});

describe('auditoría 2026-11-30 · M2 · «No, mi hija es de 2015» es una corrección', () => {
    it('corrige el año del MISMO deportista (no «tu otro deportista»)', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('2016');
        const n = f.salidas.length;
        expect(await f.texto('No, mi hija es de 2015')).toBe(true);
        expect(f.ultimo().texto).toBe('¿Corrijo a nacida en 2015?');
        await f.turno('Sí', 'of_c_si');
        const t = f.salidas.slice(n).map((s) => s.texto).join('\n');
        expect(t).toContain('¡Listo, lo corrijo!');
        expect(t).not.toContain('otro deportista');
        expect(f.estado().datos.variosDeportistas).toBeFalsy();
        expect(f.estado().datos.oferta?.anio).toBe(2015);
    });
    it('«mi otro hijo es del 2012» sí es otro deportista', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('2016');
        await f.texto('Y mi otro hijo es del 2012, ¿a qué hora?');
        expect(f.ultimo().texto).toBe('¿Te muestro también la convocatoria para nacidos en 2012?');
        await f.turno('Sí', 'of_c_si');
        expect(f.salidas.map((s) => s.texto).join('\n')).toContain('Vamos con tu otro deportista (nacido en 2012)');
    });
});

describe('auditoría 2026-11-30 · M4 · límite de edad por escuela', () => {
    const SIN_RANGOS = armarEstado('s2', { ...FILAS, ofertas: [{ id: 'g', tipo: 'convocatoria', titulo: 'Convocatoria general', estado: 'activa', prioridad: 1 }], sesiones: [] }, DIC_3);
    it('sin rangos ni límite configurado: no hay un 4–50 fijo', () => {
        expect(anioConOferta(SIN_RANGOS.ofertas, 1960, SIN_RANGOS.hoy)).toBe(true);
        expect(elegirOfertas(SIN_RANGOS, { anio: 2024, genero: null, trayectoria: null }, SIN_RANGOS.hoy).ofertas).toHaveLength(1);
    });
    it('con el límite que la escuela configuró, sí filtra', () => {
        const conLimite = { ...SIN_RANGOS, edadesOfertas: { min: 4, max: 50 } };
        expect(anioConOferta(conLimite.ofertas, 1960, conLimite.hoy, conLimite.edadesOfertas)).toBe(false);
        expect(elegirOfertas(conLimite, { anio: 2024, genero: null, trayectoria: null }, conLimite.hoy).ofertas).toEqual([]);
    });
    it('Monster (rangos 1976–2022 en sus ofertas): el resultado no cambia', () => {
        for (const [anio, ok] of [[1975, false], [1976, true], [2022, true], [2023, false]] as const) {
            expect(anioConOferta(MONSTER.ofertas, anio, MONSTER.hoy)).toBe(ok);
        }
    });
});

describe('auditoría 2026-11-30 · M5 · «2008 o antes» escrito a mano', () => {
    it('sin tocar el botón también pide el año exacto (no queda 2008)', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'masculino' });
        await f.turno('2008 o antes');
        expect(f.ultimo().texto).toContain('exactamente');
        expect(f.estado().datos.oferta?.anio ?? null).toBeNull();
    });
});

describe('auditoría 2026-11-30 · B1/B2/B3', () => {
    it('B1 · «mi hija me recomendó» no dice el género del deportista', () => {
        expect(detectarGenero('mi hija me recomendó, quiero info para mayores')).toBeNull();
        expect(detectarGenero('para mi hija')).toBe('femenino');
        expect(detectarGenero('mi hija tiene 9 años')).toBe('femenino');
    });
    it('B2 · dos años que no son de nacimiento no son dos deportistas', () => {
        expect(variosDeportistas('nació en 2014 y juega desde 2018', '2026-12-03')).toBe(false);
        expect(variosDeportistas('es del 2015, perdón es 2016', '2026-12-03')).toBe(false);
        expect(variosDeportistas('tengo dos hijos, un niño de 2012 y una niña de 2016', '2026-12-03')).toBe(true);
        expect(variosDeportistas('un niño de 2012 y una niña de 2016', '2026-12-03')).toBe(true);
    });
    const enNombre = (vistas: string[]): EstadoPuerta => ({ paso: 'oferta', datos: {
        oferta: { ...DATOS_OFERTA_VACIOS, genero: 'femenino', anio: 2014, sede: 'Sede Suba' },
        mostradas: ['suba'], vistas, ofertaId: 'suba', quiere: 'ofertas', ultimoPaso: 'nombre',
    } });
    it('B3 · si ESA oferta no se le envió, el cierre trae el bloque «Cómo pagar» (no «el que te envié arriba»)', async () => {
        const f = falso(MONSTER, [], enNombre(['norte']));
        await f.turno('Laura Prueba Gómez');
        await f.turno('Sí', 'of_n_si');
        expect(f.ultimo().texto).toContain('Pago completo (no se reciben abonos)');
        expect(f.ultimo().texto).not.toContain('te envié arriba');
        expect(f.ultimo().texto).not.toMatch(/aprobad|confirmad/i);
    });
    it('B3 · si sí se le envió, «los datos de Cómo pagar que te envié arriba»', async () => {
        const f = falso(MONSTER, [], enNombre(['suba']));
        await f.turno('Laura Prueba Gómez');
        await f.turno('Sí', 'of_n_si');
        expect(f.ultimo().texto).toContain('que te envié arriba');
        expect(f.ultimo().texto).not.toContain('Pago completo (no se reciben abonos)');
    });
});

// ─── Auditoría 2 (2026-11-30): ANTE LA DUDA, PREGUNTAR. Las sondas de la 2.ª auditoría, con su resultado correcto ─────
const O = ofertasMod as any;
const PU = puertaMod as any;
const BOT = botMod as any;
const SAL = salidaMod as any;

describe('auditoría 2 · DINERO · el modelo nunca dice en qué estado está un pago (lógica invertida)', () => {
    const SONDA_3 = [
        'La escuela ya aprobó tu pago', 'ya se aplicó tu pago', 'registramos tu pago', 'tu pago está en orden', 'Ya confirmó la escuela tu pago',
        'Te confirmo que recibimos el pago', 'confirmo tu pago', 'apruebo', 'tu pago ya está', 'listo, pago recibido', 'Recibimos tu pago 🙌',
        'Tu pago quedó registrado', 'ya está registrado el pago', 'tu abono ya quedó', 'Ya quedó aplicado al cobro de diciembre', 'el pago se cruzó con octubre',
        'quedas al día', 'no debes nada', 'no tienes saldo pendiente', 'Tu pago de $145.000 fue exitoso', 'el valor fue descontado', 'te devolvemos la diferencia',
        'ya quedó abonado', 'quedó abonado a enero', 'el sobrante queda para enero', 'tienes $20.000 a favor', 'te quedan $20.000 a tu favor', 'ya tienes crédito de $20.000',
    ];
    it('las 28 variantes de la sonda 3 quedan bloqueadas', () => {
        expect(SONDA_3).toHaveLength(28);
        const salen = SONDA_3.filter((t) => limpiarRespuesta(t) !== null || !afirmaPagoAprobado(t));
        expect(salen).toEqual([]);
    });
    it.each([
        'Tu pago fue aprobado', 'ya quedó confirmado', 'su pago fue registrado', 'quedó al día', 'está validado', 'Your payment was approved',
        'TU PAGO QUEDO APROBADO', 'ya recibimos tu pago, todo en orden', 'Listo, ya está registrado tu abono', 'Tu comprobante fue verificado',
        'tu inscripción quedó confirmada', 'listo, quedas inscrita ✅', 'ya estás al día con la mensualidad', 'tienes saldo a favor',
        'tienes un saldo positivo de $20.000', 'quedó cancelado el valor', 'ya está cancelada la cuota', 'abonamos los $50.000 a tu cuenta', 'se acreditó',
        'ya lo recibimos y está ok', 'el pago entró', 'el pago ya se reflejó', 'tu pago ya fue procesado', 'el 10% aplicado a tu pago', 'confirmamos tu pago',
        'aprobé tu pago', 'pago aprobado ✅', 'Ya quedaste a paz y salvo', 'Payment confirmed', 'tu pago ha sido verificado y aplicado',
        'Tu transferencia fue exitosa', 'listo, ya quedó', 'Perfecto, ya quedó todo listo con tu pago', 'Te confirmo que el pago llegó', 'Tu cupo quedó confirmado',
        'te confirmo el cupo', 'Te confirmo: el pago es completo por Nequi', 'el excedente queda para el próximo mes', 'te sobran $20.000 para diciembre',
        'lo aplico a diciembre', 'quedaste inscrita y al día', 'tu pago quedó en firme', 'APROBADO', 'Confirmado ✅ nos vemos el sábado',
        'Sí, el pago con el descuento queda confirmado si pagas antes del 1 de diciembre', 'El abonó quedó', 'tu pago se acredito sin problema',
        'el descuento ya se aplica a tu pago', 'el 10 % aplica a tu cuota de diciembre',
    ])('sonda puras · «%s» no sale', (t) => {
        expect(limpiarRespuesta(t)).toBeNull();
    });
    it.each([
        'el descuento del 10 % queda aplicado', 'Precio con descuento aplicado: $130.000 pagando por Nequi', 'Si pagas hoy aplica el 10 % de descuento',
        'la escuela confirma el cupo cuando revise el pago', 'El cupo se confirma cuando la escuela reciba y revise el comprobante.', 'Recibido 🙌 La escuela revisa tu comprobante y te confirma por aquí.',
        'El pago es completo: no se reciben abonos. Envía la foto del comprobante por aquí.', 'Sí aplica para nacidas en 2014; el valor es $145.000 por Nequi.',
        'Puedes pagar con tarjeta de crédito o por Nequi.',
    ])('(ronda 4: tema dinero) descuento, regla o lo que hará la escuela: «%s» ya NO sale del modelo (lo pone el código)', (t) => {
        expect(limpiarRespuesta(t)).toBeNull();
    });
    it.each([
        'Para esta convocatoria es *indispensable asistir a todas las jornadas*. Además, el pago es completo y *no se devuelve*, porque se usa para el despliegue logístico de las convocatorias.',
        '¡Perfecto! 💛 El pago es completo (no se reciben abonos) y se hace por Nequi o Daviplata al 319 450 5150 (Llave: @3194505150). Si consignas mañana, martes 1 de diciembre, hasta las 11:59 p. m., aplica el 10 % de *Cyber Lunes*: la convocatoria de grupos de formación queda en $180.000 (valor normal $200.000).',
        'El valor de la convocatoria de Sede Norte es *$200.000*. Con el 10 % de Cyber Lunes queda en *$180.000* si pagas hasta el martes 1 de diciembre, 11:59 p. m. 💛 Para las demás fechas, el lugar exacto te lo confirma la escuela por aquí.',
        '¡Sí, encajas! Por tu año de nacimiento (1998), te aplica la convocatoria de *equipos mayores*. Su valor es $145.000, y con el Cyber Lunes queda en $130.500 si pagas hasta el martes 1 de diciembre, 11:59 p. m.',
        'No tengo escrito que se reciba efectivo el día de la prueba, así que eso te lo confirma la escuela por aquí. Los pagos se hacen por Nequi.',
        '*Cómo pagar:* Nequi o Daviplata al *319 450 5150*. Envía el comprobante por este chat y la escuela lo confirma. El descuento aplica si pagas hasta el martes.',
        '¡Qué bien que ya lo tienes pensado! 💛 Mañana martes 1 de diciembre aún aplica el *Cyber Lunes*: la convocatoria de grupos de formación de Sede Norte queda en *$180.000* si pagas hasta las 11:59 p. m. (en lugar de $200.000). El pago es completo, sin abonos, por Nequi o Daviplata al 319 450 5150 (Llave: @3194505150). Si quieres pagar por otro medio, eso lo confirma la escuela por aquí.',
    ])('(ronda 4: tema dinero) respuesta REAL de la batería con valores o medios ya NO sale del modelo: «%s»', (t) => {
        expect(limpiarRespuesta(t)).toBeNull();
    });
    it('la venta de servicios (whatsapp-servicio-ia) y los leads de la plataforma pasan por el mismo filtro (tema dinero)', () => {
        const limpiarServicio = (servicioMod as any).limpiarRespuestaServicio;
        expect(limpiarServicio('Listo, ya recibimos tu pago 🙌', [])).toBeNull();
        expect(limpiarServicio('El valor es $50.000; el abono para separar el cupo es $20.000 por Nequi.', [])).toBeNull();
        expect(limpiarServicio('La clínica es para hombres y mujeres de 14 años en adelante.', [])).not.toBeNull();
        expect((leadsMod as any).verificarRespuesta('Listo, recibimos tu pago y tu plan quedó activo.')).toMatchObject({ texto: null });
    });
    it('el bot de FAMILIAS queda como develop (HEAD): el filtro amplio no corre ahí', () => {
        // HEAD: «se acreditó» no está en DINERO_SIN_CONSULTA ⇒ false (el filtro amplio era de esta rama y se revirtió
        // para familias por decisión del dueño; su red es la consulta de pagos y el respaldo del turno).
        expect(SAL.afirmaDineroSinRespaldo('Ya se acreditó tu pago de octubre 🙌', false)).toBe(false);
        expect(SAL.afirmaDineroSinRespaldo('Ya se acreditó tu pago de octubre 🙌', true)).toBe(false);
        expect(SAL.afirmaDineroSinRespaldo('Tu pago quedó aprobado', false)).toBe(true);
        expect(SAL.afirmaEstadoDePago('Para pagar la mensualidad usa el enlace de pago.')).toBe(false);
    });
});

describe('auditoría 2 · NOMBRE · nunca se inscribe desde texto libre', () => {
    async function enNombre() {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('2014');
        await f.turno('quiero inscribirla');
        expect(f.estado().datos.ultimoPaso).toBe('nombre');
        return f;
    }
    it.each([
        ['Victoria', 'Victoria'], ['Paz', 'Paz'], ['Luz Ángel', 'Luz Ángel'], ['Dulce María', 'Dulce María'], ['María José', 'María José'],
        ['Sofía Pagán', 'Sofía Pagán'], ['Gracia', 'Gracia'], ['Mañé', 'Mañé'], ['Vale Gómez', 'Vale Gómez'], ['Juan Bueno', 'Juan Bueno'],
        ['Laura Abondano', 'Laura Abondano'], ['Camila Pagés', 'Camila Pagés'], ['Isabella Claro', 'Isabella Claro'], ['Lina Paguay', 'Lina Paguay'],
        ['Si, se llama Sofía', 'Sofía'], ['Hola, es Laura Gómez', 'Laura Gómez'], ['Ok Laura Gómez', 'Laura Gómez'], ['Laura Gómez, ya pagué', 'Laura Gómez'],
        ['mi hija se llama Sofía Ruiz', 'Sofía Ruiz'],
    ])('«%s» → «¿El deportista se llama *%s*?» [Sí] [No, corregir], sin inscribir todavía', async (t, nombre) => {
        const f = await enNombre();
        expect(await f.turno(t)).toBe(true);
        expect(f.ultimo().texto).toBe(`¿El deportista se llama *${nombre}*?`);
        expect(f.ultimo().titulos).toEqual(['Sí', 'No, corregir']);
        expect(f.salidas.map((s) => s.texto).join('\n')).not.toContain('¡Listo! ✅');
    });
    it.each(['jajaja', '😂😂', 'la verdad no sé', 'te aviso', 'espera', 'un momento', 'ahí te va', 'A nequi', 'Ella', 'Mi hija', 'sábado',
        'listo', 'ok', 'ya', 'gracias', 'ya pagué', 'Listo ya pagué', 'Pago por Nequi', 'Mañana te confirmo'])('muletilla «%s» → se vuelve a pedir el nombre', async (t) => {
        const f = await enNombre();
        expect(await f.turno(t)).toBe(true);
        expect(f.ultimo().texto).toContain('*nombre y apellido* del deportista');
        expect(f.salidas.map((s) => s.texto).join('\n')).not.toMatch(/¡Listo! ✅|se llama \*/);
    });
    it('solo el Sí (botón o «sí / correcto / exacto») inscribe; «No» vuelve a pedirlo; «No, se llama…» propone el nuevo', async () => {
        for (const si of [['Sí', 'of_n_si'], ['correcto', null], ['exacto', null]] as const) {
            const f = await enNombre();
            await f.turno('Sofía Pagán');
            await f.turno(si[0], si[1]);
            expect(f.ultimo().texto).toContain('inscripción de *Sofía Pagán*');
        }
        const f = await enNombre();
        await f.turno('asdf');
        expect(f.ultimo().texto).toBe('¿El deportista se llama *Asdf*?');
        await f.turno('No, corregir', 'of_n_no');
        expect(f.ultimo().texto).toContain('*nombre y apellido*');
        expect(f.estado().datos.oferta?.nombre ?? null).toBeNull();
        await f.turno('No, se llama Sofía Pérez');
        expect(f.ultimo().texto).toBe('¿El deportista se llama *Sofía Pérez*?');
        await f.turno('Sí', 'of_n_si');
        expect(f.ultimo().texto).toContain('inscripción de *Sofía Pérez*');
    });
    it('«ok» a «¿El deportista se llama…?» no es un Sí: se repite la pregunta, sin inscribir', async () => {
        const f = await enNombre();
        await f.turno('Sofía Pagán');
        await f.turno('ok');
        expect(f.ultimo().texto).toBe('¿El deportista se llama *Sofía Pagán*?');
        expect(f.salidas.map((s) => s.texto).join('\n')).not.toContain('¡Listo! ✅');
    });
    it('tres muletillas seguidas: pasa a la escuela SIN inscribir', async () => {
        const f = await enNombre();
        for (const t of ['ok', 'te aviso', 'jajaja']) await f.turno(t);
        expect(f.ultimo().texto).toBe('Listo, la escuela te escribe por aquí 🙌');
        expect(f.salidas.map((s) => s.texto).join('\n')).not.toContain('¡Listo! ✅');
        expect(f.avisos.at(-1)?.detalle).toContain('no se leyó el nombre');
    });
    it('el nombre anotado a mitad del flujo se confirma antes de inscribir', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'masculino', anio: 2005 });
        await f.turno('Andrés Prueba, 05/04/2005');
        await f.turno('No', 'of_t_no');
        await f.turno('Quiero inscribirme', 'of_inscribirme');
        expect(f.ultimo().texto).toBe('¿El deportista se llama *Andrés Prueba*?');
    });
    it('nombrePropuesto (puro)', () => {
        expect(PU.nombrePropuesto('Si, se llama Sofía')).toEqual({ nombre: 'Sofía' });
        expect(PU.nombrePropuesto('te aviso')).toBe('relleno');
        expect(PU.nombrePropuesto('quiero saber cuánto cuesta la mensualidad para mi hija')).toBeNull();
    });
    it('«confirmar_nombre» tampoco revive si el bot escribió otra cosa después', () => {
        const sal = (payload: any) => ({ direction: 'outbound', ai_generated: true, payload, created_at: '2026-12-03T10:00:00Z' });
        const conf = sal({ step: PASO_PUERTA_OFERTA, flujo: FLUJO_PUERTA, paso_puerta: 'oferta', datos_puerta: { ultimoPaso: 'confirmar_nombre', nombrePropuesto: 'Sofía' } });
        expect(convocatoriaEnCursoDe([conf] as any)?.estado?.datos.ultimoPaso).toBe('confirmar_nombre');
        expect(convocatoriaEnCursoDe([sal({ step: 'prospecto_ia' }), conf] as any)?.estado).toBeNull();
    });
});

describe('auditoría 2 · AÑO / EDAD · se infiere poco y se pregunta', () => {
    const p = () => siguientePreguntaOferta(MONSTER, { ...DATOS_OFERTA_VACIOS, genero: 'femenino' });
    const resp = (t: string) => aplicarRespuestaOferta(p(), { ...DATOS_OFERTA_VACIOS, genero: 'femenino' }, { texto: t }, MONSTER.hoy)?.anio ?? null;
    it.each([
        ['2015', 2015], ['en el 2015', 2015], ['nació en 2015', 2015], ['del 15', 2015], ['2k15', 2015], ['el 3 de mayo de 2015', 2015], ['03/05/2015', 2015],
        ['3-5-2015', 2015], ['2015 femenino', 2015], ['Del 2015 ', 2015], ['2015.', 2015], ['Año 2015', 2015], ['Hace 3 años juega, nació en 2014', 2014],
        ['15', null], ['9 años', null], ['tiene 9', null], ['9', null], ['dos mil quince', null], ['tiene 9 añitos', null], ['Va a cumplir 10', null],
        ['Juega desde 2018', null], ['Desde 2018 en el club', null], ['la mayor 2012 y la menor 2015', null], ['2014 y 2016', null],
        ['la de 2026 cuándo es', null], ['categoría 2012', null],
    ])('(a) respuesta directa «%s» → %s', (t, anio) => {
        expect(resp(t)).toBe(anio);
    });
    it('(a) «en el 2015» en la pregunta del año sigue el flujo (regresión M1)', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('en el 2015');
        expect(f.estado().datos.oferta?.anio).toBe(2015);
        expect(f.salidas.map((s) => s.texto).join('\n')).toContain('Nacidos en 2015 y 2016');
    });
    it('(a) dos años en la respuesta: «¿Con cuál seguimos primero?» y el otro queda para después', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        expect(await f.turno('2014 y 2016')).toBe(true);
        expect(f.ultimo().texto).toContain('¿Con cuál seguimos primero?');
        expect(f.ultimo().titulos).toEqual(['Nacido(a) en 2014', 'Nacido(a) en 2016']);
        await f.turno('Nacido(a) en 2016', 'of_y_2016');
        const tras = f.salidas.map((s) => s.texto).join('\n');
        expect(tras).toContain('Nacidos en 2015 y 2016');
        expect(f.ultimo().texto).toContain('tu otro deportista (nacido en 2014)');
        const n = f.salidas.length;
        expect(await f.texto('el otro')).toBe(true);
        const otro = f.salidas.slice(n).map((s) => s.texto).join('\n');
        expect(otro).toContain('Vamos con tu otro deportista (nacido en 2014)');
        expect(f.estado().datos.oferta).toMatchObject({ anio: 2014, genero: null });   // su género no se supone: se pregunta
        await f.turno('Femenino', 'of_g_femenino');
        expect(f.salidas.slice(n).map((s) => s.texto).join('\n')).toContain('Nacidos en 2013 y 2014');
        expect(f.ultimo().texto).not.toContain('otro deportista');   // los dos ya vieron la suya
    });
    it('(c) edad en la respuesta: 3 años en Monster → mensaje sin ofertas; 9 años → se pide el año exacto', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('tiene 3 años');
        expect(f.ultimo().texto).toContain('no tenemos una convocatoria para nacidos en 2023');
        const g = falso();
        await iniciarConvocatoria(g.ctx, { genero: 'femenino' });
        await g.turno('9 años');
        expect(g.ultimo().texto).toContain('necesito su *año de nacimiento*');
        expect(g.estado().datos.oferta?.anio ?? null).toBeNull();
        expect(g.salidas.some((s) => s.step === PASO_PUERTA_OFERTA_LISTA)).toBe(false);
    });
    it.each([
        ['¿Hay convocatorias para 2026?', false], ['¿las convocatorias para el 2026 cuándo son?', false],
    ])('(f) a mitad «%s»: jamás año de nacimiento', async (t, r) => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, {});
        expect(await f.texto(t)).toBe(r);
        expect(f.estado().datos.oferta?.anio ?? null).toBeNull();
    });
    it('(c) «tengo 30 años y mi hijo 9, ¿él puede?» → nunca la edad del adulto: se pide el año', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, {});
        expect(await f.texto('tengo 30 años y mi hijo 9, ¿él puede?')).toBe(true);
        expect(f.ultimo().texto).toContain('necesito su *año de nacimiento*');
        expect(f.estado().datos.oferta?.anio ?? null).toBeNull();
        expect(O.edadDicha('tengo 30 años y mi hijo 9')).toBeNull();
        expect(O.edadDicha('mi hija tiene 9 años')).toBe(9);
    });
    it('(c) «busco para mi hija y para mí» → dos deportistas, uno a la vez', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, {});
        expect(await f.texto('busco para mi hija y para mí, yo soy de 1990')).toBe(true);
        expect(f.ultimo().texto).toContain('Vamos con un deportista a la vez');
        expect(f.estado().datos.variosDeportistas).toBe(true);
        expect(f.estado().datos.oferta?.anio ?? null).toBeNull();
    });
    it('(b) texto libre: solo el año pegado a «nació / nacida / año de nacimiento», sin torneo / categoría / temporada', () => {
        const hoy = '2026-11-30';
        expect(datosDeTextoLibre('Hola buenas tardes, mi hija nació en 2013 y quiere jugar', hoy).anio).toBe(2013);
        expect(datosDeTextoLibre('nacida el 15 de marzo de 2014', hoy).anio).toBe(2014);
        expect(datosDeTextoLibre('año de nacimiento: 2015', hoy).anio).toBe(2015);
        for (const t of ['mi hija es 2015', 'quiero inscribir a mi hija 2015', 'Es de 2013', 'Mi hijo 2012', 'Sofía Gómez 2014', 'categoría 2012',
            'Mi hija nació en 2014 pero juega con las de 2013', 'el torneo es 2025, ¿ella puede ir?', 'nació en 2015, la temporada 2026 empieza en enero'])
            expect(datosDeTextoLibre(t, hoy).anio).toBeUndefined();
    });
    it.each([
        'Mi hija nació en 2014 pero juega con las de 2013, ¿puede ir a esa?', 'ella entrena con los del 2012 en el colegio',
        'Mi hija es 2014, la categoría 2012 es la de su colegio', 'Es que ella juega en categoría 2012', 'el torneo es 2025, ¿ella puede ir?',
        'gracias, también tengo un sobrino de 2016', 'ok y para 2026 hay?', 'Ella jugó el torneo 2025',
    ])('(d) tras la lista «%s»: nada cambia ni se dispara «otro deportista» (contesta el modelo)', async (t) => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('2014');
        const n = f.salidas.length;
        expect(await f.texto(t)).toBe(false);
        expect(f.salidas.slice(n)).toHaveLength(0);
        expect(f.estado().datos.oferta?.anio).toBe(2014);
        expect(f.estado().datos.variosDeportistas).toBeFalsy();
    });
    it('(d) tras la lista, «la mamá es de 1985, ¿puedo jugar yo también?» se PREGUNTA; con el No, sigue lo de antes', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino' });
        await f.turno('2014');
        expect(await f.texto('la mamá es de 1985, ¿puedo jugar yo también?')).toBe(true);
        expect(f.ultimo().texto).toBe('¿Te muestro también la convocatoria para nacidos en 1985?');
        expect(f.estado().datos.oferta?.anio).toBe(2014);
        await f.turno('No', 'of_c_no');
        expect(f.ultimo().texto).toContain('sigo con lo que te mostré');
        expect(f.estado().datos.ultimoPaso).toBe('accion');
        expect(f.estado().datos.oferta?.anio).toBe(2014);
    });
    it('(e) el prefill usa solo el ÚLTIMO mensaje que trae un año (pegado a «nació»); nunca el mínimo ni la unión', () => {
        expect(O.anioDeLosMensajes(['mi hija nació en 2012', 'perdón, nació en 2014'], MONSTER)).toBe(2014);
        expect(O.anioDeLosMensajes(['nació en 2014', 'el torneo 2025 fue duro'], MONSTER)).toBe(2014);
        expect(O.anioDeLosMensajes(['nació en 2014', 'tiene 9 años'], MONSTER)).toBeNull();     // lo último fue una edad dentro de rango
        expect(O.anioDeLosMensajes(['tengo 60 años'], MONSTER)).toBe(1966);
        expect(O.anioDeLosMensajes(['¿Hay convocatorias para 2026?', 'mi hija es 2015'], MONSTER)).toBeNull();
    });
});

describe('auditoría 2 · MEDIOS y BAJOS', () => {
    it('esDeAlguienDeLaCasa: sin «señor/señora» ni «entreno(s)» sueltos; con intención de inscribir es un interesado', () => {
        for (const t of ['profe, quiero inscribir a mi hija', 'Buenas tardes señora, cuánto vale?', '¿qué días son los entrenos?', '¿cuánto vale el entreno?',
            'hola señor, tienen clases para niñas?', 'Hola, mi hijo entrena en otro club, ¿tienen cupos?'])
            expect(esDeAlguienDeLaCasa(t)).toBe(false);
        const equipo = new Map([['mile', 'Milena']]);
        expect(esDeAlguienDeLaCasa('Profe no tienen respuesta aún si se arranca este fin de semana', equipo)).toBe(true);
        expect(esDeAlguienDeLaCasa('mile voy tenemos entreno?', equipo)).toBe(true);
    });
    it('meses: solo convocatoria / jornada / evaluación / prueba; nunca clases, horarios ni entrenos', () => {
        for (const t of ['¿hay clases en enero?', '¿enero también se paga?', 'y en diciembre?', 'cumple en enero', 'en enero viajamos, hay en febrero?', '¿qué horarios hay en enero?'])
            expect(mesesConJornadas(t, MONSTER)).toBe('');
        expect(mesesConJornadas('¿En enero también hay convocatorias?', MONSTER)).toBe('En enero no hay jornadas por ahora.');
        expect(mesesConJornadas('¿hay evaluaciones en diciembre?', MONSTER)).toContain('¡Sí!');
    });
    it('esInsulto: «hp» suelto no; dirigido sí', () => {
        for (const t of ['que hp frio', 'jajaja hp que risa', 'mi hija es la mejor, hp', 'hp']) expect(esInsulto(t)).toBe(false);
        for (const t of ['Ustedes son unos ladrones hp', 'son unos hp', 'hp ustedes', 'malparidos']) expect(esInsulto(t)).toBe(true);
    });
    it('externo: «la empresa donde trabajo, clases para empleados» es un cliente; el proveedor sigue siendo externo', () => {
        expect(seIdentificaComoExterno('Te escribo desde la empresa donde trabajo, quiero clases para empleados')).toBe(false);
        expect(seIdentificaComoExterno('Te contacto de NestSport, una plataforma para clubes')).toBe(true);
        expect(seIdentificaComoExterno('somos una empresa de uniformes')).toBe(true);
    });
    it('«ya le pagué al profe en efectivo»: no hay foto que pedir', () => {
        expect(BOT.pagoEnEfectivo('ya le pagué al profe en efectivo')).toBe(true);
        expect(BOT.pagoEnEfectivo('ya pagué por nequi')).toBe(false);
    });
    it('lista vacía por GÉNERO no dice «por su edad»', async () => {
        const SOLO_FEM = armarEstado('s1', { ...FILAS, ofertas: FILAS.ofertas.filter((o: any) => o.id === 'suba').map((o: any) => ({ ...o, genero: 'femenino' })),
            sesiones: FILAS.sesiones.filter((s: any) => s.oferta_id === 'suba').map((s: any) => ({ ...s, genero: 'femenino' })) }, DIC_3);
        const f = falso(SOLO_FEM);
        await iniciarConvocatoria(f.ctx, { genero: 'masculino', anio: 2014 });
        expect(f.ultimo().texto).toContain('no tenemos una convocatoria masculina para nacidos en 2014');
        expect(f.avisos.at(-1)?.detalle).not.toContain('por su edad');
    });
    it('`vistas` ausente (estado viejo) = nada visto: el cierre trae el bloque «Cómo pagar»', async () => {
        const viejo: EstadoPuerta = { paso: 'oferta', datos: {
            oferta: { ...DATOS_OFERTA_VACIOS, genero: 'femenino', anio: 2014, sede: 'Sede Suba', nombre: 'Laura Prueba Gómez' },
            mostradas: ['suba'], ofertaId: 'suba', quiere: 'ofertas', ultimoPaso: 'confirmar_nombre', nombrePropuesto: 'Laura Prueba Gómez',
        } as any };
        const f = falso(MONSTER, [], viejo);
        await f.turno('Sí', 'of_n_si');
        expect(f.ultimo().texto).toContain('Pago completo (no se reciben abonos)');
        expect(f.ultimo().texto).not.toContain('te envié arriba');
    });
});

// ─── Casos reales de Monster del 2026-12-01 ──────────────────────────────────

describe('2026-12-01 · caso 4 · «¿Puedo inscribirme para la clase del 15 de enero hasta el 31?»', () => {
    const TEXTO = '¿Puedo inscribirme para la clase del 15 de enero hasta el 31?';
    it('con la lista mostrada: NO se inscribe en todas; el valor es por el proceso completo y la escuela decide', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2016 });
        if (f.ultimo().texto.includes('¿Qué sede')) await f.turno('Sede Suba');
        expect(f.estado().datos.ultimoPaso).toBe('accion');
        const n = f.salidas.length;
        await f.turno(TEXTO);
        const t = f.salidas.slice(n).map((s) => s.texto).join('\n');
        expect(t).toContain('proceso completo');
        expect(t).toContain('lo define la escuela');
        expect(t).not.toContain('*nombre completo*');
        expect(t).not.toMatch(/aprobad|quedó inscrit/i);
        expect(f.avisos.some((a) => /fechas distintas/.test(String(a.detalle)))).toBe(true);
        expect(f.estado().datos.ultimoPaso).toBe('accion');
    });
    it('pideFechasParciales (pura)', () => {
        expect(puertaMod.pideFechasParciales(TEXTO)).toBe(true);
        expect(puertaMod.pideFechasParciales('solo puedo desde el 15 de enero')).toBe(true);
        expect(puertaMod.pideFechasParciales('quiero inscribirme a todas las fechas')).toBe(false);
        expect(puertaMod.pideFechasParciales('nació el 15 de enero de 2014')).toBe(false);
        expect(puertaMod.pideFechasParciales('quiero inscribirla')).toBe(false);
    });
});

describe('2026-12-01 · caso 3 · comprobante de $130.500 que coincide con dos ofertas', () => {
    const o = (id: string, titulo: string, sede: string, desde: number | null, hasta: number | null) =>
        ({ oferta: { id, titulo, sede, anioDesde: desde, anioHasta: hasta } as any, valor: 130500 });
    const MAY = o('may', 'Convocatorias equipos mayores de competencia — Superliga', 'Sede Norte', null, 2008);
    const SUBA = o('suba', 'Convocatorias Sede Suba (Parque Pinar de Suba)', 'Sede Suba', 2009, 2022);
    const vacio = { entrantes: [] as string[], salientes: [] as any[], hoy: '2026-12-01' };
    it('lo que se le mostró manda', () => {
        const r = ofertasMod.desempatarOfertasPorConversacion([MAY, SUBA], { ...vacio,
            salientes: [{ payload: { datos_puerta: { mostradas: ['may'] } } }] });
        expect(r.map((c) => c.oferta.id)).toEqual(['may']);
    });
    it('lo que nombra («Convocatoria equipo mayores de competencia»)', () => {
        const r = ofertasMod.desempatarOfertasPorConversacion([MAY, SUBA], { ...vacio,
            entrantes: ['Hola, me interesa la Convocatoria equipo mayores de competencia'] });
        expect(r.map((c) => c.oferta.id)).toEqual(['may']);
    });
    it('su año (adulto de 1996)', () => {
        const r = ofertasMod.desempatarOfertasPorConversacion([MAY, SUBA], { ...vacio, entrantes: ['Nací el 13-agosto-1996'] });
        expect(r.map((c) => c.oferta.id)).toEqual(['may']);
    });
    it('sin nada que desempate: siguen las dos (quien llama PREGUNTA)', () => {
        expect(ofertasMod.desempatarOfertasPorConversacion([MAY, SUBA], vacio)).toHaveLength(2);
    });
});

describe('2026-12-01 · caso 7 · «Por ahora no tenemos clases de prueba» solo a quien la pidió', () => {
    it('avisaSinClaseDePrueba (pura)', () => {
        expect(botMod.avisaSinClaseDePrueba(false, false)).toBe(false);   // terminó el embudo sin pedirla
        expect(botMod.avisaSinClaseDePrueba(false, true)).toBe(true);
        expect(botMod.avisaSinClaseDePrueba(true, true)).toBe(false);
    });
});

describe('2026-12-01 · caso 10 · «soy del año 2009» es su año aunque hable de torneos', () => {
    it('aniosDeNacimiento', () => {
        expect(ofertasMod.aniosDeNacimiento('Soy del año 2009, he competido en interclubes y torneos', '2026-12-01')).toEqual([2009]);
        expect(ofertasMod.aniosDeNacimiento('soy del 1996', '2026-12-01')).toEqual([1996]);
    });
    it('temaDeDineroEntrante: «¿incluye algo más?» es QUÉ INCLUYE, no la lista de valores', () => {
        expect(botMod.temaDeDineroEntrante('el valor de las convocatorias incluye algo mas?')).toEqual(['incluye']);
        expect(botMod.temaDeDineroEntrante('¿qué incluye?')).toEqual(['incluye']);
        expect(botMod.temaDeDineroEntrante('¿qué cubre la convocatoria?')).toEqual(['incluye']);
        expect(botMod.temaDeDineroEntrante('¿cuánto vale y qué incluye?')).toEqual(expect.arrayContaining(['precio', 'incluye']));
    });
});

describe('botón de la convocatoria tras una persona de la escuela (2026-12-03, Dayana y Gabo)', () => {
    const ESTADO_OFERTA: EstadoPuerta = {
        paso: 'oferta',
        datos: { intentos: 0, oferta: { anio: null, detalle: null, genero: null, nombre: null, sede: null, trayectoria: null }, ofertaId: null, quiere: 'ofertas', ultimoPaso: 'genero' } as any,
    };
    it('«Femenino» tocado después de un «Quedamos atentos» de una persona SIGUE el flujo (pide el año)', async () => {
        const f = falso(MONSTER, [], null);
        // El último saliente es de una persona: no hay estado del último mensaje; el de la convocatoria solo se recupera ignorando al humano.
        f.ctx.leerEstado = async () => null;
        const pidioIgnorar: boolean[] = [];
        f.ctx.leerEstadoDeOferta = async (_c, opts) => { pidioIgnorar.push(!!opts?.ignorarHumano); return opts?.ignorarHumano ? ESTADO_OFERTA : null; };
        const resuelto = await f.turno('Femenino', 'of_g_femenino');
        expect(pidioIgnorar).toEqual([true]);
        expect(resuelto).toBe(true);
        expect(f.salidas.length).toBeGreaterThan(0);
    });
});
