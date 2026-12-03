/**
 * meta-sync.job — una consulta de conexiones, escuelas en secuencia, UN upsert
 * por tabla por escuela, token 190 → 'vencida', una escuela que falla no frena
 * a las demás, y el interruptor de ambiente. Base y Graph simuladas.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    process.env.WHATSAPP_TOKEN_ENC_KEY = 'b'.repeat(64);
});
vi.mock('../config/supabase', async () => {
    const h = await import('../services/meta-falsos.test-helpers');
    return { supabase: h.base.cliente, SUPABASE_URL: 'http://supabase', SUPABASE_ANON_KEY: 'anon' };
});

import { metaSyncActivo, runMetaSync } from './meta-sync.job';
import { base, errorMeta, filtro, instalarMetaFalsa, respuestaMeta, type Llamada } from '../services/meta-falsos.test-helpers';
import { ACCION_CONVERSACION } from '../services/meta-graph.service';
import { encryptToken } from '../services/whatsapp.service';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const AHORA = Date.parse('2026-12-02T09:30:00Z'); // 04:30 en Bogotá

let meta: ReturnType<typeof instalarMetaFalsa>;

function grafo(u: URL): Response {
    const token = u.searchParams.get('access_token');
    if (token === 'tok-B') return errorMeta(190, 463);
    const p = u.pathname.replace(/^\/v[0-9.]+\//, '');
    if (p === 'act_111/insights') {
        const nivel = u.searchParams.get('level');
        if (nivel === 'campaign') {
            return respuestaMeta(200, { data: [{ date_start: '2026-12-01', campaign_id: 'C1', campaign_name: 'Dic', spend: '30', reach: '90' }] });
        }
        if (u.searchParams.get('after') === 'p2') {
            return respuestaMeta(200, { data: [{ date_start: '2026-12-02', campaign_id: 'C1', ad_id: 'AD2', ad_name: 'Dos', spend: '10', reach: '40',
                actions: [{ action_type: ACCION_CONVERSACION, value: '1' }] }] });
        }
        return respuestaMeta(200, {
            data: [
                { date_start: '2026-12-01', campaign_id: 'C1', ad_id: 'AD1', ad_name: 'Uno', spend: '20', reach: '60', impressions: '100', clicks: '5',
                    actions: [{ action_type: ACCION_CONVERSACION, value: '3' }, { action_type: 'link_click', value: '5' }] },
                // Repetida (Meta a veces repite al paginar): no debe romper el upsert.
                { date_start: '2026-12-01', campaign_id: 'C1', ad_id: 'AD1', ad_name: 'Uno', spend: '20', reach: '60', impressions: '100', clicks: '5',
                    actions: [{ action_type: ACCION_CONVERSACION, value: '3' }] },
            ],
            paging: { next: `https://graph.facebook.com/v21.0/act_111/insights?after=p2&access_token=${token}` },
        });
    }
    if (p === '17841/insights') {
        const metric = u.searchParams.get('metric') ?? '';
        if (!u.searchParams.get('metric_type')) {
            return respuestaMeta(200, { data: [{ name: 'reach', values: [{ value: 70, end_time: '2026-12-01T08:00:00+0000' }] }] });
        }
        if (metric.includes('website_clicks')) return errorMeta(100);
        return respuestaMeta(200, { data: metric.split(',').map((m) => ({ name: m, total_value: { value: 5 } })) });
    }
    if (p === '17841') return respuestaMeta(200, { followers_count: 1200 });
    if (p === '17841/media') {
        return respuestaMeta(200, { data: [{ id: 'm1', media_type: 'IMAGE', timestamp: '2026-11-28T12:00:00+0000', caption: 'Cupos abiertos' }] });
    }
    if (p === 'm1/insights') {
        return respuestaMeta(200, { data: (u.searchParams.get('metric') ?? '').split(',').map((m) => ({ name: m, values: [{ value: 8 }] })) });
    }
    return respuestaMeta(200, { data: [] });
}

const conexion = (school_id: string, token: string | null, extra: Record<string, unknown> = {}) => ({
    school_id, estado: 'conectada', ad_account_id: '111', moneda: 'COP', ig_user_id: '17841', page_id: 'P1',
    token_encrypted: token, ultimo_sync: null, ...extra,
});

beforeEach(() => {
    process.env.META_APP_ID = 'app-1';
    process.env.META_APP_SECRET = 'secreto';
    process.env.BFF_PUBLIC_URL = 'https://bff.test';
    base.reset();
    meta = instalarMetaFalsa(grafo);
});
afterEach(() => { meta.restaurar(); });

describe('runMetaSync', () => {
    beforeEach(() => {
        base.responder = (l) => {
            if (l.tabla === 'meta_conexion' && l.op === 'select') {
                return { data: [
                    conexion(A, encryptToken('tok-A')),
                    conexion(B, encryptToken('tok-B')),       // Meta dice 190
                    conexion(C, 'gcm:basura:basura:basura'),  // no descifra
                    conexion(D, encryptToken('tok-D'), { ad_account_id: null, ig_user_id: null }),
                ], error: null };
            }
            return { data: null, error: null };
        };
    });

    it('una sola consulta de conexiones conectadas, con token y sin sync reciente', async () => {
        await runMetaSync(AHORA);
        const selects = base.llamadas.filter((l) => l.tabla === 'meta_conexion' && l.op === 'select');
        expect(selects).toHaveLength(1);
        expect(filtro(selects[0], 'eq', 'estado')?.[2]).toBe('conectada');
        expect(filtro(selects[0], 'not', 'token_encrypted')).toBeTruthy();
        expect(filtro(selects[0], 'or')?.[1]).toMatch(/^ultimo_sync\.is\.null,ultimo_sync\.lt\./);
    });

    it('UN upsert por tabla para la escuela A, con la llave de la PK y sin filas repetidas', async () => {
        const r = await runMetaSync(AHORA);
        expect(r).toEqual({ escuelas: 4, ok: 2, vencidas: 1, limite: 0, errores: 1 });

        const upserts = base.llamadas.filter((l) => l.op === 'upsert');
        const deA = (t: string) => upserts.filter((l) => l.tabla === t && l.payload.every((f: any) => f.school_id === A));
        expect(deA('meta_ads_diario')).toHaveLength(1);
        expect(deA('meta_organico_diario')).toHaveLength(1);
        expect(deA('meta_publicaciones')).toHaveLength(1);
        expect(upserts).toHaveLength(3); // B, C y D no escriben métricas

        const ads = deA('meta_ads_diario')[0] as Llamada;
        expect(ads.opciones).toEqual({ onConflict: 'school_id,fecha,nivel,objeto_id' });
        const claves = ads.payload.map((f: any) => `${f.fecha}|${f.nivel}|${f.objeto_id}`);
        expect(new Set(claves).size).toBe(claves.length);
        expect(claves.sort()).toEqual(['2026-12-01|ad|AD1', '2026-12-01|campaign|C1', '2026-12-02|ad|AD2']);
        expect(ads.payload.find((f: any) => f.objeto_id === 'AD1')).toMatchObject({ conversaciones: 3, gasto: 20, moneda: 'COP', clics: 5 });

        const org = deA('meta_organico_diario')[0] as Llamada;
        expect(org.opciones).toEqual({ onConflict: 'school_id,fecha,canal,metrica' });
        const metricas = new Set(org.payload.map((f: any) => f.metrica));
        expect(metricas.has('reach')).toBe(true);
        expect(metricas.has('views')).toBe(true);
        expect(metricas.has('followers_total')).toBe(true);
        expect(metricas.has('website_clicks')).toBe(false); // rechazada por Meta, las demás siguen

        const pubs = deA('meta_publicaciones')[0] as Llamada;
        expect(pubs.opciones).toEqual({ onConflict: 'school_id,canal,media_id' });
        expect(pubs.payload[0]).toMatchObject({ media_id: 'm1', canal: 'instagram', alcance: 8, me_gusta: 8, texto: 'Cupos abiertos' });

        // A queda con ultimo_sync y sin error.
        const notaA = base.llamadas.find((l) => l.tabla === 'meta_conexion' && l.op === 'update' && filtro(l, 'eq', 'school_id')?.[2] === A);
        expect(notaA?.payload).toMatchObject({ ultimo_sync: new Date(AHORA).toISOString(), ultimo_error: null });
    });

    it('token 190 → la conexión queda vencida; la escuela que no descifra queda con error; las demás siguen', async () => {
        await runMetaSync(AHORA);
        const nota = (s: string) => base.llamadas.find((l) => l.tabla === 'meta_conexion' && l.op === 'update'
            && filtro(l, 'eq', 'school_id')?.[2] === s)?.payload;
        expect(nota(B)).toMatchObject({ estado: 'vencida' });
        expect(nota(B).ultimo_error).toMatch(/^meta_token/);
        expect(nota(C).ultimo_error).toMatch(/^token_decrypt_failed/);
        expect(nota(D)).toMatchObject({ ultimo_error: null }); // la que va después de las que fallaron
    });

    it('sin META_APP_ID no consulta nada', async () => {
        delete process.env.META_APP_ID;
        expect(await runMetaSync(AHORA)).toEqual({ escuelas: 0, ok: 0, vencidas: 0, limite: 0, errores: 0 });
        expect(base.llamadas).toEqual([]);
        expect(meta.pedidos).toEqual([]);
    });

    it('límite de Meta: se anota y no se reintenta en la misma pasada', async () => {
        meta.restaurar();
        meta = instalarMetaFalsa(() => errorMeta(17));
        const r = await runMetaSync(AHORA);
        // A y B chocan con el límite en su PRIMER pedido y se dejan; C no descifra; D no tiene cuentas.
        expect(r).toMatchObject({ limite: 2, errores: 1, ok: 1 });
        expect(meta.pedidos.length).toBe(2);
    });
});

describe('metaSyncActivo (tres BFF sobre una base)', () => {
    it('solo producción, salvo que se pida; los interruptores mandan', () => {
        expect(metaSyncActivo({ NODE_ENV: 'production' } as any)).toBe(true);
        expect(metaSyncActivo({ NODE_ENV: 'development' } as any)).toBe(false);
        expect(metaSyncActivo({ NODE_ENV: 'development', META_SYNC_FUERA_DE_PROD: 'true' } as any)).toBe(true);
        expect(metaSyncActivo({ NODE_ENV: 'production', DISABLE_META_SYNC: 'true' } as any)).toBe(false);
        expect(metaSyncActivo({ NODE_ENV: 'production', CRONS_ENABLED: 'false' } as any)).toBe(false);
    });
});
