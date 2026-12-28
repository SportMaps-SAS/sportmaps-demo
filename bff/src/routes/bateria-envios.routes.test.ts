/**
 * Batería de pruebas — informe por WhatsApp a aspirantes. Cero red: sesión, RLS
 * del usuario, service_role, Meta y el canal simulados con una base en memoria.
 * Datos de ejemplo, nunca reales.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

type Fila = Record<string, any>;

const h = vi.hoisted(() => ({
    tablas: {} as Record<string, Fila[]>,
    visibles: {} as Record<string, Fila[]>,
    nivel: 'admin' as string,
    integracion: null as any,
    consentimiento: 'ok' as string,
    subida: { ok: true, mediaId: 'media-1' } as any,
    envio: { ok: true, waMessageId: 'wamid.1' } as any,
    payloads: [] as any[],
    subidas: [] as any[],
    rpcs: [] as { fn: string; args: any }[],
}));

function fakeDb(fuente: () => Record<string, Fila[]>, escribe = false) {
    return {
        from(tabla: string) {
            let filas = [...(fuente()[tabla] ?? [])];
            const b: any = {
                select() { return b; },
                eq(c: string, v: any) { filas = filas.filter((f) => f[c] === v); return b; },
                neq(c: string, v: any) { filas = filas.filter((f) => f[c] !== v); return b; },
                in(c: string, vs: any[]) { filas = filas.filter((f) => vs.includes(f[c])); return b; },
                lt(c: string, v: any) { filas = filas.filter((f) => f[c] < v); return b; },
                order(c: string, o?: { ascending?: boolean }) {
                    const asc = o?.ascending !== false;
                    filas.sort((a, z) => (a[c] < z[c] ? -1 : a[c] > z[c] ? 1 : 0) * (asc ? 1 : -1));
                    return b;
                },
                limit(n: number) { filas = filas.slice(0, n); return b; },
                maybeSingle() { return Promise.resolve({ data: filas[0] ?? null, error: null }); },
                insert(fila: Fila) {
                    if (!escribe) return Promise.resolve({ error: { message: 'solo lectura' } });
                    (fuente()[tabla] ??= []).push({ created_at: new Date().toISOString(), ...fila });
                    return Promise.resolve({ error: null });
                },
                then(ok: any, ko: any) { return Promise.resolve({ data: filas, error: null }).then(ok, ko); },
            };
            return b;
        },
        rpc(fn: string, args: any) { h.rpcs.push({ fn, args }); return Promise.resolve({ data: null, error: null }); },
    };
}

vi.mock('../config/supabase', () => ({ supabase: fakeDb(() => h.tablas, true) }));
vi.mock('../utils/userClient', () => ({
    userClient: () => ({
        ...fakeDb(() => h.visibles),
        rpc: () => Promise.resolve({ data: h.nivel, error: null }),
    }),
}));
vi.mock('../middlewares/authMiddleware', () => ({
    optionalAuth: (req: any, _res: any, next: any) => {
        req.user = req.headers.authorization === 'Bearer valido' ? { id: 'u-1' } : null;
        next();
    },
}));
vi.mock('../utils/schoolBrandingResolver', () => ({
    resolveSchoolBranding: async (schoolId: string) => ({
        schoolId, schoolName: 'Club de Prueba', logoUrl: null, primaryColor: '#111111', secondaryColor: '#F0E000',
    }),
}));
vi.mock('./whatsapp-admin.routes', () => ({ integracionParaEnviar: async () => h.integracion }));
vi.mock('../services/whatsapp-plantilla-manual.service', () => ({ consentimientoDe: async () => h.consentimiento }));
vi.mock('../services/whatsapp.service', () => ({
    uploadMedia: async (_i: any, a: any) => { h.subidas.push({ mime: a.mime, nombre: a.nombre, bytes: a.buffer.length }); return h.subida; },
    sendRawPayload: async (_i: any, p: any) => { h.payloads.push(p); return h.envio; },
}));

const { default: router } = await import('./bateria-envios.routes');
const { reiniciarCuposEnvio } = await import('../services/bateria-envio-whatsapp.service');

const ESCUELA = 'e0000000-0000-4000-8000-000000000001';
const BAT = 'b0000000-0000-4000-8000-000000000001';
const JOR = 'a1000000-0000-4000-8000-000000000001';
const RES = 'c1000000-0000-4000-8000-000000000001';
const ASP = 'd0000000-0000-4000-8000-000000000001';
const INTEG = { id: 'i-1', school_id: ESCUELA, phone_number_id: 'p-1', waba_id: 'w-1', status: 'active', access_token_encrypted: 'x' };

function sembrar(estado = 'cerrado') {
    const aspirante = {
        id: ASP, school_id: ESCUELA, jornada_id: JOR, nombre: 'Mariana Ejemplo', telefono: '3001112233',
        documento: '1020304050', lead_id: null, convertido_a: null,
    };
    h.tablas = {
        bateria_aspirantes: [aspirante],
        bateria_resultados: [{
            id: RES, jornada_id: JOR, school_id: ESCUELA, subject_type: 'aspirante', subject_id: ASP, posicion_key: null,
            edad: 14, categoria: 'U15', fecha_prueba: '2026-12-05', pct_tecnico: 0.7, calif_tecnico: 'medio',
            pct_fisico: 0.8, calif_fisico: 'alto', resumen: {}, observacion_general: null, estado,
            cerrado_por: null, cerrado_en: estado === 'cerrado' ? '2026-12-06T15:00:00Z' : null,
        }],
        bateria_jornadas: [{ id: JOR, school_id: ESCUELA, bateria_id: BAT, nombre: 'Convocatoria Suba', tipo: 'convocatoria', temporada: 2027, fecha_inicio: '2026-12-01', fecha_fin: null }],
        bateria_definiciones: [{ id: BAT, nombre: 'Evaluación técnica y física', sport_key: 'voleibol', visible_familia: true }],
        bateria_pruebas: [{ bateria_id: BAT, clave: 'saque', nombre: 'Saque', grupo: 'tecnica', calculo: 'conteo', unidad: '%', aplica_a: null, orden: 1, activo: true }],
        bateria_mediciones: [{ resultado_id: RES, prueba_clave: 'saque', valor: 0.7, derivado: null, nivel: 'medio' }],
        ficha_jugador_posiciones: [],
        whatsapp_conversations: [{
            id: 'conv-1', school_id: ESCUELA, integration_id: 'i-1', contact_wa_id: '573001112233',
            last_inbound_at: new Date(Date.now() - 3600_000).toISOString(), contact_kind: null, tambien_familia: false,
        }],
        whatsapp_template_status: [{
            integration_id: 'i-1', name: 'informe_pruebas_listo', language: 'es_CO', category: 'UTILITY', status: 'APPROVED', waba_id: 'w-1',
            components: [{ type: 'HEADER', format: 'DOCUMENT' }, { type: 'BODY', text: 'Informe de {{1}} en {{2}} ({{3}}).' }],
        }],
        bateria_envios: [],
    };
    h.visibles = { bateria_aspirantes: [aspirante] };
    h.nivel = 'admin';
    h.integracion = INTEG;
    h.consentimiento = 'ok';
    h.subida = { ok: true, mediaId: 'media-1' };
    h.envio = { ok: true, waMessageId: 'wamid.1' };
    h.payloads = [];
    h.subidas = [];
    h.rpcs = [];
    reiniciarCuposEnvio();
}

let server: http.Server;
let base = '';
beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1/bateria', router);
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/bateria`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => sembrar());

const enviar = (cuerpo: any = {}, token = 'Bearer valido', sufijo = '') => fetch(`${base}/aspirantes/${ASP}/whatsapp${sufijo}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: token }, body: JSON.stringify(cuerpo),
});

describe('POST /aspirantes/:id/whatsapp — quién y qué', () => {
    it('sin sesión: 401', async () => {
        expect((await enviar({}, '')).status).toBe(401);
    });
    it('un aspirante que la RLS no deja ver: 404, sin tocar Meta', async () => {
        h.visibles = { bateria_aspirantes: [] };
        expect((await enviar()).status).toBe(404);
        expect(h.subidas).toHaveLength(0);
    });
    it('un entrenador no envía: 403', async () => {
        h.nivel = 'coach';
        expect((await enviar()).status).toBe(403);
        expect(h.payloads).toHaveLength(0);
    });
    it('un borrador no sale del club: 409 no_cerrado', async () => {
        sembrar('borrador');
        const r = await enviar();
        expect(r.status).toBe(409);
        expect((await r.json()).error).toBe('no_cerrado');
        expect(h.subidas).toHaveLength(0);
    });
    it('batería oculta para la familia: tampoco se envía por fuera', async () => {
        h.tablas.bateria_definiciones[0].visible_familia = false;
        const r = await enviar();
        expect(r.status).toBe(409);
        expect((await r.json()).error).toBe('no_visible_familia');
    });
});

describe('POST /aspirantes/:id/whatsapp — por dónde sale', () => {
    it('ventana abierta: sube el PDF a Meta y lo manda como documento', async () => {
        const r = await enviar();
        expect(r.status).toBe(201);
        expect(await r.json()).toMatchObject({ ok: true, via: 'ventana' });
        expect(h.subidas[0]).toMatchObject({ mime: 'application/pdf' });
        expect(h.subidas[0].bytes).toBeGreaterThan(500);
        expect(h.payloads[0]).toMatchObject({ to: '573001112233', type: 'document', document: { id: 'media-1' } });
        // Ni el documento ni el teléfono viajan en el texto.
        expect(JSON.stringify(h.payloads[0])).not.toContain('1020304050');
        expect(h.tablas.bateria_envios[0]).toMatchObject({ via: 'ventana', estado: 'enviado', resultado_id: RES, aspirante_id: ASP, enviado_por: 'u-1' });
        expect(JSON.stringify(h.tablas.bateria_envios[0])).not.toContain('3001112233');
        expect(h.rpcs.find((x) => x.fn === 'wa_record_outbound_message')?.args.p_type).toBe('document');
    });
    it('ventana cerrada: plantilla con el PDF en el encabezado', async () => {
        h.tablas.whatsapp_conversations[0].last_inbound_at = new Date(Date.now() - 48 * 3600_000).toISOString();
        const r = await enviar();
        expect(r.status).toBe(201);
        expect((await r.json()).via).toBe('plantilla');
        expect(h.payloads[0].type).toBe('template');
        expect(h.payloads[0].template.components[0].parameters[0].document.id).toBe('media-1');
        expect(h.payloads[0].template.components[1].parameters.map((p: any) => p.text))
            .toEqual(['Mariana Ejemplo', 'Club de Prueba', 'Convocatoria Suba']);
    });
    it('ventana cerrada sin consentimiento: NO envía y ofrece el envío a mano', async () => {
        h.tablas.whatsapp_conversations = [];
        h.consentimiento = 'sin_consentimiento';
        const r = await enviar();
        expect(r.status).toBe(200);
        const j = await r.json();
        expect(j).toMatchObject({ ok: false, via: 'manual', motivo: 'sin_consentimiento' });
        expect(j.wa_me).toContain('https://wa.me/573001112233?text=');
        expect(h.subidas).toHaveLength(0);
        expect(h.payloads).toHaveLength(0);
        expect(h.tablas.bateria_envios).toHaveLength(0);
    });
    it('plantilla sin aprobar: manual', async () => {
        h.tablas.whatsapp_conversations = [];
        h.tablas.whatsapp_template_status[0].status = 'PENDING';
        expect((await (await enviar()).json()).motivo).toBe('sin_plantilla');
    });
    it('escuela sin WhatsApp conectado: manual', async () => {
        h.integracion = null;
        expect((await (await enviar()).json()).motivo).toBe('sin_integracion');
    });
    it('Meta rechaza: queda como fallido y ofrece el envío a mano', async () => {
        h.envio = { ok: false, error: '(#131042) problema de pago' };
        const j = await (await enviar()).json();
        expect(j).toMatchObject({ ok: false, via: 'manual', motivo: 'envio_fallido' });
        expect(h.tablas.bateria_envios[0]).toMatchObject({ estado: 'fallido' });
    });
    it('no repite por descuido: 409 ya_enviado, y con reenviar sí', async () => {
        expect((await enviar()).status).toBe(201);
        const r2 = await enviar();
        expect(r2.status).toBe(409);
        expect((await r2.json()).error).toBe('ya_enviado');
        expect((await enviar({ reenviar: true })).status).toBe(201);
        expect(h.payloads).toHaveLength(2);
    });
});

describe('POST /aspirantes/:id/whatsapp/manual', () => {
    it('deja constancia sin mandar nada', async () => {
        const r = await enviar({}, 'Bearer valido', '/manual');
        expect(r.status).toBe(201);
        expect(h.tablas.bateria_envios[0]).toMatchObject({ via: 'manual', estado: 'enviado' });
        expect(h.payloads).toHaveLength(0);
    });
    it('un entrenador no lo marca', async () => {
        h.nivel = 'coach';
        expect((await enviar({}, 'Bearer valido', '/manual')).status).toBe(403);
    });
});
