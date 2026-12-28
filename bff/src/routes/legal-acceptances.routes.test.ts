/**
 * POST /api/legal/acceptances (plan docs/specs/legal-acceptances-plan.md §6 y §9, ítems 7-11).
 * Cero red y cero base: Supabase simulado. El middleware requireBasicAuth es el REAL.
 * La RLS y los CHECK reales se ensayan en supabase/migrations/_smoke/legal_acceptances_smoke.sql.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const { db } = vi.hoisted(() => ({
    db: {
        /** token -> usuario que devuelve auth.getUser */
        users: {} as Record<string, any>,
        memberships: [] as Array<{ profile_id: string; school_id: string; status: string }>,
        upserts: [] as Array<{ rows: any[]; opts: any }>,
        upsertError: null as null | { code: string; message: string },
    },
}));

vi.mock('../config/supabase', () => ({
    supabase: {
        auth: {
            getUser: async (t: string) =>
                db.users[t] ? { data: { user: db.users[t] }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } },
        },
        from: (tabla: string) => {
            if (tabla === 'school_members') {
                const f: Record<string, unknown> = {};
                const c: any = {
                    select: () => c,
                    eq: (k: string, v: unknown) => { f[k] = v; return c; },
                    limit: async () => ({ data: db.memberships.filter((m: any) => Object.entries(f).every(([k, v]) => m[k] === v)), error: null }),
                };
                return c;
            }
            if (tabla === 'legal_acceptances') {
                return {
                    upsert: async (rows: any[], opts: any) => { db.upserts.push({ rows, opts }); return { error: db.upsertError }; },
                };
            }
            throw new Error(`tabla inesperada: ${tabla}`);
        },
    },
}));

import router from './legal-acceptances.routes';
import { LEGAL_VERSIONS } from '../config/legal-versions';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333333';
const S2 = '44444444-4444-4444-8444-444444444444';

let server: Server; let base: string;
beforeAll(() => {
    const app = express(); app.use(express.json()); app.use('/api/legal', router);
    server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/legal`;
});
afterAll(() => { server.close(); });
beforeEach(() => { db.users = {}; db.memberships = []; db.upserts = []; db.upsertError = null; });

let n = 0;
/** Token nuevo por prueba: el limitador es por token y no debe contaminar a las demás. */
function sesion(id = U1, extra: Record<string, unknown> = {}) {
    const token = `tok-${++n}`;
    db.users[token] = { id, app_metadata: { provider: 'email' }, identities: [{ provider: 'email' }], ...extra };
    return token;
}
const ambos = { documents: ['terms', 'privacy'], versions: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy }, channel: 'signup' };

function post(body: unknown, token?: string, headers: Record<string, string> = {}) {
    return fetch(`${base}/acceptances`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
        body: JSON.stringify(body),
    });
}

describe('autenticación', () => {
    it('sin token: 401 y no escribe', async () => {
        const r = await post(ambos);
        expect(r.status).toBe(401);
        expect(db.upserts).toHaveLength(0);
    });
    it('token que Supabase no reconoce: 401 y no escribe', async () => {
        const r = await post(ambos, 'no-existe');
        expect(r.status).toBe(401);
        expect(db.upserts).toHaveLength(0);
    });
    it('usuario SIN escuela puede aceptar: 200 (no 403)', async () => {
        const r = await post(ambos, sesion());
        expect(r.status).toBe(200);
        expect(db.memberships).toHaveLength(0);
    });
});

describe('cuerpo', () => {
    it('rechaza documents vacío, repetido o desconocido', async () => {
        const t = sesion();
        for (const documents of [[], ['terms', 'terms'], ['cookies']]) {
            const r = await post({ ...ambos, documents }, t);
            expect(r.status).toBe(400);
        }
        expect(db.upserts).toHaveLength(0);
    });
    it('rechaza campos de más: un user_id en el cuerpo NO sirve para aceptar por otro', async () => {
        const r = await post({ ...ambos, user_id: U2 }, sesion(U1));
        expect(r.status).toBe(400);
        expect(db.upserts).toHaveLength(0);
    });
    it('rechaza una versión de un documento que no se pidió', async () => {
        const r = await post({ ...ambos, documents: ['terms'] }, sesion());
        expect(r.status).toBe(400);
        expect(db.upserts).toHaveLength(0);
    });
    it('rechaza un canal desconocido', async () => {
        const r = await post({ ...ambos, channel: 'support' }, sesion());
        expect(r.status).toBe(400);
    });
});

describe('versión vigente', () => {
    it('versión vieja: 409 con las vigentes, sin escribir', async () => {
        const r = await post({ ...ambos, versions: { terms: '2.9', privacy: LEGAL_VERSIONS.privacy } }, sesion());
        expect(r.status).toBe(409);
        expect(await r.json()).toEqual({ error: 'version_desactualizada', vigentes: LEGAL_VERSIONS });
        expect(db.upserts).toHaveLength(0);
    });
    it('versión faltante para un documento pedido: 409', async () => {
        const r = await post({ ...ambos, versions: { terms: LEGAL_VERSIONS.terms } }, sesion());
        expect(r.status).toBe(409);
    });
    it('versión futura que el BFF no conoce: 409 (no se guarda lo que no existe)', async () => {
        const r = await post({ ...ambos, versions: { terms: '9.9', privacy: '9.9' } }, sesion());
        expect(r.status).toBe(409);
        expect(db.upserts).toHaveLength(0);
    });
});

describe('escritura', () => {
    it('guarda una fila por documento, con el usuario del TOKEN, en UNA sola sentencia idempotente', async () => {
        const r = await post(ambos, sesion(U1), { 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'Vitest/1' });
        expect(r.status).toBe(200);
        expect(db.upserts).toHaveLength(1);
        const { rows, opts } = db.upserts[0];
        expect(opts).toEqual({ onConflict: 'user_id,document,version', ignoreDuplicates: true });
        expect(rows).toHaveLength(2);
        expect(rows.map((x) => x.document).sort()).toEqual(['privacy', 'terms']);
        for (const x of rows) {
            expect(x).toMatchObject({ user_id: U1, channel: 'signup', ip: '203.0.113.9', user_agent: 'Vitest/1', school_id: null, as_guardian: false, meta: {} });
            expect(x.version).toBe(LEGAL_VERSIONS[x.document as 'terms' | 'privacy']);
        }
    });
    it('responde lo aceptado y NUNCA la IP ni el user-agent', async () => {
        const r = await post(ambos, sesion(), { 'cf-connecting-ip': '203.0.113.9' });
        const txt = await r.text();
        expect(JSON.parse(txt)).toEqual({
            aceptadas: [{ document: 'terms', version: LEGAL_VERSIONS.terms }, { document: 'privacy', version: LEGAL_VERSIONS.privacy }],
            pendientes: [],
        });
        expect(txt).not.toContain('203.0.113.9');
    });
    it('la IP sale de CF-Connecting-IP; si no es una IP válida se guarda null (la columna es inet)', async () => {
        await post(ambos, sesion(), { 'cf-connecting-ip': 'esto-no-es-una-ip' });
        expect(db.upserts[0].rows.every((x) => x.ip === null)).toBe(true);
    });
    it('el user-agent se trunca a 400 caracteres (CHECK de la tabla)', async () => {
        await post(ambos, sesion(), { 'user-agent': 'x'.repeat(900) });
        expect(db.upserts[0].rows[0].user_agent).toHaveLength(400);
    });
    it('un solo documento: una sola fila', async () => {
        await post({ documents: ['privacy'], versions: { privacy: LEGAL_VERSIONS.privacy }, channel: 'reaccept_login' }, sesion());
        expect(db.upserts[0].rows).toHaveLength(1);
        expect(db.upserts[0].rows[0]).toMatchObject({ document: 'privacy', channel: 'reaccept_login' });
    });
    it('as_guardian y meta se guardan', async () => {
        await post({ ...ambos, as_guardian: true, meta: { app: '1.2.3', platform: 'web' } }, sesion());
        expect(db.upserts[0].rows[0]).toMatchObject({ as_guardian: true, meta: { app: '1.2.3', platform: 'web' } });
    });
    it('un error de la base da 500 genérico, sin filtrar el mensaje', async () => {
        db.upsertError = { code: '23514', message: 'new row violates check constraint "secreto"' };
        const r = await post(ambos, sesion());
        expect(r.status).toBe(500);
        expect(await r.text()).not.toContain('secreto');
    });
});

describe("canal 'signup_google'", () => {
    const g = { ...ambos, channel: 'signup_google' };
    it('rechaza si la cuenta no es de Google', async () => {
        const r = await post(g, sesion());
        expect(r.status).toBe(400);
        expect(db.upserts).toHaveLength(0);
    });
    it('acepta si el proveedor es Google', async () => {
        const r = await post(g, sesion(U1, { app_metadata: { provider: 'google' } }));
        expect(r.status).toBe(200);
    });
    it('acepta si Google es una de sus identidades', async () => {
        const r = await post(g, sesion(U1, { identities: [{ provider: 'email' }, { provider: 'google' }] }));
        expect(r.status).toBe(200);
    });
});

describe('school_id', () => {
    it('de una escuela donde el usuario es miembro ACTIVO: se guarda', async () => {
        db.memberships.push({ profile_id: U1, school_id: S1, status: 'active' });
        const r = await post({ ...ambos, school_id: S1 }, sesion(U1));
        expect(r.status).toBe(200);
        expect(db.upserts[0].rows[0].school_id).toBe(S1);
    });
    it('de una escuela ajena: 400 y no escribe', async () => {
        db.memberships.push({ profile_id: U2, school_id: S1, status: 'active' });
        const r = await post({ ...ambos, school_id: S1 }, sesion(U1));
        expect(r.status).toBe(400);
        expect(db.upserts).toHaveLength(0);
    });
    it('de una escuela donde su membresía NO está activa: 400', async () => {
        db.memberships.push({ profile_id: U1, school_id: S2, status: 'inactive' });
        const r = await post({ ...ambos, school_id: S2 }, sesion(U1));
        expect(r.status).toBe(400);
        expect(db.upserts).toHaveLength(0);
    });
});

describe('límite de uso', () => {
    it('10 por minuto por token; la 11 da 429. Otro token no se ve afectado', async () => {
        const t = sesion();
        for (let i = 0; i < 10; i++) expect((await post(ambos, t)).status).toBe(200);
        expect((await post(ambos, t)).status).toBe(429);
        expect((await post(ambos, sesion())).status).toBe(200);
    });
});
