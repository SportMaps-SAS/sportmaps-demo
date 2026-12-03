/**
 * Rol Community Manager (docs/specs/community-manager-y-metricas-meta.md §2.3).
 *
 * Una CM de la escuela A:
 *  - entra a lo de COMUNICACIÓN (buzón, plantillas, campañas, anuncios, métricas,
 *    horarios del bot) → 200;
 *  - NO entra a lo de plata ni administración (comprobantes, precios,
 *    configuración del canal, seguimiento, cortesías, importar chat, coherencia,
 *    activar/pausar las campañas de la escuela) → 403;
 *  - con el school_id de la escuela B → 403 en todo;
 *  - en el buzón ve los comprobantes como «📎 Comprobante (lo revisa la escuela)»,
 *    sin pie, sin adjunto y sin poder bajar el archivo;
 *  - el GET del canal le llega sin consumo (costos) ni bandeja;
 *  - D-CM3: envía campañas sola, salvo que la escuela exija aprobación de admin
 *    (`campanas_cm_requiere_aprobacion`) → 403 `requiere_aprobacion_admin`.
 *
 * El gate es el REAL (`rolDeComunicacion` de whatsapp-admin.routes) contra un
 * Supabase moqueado que filtra de verdad en eq/in/not. Los servicios pesados de
 * campañas y anuncios van moqueados (los cubren sus propias pruebas).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

type Fila = Record<string, any>;

const estado = vi.hoisted(() => ({
    tablas: {} as Record<string, Record<string, any>[]>,
    /** Simula la migración 20261202195104 sin aplicar (no existe la columna D-CM3). */
    sinColumnaCm: false,
    usuario: { id: 'cm-a' },
    llamadas: [] as string[],
}));

vi.mock('../config/supabase', () => {
    const COL_CM = /campanas_cm_requiere_aprobacion/;
    function builder(tabla: string) {
        let filas: Fila[] = [...(estado.tablas[tabla] ?? [])];
        let cambios: Fila | null = null;
        let error: any = null;
        const api: any = {
            select: (cols?: string) => {
                if (estado.sinColumnaCm && cols && COL_CM.test(cols)) {
                    error = { code: '42703', message: 'column whatsapp_settings.campanas_cm_requiere_aprobacion does not exist' };
                }
                return api;
            },
            eq: (c: string, v: any) => { filas = filas.filter((f) => f[c] === v); return api; },
            neq: (c: string, v: any) => { filas = filas.filter((f) => f[c] !== v); return api; },
            in: (c: string, vs: any[]) => { filas = filas.filter((f) => vs.includes(f[c])); return api; },
            not: (c: string, op: string, v: any) => {
                if (op === 'in') {
                    const lista = String(v).replace(/[()]/g, '').split(',').map((x) => x.trim());
                    filas = filas.filter((f) => !lista.includes(String(f[c])));
                } else if (op === 'is') {
                    filas = filas.filter((f) => f[c] !== null && f[c] !== undefined);
                }
                return api;
            },
            is: (c: string, v: any) => { filas = filas.filter((f) => (f[c] ?? null) === v); return api; },
            gte: (c: string, v: any) => { filas = filas.filter((f) => f[c] >= v); return api; },
            gt: (c: string, v: any) => { filas = filas.filter((f) => f[c] > v); return api; },
            lte: (c: string, v: any) => { filas = filas.filter((f) => f[c] <= v); return api; },
            lt: (c: string, v: any) => { filas = filas.filter((f) => f[c] < v); return api; },
            ilike: (c: string, patron: string) => {
                const re = new RegExp(`^${String(patron).replace(/\\([%_\\])/g, '$1').split('%').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/_/g, '.')).join('.*')}$`, 'i');
                filas = filas.filter((f) => re.test(String(f[c] ?? '')));
                return api;
            },
            or: () => api,
            order: () => api,
            range: (de: number, a: number) => { filas = filas.slice(de, a + 1); return api; },
            limit: (n: number) => { filas = filas.slice(0, n); return api; },
            update: (c: Fila) => { cambios = c; return api; },
            upsert: (c: Fila) => {
                cambios = c;
                if (estado.sinColumnaCm && Object.keys(c).some((k) => COL_CM.test(k))) {
                    error = { code: 'PGRST204', message: "Could not find the 'campanas_cm_requiere_aprobacion' column" };
                }
                return api;
            },
            insert: (c: Fila) => { cambios = c; return api; },
            maybeSingle: async () => resolver(true),
            single: async () => resolver(true),
            then: (ok: any, ko: any) => Promise.resolve(resolver(false)).then(ok, ko),
        };
        function resolver(uno: boolean) {
            if (error) return { data: null, error };
            if (cambios && (cambios as any).integration_id) {
                const previa = (estado.tablas[tabla] ?? []).find((f) => f.integration_id === (cambios as any).integration_id);
                const f = { ...(previa ?? {}), ...cambios };
                if (previa) Object.assign(previa, cambios);
                return { data: f, error: null };
            }
            if (cambios) for (const f of filas) Object.assign(f, cambios);
            return { data: uno ? filas[0] ?? null : filas, error: null };
        }
        return api;
    }
    return {
        supabase: {
            from: (t: string) => builder(t),
            rpc: async () => ({ data: null, error: null }),
            storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'no' } }) }) },
        },
    };
});

vi.mock('../middlewares/authMiddleware', () => {
    const pasa = (_req: any, _res: any, next: any) => next();
    return {
        requireAuth: (req: any, _res: any, next: any) => { req.user = { ...estado.usuario }; next(); },
        requireRole: () => pasa,
        requireBasicAuth: pasa,
        requireOwnership: () => pasa,
        requireVendorProfile: () => pasa,
    };
});
vi.mock('../services/whatsapp.service', () => ({
    decryptToken: () => 'tok',
    sendTextMessage: async () => { estado.llamadas.push('enviar_texto'); return { ok: true, waMessageId: 'w' }; },
    aFormatoWhatsApp: (t: string) => t,
    downloadMedia: async () => { estado.llamadas.push('bajar_medio'); return { ok: true, buffer: Buffer.from('x'), mimeType: 'audio/ogg' }; },
}));
vi.mock('../services/whatsapp-onboarding.service', () => ({ conectarEscuela: async () => ({ ok: true }) }));
vi.mock('../services/whatsapp-bot.service', () => ({ vocativosDeEscuela: async () => new Map() }));
vi.mock('../services/plataforma-wa.service', () => ({ nombreDeEscuela: vi.fn(async () => 'Escuela A') }));
vi.mock('../services/whatsapp-campanas.service', () => {
    const anotar = (fn: string, r: any) => vi.fn(async () => { estado.llamadas.push(fn); return r; });
    return {
        RESPONSABILIDAD: { versionActivacion: 'a1', versionCampana: 'c1', textoActivacion: () => 't', textoCampana: () => 't' },
        leerAjustesCampanas: vi.fn(async () => ({ disponible: true, ajustes: null })),
        declaracionDeActivacion: vi.fn(async () => ({ version: 'a1', texto: 'Activo las campañas' })),
        crearCampana: anotar('crear', { ok: true, campana: { id: 'nueva' } }),
        simularCampana: anotar('simular', { ok: true, conteo: { total: 2 } }),
        aprobarCampana: anotar('aprobar', { ok: true, destinatarios: 2 }),
        pausarCampana: anotar('pausar', { ok: true }),
        reanudarCampana: anotar('reanudar', { ok: true }),
        activarCampanas: anotar('activar', { ok: true }),
        pausarEscuela: anotar('pausar_escuela', { ok: true }),
        reanudarEscuela: anotar('reanudar_escuela', { ok: true }),
    };
});
vi.mock('../services/whatsapp-campanas-cupo', () => ({ cupoDeCampanasHoy: vi.fn(async () => null) }));
vi.mock('../services/whatsapp-campana-reporte.service', () => ({
    leerReporteDeCampana: vi.fn(async () => ({ ok: true, reporte: { enviados: 3 } })),
}));
vi.mock('../services/whatsapp-anuncios.service', async (importOriginal) => {
    const real: any = await importOriginal();
    const fila = (id: string | null) => ({
        source_id: id, source_type: 'ad', headline: 'Vacacional', body: null, source_url: null, media_url: null,
        conversaciones: 10, de_historial: 0, contestaron: 8, separaron_o_agendaron: 4, pagaron: 3, monto: 450000,
        pagos_por_motivo: [{ motivo: 'servicio', servicio_id: null, servicio: 'Vacacional', conversaciones: 3, pagos: 3, monto: 450000 }],
        asistieron: 2, matriculados: 1, volvieron: 0, primera_conversacion: null, ultima_conversacion: null,
    });
    return {
        ...real,
        embudoDeAnuncios: vi.fn(async () => ({ ok: true, anuncios: [fila('120210000000000001')], total: fila(null) })),
        mapeosDeEscuela: vi.fn(async () => []),
        serviciosDeEscuela: vi.fn(async () => []),
        sedesDeEscuela: vi.fn(async () => []),
    };
});

const { default: adminRouter, TEXTO_COMPROBANTE_OCULTO } = await import('./whatsapp-admin.routes');
const routers = await Promise.all([
    import('./whatsapp-metricas.routes'),
    import('./whatsapp-importar-chat.routes'),
    import('./whatsapp-cortesias.routes'),
    import('./whatsapp-buzon.routes'),
    import('./whatsapp-campanas.routes'),
    import('./whatsapp-precios-escuela.routes'),
    import('./whatsapp-anuncios.routes'),
    import('./whatsapp-coherencia.routes'),
    import('./whatsapp-seguimiento.routes'),
    import('./whatsapp-por-clasificar.routes'),
]);

// UUID: campañas, anuncios, precios y cortesías los exigen en la ruta.
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CAMP = '11111111-1111-4111-8111-111111111111';
const FILA = '22222222-2222-4222-8222-222222222222';

async function llamar(method: string, path: string, body?: any) {
    const app = express();
    app.use(express.json());
    // Mismo orden que index.ts: el router de admin (con `/:schoolId`) va último.
    app.use('/', ...routers.map((m) => m.default), adminRouter);
    const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    const { port } = server.address() as AddressInfo;
    try {
        const r = await fetch(`http://127.0.0.1:${port}${path}`, {
            method, headers: { 'content-type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined,
        });
        const texto = await r.text();
        let json: any = null;
        try { json = JSON.parse(texto); } catch { json = texto; }
        return { status: r.status, json, texto };
    } finally {
        server.close();
    }
}

const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

beforeEach(() => {
    estado.sinColumnaCm = false;
    estado.usuario = { id: 'cm-a' };
    estado.llamadas = [];
    estado.tablas = {
        platform_admins: [],
        schools: [{ id: A, owner_id: 'dueno-a' }, { id: B, owner_id: 'dueno-b' }],
        school_members: [
            { school_id: A, profile_id: 'cm-a', role: 'community_manager', status: 'active' },
            { school_id: A, profile_id: 'admin-a', role: 'admin', status: 'active' },
        ],
        school_staff: [],
        school_whatsapp_integrations: [
            { id: 'int-a', school_id: A, waba_id: 'waba-a', phone_number_id: 'p', display_phone_number: '+57 300', status: 'active' },
            { id: 'int-b', school_id: B, waba_id: 'waba-b', phone_number_id: 'p2', display_phone_number: '+57 301', status: 'active' },
        ],
        whatsapp_settings: [{
            integration_id: 'int-a', mode: 'assisted', ai_enabled: true, business_hours: null, welcome_message: null,
            responder_desconocidos: false, responder_prospectos: true, campanas_cm_requiere_aprobacion: false,
        }],
        whatsapp_account_events: [{ id: 'e1', school_id: A, template_name: 'cierre', nuevo_estado: 'APPROVED', created_at: hace(5) }],
        whatsapp_conversations: [
            { id: 'c1', school_id: A, integration_id: 'int-a', contact_wa_id: '573001112233', contact_name: 'Mamá de Sara',
              contact_kind: 'familia', status: 'open', last_inbound_at: hace(10), last_message_at: hace(10), parent_id: null },
            { id: 'cb', school_id: B, integration_id: 'int-b', contact_wa_id: '573009998877', contact_name: 'Otra',
              contact_kind: 'familia', status: 'open', last_inbound_at: hace(10), last_message_at: hace(10), parent_id: null },
        ],
        // El orden importa: el mock no ordena y «último» es el primero que aparece.
        whatsapp_messages: [
            { id: 'm-foto', conversation_id: 'c1', integration_id: 'int-a', direction: 'inbound', type: 'image',
              text_body: 'saldo sept $80.000', status: 'received', created_at: hace(10), wa_message_id: 'wamid.foto',
              payload: { image: { id: 'meta-media-1', mime_type: 'image/jpeg', caption: 'saldo sept $80.000' } } },
            { id: 'm-audio', conversation_id: 'c1', integration_id: 'int-a', direction: 'inbound', type: 'audio',
              text_body: null, status: 'received', created_at: hace(11), wa_message_id: 'wamid.audio',
              payload: { audio: { id: 'meta-media-2', mime_type: 'audio/ogg', voice: true } } },
            { id: 'm-hola', conversation_id: 'c1', integration_id: 'int-a', direction: 'inbound', type: 'text',
              text_body: 'hola, ¿hay vacacional?', status: 'received', created_at: hace(12), wa_message_id: 'wamid.hola', payload: {} },
        ],
        whatsapp_message_drafts: [],
        whatsapp_inbound_queue: [
            { id: 'q1', school_id: A, wa_message_id: 'wamid.foto', storage_path: 'a/foto.jpg', media_mime_type: 'image/jpeg',
              result_type: 'payment_receipt', status: 'needs_review', media_caption: 'saldo sept $80.000' },
        ],
    };
});

describe('gate: rutas de ADMINISTRACIÓN → 403 para la Community Manager de la misma escuela', () => {
    const soloAdmin: [string, string, any?][] = [
        // Comprobantes / pagos
        ['GET', `/${A}/bandeja`],
        ['POST', `/${A}/bandeja/${FILA}/cerrar`, { accion: 'descartar', motivo: 'x' }],
        ['POST', `/${A}/bandeja/cerrar-lote`, { ids: [FILA], accion: 'descartar', motivo: 'x' }],
        ['GET', `/${A}/notas-de-comprobantes?payment_ids=${FILA}`],
        ['GET', `/${A}/por-clasificar`],
        ['GET', `/${A}/por-clasificar/cobros-abiertos`],
        ['POST', `/${A}/por-clasificar/${FILA}/aplicar`, {}],
        ['POST', `/${A}/ponerse-al-dia`, {}],
        ['PATCH', `/${A}/conversaciones/c1/tipo`, { tipo: 'personal' }],
        // Precios del bot
        ['GET', `/${A}/precios`],
        ['PUT', `/${A}/precios/matricula`, {}],
        // Configuración del canal
        ['POST', `/${A}/conectar`, { code: 'xxxxxxxxxxxxxxxx' }],
        ['GET', `/${A}/coherencia-ficha`],
        ['POST', `/${A}/importar-chat/analizar`, {}],
        // Seguimiento y cortesías
        ['GET', `/${A}/seguimiento`],
        ['GET', `/${A}/cortesias`],
        ['PATCH', `/${A}/cortesias/${FILA}/asistencia`, { asistencia: 'asistio' }],
        ['POST', `/${A}/cortesias/sincronizar-franjas`, {}],
        // Campañas a nivel escuela (declaración de responsabilidad y pausa general)
        ['POST', `/${A}/campanas/activar`, { declaracion_aceptada: true }],
        ['POST', `/${A}/campanas/pausar-escuela`, {}],
        ['POST', `/${A}/campanas/reanudar-escuela`, { acepto_motivo: true }],
    ];
    for (const [m, p, body] of soloAdmin) {
        it(`${m} ${p.replace(A, 'A')} → 403`, async () => {
            const r = await llamar(m, p, body);
            expect(r.status).toBe(403);
        });
    }

    it('los ajustes del canal que no son horarios → 403 solo_admin (modo, IA, saludo, aprobación de campañas)', async () => {
        for (const cuerpo of [{ mode: 'auto' }, { ai_enabled: false }, { welcome_message: 'hola' },
            { campanas_cm_requiere_aprobacion: false }, { business_hours: null, mode: 'auto' }]) {
            const r = await llamar('PATCH', `/${A}/settings`, cuerpo);
            expect(r.status).toBe(403);
            expect(r.json.code).toBe('solo_admin');
        }
        expect(estado.tablas.whatsapp_settings[0].mode).toBe('assisted');
    });

    it('control: el admin de A sí pasa el gate de esas mismas rutas (el 403 de arriba es por el rol)', async () => {
        estado.usuario = { id: 'admin-a' };
        for (const p of [`/${A}/bandeja`, `/${A}/precios`, `/${A}/seguimiento`, `/${A}/cortesias`, `/${A}/coherencia-ficha`,
            `/${A}/notas-de-comprobantes?payment_ids=${FILA}`]) {
            expect((await llamar('GET', p)).status, p).not.toBe(403);
        }
    });

    it('nada de servicio se llamó en las rutas de admin', async () => {
        await llamar('POST', `/${A}/campanas/activar`, { declaracion_aceptada: true });
        expect(estado.llamadas).toEqual([]);
    });
});

describe('gate: rutas de COMUNICACIÓN → 200 para la Community Manager', () => {
    it('GET del canal: estado, ajustes y avisos de Meta, SIN consumo ni bandeja', async () => {
        const r = await llamar('GET', `/${A}`);
        expect(r.status).toBe(200);
        expect(r.json.conectado).toBe(true);
        expect(r.json.rol_comunicacion).toBe('cm');
        expect(r.json.consumo).toBeNull();
        expect(r.json.bandeja).toEqual([]);
        expect(r.json.bandeja_resumen).toBeNull();
        expect(r.json.eventos).toHaveLength(1);
        expect(r.json.ajustes.campanas_cm_requiere_aprobacion).toBe(false);
    });

    it('horarios del bot: la CM los cambia', async () => {
        const r = await llamar('PATCH', `/${A}/settings`, { business_hours: { tz: 'America/Bogota', dias: { 1: ['08:00', '18:00'] } } });
        expect(r.status).toBe(200);
        expect(estado.tablas.whatsapp_settings[0].business_hours.dias['1']).toEqual(['08:00', '18:00']);
    });

    it('eventos, catálogo de plantillas, campañas, reporte, anuncios y métricas', async () => {
        for (const p of [`/${A}/eventos`, `/${A}/plantillas/catalogo`, `/${A}/campanas`,
            `/${A}/campanas/${CAMP}/reporte`, `/${A}/campanas/${CAMP}/simulacion`, `/${A}/anuncios`, `/${A}/anuncios/destinos`,
            `/${A}/metricas`]) {
            const r = await llamar('GET', p);
            expect(r.status, p).toBe(200);
        }
    });

    it('crea campañas', async () => {
        const r = await llamar('POST', `/${A}/campanas`, { nombre: 'Vacacional', plantilla: 'vacacional_2026' });
        expect(r.status).toBe(201);
        expect(estado.llamadas).toContain('crear');
    });

    it('buzón: lista, lee, responde, cierra y toma el hilo', async () => {
        expect((await llamar('GET', `/${A}/conversaciones`)).status).toBe(200);
        expect((await llamar('GET', `/${A}/conversaciones/c1`)).status).toBe(200);
        expect((await llamar('POST', `/${A}/conversaciones/c1/responder`, { texto: 'Sí, hay vacacional' })).status).toBe(201);
        expect(estado.llamadas).toContain('enviar_texto');
        expect((await llamar('POST', `/${A}/conversaciones/c1/cerrar`)).status).toBe(200);
        expect((await llamar('GET', `/${A}/buzon/buscar?q=vacacional`)).status).toBe(200);
    });

    it('anuncios: conteos sí, montos recaudados no (D-CM4)', async () => {
        const r = await llamar('GET', `/${A}/anuncios`);
        expect(r.status).toBe(200);
        expect(r.json.anuncios[0].pagaron).toBe(3);
        expect(r.json.anuncios[0].monto).toBeNull();
        expect(r.json.anuncios[0].pagos_por_motivo[0].monto).toBeNull();
        expect(r.json.total.monto).toBeNull();
        expect(r.texto).not.toContain('450000');
    });

    it('el admin sí ve los montos del embudo', async () => {
        estado.usuario = { id: 'admin-a' };
        const r = await llamar('GET', `/${A}/anuncios`);
        expect(r.json.anuncios[0].monto).toBe(450000);
    });
});

describe('gate: la Community Manager de A con el school_id de B → 403', () => {
    const rutas: [string, string, any?][] = [
        ['GET', `/${B}`],
        ['PATCH', `/${B}/settings`, { business_hours: null }],
        ['GET', `/${B}/eventos`],
        ['GET', `/${B}/plantillas/catalogo`],
        ['GET', `/${B}/conversaciones`],
        ['GET', `/${B}/conversaciones/cb`],
        ['POST', `/${B}/conversaciones/cb/responder`, { texto: 'hola' }],
        ['POST', `/${B}/conversaciones/cb/tomar`, {}],
        ['GET', `/${B}/buzon/buscar?q=hola`],
        ['GET', `/${B}/campanas`],
        ['POST', `/${B}/campanas`, { nombre: 'x', plantilla: 'y' }],
        ['POST', `/${B}/campanas/${CAMP}/aprobar`, { declaracion_aceptada: true }],
        ['GET', `/${B}/anuncios`],
        ['GET', `/${B}/metricas`],
        ['GET', `/${B}/bandeja`],
    ];
    for (const [m, p, body] of rutas) {
        it(`${m} ${p.replace(B, 'B')} → 403`, async () => {
            expect((await llamar(m, p, body)).status).toBe(403);
        });
    }

    it('un miembro inactivo o con otro rol (coach, contador) no pasa el gate de comunicación', async () => {
        estado.tablas.school_members.push(
            { school_id: A, profile_id: 'cm-inactiva', role: 'community_manager', status: 'inactive' },
            { school_id: A, profile_id: 'coach-a', role: 'coach', status: 'active' },
            { school_id: A, profile_id: 'conta-a', role: 'accountant', status: 'active' },
        );
        for (const id of ['cm-inactiva', 'coach-a', 'conta-a']) {
            estado.usuario = { id };
            expect((await llamar('GET', `/${A}/conversaciones`)).status, id).toBe(403);
        }
    });
});

describe('buzón de la Community Manager: sin datos de comprobante', () => {
    it('el hilo trae el comprobante como texto fijo, sin pie, sin adjunto y marcado', async () => {
        const r = await llamar('GET', `/${A}/conversaciones/c1`);
        expect(r.status).toBe(200);
        const foto = r.json.mensajes.find((m: any) => m.id === 'm-foto');
        expect(foto).toMatchObject({ type: 'image', text_body: TEXTO_COMPROBANTE_OCULTO, media: null, comprobante_oculto: true });
        expect(r.texto).not.toContain('80.000');
        expect(r.texto).not.toContain('meta-media-1');
        // Lo que no es comprobante, igual que siempre.
        const audio = r.json.mensajes.find((m: any) => m.id === 'm-audio');
        expect(audio.media).toMatchObject({ tipo: 'audio', disponible: true });
        expect(audio.comprobante_oculto).toBeUndefined();
        expect(r.json.mensajes.find((m: any) => m.id === 'm-hola').text_body).toBe('hola, ¿hay vacacional?');
    });

    it('la lista trae el último mensaje-comprobante oculto', async () => {
        const r = await llamar('GET', `/${A}/conversaciones?vista=todas`);
        const c1 = r.json.conversaciones.find((c: any) => c.id === 'c1');
        expect(c1.ultimo_mensaje).toMatchObject({ text_body: TEXTO_COMPROBANTE_OCULTO, comprobante_oculto: true });
        expect(r.texto).not.toContain('80.000');
    });

    it('la búsqueda no encuentra el pie del comprobante', async () => {
        const r = await llamar('GET', `/${A}/buzon/buscar?q=saldo`);
        expect(r.status).toBe(200);
        expect(r.json.total).toBe(0);
        expect(r.texto).not.toContain('80.000');
    });

    it('el archivo del comprobante: 403 comprobante_oculto, sin ir a Storage ni a Meta', async () => {
        const r = await llamar('GET', `/${A}/conversaciones/c1/mensajes/m-foto/media`);
        expect(r.status).toBe(403);
        expect(r.json.error).toBe('comprobante_oculto');
        expect(estado.llamadas).not.toContain('bajar_medio');
        // Una nota de voz sí se escucha.
        const audio = await llamar('GET', `/${A}/conversaciones/c1/mensajes/m-audio/media`);
        expect(audio.status).toBe(200);
    });

    it('el admin sigue viendo el comprobante completo', async () => {
        estado.usuario = { id: 'admin-a' };
        const r = await llamar('GET', `/${A}/conversaciones/c1`);
        const foto = r.json.mensajes.find((m: any) => m.id === 'm-foto');
        expect(foto.text_body).toBe('saldo sept $80.000');
        expect(foto.media).toMatchObject({ tipo: 'image', caption: 'saldo sept $80.000' });
        expect(foto.comprobante_oculto).toBeUndefined();
    });
});

describe('campañas de la Community Manager (D-CM3)', () => {
    it('sin aprobación exigida: aprueba y envía sola', async () => {
        const r = await llamar('POST', `/${A}/campanas/${CAMP}/aprobar`, { declaracion_aceptada: true });
        expect(r.status).toBe(200);
        expect(estado.llamadas).toContain('aprobar');
    });

    it('sin la columna (migración sin aplicar): envía sola, como el default', async () => {
        estado.sinColumnaCm = true;
        const r = await llamar('POST', `/${A}/campanas/${CAMP}/aprobar`, { declaracion_aceptada: true });
        expect(r.status).toBe(200);
    });

    it('con aprobación exigida: 403 requiere_aprobacion_admin en aprobar y reanudar; crear, pausar y ver siguen', async () => {
        estado.tablas.whatsapp_settings[0].campanas_cm_requiere_aprobacion = true;
        const aprobar = await llamar('POST', `/${A}/campanas/${CAMP}/aprobar`, { declaracion_aceptada: true });
        expect(aprobar.status).toBe(403);
        expect(aprobar.json).toEqual({
            code: 'requiere_aprobacion_admin',
            error: 'Esta escuela pide que un administrador apruebe las campañas antes de enviarlas.',
        });
        expect((await llamar('POST', `/${A}/campanas/${CAMP}/reanudar`)).json.code).toBe('requiere_aprobacion_admin');
        expect(estado.llamadas).not.toContain('aprobar');
        expect(estado.llamadas).not.toContain('reanudar');

        expect((await llamar('POST', `/${A}/campanas`, { nombre: 'x', plantilla: 'y' })).status).toBe(201);
        expect((await llamar('POST', `/${A}/campanas/${CAMP}/pausar`)).status).toBe(200);
        expect((await llamar('GET', `/${A}/campanas`)).status).toBe(200);
    });

    it('con aprobación exigida, el admin aprueba', async () => {
        estado.tablas.whatsapp_settings[0].campanas_cm_requiere_aprobacion = true;
        estado.usuario = { id: 'admin-a' };
        const r = await llamar('POST', `/${A}/campanas/${CAMP}/aprobar`, { declaracion_aceptada: true });
        expect(r.status).toBe(200);
        expect(estado.llamadas).toContain('aprobar');
    });
});

describe('ajuste campanas_cm_requiere_aprobacion (solo admin)', () => {
    it('el admin lo lee en GET / y lo prende con PATCH /settings', async () => {
        estado.usuario = { id: 'admin-a' };
        const r = await llamar('PATCH', `/${A}/settings`, { campanas_cm_requiere_aprobacion: true });
        expect(r.status).toBe(200);
        expect(r.json.campanas_cm_requiere_aprobacion).toBe(true);
        expect(estado.tablas.whatsapp_settings[0].campanas_cm_requiere_aprobacion).toBe(true);
        expect(estado.tablas.whatsapp_settings[0].mode).toBe('assisted');
    });

    it('junto con otro ajuste: guarda los dos', async () => {
        estado.usuario = { id: 'admin-a' };
        const r = await llamar('PATCH', `/${A}/settings`, { campanas_cm_requiere_aprobacion: true, welcome_message: 'Hola' });
        expect(r.status).toBe(200);
        expect(r.json.campanas_cm_requiere_aprobacion).toBe(true);
        expect(r.json.welcome_message).toBe('Hola');
    });

    it('sin la columna: GET informa false; PATCH responde 409 con mensaje claro y no toca lo demás', async () => {
        estado.sinColumnaCm = true;
        estado.usuario = { id: 'cm-a' };
        expect((await llamar('GET', `/${A}`)).json.ajustes.campanas_cm_requiere_aprobacion).toBe(false);
        estado.usuario = { id: 'admin-a' };
        const r = await llamar('PATCH', `/${A}/settings`, { campanas_cm_requiere_aprobacion: true, welcome_message: 'Hola' });
        expect(r.status).toBe(409);
        expect(r.json.error).toBe('campanas_cm_requiere_aprobacion_no_disponible');
        expect(r.json.detalle).toMatch(/20261202195104/);
        expect(estado.tablas.whatsapp_settings[0].welcome_message).toBeNull();
        // Los demás ajustes siguen funcionando sin la columna.
        const otro = await llamar('PATCH', `/${A}/settings`, { welcome_message: 'Hola' });
        expect(otro.status).toBe(200);
        expect(otro.json.campanas_cm_requiere_aprobacion).toBe(false);
    });
});
