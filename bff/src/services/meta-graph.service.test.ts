/**
 * meta-graph.service — state firmado, clasificación de errores de Meta, parser
 * de insights (conversaciones desde `actions`, paginación) y métricas de
 * Instagram rechazadas que no tumban las demás. Todo con fetch simulado.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    ACCION_CONVERSACION, MetaGraphError, STATE_VIGENCIA_MS, clasificarErrorMeta, configMeta, conversacionesDeAcciones,
    estadoPorErrorDeToken, firmarState, graphGet, insightsDeAnuncios, insightsDeInstagram, insightsTolerantes,
    mediosDeInstagram, parsearFilaInsight, urlDeLogin, verificarState,
} from './meta-graph.service';
import { errorMeta, instalarMetaFalsa, respuestaMeta } from './meta-falsos.test-helpers';

const ESCUELA = 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
let meta: ReturnType<typeof instalarMetaFalsa> | null = null;
afterEach(() => { meta?.restaurar(); meta = null; });

describe('state firmado', () => {
    const T0 = Date.parse('2026-12-02T15:00:00Z');
    it('ida y vuelta: devuelve escuela y usuario', () => {
        const st = firmarState({ schoolId: ESCUELA, userId: 'u-1' }, 'secreto', T0);
        expect(verificarState(st, 'secreto', T0 + 60_000)).toEqual({ ok: true, schoolId: ESCUELA, userId: 'u-1' });
    });
    it('vencido a los 10 minutos', () => {
        const st = firmarState({ schoolId: ESCUELA, userId: 'u-1' }, 'secreto', T0);
        expect(verificarState(st, 'secreto', T0 + STATE_VIGENCIA_MS + 1)).toEqual({ ok: false, motivo: 'vencido' });
    });
    it('alterado (otra escuela con la firma vieja) o con otro secreto: firma inválida', () => {
        const st = firmarState({ schoolId: ESCUELA, userId: 'u-1' }, 'secreto', T0);
        const [, firma] = st.split('.');
        const otro = Buffer.from(JSON.stringify({ s: '11111111-1111-4111-8111-111111111111', u: 'u-1', e: T0 + 60_000, n: 'x' }))
            .toString('base64url');
        expect(verificarState(`${otro}.${firma}`, 'secreto', T0)).toEqual({ ok: false, motivo: 'firma' });
        expect(verificarState(st, 'otro-secreto', T0)).toEqual({ ok: false, motivo: 'firma' });
    });
    it('sin firma o basura: formato', () => {
        expect(verificarState(undefined, 'secreto')).toEqual({ ok: false, motivo: 'formato' });
        expect(verificarState('abc', 'secreto')).toEqual({ ok: false, motivo: 'formato' });
        const st = firmarState({ schoolId: ESCUELA, userId: 'u-1' }, 'secreto');
        expect(verificarState(st.split('.')[0], 'secreto')).toEqual({ ok: false, motivo: 'formato' });
    });
});

describe('configuración y URL de login', () => {
    it('sin app id o secreto: null; la URL de retorno sale de BFF_PUBLIC_URL', () => {
        expect(configMeta({ META_APP_SECRET: 'x', BFF_PUBLIC_URL: 'https://b' } as any)).toBeNull();
        const cfg = configMeta({ META_APP_ID: '1', META_APP_SECRET: 's', BFF_PUBLIC_URL: 'https://bff.test/' } as any);
        expect(cfg?.redirectUri).toBe('https://bff.test/api/v1/meta/oauth/callback');
        expect(configMeta({ META_APP_ID: '1', META_APP_SECRET: 's' } as any)).toBeNull();
    });
    it('config_id si existe; si no, scopes', () => {
        const base = { appId: '1', appSecret: 's', redirectUri: 'https://b/cb', frontendUrl: 'https://a' };
        const conConfig = new URL(urlDeLogin({ ...base, configId: 'CFG' }, 'st'));
        expect(conConfig.searchParams.get('config_id')).toBe('CFG');
        expect(conConfig.searchParams.get('scope')).toBeNull();
        const sinConfig = new URL(urlDeLogin({ ...base, configId: null }, 'st'));
        expect(sinConfig.searchParams.get('scope')).toContain('ads_read');
        expect(sinConfig.searchParams.get('state')).toBe('st');
        expect(sinConfig.pathname).toMatch(/\/dialog\/oauth$/);
    });
});

describe('errores de Meta', () => {
    it('clasifica token, límites y métricas', () => {
        expect(clasificarErrorMeta(190, 463)).toBe('token');
        for (const c of [4, 17, 32, 613, 80004]) expect(clasificarErrorMeta(c, null)).toBe('rate_limit');
        expect(clasificarErrorMeta(100, null)).toBe('metrica');
        expect(clasificarErrorMeta(10, null)).toBe('permiso');
    });
    it('190/463 → vencida; 190/460 → revocada', () => {
        expect(estadoPorErrorDeToken(new MetaGraphError('x', 'token', 400, 190, 463))).toBe('vencida');
        expect(estadoPorErrorDeToken(new MetaGraphError('x', 'token', 400, 190, 460))).toBe('revocada');
    });
    it('graphGet lanza MetaGraphError con el tipo', async () => {
        meta = instalarMetaFalsa(() => errorMeta(17));
        await expect(graphGet('https://graph.facebook.com/v21.0/me')).rejects.toMatchObject({ tipo: 'rate_limit', code: 17 });
    });
});

describe('insights de anuncios', () => {
    it('conversaciones salen de actions (solo messaging_conversation_started_7d)', () => {
        expect(conversacionesDeAcciones([
            { action_type: 'link_click', value: '9' },
            { action_type: ACCION_CONVERSACION, value: '4' },
        ])).toBe(4);
        expect(conversacionesDeAcciones(undefined)).toBe(0);
        const f = parsearFilaInsight({
            date_start: '2026-12-01', campaign_id: 'C1', campaign_name: 'Camp', adset_id: 'S1', ad_id: 'A1', ad_name: 'Anuncio',
            spend: '12500.5', reach: '800', impressions: '1200', frequency: '1.5', clicks: '33',
            actions: [{ action_type: ACCION_CONVERSACION, value: '7' }],
        }, 'ad', 'COP');
        expect(f).toMatchObject({ fecha: '2026-12-01', nivel: 'ad', objeto_id: 'A1', objeto_nombre: 'Anuncio', gasto: 12500.5,
            moneda: 'COP', alcance: 800, impresiones: 1200, frecuencia: 1.5, clics: 33, conversaciones: 7, campaign_id: 'C1' });
        expect(parsearFilaInsight({ ad_id: 'A1' }, 'ad')).toBeNull();
    });
    it('sigue paging.next y pide level, time_increment=1 y el rango', async () => {
        meta = instalarMetaFalsa((u) => {
            if (u.searchParams.get('after') === '2') {
                return respuestaMeta(200, { data: [{ date_start: '2026-12-02', ad_id: 'A2', spend: '1' }] });
            }
            return respuestaMeta(200, {
                data: [{ date_start: '2026-12-01', ad_id: 'A1', spend: '2' }],
                paging: { next: 'https://graph.facebook.com/v21.0/act_111/insights?after=2&access_token=t' },
            });
        });
        const filas = await insightsDeAnuncios('t', 'act_111', '2026-11-30', '2026-12-02');
        expect(filas.map((f) => f.objeto_id)).toEqual(['A1', 'A2']);
        const primero = meta.pedidos[0];
        expect(primero.pathname).toMatch(/\/act_111\/insights$/);
        expect(primero.searchParams.get('level')).toBe('ad');
        expect(primero.searchParams.get('time_increment')).toBe('1');
        expect(JSON.parse(primero.searchParams.get('time_range')!)).toEqual({ since: '2026-11-30', until: '2026-12-02' });
        expect(primero.searchParams.get('fields')).toContain('actions');
    });
});

describe('Instagram: una métrica rechazada no tumba las demás', () => {
    it('insightsTolerantes: el pedido conjunto falla por una métrica → de a una, descarta solo esa', async () => {
        const r = await insightsTolerantes(['views', 'malo', 'reach'], async (lista) => {
            if (lista.includes('malo')) throw new MetaGraphError('metric invalida', 'metrica', 400, 100, null);
            return lista.map((m) => ({ fecha: '2026-12-01', metrica: m, valor: 1 }));
        });
        expect(r.filas.map((f) => f.metrica)).toEqual(['views', 'reach']);
        expect(r.rechazadas).toEqual(['malo']);
    });
    it('un token muerto sí corta', async () => {
        await expect(insightsTolerantes(['views'], async () => {
            throw new MetaGraphError('x', 'token', 400, 190, 463);
        })).rejects.toMatchObject({ tipo: 'token' });
    });
    it('insightsDeInstagram: serie diaria + total_value por día + seguidores; website_clicks rechazada', async () => {
        meta = instalarMetaFalsa((u) => {
            const metric = u.searchParams.get('metric') ?? '';
            if (u.pathname.endsWith('/insights') && !u.searchParams.get('metric_type')) {
                return respuestaMeta(200, { data: [
                    { name: 'reach', values: [{ value: 50, end_time: '2026-12-01T08:00:00+0000' }, { value: 60, end_time: '2026-12-02T08:00:00+0000' }] },
                    { name: 'follower_count', values: [{ value: 3, end_time: '2026-12-02T08:00:00+0000' }] },
                ] });
            }
            if (u.pathname.endsWith('/insights')) {
                if (metric.includes('website_clicks')) return errorMeta(100);
                return respuestaMeta(200, { data: metric.split(',').map((m) => ({ name: m, total_value: { value: 10 } })) });
            }
            return respuestaMeta(200, { followers_count: 900 });
        });
        const r = await insightsDeInstagram('t', '17841', '2026-11-30', '2026-12-01', '2026-12-01');
        expect(r.rechazadas).toEqual(['website_clicks']);
        const metricas = new Set(r.filas.map((f) => f.metrica));
        for (const m of ['reach', 'views', 'total_interactions', 'profile_views', 'accounts_engaged', 'followers_total']) {
            expect(metricas.has(m)).toBe(true);
        }
        expect(metricas.has('website_clicks')).toBe(false);
        expect(r.filas.find((f) => f.metrica === 'reach' && f.fecha === '2026-11-30')?.valor).toBe(50);
        expect(r.filas.filter((f) => f.metrica === 'views').map((f) => f.fecha)).toEqual(['2026-11-30', '2026-12-01']);
        // website_clicks se aprende el primer día y no se vuelve a pedir el segundo.
        const conWeb = meta.pedidos.filter((u) => (u.searchParams.get('metric') ?? '').includes('website_clicks'));
        expect(conWeb.length).toBe(2); // el conjunto del primer día + la individual
    });
    it('medios: solo los de los últimos 30 días; views rechazada para un tipo no tumba likes/reach', async () => {
        meta = instalarMetaFalsa((u) => {
            if (u.pathname.endsWith('/media')) {
                return respuestaMeta(200, { data: [
                    { id: 'm1', media_product_type: 'FEED', caption: 'hola', timestamp: '2026-11-25T10:00:00+0000', permalink: 'p1' },
                    { id: 'm0', media_product_type: 'FEED', timestamp: '2026-09-01T10:00:00+0000' },
                ] });
            }
            const metric = u.searchParams.get('metric') ?? '';
            if (metric.includes('views')) return errorMeta(100);
            return respuestaMeta(200, { data: metric.split(',').map((m) => ({ name: m, period: 'lifetime', values: [{ value: m === 'reach' ? 77 : 2 }] })) });
        });
        const r = await mediosDeInstagram('t', '17841', '2026-11-02T00:00:00Z');
        expect(r.publicaciones.map((p) => p.media_id)).toEqual(['m1']);
        expect(r.publicaciones[0]).toMatchObject({ alcance: 77, me_gusta: 2, vistas: 0, texto: 'hola', tipo: 'FEED' });
        expect(r.rechazadas).toEqual(['FEED:views']);
    });
});

beforeEach(() => { /* nada global */ });
