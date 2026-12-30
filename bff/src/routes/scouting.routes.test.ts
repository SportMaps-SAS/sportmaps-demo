/**
 * Scouting — rutas privadas y públicas. Sin red: la base, el cliente del usuario y la sesión van simulados;
 * el token, los hashes y el montaje son los reales.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import crypto from 'crypto';
import express from 'express';

const h = vi.hoisted(() => ({
    env: (() => {
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'llave-de-prueba';
        process.env.FRONTEND_URL = 'https://app.ejemplo.test/';
        process.env.BFF_PUBLIC_URL = 'https://bff.ejemplo.test';
        delete process.env.SCOUTING_HASH_SALT;
        return true;
    })(),
    nivel: 'familia' as string,
    admin: true,
    // respuestas de RPC (service_role y usuario)
    svc: {} as Record<string, any>,
    usr: {} as Record<string, any>,
    svcCalls: [] as Array<{ fn: string; args: any }>,
    usrCalls: [] as Array<{ fn: string; args: any }>,
    // tablas (service_role y usuario)
    tablas: {} as Record<string, { data: any; error?: any }>,
    tablasUsr: {} as Record<string, { data: any; error?: any }>,
    inserts: [] as Array<{ t: string; fila: any }>,
    insertError: null as any,
    armados: [] as any[],
    pdfs: [] as any[],
    snapshot: null as any,
}));

const ESCUELA = 'e0000000-0000-4000-8000-000000000001';
const NINO = 'd0000000-0000-4000-8000-000000000001';
const EVAL = 'b0000000-0000-4000-8000-0000000000e1';
const ENLACE = 'a0000000-0000-4000-8000-0000000000a1';

function constructor(tablas: Record<string, { data: any; error?: any }>, t: string, insertar: boolean) {
    const r = () => tablas[t] ?? { data: null };
    const b: any = {
        select: () => b, eq: () => b, in: () => b, order: () => b, limit: () => b,
        insert: (fila: any) => { h.inserts.push({ t, fila }); return Promise.resolve({ error: insertar ? h.insertError : null }); },
        maybeSingle: () => Promise.resolve({ data: Array.isArray(r().data) ? r().data[0] ?? null : r().data, error: r().error ?? null }),
        then: (ok: any, ko: any) => Promise.resolve({ data: r().data, error: r().error ?? null }).then(ok, ko),
    };
    return b;
}

vi.mock('../config/supabase', () => ({
    supabase: {
        rpc: async (fn: string, args: any) => {
            h.svcCalls.push({ fn, args });
            if (fn === 'autopay_admin_school_ids_for') return { data: h.admin ? [ESCUELA] : [], error: null };
            return h.svc[fn] ?? { data: null, error: null };
        },
        from: (t: string) => constructor(h.tablas, t, true),
    },
    SUPABASE_URL: 'http://x', SUPABASE_ANON_KEY: 'k',
}));
vi.mock('../utils/userClient', () => ({
    userClient: () => ({
        rpc: async (fn: string, args: any) => {
            h.usrCalls.push({ fn, args });
            if (fn === 'ficha_jugador_puede_ver') return { data: h.nivel, error: null };
            if (fn === 'ficha_jugador_familia_ve_media') return { data: true, error: null };
            return h.usr[fn] ?? { data: null, error: null };
        },
        from: (t: string) => constructor(h.tablasUsr, t, false),
    }),
}));
vi.mock('./bateria.routes', () => ({
    requireSesion: (req: any, res: any, next: any) => {
        if (req.headers.authorization !== 'Bearer valido') return res.status(401).json({ error: 'Token de autorización requerido.' });
        req.user = { id: 'u-1', email: 'familia@correo.test' };
        next();
    },
}));
vi.mock('../services/scouting.service', async (orig) => ({
    ...(await orig<typeof import('../services/scouting.service')>()),
    armarSnapshot: vi.fn(async (_db: any, p: any) => { h.armados.push(p); return h.snapshot; }),
    dibujarDesdeSnapshot: vi.fn(async (_s: any, o: any) => { h.pdfs.push(o); return Buffer.from('%PDF-1.4 prueba'); }),
}));

const { default: router, scoutingPublicoRouter } = await import('./scouting.routes');
const { hashToken, nuevoToken, snapshotSha256, TEXTO_SHA256, POLICY_VERSION } = await import('../services/scouting.service');

let server: http.Server;
let base: string;
beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1/public/scouting', scoutingPublicoRouter);
    app.use('/api/v1/scouting', router);
    app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: 'boom', stack: String(err?.stack ?? '') }));
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const SNAP = {
    version: 1, generado_en: '2026-12-30T10:00:00Z', secciones: ['progreso'],
    club: { nombre: 'Club Ejemplo', logo_url: null, color_primario: '#1c5c34', color_secundario: '#ff8833' },
    deportista: { nombre: 'Mateo Ejemplo', edad: 13, categoria: 'Sub-14', deporte: 'futbol', nacimiento: { mes: 5, anio: 2013 } },
};
const CONSENT = { acepto: true, texto_sha256: TEXTO_SHA256, snapshot_sha256: snapshotSha256(SNAP as any) };
const CUERPO = { secciones: ['progreso'], dias: 7, ...CONSENT };
const ESTADO_OK = { data: { puede: true, motivo: null, evaluacion_id: EVAL, edad_minima: 12 }, error: null };

beforeEach(() => {
    h.nivel = 'familia'; h.admin = true;
    h.svc = { scouting_estado_para_compartir: ESTADO_OK, scouting_crear_enlace: { data: { ok: true, id: ENLACE, expira_en: '2027-01-29T00:00:00Z' }, error: null } };
    h.usr = {};
    h.svcCalls = []; h.usrCalls = []; h.inserts = []; h.insertError = null; h.armados = []; h.pdfs = [];
    h.snapshot = SNAP;
    h.tablas = {
        children: { data: { school_id: ESCUELA } },
        school_settings: { data: { scouting_enabled: true } },
        scouting_perfiles: { data: { posicion_secundaria: 'Extremo', aporta: 'a', mirar: 'm', disponibilidad: 'd', situacion: 's' } },
        scouting_contactos: { data: { nombre: 'Laura', cargo: 'Coord', correo: 'c@club.test', telefono: '300' } },
    };
    h.tablasUsr = {};
});

async function llamar(metodo: string, ruta: string, body?: unknown, token: string | null = 'valido', extra: Record<string, string> = {}) {
    const r = await fetch(`${base}${ruta}`, {
        method: metodo,
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const buf = Buffer.from(await r.arrayBuffer());
    let json: any = null;
    try { json = JSON.parse(buf.toString()); } catch { /* binario */ }
    return { status: r.status, json, buf, h: r.headers };
}
const priv = (r = '') => `/api/v1/scouting/child/${NINO}${r}`;

describe('privado: sesión y autorización por rol', () => {
    it('sin sesión → 401 en todas', async () => {
        expect((await llamar('GET', priv('/estado'), undefined, null)).status).toBe(401);
        expect((await llamar('POST', priv('/vista-previa'), {}, null)).status).toBe(401);
        expect((await llamar('POST', priv('/enlaces'), {}, null)).status).toBe(401);
        expect((await llamar('PUT', priv('/perfil'), {}, null)).status).toBe(401);
        expect((await llamar('DELETE', `/api/v1/scouting/enlaces/${ENLACE}`, undefined, null)).status).toBe(401);
        expect((await llamar('GET', `/api/v1/scouting/enlaces/${ENLACE}/aperturas`, undefined, null)).status).toBe(401);
        expect((await llamar('GET', `/api/v1/scouting/contacto?school_id=${ESCUELA}`, undefined, null)).status).toBe(401);
    });

    it('sin relación con el deportista (nivel ninguno) → 404 y no se consulta nada', async () => {
        h.nivel = 'ninguno';
        expect((await llamar('GET', priv('/estado'))).status).toBe(404);
        expect((await llamar('POST', priv('/enlaces'), CUERPO)).status).toBe(404);
        expect(h.svcCalls.filter((c) => c.fn.startsWith('scouting_'))).toEqual([]);
    });

    it('tipo o id inválidos → 404', async () => {
        expect((await llamar('GET', `/api/v1/scouting/robot/${NINO}/estado`)).status).toBe(404);
        expect((await llamar('GET', '/api/v1/scouting/child/no-uuid/estado')).status).toBe(404);
    });

    it('perfil: la familia no lo redacta (403, sin RPC); el entrenador sí, con el CLIENTE DEL USUARIO y la escuela de la ficha', async () => {
        h.usr = { scouting_guardar_perfil: { data: { ok: true }, error: null } };
        const b = { posicion_secundaria: 'Extremo', aporta: 'a', mirar: 'm', disponibilidad: 'd', situacion: 's', school_id: 'otra-escuela' };
        expect((await llamar('PUT', priv('/perfil'), b)).status).toBe(403);
        expect(h.usrCalls.some((c) => c.fn === 'scouting_guardar_perfil')).toBe(false);

        h.nivel = 'coach';
        const r = await llamar('PUT', priv('/perfil'), b);
        expect(r.status).toBe(200);
        expect(r.json).toEqual({ ok: true });
        const c = h.usrCalls.find((x) => x.fn === 'scouting_guardar_perfil')!;
        expect(c.args).toMatchObject({ p_school: ESCUELA, p_st: 'child', p_sid: NINO, p_aporta: 'a' });
        expect(h.svcCalls.some((x) => x.fn === 'scouting_guardar_perfil')).toBe(false);
    });

    it('perfil: forbidden de la RPC → 403; club con scouting apagado → 403 no_habilitado sin llamar la RPC', async () => {
        h.nivel = 'admin';
        h.usr = { scouting_guardar_perfil: { data: { ok: false, error: 'forbidden' }, error: null } };
        expect((await llamar('PUT', priv('/perfil'), { aporta: 'x' })).status).toBe(403);
        h.usrCalls = [];
        h.tablas.school_settings = { data: { scouting_enabled: false } };
        const r = await llamar('PUT', priv('/perfil'), { aporta: 'x' });
        expect(r.status).toBe(403);
        expect(r.json.error).toBe('no_habilitado');
        expect(h.usrCalls.some((c) => c.fn === 'scouting_guardar_perfil')).toBe(false);
    });

    it('perfil con textos demasiado largos → 400', async () => {
        h.nivel = 'coach';
        expect((await llamar('PUT', priv('/perfil'), { aporta: 'x'.repeat(601) })).status).toBe(400);
    });

    it('contacto: solo administración (GET y PUT); la RPC corre con el usuario', async () => {
        h.admin = false;
        expect((await llamar('GET', `/api/v1/scouting/contacto?school_id=${ESCUELA}`)).status).toBe(403);
        expect((await llamar('PUT', `/api/v1/scouting/contacto?school_id=${ESCUELA}`, { nombre: 'Laura' })).status).toBe(403);
        h.admin = true;
        h.usr = { scouting_guardar_contacto: { data: { ok: true }, error: null } };
        const g = await llamar('GET', `/api/v1/scouting/contacto?school_id=${ESCUELA}`);
        expect(g.json.contacto.nombre).toBe('Laura');
        const p = await llamar('PUT', `/api/v1/scouting/contacto?school_id=${ESCUELA}`, { nombre: 'Laura', cargo: 'Coord', correo: 'c@club.test', telefono: '300' });
        expect(p.json).toEqual({ ok: true });
        expect(h.usrCalls.find((c) => c.fn === 'scouting_guardar_contacto')!.args).toMatchObject({ p_school: ESCUELA, p_nombre: 'Laura' });
        expect((await llamar('PUT', `/api/v1/scouting/contacto?school_id=${ESCUELA}`, { nombre: 'L', correo: 'no-es-correo' })).status).toBe(400);
        expect((await llamar('GET', '/api/v1/scouting/contacto')).status).toBe(400);
    });
});

describe('GET estado', () => {
    it('club con scouting apagado → habilitado:false y nada más (inerte)', async () => {
        h.svc.scouting_estado_para_compartir = { data: { puede: false, motivo: 'no_habilitado' }, error: null };
        const r = await llamar('GET', priv('/estado'));
        expect(r.status).toBe(200);
        expect(r.json).toMatchObject({ habilitado: false, puede: false, motivo: 'no_habilitado', perfil: null, contacto: null, enlaces: [] });
    });

    it('habilitado: forma del contrato, con aperturas contadas; el actor de la RPC es el usuario autenticado', async () => {
        h.tablasUsr = {
            scouting_enlaces: { data: [{ id: ENLACE, etiqueta: 'Club X', secciones: ['progreso'], created_at: '2026-12-30T00:00:00Z', expira_en: '2027-01-29T00:00:00Z', revocado_en: null }] },
            scouting_aperturas: { data: [{ enlace_id: ENLACE, visto_en: '2026-12-31T10:00:00Z' }, { enlace_id: ENLACE, visto_en: '2027-01-02T10:00:00Z' }] },
        };
        const r = await llamar('GET', priv('/estado'));
        expect(r.status).toBe(200);
        expect(r.json).toMatchObject({ habilitado: true, puede: true, motivo: null, evaluacion_id: EVAL, edad_minima: 12 });
        expect(r.json.perfil.aporta).toBe('a');
        expect(r.json.contacto.nombre).toBe('Laura');
        expect(r.json.enlaces).toEqual([expect.objectContaining({ id: ENLACE, etiqueta: 'Club X', aperturas: 2, ultima_apertura: '2027-01-02T10:00:00Z' })]);
        expect(r.h.get('cache-control')).toBe('no-store');
        const rpc = h.svcCalls.find((c) => c.fn === 'scouting_estado_para_compartir')!;
        expect(rpc.args).toMatchObject({ p_actor: 'u-1', p_school: ESCUELA, p_st: 'child', p_sid: NINO });
    });

    it('un perfil adulto toma la escuela de sus inscripciones; no de un id arbitrario', async () => {
        h.tablas.enrollments = { data: [{ school_id: ESCUELA, status: 'active', created_at: '2026-01-01' }] };
        const r = await llamar('GET', `/api/v1/scouting/profile/${NINO}/estado?school_id=e0000000-0000-4000-8000-00000000ffff`);
        expect(r.status).toBe(200);
        expect(h.svcCalls.find((c) => c.fn === 'scouting_estado_para_compartir')!.args.p_school).toBe(ESCUELA);
    });
});

describe('POST enlaces / vista previa', () => {
    const cuerpo = { secciones: ['progreso', 'contacto'], dias: 30, etiqueta: 'Club X', ...CONSENT };

    it('crea: el actor es SIEMPRE el usuario de la sesión, aunque el body traiga otro; el snapshot lo arma el BFF', async () => {
        const r = await llamar('POST', priv('/enlaces'), { ...cuerpo, p_actor: 'otro-usuario', actor: 'otro-usuario', actor_id: 'otro-usuario', school_id: 'otra', snapshot: { hack: true } });
        expect(r.status).toBe(201);
        const rpc = h.svcCalls.find((c) => c.fn === 'scouting_crear_enlace')!;
        expect(rpc.args.p_actor).toBe('u-1');
        expect(rpc.args.p_school).toBe(ESCUELA);
        expect(rpc.args.p_snapshot).toEqual(SNAP);
        expect(JSON.stringify(rpc.args)).not.toContain('hack');
        expect(JSON.stringify(rpc.args)).not.toContain('otro-usuario');
        expect(rpc.args).toMatchObject({ p_dias: 30, p_etiqueta: 'Club X', p_evaluacion: EVAL, p_secciones: ['progreso', 'contacto'] });
        expect(h.armados[0]).toMatchObject({ schoolId: ESCUELA, evaluacionId: EVAL, verMedia: true });
    });

    it('token de 32 bytes: solo se guarda el sha256; el token en claro se devuelve una vez y la URL apunta al frontend', async () => {
        const r = await llamar('POST', priv('/enlaces'), cuerpo);
        expect(r.json.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        const rpc = h.svcCalls.find((c) => c.fn === 'scouting_crear_enlace')!;
        expect(rpc.args.p_token_hash).toBe(crypto.createHash('sha256').update(r.json.token).digest('hex'));
        expect(JSON.stringify(rpc.args)).not.toContain(r.json.token);
        expect(r.json.url).toBe(`https://app.ejemplo.test/scouting/${r.json.token}`);
        expect(r.json).toMatchObject({ id: ENLACE, expira_en: '2027-01-29T00:00:00Z' });
        expect(rpc.args.p_policy_version).toBeTruthy();
        expect(rpc.args.p_texto_sha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it('motivos de la RPC: no_es_titular/no_habilitado → 403; demasiados_enlaces → 429; otros → 409 con el motivo', async () => {
        h.svc.scouting_estado_para_compartir = { data: { puede: false, motivo: 'no_es_titular' }, error: null };
        expect((await llamar('POST', priv('/enlaces'), cuerpo)).status).toBe(403);
        h.svc.scouting_estado_para_compartir = { data: { puede: false, motivo: 'no_habilitado' }, error: null };
        expect((await llamar('POST', priv('/enlaces'), cuerpo)).status).toBe(403);
        h.svc.scouting_estado_para_compartir = { data: { puede: false, motivo: 'edad_minima', edad_minima: 12 }, error: null };
        const e = await llamar('POST', priv('/enlaces'), cuerpo);
        expect(e.status).toBe(409);
        expect(e.json).toMatchObject({ error: 'edad_minima', edad_minima: 12 });
        h.svc.scouting_estado_para_compartir = ESTADO_OK;
        h.svc.scouting_crear_enlace = { data: { ok: false, error: 'demasiados_enlaces' }, error: null };
        const t = await llamar('POST', priv('/enlaces'), cuerpo);
        expect(t.status).toBe(429);
        expect(t.json.error).toBe('demasiados_enlaces');
        expect(h.armados.length).toBeGreaterThan(0);
    });

    it('cuando no se puede compartir no se arma ni se crea nada', async () => {
        h.svc.scouting_estado_para_compartir = { data: { puede: false, motivo: 'sin_evaluacion_firmada' }, error: null };
        const r = await llamar('POST', priv('/enlaces'), cuerpo);
        expect(r.status).toBe(409);
        expect(h.armados).toEqual([]);
        expect(h.svcCalls.some((c) => c.fn === 'scouting_crear_enlace')).toBe(false);
    });

    it('validación: días distintos de 7/30/90, secciones vacías o desconocidas → 400', async () => {
        expect((await llamar('POST', priv('/enlaces'), { ...cuerpo, dias: 45 })).status).toBe(400);
        expect((await llamar('POST', priv('/enlaces'), { ...cuerpo, secciones: [] })).status).toBe(400);
        expect((await llamar('POST', priv('/enlaces'), { ...cuerpo, secciones: ['salud'] })).status).toBe(400);
        expect(h.svcCalls.some((c) => c.fn === 'scouting_crear_enlace')).toBe(false);
    });

    it('sin FRONTEND_URL no se puede devolver el enlace → 503 y NO se crea (el token se perdería)', async () => {
        const antes = process.env.FRONTEND_URL;
        delete process.env.FRONTEND_URL;
        try {
            expect((await llamar('POST', priv('/enlaces'), cuerpo)).status).toBe(503);
            expect(h.svcCalls.some((c) => c.fn === 'scouting_crear_enlace')).toBe(false);
        } finally { process.env.FRONTEND_URL = antes; }
    });

    it('consentimiento: sin acepto, con texto distinto o con huella de otro snapshot → no se crea nada (400/409 vista_previa_desactualizada)', async () => {
        expect((await llamar('POST', priv('/enlaces'), { ...cuerpo, acepto: false })).status).toBe(400);
        const { acepto: _a, ...sinAcepto } = cuerpo;
        expect((await llamar('POST', priv('/enlaces'), sinAcepto)).status).toBe(400);
        const t = await llamar('POST', priv('/enlaces'), { ...cuerpo, texto_sha256: 'a'.repeat(64) });
        expect(t.status).toBe(409);
        expect(t.json.error).toBe('vista_previa_desactualizada');
        const s = await llamar('POST', priv('/enlaces'), { ...cuerpo, snapshot_sha256: 'b'.repeat(64) });
        expect(s.status).toBe(409);
        expect(s.json.error).toBe('vista_previa_desactualizada');
        // si cambió lo que se rearma (otro dato), la huella vieja ya no vale
        h.snapshot = { ...SNAP, deportista: { ...SNAP.deportista, edad: 14 } };
        expect((await llamar('POST', priv('/enlaces'), cuerpo)).status).toBe(409);
        expect(h.svcCalls.some((c) => c.fn === 'scouting_crear_enlace')).toBe(false);
    });

    it('la huella ignora generado_en y el orden de las claves', () => {
        const a = snapshotSha256(SNAP as any);
        expect(snapshotSha256({ ...SNAP, generado_en: '2030-01-01T00:00:00Z' } as any)).toBe(a);
        const { club, ...resto } = SNAP;
        expect(snapshotSha256({ club, ...resto } as any)).toBe(a);
    });

    it('vista previa: devuelve el snapshot y NO crea nada', async () => {
        const r = await llamar('POST', priv('/vista-previa'), { secciones: ['progreso'] });
        expect(r.status).toBe(200);
        expect(r.json).toEqual({ snapshot: SNAP, snapshot_sha256: snapshotSha256(SNAP as any), texto_sha256: TEXTO_SHA256, policy_version: POLICY_VERSION });
        expect(h.svcCalls.some((c) => c.fn === 'scouting_crear_enlace')).toBe(false);
        expect(h.armados[0].secciones).toEqual(['progreso']);
    });
});

describe('DELETE enlaces y aperturas', () => {
    it('revoca con el cliente del usuario; no existe/no es suyo → 404', async () => {
        h.usr = { scouting_revocar_enlace: { data: { ok: true }, error: null } };
        const r = await llamar('DELETE', `/api/v1/scouting/enlaces/${ENLACE}`);
        expect(r.json).toEqual({ ok: true });
        expect(h.usrCalls.find((c) => c.fn === 'scouting_revocar_enlace')!.args).toEqual({ p_enlace: ENLACE });
        expect(h.svcCalls.some((c) => c.fn === 'scouting_revocar_enlace')).toBe(false);
        h.usr = { scouting_revocar_enlace: { data: { ok: false, error: 'no_encontrado' }, error: null } };
        expect((await llamar('DELETE', `/api/v1/scouting/enlaces/${ENLACE}`)).status).toBe(404);
        expect((await llamar('DELETE', '/api/v1/scouting/enlaces/xx')).status).toBe(404);
    });

    it('aperturas: forma del contrato y SIN ip_hash/ua_hash/correo; enlace ajeno (RLS no lo deja ver) → 404', async () => {
        h.tablasUsr = {
            scouting_enlaces: { data: { id: ENLACE } },
            scouting_aperturas: { data: [{ accion: 'abrio', visitante_nombre: 'Ana', visitante_org: 'Club Z', visto_en: '2027-01-01T00:00:00Z', ip_hash: 'x'.repeat(64), ua_hash: 'y'.repeat(64), visitante_correo: 'ana@z.test' }] },
        };
        const r = await llamar('GET', `/api/v1/scouting/enlaces/${ENLACE}/aperturas`);
        expect(r.json).toEqual({ aperturas: [{ accion: 'abrio', visitante_nombre: 'Ana', visitante_organizacion: 'Club Z', created_at: '2027-01-01T00:00:00Z' }] });
        expect(JSON.stringify(r.json)).not.toMatch(/ip_hash|ua_hash|ana@z/);
        h.tablasUsr.scouting_enlaces = { data: null };
        expect((await llamar('GET', `/api/v1/scouting/enlaces/${ENLACE}/aperturas`)).status).toBe(404);
    });
});

describe('tolerancia a migración no aplicada', () => {
    const ausente = (code: string) => ({ data: null, error: { code, message: 'function public.scouting_estado_para_compartir does not exist', details: 'secreto-interno' } });

    it('RPC/tabla ausente (42883, 42P01, PGRST202, PGRST205) → 503 scouting_no_disponible, sin detalles ni stack', async () => {
        for (const code of ['42883', '42P01', 'PGRST202', 'PGRST205']) {
            h.svc.scouting_estado_para_compartir = ausente(code);
            for (const r of [await llamar('GET', priv('/estado')), await llamar('POST', priv('/enlaces'), CUERPO), await llamar('POST', priv('/vista-previa'), { secciones: ['progreso'] })]) {
                expect(r.status).toBe(503);
                expect(r.json).toEqual({ error: 'scouting_no_disponible' });
            }
        }
    });

    it('revocar y guardar con RPC ausente → 503; error desconocido → 500 genérico sin filtrar', async () => {
        h.usr = { scouting_revocar_enlace: ausente('PGRST202') };
        expect((await llamar('DELETE', `/api/v1/scouting/enlaces/${ENLACE}`)).json).toEqual({ error: 'scouting_no_disponible' });
        h.usr = { scouting_revocar_enlace: { data: null, error: { code: 'XX000', message: 'falla-secreta' } } };
        const r = await llamar('DELETE', `/api/v1/scouting/enlaces/${ENLACE}`);
        expect(r.status).toBe(500);
        expect(JSON.stringify(r.json)).not.toContain('falla-secreta');
    });

    it('columna scouting_enabled ausente (42703) al guardar el perfil → 503', async () => {
        h.nivel = 'coach';
        h.tablas.school_settings = { data: null, error: { code: '42703', message: 'column scouting_enabled does not exist' } };
        expect((await llamar('PUT', priv('/perfil'), { aporta: 'x' })).json).toEqual({ error: 'scouting_no_disponible' });
    });
});

// ---------------------------------------------------------------------------
// Público
// ---------------------------------------------------------------------------

describe('público: entrar y PDF', () => {
    const TOKEN = nuevoToken();
    const vigente = { id: ENLACE, snapshot: SNAP, expira_en: new Date(Date.now() + 86_400_000).toISOString(), revocado_en: null };
    const pub = (t: string, r: string) => `/api/v1/public/scouting/${t}${r}`;
    const entrar = (t = TOKEN, body: any = { nombre: 'Ana Ojeadora', organizacion: 'Club Z', email: 'ana@z.test', acepto: true }, extra: Record<string, string> = {}) =>
        llamar('POST', pub(t, '/entrar'), body, null, extra);

    beforeEach(() => { h.tablas.scouting_enlaces = { data: vigente }; });

    it('token válido + identificación + acepto → snapshot, club, expira_en y pdf_url; sin sesión; no-store y noindex', async () => {
        const r = await entrar();
        expect(r.status).toBe(200);
        expect(r.json.snapshot).toEqual(SNAP);
        expect(r.json.club).toEqual({ nombre: 'Club Ejemplo', logo_url: null });
        expect(r.json.expira_en).toBe(vigente.expira_en);
        expect(r.json.pdf_url).toBe(`https://bff.ejemplo.test/api/v1/public/scouting/${TOKEN}/pdf?nombre=Ana%20Ojeadora`);
        expect(r.h.get('cache-control')).toBe('no-store');
        expect(r.h.get('x-robots-tag')).toBe('noindex, nofollow');
    });

    it("registra la apertura 'abrio' con HASH de IP y agente: ni la IP ni el agente quedan en claro", async () => {
        await entrar(TOKEN, undefined, { 'user-agent': 'AgenteRaro/9.9' });
        const ins = h.inserts.find((i) => i.t === 'scouting_aperturas')!;
        expect(ins.fila).toMatchObject({ enlace_id: ENLACE, accion: 'abrio', visitante_nombre: 'Ana Ojeadora', visitante_org: 'Club Z', visitante_correo: 'ana@z.test', acepto_condiciones: true });
        expect(ins.fila.ip_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(ins.fila.ua_hash).toMatch(/^[0-9a-f]{64}$/);
        const todo = JSON.stringify(ins.fila);
        expect(todo).not.toContain('127.0.0.1');
        expect(todo).not.toContain('AgenteRaro');
        expect(todo).not.toContain(TOKEN);
    });

    it('si no se puede registrar quién abrió, NO se entrega la ficha', async () => {
        h.insertError = { code: '23514', message: 'falla' };
        const r = await entrar();
        expect(r.status).toBe(500);
        expect(r.json.snapshot).toBeUndefined();
    });

    it('token inexistente, vencido, revocado o con formato malo → el MISMO 404 (cuerpo y cabeceras)', async () => {
        const casos: Array<[string, any]> = [
            [TOKEN, { data: null }],
            [TOKEN, { data: { ...vigente, expira_en: new Date(Date.now() - 1000).toISOString() } }],
            [TOKEN, { data: { ...vigente, revocado_en: '2026-12-31T00:00:00Z' } }],
            ['basura', { data: vigente }],
            ['a'.repeat(300), { data: vigente }],
        ];
        const vistos: any[] = [];
        for (const [t, tabla] of casos) {
            h.tablas.scouting_enlaces = tabla;
            const r = await entrar(t);
            vistos.push({ status: r.status, json: r.json, cache: r.h.get('cache-control'), robots: r.h.get('x-robots-tag') });
            const g = await llamar('GET', pub(t, '/pdf?nombre=Ana%20Ojeadora'), undefined, null);
            vistos.push({ status: g.status, json: g.json, cache: g.h.get('cache-control'), robots: g.h.get('x-robots-tag') });
        }
        for (const v of vistos) expect(v).toEqual({ status: 404, json: { error: 'no_encontrado' }, cache: 'no-store', robots: 'noindex, nofollow' });
        expect(h.inserts).toEqual([]);
    });

    it('cuerpo inválido (sin nombre/organización, correo malo, acepto false) → 400 igual para cualquier token', async () => {
        const malos = [{ organizacion: 'Z', acepto: true }, { nombre: 'Ana', acepto: true }, { nombre: 'Ana', organizacion: 'Z', email: 'no-correo', acepto: true }, { nombre: 'Ana', organizacion: 'Z', acepto: false }, { nombre: 'Ana', organizacion: 'Z' }];
        for (const b of malos) {
            expect((await entrar(TOKEN, b)).status).toBe(400);
            expect((await entrar('basura', b)).status).toBe(400);
        }
        expect(h.inserts).toEqual([]);
    });

    it('el correo es opcional', async () => {
        const r = await entrar(TOKEN, { nombre: 'Ana Ojeadora', organizacion: 'Club Z', acepto: true });
        expect(r.status).toBe(200);
        expect(h.inserts[0].fila.visitante_correo).toBeNull();
    });

    it('migración ausente en la ruta pública → 503 limpio', async () => {
        h.tablas.scouting_enlaces = { data: null, error: { code: '42P01', message: 'relation scouting_enlaces does not exist' } };
        const r = await entrar();
        expect(r.status).toBe(503);
        expect(r.json).toEqual({ error: 'scouting_no_disponible' });
    });

    it('club con scouting apagado → 404 uniforme (entrar y PDF), sin registrar nada', async () => {
        h.tablas.school_settings = { data: { scouting_enabled: false } };
        const r = await entrar();
        expect(r).toMatchObject({ status: 404, json: { error: 'no_encontrado' } });
        h.tablas.scouting_aperturas = { data: [{ id: 'ap-1' }] };
        expect((await llamar('GET', pub(TOKEN, '/pdf?nombre=Ana%20Ojeadora'), undefined, null)).status).toBe(404);
        expect(h.inserts).toEqual([]);
    });

    it('IP real de Cloudflare (cf-connecting-ip): es la que se hashea, y no queda en claro', async () => {
        const { hashConSal } = await import('../services/scouting.service');
        await entrar(TOKEN, undefined, { 'cf-connecting-ip': '203.0.113.7' });
        const f = h.inserts.find((i) => i.t === 'scouting_aperturas')!.fila;
        expect(f.ip_hash).toBe(hashConSal('203.0.113.7'));
        expect(JSON.stringify(f)).not.toContain('203.0.113.7');
    });

    it('PDF: sin nombre → 400; sin haber entrado con ese nombre → 404 uniforme; tras entrar → PDF desde el snapshot con el nombre del visitante y apertura "pdf"', async () => {
        expect((await llamar('GET', pub(TOKEN, '/pdf'), undefined, null)).status).toBe(400);

        h.tablas.scouting_aperturas = { data: [] };
        const sin = await llamar('GET', pub(TOKEN, '/pdf?nombre=Ana%20Ojeadora'), undefined, null);
        expect(sin).toMatchObject({ status: 404, json: { error: 'no_encontrado' } });
        expect(h.pdfs).toEqual([]);

        h.tablas.scouting_aperturas = { data: [{ id: 'ap-1' }] };
        const ok = await llamar('GET', pub(TOKEN, '/pdf?nombre=Ana%20Ojeadora'), undefined, null, { 'user-agent': 'AgenteRaro/9.9' });
        expect(ok.status).toBe(200);
        expect(ok.h.get('content-type')).toContain('application/pdf');
        expect(ok.h.get('cache-control')).toBe('no-store');
        expect(ok.h.get('x-robots-tag')).toBe('noindex, nofollow');
        expect(ok.buf.subarray(0, 5).toString()).toBe('%PDF-');
        expect(h.pdfs[0]).toMatchObject({ visitante: 'Ana Ojeadora', vence: vigente.expira_en });
        const ins = h.inserts.find((i) => i.t === 'scouting_aperturas')!;
        expect(ins.fila).toMatchObject({ enlace_id: ENLACE, accion: 'pdf', visitante_nombre: 'Ana Ojeadora' });
        expect(JSON.stringify(ins.fila)).not.toContain('AgenteRaro');
        expect(ins.fila.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    });
});

describe('hash del token', () => {
    it('la búsqueda es por sha256 del token (nunca por el token)', () => {
        const t = nuevoToken();
        expect(hashToken(t)).toBe(crypto.createHash('sha256').update(t).digest('hex'));
    });
});

describe('montaje en index.ts', () => {
    it('el router PÚBLICO va ANTES del reviewsRouter de /api/v1 (que exige sesión); el privado con generalLimiter', async () => {
        const { readFileSync } = await import('fs');
        const path = await import('path');
        const fuente = readFileSync(path.join(__dirname, '..', 'index.ts'), 'utf8');
        const publico = fuente.indexOf("app.use('/api/v1/public/scouting', scoutingPublicoRouter)");
        const resenas = fuente.indexOf("app.use('/api/v1', generalLimiter, reviewsRouter)");
        expect(publico).toBeGreaterThan(0);
        expect(resenas).toBeGreaterThan(0);
        expect(publico).toBeLessThan(resenas);
        expect(fuente).toContain("app.use('/api/v1/scouting', generalLimiter, scoutingRouter)");
    });
});
