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
    FLUJO_PUERTA, PASO_PUERTA_OFERTA, PASO_PUERTA_OFERTA_LISTA, textoComoPagarDeConvocatoria, recordarConvocatoria, PASO_SEGUIMIENTO_CONVOCATORIA_2H, PASO_SEGUIMIENTO_CONVOCATORIA_20H, type CtxPuerta, type EstadoPuerta,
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

// ─── B · «Cómo pagar» a la vista en el cierre de la convocatoria ────────────

const TODOS_LOS_TITULOS = (f: ReturnType<typeof falso>) => f.ultimo().titulos;

async function listaSuba2016(f: ReturnType<typeof falso>) {
    await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2016 });
    if (f.ultimo().texto.includes('¿Qué sede')) await f.turno('Sede Suba');
    expect(f.estado().datos.ultimoPaso).toBe('accion');
}

describe('B · [Cómo pagar] en los botones finales de la convocatoria', () => {
    it('la convocatoria con bloque «Cómo pagar» cierra con [Quiero inscribirme] [Cómo pagar] [Hablar con alguien] (máx. 3)', async () => {
        const f = falso();
        await listaSuba2016(f);
        expect(TODOS_LOS_TITULOS(f)).toEqual(['Quiero inscribirme', 'Cómo pagar', 'Hablar con alguien']);
        expect(TODOS_LOS_TITULOS(f).length).toBeLessThanOrEqual(3);
    });

    it('[Cómo pagar] responde el bloque TAL CUAL de los datos + el comprobante + «¿Te ayudo a separar el cupo…?» y sigue en la acción', async () => {
        const f = falso();
        await listaSuba2016(f);
        await f.turno('Cómo pagar', 'of_como_pagar');
        const s = f.ultimo();
        expect(s.texto).toContain(COMO_PAGAR);
        expect(s.texto).toContain('foto del comprobante');
        expect(s.texto).toContain('¿Te ayudo a separar el cupo hoy?');
        // Nada inventado: sin cifras que no estén en el bloque; nunca «aprobado».
        expect(s.texto).not.toMatch(/aprobad|confirmad|cupo (asegurado|garantizado|reservado)/i);
        // Tras pagar, los botones ofrecen la evaluación (que se corrió del cierre) y no repiten [Cómo pagar].
        expect(s.titulos).toEqual(['Quiero inscribirme', 'Cómo es la evaluación', 'Hablar con alguien']);
        expect(f.estado().datos.ultimoPaso).toBe('accion');
    });

    it('con el nombre del deportista ya dicho: «¿Te ayudo a separar el cupo de *Laura*…?»', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2016, nombre: 'Laura Prueba' });
        if (f.ultimo().texto.includes('¿Qué sede')) await f.turno('Sede Suba');
        await f.turno('Cómo pagar', 'of_como_pagar');
        expect(f.ultimo().texto).toContain('¿Te ayudo a separar el cupo de *Laura Prueba* hoy?');
    });

    it('«Cómo es la evaluación» sigue disponible: escrita, y sus botones traen [Cómo pagar]', async () => {
        const f = falso();
        await listaSuba2016(f);
        await f.turno('¿Cómo es la evaluación?');
        expect(f.ultimo().texto).toContain('La evaluación es objetiva');
        expect(f.ultimo().titulos).toEqual(['Quiero inscribirme', 'Cómo pagar', 'Hablar con alguien']);
    });

    it('[Quiero inscribirme] después de [Cómo pagar] sigue la inscripción (nombre completo)', async () => {
        const f = falso();
        await listaSuba2016(f);
        await f.turno('Cómo pagar', 'of_como_pagar');
        await f.turno('Quiero inscribirme', 'of_inscribirme');
        expect(f.ultimo().texto).toMatch(/nombre completo/);
    });

    it('una convocatoria SIN bloque «Cómo pagar» en los datos: no hay botón (queda la evaluación) y nada se inventa', async () => {
        const sinBloque = armarEstado('s1', {
            ...FILAS,
            ofertas: FILAS.ofertas.map((o) => ({ ...o, cta: '¡Anímate!' })),
        }, DIC_3);
        const f = falso(sinBloque);
        await listaSuba2016(f);
        expect(TODOS_LOS_TITULOS(f)).toEqual(['Quiero inscribirme', 'Cómo es la evaluación', 'Hablar con alguien']);
        // Aun con el id viejo de un mensaje anterior: no se inventa un texto de dinero, la escuela se lo indica.
        await f.turno('Cómo pagar', 'of_como_pagar');
        expect(f.ultimo().texto).toContain('La escuela te indica cómo pagar');
        expect(f.ultimo().texto).not.toMatch(/nequi|daviplata|llave|\$/i);
        expect(f.avisos.at(-1)?.detalle).toMatch(/cómo pagar/i);
    });

    it('textoComoPagarDeConvocatoria (pura): reutiliza bloqueComoPagar; con bloques distintos, cada uno con su título', () => {
        const a: any = { id: 'a', titulo: 'Suba', cta: '*Cómo pagar*\nNequi 1' };
        const b: any = { id: 'b', titulo: 'Norte', cta: '*Cómo pagar*\nNequi 2' };
        expect(textoComoPagarDeConvocatoria([a], null)).toContain(bloqueComoPagar(a)!);
        expect(textoComoPagarDeConvocatoria([a, b], 'Ana')).toMatch(/\*Suba\*[\s\S]*Nequi 1[\s\S]*\*Norte\*[\s\S]*Nequi 2[\s\S]*de \*Ana\*/);
        expect(textoComoPagarDeConvocatoria([{ id: 'c', titulo: 'C', cta: 'x' } as any], null)).toBeNull();
    });
});

describe('C · recordatorio de la convocatoria (puerta)', () => {
    it('2 h: reenvía la pregunta de la acción con los mismos botones y el mismo estado, sin valores ni promesas de cupo', async () => {
        const f = falso();
        await listaSuba2016(f);
        const estadoAntes = f.estado();
        expect(await recordarConvocatoria(f.ctx, '2h')).toBe(true);
        const s = f.ultimo();
        expect(s.step).toBe(PASO_SEGUIMIENTO_CONVOCATORIA_2H);
        expect(s.titulos).toEqual(['Quiero inscribirme', 'Cómo pagar', 'Hablar con alguien']);
        expect(s.texto).toContain('¿Pudiste revisar la convocatoria');
        expect(s.texto).not.toMatch(/\$|aprobad|confirmad/);
        expect(f.estado().datos.ultimoPaso).toBe(estadoAntes.datos.ultimoPaso);
    });
    it('20 h: «¿Te ayudo a separar el cupo…hoy?» (con el nombre si se sabe)', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, { genero: 'femenino', anio: 2016, nombre: 'Laura Prueba' });
        if (f.ultimo().texto.includes('¿Qué sede')) await f.turno('Sede Suba');
        expect(await recordarConvocatoria(f.ctx, '20h')).toBe(true);
        expect(f.ultimo().step).toBe(PASO_SEGUIMIENTO_CONVOCATORIA_20H);
        expect(f.ultimo().texto).toContain('¿Te ayudo a separar el cupo de *Laura Prueba* hoy?');
    });
    it('sin estado de la acción (a mitad de las preguntas) o con las ofertas vencidas: no envía nada', async () => {
        const f = falso();
        await iniciarConvocatoria(f.ctx, {});          // en la primera pregunta
        const n = f.salidas.length;
        expect(await recordarConvocatoria(f.ctx, '2h')).toBe(false);
        expect(f.salidas.length).toBe(n);
        const g = falso();
        await listaSuba2016(g);
        const vacio = { ...MONSTER, ofertas: [] };
        const h = falso(vacio as any, [], g.estado());
        expect(await recordarConvocatoria(h.ctx, '20h')).toBe(false);
    });
});
