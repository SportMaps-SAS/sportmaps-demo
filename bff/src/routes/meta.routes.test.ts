/**
 * meta.routes — router real, base y Graph API simuladas.
 *   · gates: conectar/opciones/selección/desconectar solo admin (D-CM6); la CM
 *     ve estado y métricas y puede «Actualizar ahora»; otra escuela → 403.
 *   · callback: state firmado; con una cuenta de cada una queda 'conectada' sola,
 *     con varias queda 'pendiente'; el token se guarda cifrado.
 *   · sync manual: 1 cada 30 min (429 con reintentar_en).
 *   · métricas: cruce con el embudo por ad_id y nunca montos (D-CM4).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

vi.hoisted(() => {
    process.env.WHATSAPP_TOKEN_ENC_KEY = 'a'.repeat(64);
});

const est = vi.hoisted(() => ({
    usuario: 'admin-a',
    roles: new Map<string, 'admin' | 'cm'>(),
    rpc: { data: [] as any[] | null, error: null as any },
}));

vi.mock('@supabase/supabase-js', () => ({
    createClient: () => ({ rpc: async () => ({ data: est.rpc.data, error: est.rpc.error }) }),
}));
vi.mock('../config/supabase', async () => {
    const h = await import('../services/meta-falsos.test-helpers');
    return { supabase: h.base.cliente, SUPABASE_URL: 'http://supabase', SUPABASE_ANON_KEY: 'anon' };
});
vi.mock('../middlewares/authMiddleware', () => ({
    requireAuth: (req: any, _res: any, next: any) => { req.user = { id: est.usuario }; next(); },
}));
vi.mock('./whatsapp-admin.routes', () => ({
    rolDeComunicacion: vi.fn(async (uid: string, sid: string) => est.roles.get(`${uid}|${sid}`) ?? null),
    administraEstaEscuela: vi.fn(async (uid: string, sid: string) => est.roles.get(`${uid}|${sid}`) === 'admin'),
}));

import router, { _limpiarOpcionesEnMemoria } from './meta.routes';
import { base, errorMeta, filtro, instalarMetaFalsa, respuestaMeta, type Llamada } from '../services/meta-falsos.test-helpers';
import { firmarState } from '../services/meta-graph.service';
import { decryptToken, encryptToken } from '../services/whatsapp.service';

const A = 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
const B = '22222222-2222-4222-8222-222222222222';
let server: http.Server;
let url = '';
let meta: ReturnType<typeof instalarMetaFalsa>;

const ENV = {
    META_APP_ID: 'app-1', META_APP_SECRET: 'secreto-app', BFF_PUBLIC_URL: 'https://bff.test', FRONTEND_URL: 'https://app.test',
};

beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1/meta', router);
    server = http.createServer(app);
    await new Promise<void>((ok) => server.listen(0, ok));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/meta`;
});
afterAll(() => { server.close(); });

/** Graph por defecto: una cuenta publicitaria y un Instagram; lo demás vacío. */
let cuentas: any[] = [];
let paginas: any[] = [];
function grafo(u: URL): Response {
    const p = u.pathname.replace(/^\/v[0-9.]+\//, '');
    if (p === 'oauth/access_token') {
        if (u.searchParams.get('grant_type') === 'fb_exchange_token') return respuestaMeta(200, { access_token: 'token-largo', expires_in: 5184000 });
        return respuestaMeta(200, { access_token: 'token-corto', expires_in: 3600 });
    }
    if (p === 'me') return respuestaMeta(200, { id: 'meta-user-1' });
    if (p === 'me/permissions') return respuestaMeta(200, { data: [{ permission: 'ads_read', status: 'granted' }, { permission: 'x', status: 'declined' }] });
    if (p === 'me/adaccounts') return respuestaMeta(200, { data: cuentas });
    if (p === 'me/accounts') return respuestaMeta(200, { data: paginas });
    return respuestaMeta(200, { data: [] });
}

beforeEach(() => {
    Object.assign(process.env, ENV);
    delete process.env.META_LOGIN_CONFIG_ID;
    base.reset();
    _limpiarOpcionesEnMemoria();
    est.usuario = 'admin-a';
    est.roles = new Map([[`admin-a|${A}`, 'admin'], [`cm-a|${A}`, 'cm']]);
    est.rpc = { data: [], error: null };
    cuentas = [{ account_id: '111', name: 'Cuenta Monster', currency: 'COP' }];
    paginas = [{ id: 'P1', name: 'Monster FC', instagram_business_account: { id: '17841', username: 'monsterfc' } }];
    meta = instalarMetaFalsa(grafo);
});
afterEach(() => { meta.restaurar(); });

const pedir = (p: string, init: RequestInit = {}) => meta.real(`${url}${p}`, {
    redirect: 'manual', ...init,
    headers: { authorization: 'Bearer jwt', 'content-type': 'application/json', ...(init.headers ?? {}) },
});
const escrituras = () => base.llamadas.filter((l) => l.op !== 'select');
const esperar = () => new Promise((r) => setTimeout(r, 30));

describe('gates', () => {
    it('la CM: 403 en conectar, opciones, selección y desconectar, sin escribir nada', async () => {
        est.usuario = 'cm-a';
        expect((await pedir(`/${A}/conectar`)).status).toBe(403);
        expect((await pedir(`/${A}/opciones`)).status).toBe(403);
        expect((await pedir(`/${A}/seleccion`, { method: 'POST', body: JSON.stringify({ ad_account_id: '111' }) })).status).toBe(403);
        expect((await pedir(`/${A}`, { method: 'DELETE' })).status).toBe(403);
        expect(escrituras()).toEqual([]);
        expect(meta.pedidos).toEqual([]);
    });
    it('la CM: 200 en estado, métricas y sincronizar', async () => {
        est.usuario = 'cm-a';
        base.responder = (l) => {
            if (l.tabla === 'meta_conexion' && l.op === 'select') {
                return { data: { school_id: A, estado: 'conectada', ad_account_id: '111', ig_user_id: null, token_encrypted: encryptToken('tok'), sync_manual_en: null }, error: null };
            }
            if (l.tabla === 'meta_conexion' && l.op === 'update') return { data: [{ school_id: A }], error: null };
            return { data: [], error: null };
        };
        const estado = await pedir(`/${A}/estado`);
        expect(estado.status).toBe(200);
        const cuerpo = await estado.json();
        expect(cuerpo).toMatchObject({ configurado: true, puede_administrar: false, estado: 'conectada' });
        expect(JSON.stringify(cuerpo)).not.toContain('token_encrypted');
        expect((await pedir(`/${A}/metricas?desde=2026-11-01&hasta=2026-11-30`)).status).toBe(200);
        expect((await pedir(`/${A}/sincronizar`, { method: 'POST' })).status).toBe(200);
    });
    it('el admin de la escuela A no entra a la escuela B', async () => {
        for (const [p, m] of [['/estado', 'GET'], ['/metricas', 'GET'], ['/conectar', 'GET'], ['/sincronizar', 'POST'], ['', 'DELETE']] as const) {
            expect((await pedir(`/${B}${p}`, { method: m })).status).toBe(403);
        }
        expect(escrituras()).toEqual([]);
    });
    it('id inválido: 400', async () => {
        expect((await pedir('/no-es-uuid/estado')).status).toBe(400);
    });
});

describe('sin variables de Meta', () => {
    it('conectar/opciones/sincronizar → 503 meta_no_configurado; estado sigue y dice configurado:false', async () => {
        delete process.env.META_APP_ID;
        for (const [p, m] of [['/conectar', 'GET'], ['/opciones', 'GET'], ['/sincronizar', 'POST']] as const) {
            const r = await pedir(`/${A}${p}`, { method: m });
            expect(r.status).toBe(503);
            expect((await r.json()).code).toBe('meta_no_configurado');
        }
        const r = await pedir(`/${A}/estado`);
        expect(r.status).toBe(200);
        expect(await r.json()).toMatchObject({ configurado: false, estado: 'sin_conexion', conectada: false });
    });
});

describe('conectar + callback', () => {
    it('conectar devuelve la URL del diálogo con state firmado', async () => {
        const r = await pedir(`/${A}/conectar`);
        expect(r.status).toBe(200);
        const u = new URL((await r.json()).url);
        expect(u.hostname).toBe('www.facebook.com');
        expect(u.searchParams.get('client_id')).toBe('app-1');
        expect(u.searchParams.get('redirect_uri')).toBe('https://bff.test/api/v1/meta/oauth/callback');
        expect(u.searchParams.get('state')).toMatch(/^[\w-]+\.[\w-]+$/);
    });

    const callback = (state: string, extra = '&code=CODE') => pedir(`/oauth/callback?state=${encodeURIComponent(state)}${extra}`);
    const upsertConexion = () => base.llamadas.find((l) => l.tabla === 'meta_conexion' && l.op === 'upsert') as Llamada;

    it('una cuenta de cada una: la elige sola, queda conectada y el token va cifrado', async () => {
        const r = await callback(firmarState({ schoolId: A, userId: 'admin-a' }, 'secreto-app'));
        expect(r.status).toBe(302);
        expect(r.headers.get('location')).toBe('https://app.test/whatsapp?tab=meta&meta=ok');
        const up = upsertConexion();
        expect(up.opciones).toEqual({ onConflict: 'school_id' });
        expect(up.payload).toMatchObject({
            school_id: A, conectado_por: 'admin-a', meta_user_id: 'meta-user-1', estado: 'conectada', scopes: ['ads_read'],
            ad_account_id: '111', ad_account_nombre: 'Cuenta Monster', moneda: 'COP',
            ig_user_id: '17841', ig_usuario: 'monsterfc', page_id: 'P1',
        });
        expect(up.payload.token_encrypted).toMatch(/^gcm:/);
        expect(up.payload.token_encrypted).not.toContain('token-largo');
        expect(decryptToken(up.payload.token_encrypted)).toBe('token-largo');
        await esperar();
    });
    it('varias cuentas publicitarias: queda pendiente y redirige a elegir; luego el admin elige', async () => {
        cuentas = [{ account_id: '111', name: 'Una', currency: 'COP' }, { account_id: '222', name: 'Otra', currency: 'USD' }];
        const r = await callback(firmarState({ schoolId: A, userId: 'admin-a' }, 'secreto-app'));
        expect(r.headers.get('location')).toBe('https://app.test/whatsapp?tab=meta&meta=elegir');
        const up = upsertConexion();
        expect(up.payload).toMatchObject({ estado: 'pendiente', ad_account_id: null, ig_user_id: null });

        // Las opciones quedaron en memoria: elegir no vuelve a listar en Meta.
        base.reset();
        base.responder = (l) => {
            if (l.tabla === 'meta_conexion' && l.op === 'select') return { data: { school_id: A, estado: 'pendiente', token_encrypted: up.payload.token_encrypted }, error: null };
            if (l.tabla === 'meta_conexion' && l.op === 'update') return { data: { school_id: A, estado: 'conectada', ad_account_id: '222' }, error: null };
            return { data: null, error: null };
        };
        const antes = meta.pedidos.length;
        const malo = await pedir(`/${A}/seleccion`, { method: 'POST', body: JSON.stringify({ ad_account_id: '999' }) });
        expect(malo.status).toBe(400);
        const ok = await pedir(`/${A}/seleccion`, { method: 'POST', body: JSON.stringify({ ad_account_id: 'act_222', ig_user_id: '17841' }) });
        expect(ok.status).toBe(200);
        expect((await ok.json()).sync).toBe('en_curso');
        const upd = base.llamadas.find((l) => l.op === 'update') as Llamada;
        expect(upd.payload).toMatchObject({ ad_account_id: '222', ad_account_nombre: 'Otra', moneda: 'USD', ig_user_id: '17841', page_id: 'P1', estado: 'conectada' });
        expect(meta.pedidos.slice(antes).filter((u) => u.pathname.includes('me/'))).toEqual([]);
        await esperar();
    });
    it('state alterado, vencido o de quien ya no es admin: error y no se habla con Meta', async () => {
        const st = firmarState({ schoolId: A, userId: 'admin-a' }, 'secreto-app');
        const r1 = await callback(st.slice(0, -2) + 'xx');
        expect(r1.headers.get('location')).toBe('https://app.test/whatsapp?tab=meta&meta=error&motivo=state_firma');
        const r2 = await callback(firmarState({ schoolId: A, userId: 'admin-a' }, 'secreto-app', Date.now() - 11 * 60 * 1000));
        expect(r2.headers.get('location')).toContain('motivo=state_vencido');
        const r3 = await callback(firmarState({ schoolId: A, userId: 'cm-a' }, 'secreto-app'));
        expect(r3.headers.get('location')).toContain('motivo=forbidden');
        expect(meta.pedidos).toEqual([]);
        expect(escrituras()).toEqual([]);
    });
    it('el usuario canceló en Meta: error cancelado', async () => {
        const r = await callback(firmarState({ schoolId: A, userId: 'admin-a' }, 'secreto-app'), '&error=access_denied');
        expect(r.headers.get('location')).toContain('meta=error&motivo=cancelado');
    });
});

describe('desconectar', () => {
    it('borra el token y deja desconectada; no toca métricas', async () => {
        const r = await pedir(`/${A}`, { method: 'DELETE' });
        expect(r.status).toBe(200);
        const ws = escrituras();
        expect(ws).toHaveLength(1);
        expect(ws[0]).toMatchObject({ tabla: 'meta_conexion', op: 'update' });
        expect(ws[0].payload).toMatchObject({ token_encrypted: null, estado: 'desconectada' });
    });
});

describe('sincronizar ahora', () => {
    it('ya hubo uno hace menos de 30 min: 429 con reintentar_en y no se llama a Meta', async () => {
        const hace10 = new Date(Date.now() - 10 * 60 * 1000).toISOString();
        base.responder = (l) => {
            if (l.tabla === 'meta_conexion' && l.op === 'select') {
                return { data: { school_id: A, estado: 'conectada', ad_account_id: '111', token_encrypted: encryptToken('tok'), sync_manual_en: hace10 }, error: null };
            }
            if (l.op === 'update') return { data: [], error: null }; // el reclamo atómico no tomó la fila
            return { data: null, error: null };
        };
        const r = await pedir(`/${A}/sincronizar`, { method: 'POST' });
        expect(r.status).toBe(429);
        const b = await r.json();
        expect(b.code).toBe('espera');
        expect(Date.parse(b.reintentar_en)).toBe(Date.parse(hace10) + 30 * 60 * 1000);
        const reclamo = base.llamadas.find((l) => l.op === 'update') as Llamada;
        expect(filtro(reclamo, 'or')?.[1]).toMatch(/^sync_manual_en\.is\.null,sync_manual_en\.lt\./);
        expect(meta.pedidos).toEqual([]);
    });
    it('token muerto (190) al sincronizar: 409 reconectar y la conexión queda vencida', async () => {
        meta.restaurar();
        meta = instalarMetaFalsa(() => errorMeta(190, 463));
        base.responder = (l) => {
            if (l.tabla === 'meta_conexion' && l.op === 'select') {
                return { data: { school_id: A, estado: 'conectada', ad_account_id: '111', token_encrypted: encryptToken('tok'), sync_manual_en: null }, error: null };
            }
            if (l.op === 'update') return { data: [{ school_id: A }], error: null };
            return { data: null, error: null };
        };
        const r = await pedir(`/${A}/sincronizar`, { method: 'POST' });
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ code: 'reconectar', estado: 'vencida' });
        const marca = base.llamadas.filter((l) => l.op === 'update').map((l) => l.payload).find((p) => p.estado);
        expect(marca).toMatchObject({ estado: 'vencida' });
    });
});

describe('métricas', () => {
    const ADS = [
        { fecha: '2026-11-10', nivel: 'ad', objeto_id: 'AD1', objeto_nombre: 'Aparta tu cupo', campaign_id: 'C1', campaign_nombre: 'Diciembre',
            gasto: '60000', moneda: 'COP', alcance: 500, impresiones: 1000, clics: 20, conversaciones: 6 },
        { fecha: '2026-11-11', nivel: 'ad', objeto_id: 'AD1', objeto_nombre: 'Aparta tu cupo', campaign_id: 'C1', campaign_nombre: 'Diciembre',
            gasto: '40000', moneda: 'COP', alcance: 300, impresiones: 1000, clics: 30, conversaciones: 4 },
        { fecha: '2026-11-10', nivel: 'campaign', objeto_id: 'C1', objeto_nombre: 'Diciembre', campaign_id: 'C1', campaign_nombre: 'Diciembre',
            gasto: '60000', moneda: 'COP', alcance: 450, impresiones: 1000, clics: 20, conversaciones: 6 },
        { fecha: '2026-11-11', nivel: 'campaign', objeto_id: 'C1', objeto_nombre: 'Diciembre', campaign_id: 'C1', campaign_nombre: 'Diciembre',
            gasto: '40000', moneda: 'COP', alcance: 280, impresiones: 1000, clics: 30, conversaciones: 4 },
    ];
    beforeEach(() => {
        est.rpc = { data: [
            { es_total: false, source_id: 'AD1', conversaciones: 9, contestaron: 7, separaron_o_agendaron: 4, pagaron: 2, matriculados: 1,
                monto: '987654', pagos_por_motivo: [{ motivo: 'mensualidad', pagos: 2, monto: 987654 }] },
            { es_total: true, source_id: null, conversaciones: 9, monto: 987654, pagos_por_motivo: [] },
        ], error: null };
        base.responder = (l) => {
            if (l.tabla === 'meta_conexion') return { data: { moneda: 'COP', ultimo_sync: '2026-12-02T09:30:00Z' }, error: null };
            if (l.tabla === 'meta_ads_diario') return { data: ADS, error: null };
            if (l.tabla === 'meta_organico_diario') {
                return { data: [
                    { fecha: '2026-11-10', metrica: 'reach', valor: 100 }, { fecha: '2026-11-10', metrica: 'followers_total', valor: 900 },
                    { fecha: '2026-11-11', metrica: 'reach', valor: 120 }, { fecha: '2026-11-11', metrica: 'followers_total', valor: 910 },
                    { fecha: '2026-11-11', metrica: 'views', valor: 400 },
                ], error: null };
            }
            if (l.tabla === 'meta_publicaciones') return { data: [{ media_id: 'm1', alcance: 300, me_gusta: 10 }], error: null };
            return { data: [], error: null };
        };
    });

    it('la CM: gasto y embudo por anuncio (conteos), costo por inscrito, nunca montos recaudados', async () => {
        est.usuario = 'cm-a';
        const r = await pedir(`/${A}/metricas?desde=2026-11-01&hasta=2026-11-30`);
        expect(r.status).toBe(200);
        const b = await r.json();
        expect(JSON.stringify(b)).not.toContain('987654');
        expect(JSON.stringify(b)).not.toContain('"monto"');
        expect(b.anuncios.totales).toMatchObject({ gasto: 100000, moneda: 'COP', alcance: 730, impresiones: 2000, clics: 50,
            ctr: 2.5, conversaciones: 10, costo_por_conversacion: 10000 });
        expect(b.anuncios.por_anuncio[0]).toMatchObject({
            ad_id: 'AD1', ad_nombre: 'Aparta tu cupo', gasto: 100000, conversaciones: 10,
            conversaciones_sportmaps: 9, contestaron: 7, separaron_o_agendaron: 4, pagaron: 2, matriculados: 1, costo_por_inscrito: 25000,
        });
        expect(b.anuncios.por_campana).toEqual([expect.objectContaining({ campaign_id: 'C1', gasto: 100000, alcance: 730 })]);
        expect(b.anuncios.por_dia.map((d: any) => d.fecha)).toEqual(['2026-11-10', '2026-11-11']);
        expect(b.instagram.resumen).toMatchObject({ seguidores: 910, variacion_seguidores: 10, alcance: 220, vistas: 400 });
        expect(b.publicaciones[0]).toMatchObject({ media_id: 'm1', alcance: 300 });
        expect(b.ultimo_sync).toBe('2026-12-02T09:30:00Z');
    });
    it('rango de más de 400 días: 400', async () => {
        expect((await pedir(`/${A}/metricas?desde=2024-01-01&hasta=2026-11-30`)).status).toBe(400);
    });
    it('lee las tablas de la escuela y del rango, sin escribir', async () => {
        await pedir(`/${A}/metricas?desde=2026-11-01&hasta=2026-11-30`);
        const ads = base.llamadas.find((l) => l.tabla === 'meta_ads_diario') as Llamada;
        expect(filtro(ads, 'eq', 'school_id')?.[2]).toBe(A);
        expect(filtro(ads, 'gte', 'fecha')?.[2]).toBe('2026-11-01');
        expect(escrituras()).toEqual([]);
    });
});
