/**
 * Dorsales por pool — rutas. Cero red: la sesión y el cliente del usuario están simulados.
 * Lo que se prueba aquí es la TRADUCCIÓN de errores, la validación de entrada y que cada
 * llamada vaya a la RPC correcta con la identidad del USUARIO. La autorización real vive
 * en las RPC (probada en el gemelo con sesiones simuladas).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const h = vi.hoisted(() => ({
    sesion: true,
    rpcs: [] as { fn: string; args: any }[],
    /** Respuesta de la próxima RPC por nombre. */
    respuestas: {} as Record<string, { data?: any; error?: { code?: string; message?: string } }>,
    tablas: {} as Record<string, any[]>,
}));

vi.mock('../middlewares/authMiddleware', () => ({
    optionalAuth: (req: any, _res: any, next: any) => {
        req.user = h.sesion ? { id: 'u1' } : null;
        next();
    },
}));
vi.mock('../utils/userClient', () => ({
    userClient: () => ({
        rpc: (fn: string, args: any) => {
            h.rpcs.push({ fn, args });
            const r = h.respuestas[fn] ?? { data: { ok: true } };
            return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
        },
        from: (tabla: string) => {
            let filas = [...(h.tablas[tabla] ?? [])];
            const b: any = {
                select: () => b,
                eq: (c: string, v: any) => { filas = filas.filter((f) => f[c] === v); return b; },
                in: (c: string, vs: any[]) => { filas = filas.filter((f) => vs.includes(f[c])); return b; },
                order: () => b,
                then: (ok: any, ko: any) => Promise.resolve({ data: filas, error: null }).then(ok, ko),
            };
            return b;
        },
    }),
}));

import router, { traducirError } from './jersey-numbers.routes';

const T1 = '11111111-1111-4111-8111-111111111111';
const A1 = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333333';
const P1 = '44444444-4444-4444-8444-444444444444';

let server: http.Server;
let base: string;
beforeAll(() => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1/jersey-numbers', router);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/jersey-numbers`;
});
afterAll(() => { server.close(); });
beforeEach(() => { h.sesion = true; h.rpcs = []; h.respuestas = {}; h.tablas = {}; });

const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('traducirError', () => {
    it.each([
        [{ message: 'DORSAL_TOMADO: el número 12 ya lo tiene otro', code: '23505' }, 409, 'dorsal_tomado'],
        [{ message: 'DORSAL_RESERVADO: lo reservó la escuela', code: '23505' }, 409, 'dorsal_reservado'],
        [{ message: 'POOL_BLOQUEADO: cerrado', code: '42501' }, 403, 'pool_bloqueado'],
        [{ message: 'Sin permisos', code: '42501' }, 403, 'sin_permiso'],
        [{ message: 'Grupo no encontrado', code: 'P0002' }, 404, 'no_encontrado'],
        [{ message: 'fuera de rango', code: '22023' }, 400, 'dato_invalido'],
        [{ message: 'boom', code: 'XX000' }, 500, 'error_interno'],
    ])('%o → %i %s', (e, status, error) => {
        const t = traducirError(e);
        expect(t.status).toBe(status);
        expect(t.body.error).toBe(error);
    });

    it('quita el prefijo técnico del mensaje', () => {
        expect(traducirError({ message: 'DORSAL_TOMADO: el número 12 ya lo tiene' }).body.message).toBe('el número 12 ya lo tiene');
    });

    it('no filtra el texto de un error interno', () => {
        expect(JSON.stringify(traducirError({ message: 'relation x does not exist', code: '42P01' }).body)).not.toContain('relation');
    });
});

describe('sesión', () => {
    it('sin sesión → 401 en todas', async () => {
        h.sesion = false;
        expect((await fetch(`${base}/teams/${T1}/available`)).status).toBe(401);
        expect((await post('/claim', {})).status).toBe(401);
        expect(h.rpcs).toHaveLength(0);
    });
});

describe('GET /teams/:teamId/available', () => {
    it('llama jersey_available con el grupo y el deportista', async () => {
        h.respuestas.jersey_available = { data: { has_pool: true, numbers: [] } };
        const r = await fetch(`${base}/teams/${T1}/available?kind=child&athleteId=${A1}`);
        expect(r.status).toBe(200);
        expect(r.headers.get('cache-control')).toBe('no-store');
        expect(h.rpcs[0]).toEqual({ fn: 'jersey_available', args: { p_team_id: T1, p_athlete_kind: 'child', p_athlete_id: A1 } });
    });
    it('sin deportista manda nulls', async () => {
        await fetch(`${base}/teams/${T1}/available`);
        expect(h.rpcs[0].args).toEqual({ p_team_id: T1, p_athlete_kind: null, p_athlete_id: null });
    });
    it('kind sin athleteId → 400', async () => {
        expect((await fetch(`${base}/teams/${T1}/available?kind=child`)).status).toBe(400);
    });
    it('id que no es uuid → 400', async () => {
        expect((await fetch(`${base}/teams/abc/available`)).status).toBe(400);
        expect(h.rpcs).toHaveLength(0);
    });
});

describe('POST /claim y /release', () => {
    it('reserva con los parámetros de la RPC', async () => {
        h.respuestas.claim_jersey_number = { data: { ok: true, number: 12 } };
        const r = await post('/claim', { teamId: T1, kind: 'child', athleteId: A1, number: 12 });
        expect(r.status).toBe(200);
        expect(h.rpcs[0]).toEqual({ fn: 'claim_jersey_number', args: { p_team_id: T1, p_athlete_kind: 'child', p_athlete_id: A1, p_number: 12 } });
    });
    it('número tomado → 409', async () => {
        h.respuestas.claim_jersey_number = { error: { code: '23505', message: 'DORSAL_TOMADO: el número 12 ya lo tiene otro' } };
        const r = await post('/claim', { teamId: T1, kind: 'child', athleteId: A1, number: 12 });
        expect(r.status).toBe(409);
        expect((await r.json()).error).toBe('dorsal_tomado');
    });
    it('rechaza campos de más (el quién sale del token, nunca del cuerpo)', async () => {
        expect((await post('/claim', { teamId: T1, kind: 'child', athleteId: A1, number: 1, userId: 'x' })).status).toBe(400);
        expect(h.rpcs).toHaveLength(0);
    });
    it('rechaza kind y número inválidos', async () => {
        expect((await post('/claim', { teamId: T1, kind: 'robot', athleteId: A1, number: 1 })).status).toBe(400);
        expect((await post('/claim', { teamId: T1, kind: 'child', athleteId: A1, number: -1 })).status).toBe(400);
        expect((await post('/claim', { teamId: T1, kind: 'child', athleteId: A1, number: 1.5 })).status).toBe(400);
    });
    it('release llama release_jersey_number', async () => {
        const r = await post('/release', { teamId: T1, kind: 'member', athleteId: A1 });
        expect(r.status).toBe(200);
        expect(h.rpcs[0].fn).toBe('release_jersey_number');
    });
    it('sin permiso → 403', async () => {
        h.respuestas.release_jersey_number = { error: { code: '42501', message: 'Sin permisos sobre este deportista' } };
        expect((await post('/release', { teamId: T1, kind: 'child', athleteId: A1 })).status).toBe(403);
    });
});

describe('administración', () => {
    it('crea un pool y devuelve su id', async () => {
        h.respuestas.admin_set_jersey_pool = { data: P1 };
        const r = await post('/pools', { schoolId: S1, name: 'Masculino', season: '2026', teamIds: [T1] });
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ poolId: P1 });
        expect(h.rpcs[0].args).toEqual({ p_school_id: S1, p_name: 'Masculino', p_season: '2026', p_team_ids: [T1], p_min: 0, p_max: 99 });
    });
    it('bloquea y libera números', async () => {
        expect((await post(`/pools/${P1}/lock`, { locked: true })).status).toBe(200);
        expect(h.rpcs[0]).toEqual({ fn: 'admin_lock_jersey_pool', args: { p_pool_id: P1, p_locked: true } });
        const d = await fetch(`${base}/pools/${P1}/numbers/7`, { method: 'DELETE' });
        expect(d.status).toBe(200);
        expect(h.rpcs[1]).toEqual({ fn: 'admin_clear_jersey', args: { p_pool_id: P1, p_number: 7 } });
    });
    it('un no-admin recibe 403 de la RPC', async () => {
        h.respuestas.admin_set_jersey_pool = { error: { code: '42501', message: 'Sin permisos de administración en esta escuela' } };
        expect((await post('/pools', { schoolId: S1, name: 'X', teamIds: [] })).status).toBe(403);
    });
    it('lista pools con conteos de ocupados y reservados', async () => {
        h.tablas.jersey_number_pools = [{ id: P1, school_id: S1, name: 'M', season: '2026', min_number: 0, max_number: 99, locked: false }];
        h.tablas.jersey_number_pool_teams = [{ pool_id: P1, team_id: T1 }];
        h.tablas.jersey_numbers = [{ pool_id: P1, athlete_id: null }, { pool_id: P1, athlete_id: A1 }];
        const r = await fetch(`${base}/pools?schoolId=${S1}`);
        const j = await r.json();
        expect(j.pools[0]).toMatchObject({ id: P1, team_ids: [T1], ocupados: 2, reservados: 1 });
    });
});

describe('importador', () => {
    it('plan: no escribe y sugiere desde los grupos activos', async () => {
        h.tablas.teams = [{ id: T1, school_id: S1, active: true, name: 'U15 MASCULINO' }];
        const r = await post('/import/plan', { schoolId: S1, categories: [{ name: 'U15 MASCULINO', numbers: [9, 8] }] });
        expect(r.status).toBe(200);
        const j = await r.json();
        expect(j.plan.categorias[0].sugeridos[0].teamId).toBe(T1);
        expect(j.plan.pools[0].numbers).toEqual([8, 9]);
        expect(h.rpcs).toHaveLength(0);
    });

    it('apply: crea el pool y reserva los números sin repetir', async () => {
        h.respuestas.admin_set_jersey_pool = { data: P1 };
        h.respuestas.import_jersey_taken = { data: 3 };
        const r = await post('/import/apply', { schoolId: S1, season: '2026', pools: [{ name: 'M', teamIds: [T1], numbers: [5, 7, 7, 120] }] });
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ pools: [{ name: 'M', poolId: P1, reservados: 3 }] });
        expect(h.rpcs[0].fn).toBe('admin_set_jersey_pool');
        expect(h.rpcs[0].args.p_max).toBe(120); // el rango crece para alojar el número más alto
        expect(h.rpcs[1]).toEqual({ fn: 'import_jersey_taken', args: { p_pool_id: P1, p_numbers: [5, 7, 120] } });
    });

    it('apply: un grupo en dos pools → 400 sin tocar nada', async () => {
        const r = await post('/import/apply', {
            schoolId: S1, pools: [{ name: 'A', teamIds: [T1], numbers: [1] }, { name: 'B', teamIds: [T1], numbers: [2] }],
        });
        expect(r.status).toBe(400);
        expect((await r.json()).error).toBe('grupo_repetido');
        expect(h.rpcs).toHaveLength(0);
    });

    it('apply: si un pool falla se detiene y no sigue con los demás', async () => {
        h.respuestas.admin_set_jersey_pool = { error: { code: '42501', message: 'Sin permisos de administración en esta escuela' } };
        const r = await post('/import/apply', { schoolId: S1, pools: [{ name: 'A', teamIds: [], numbers: [1] }, { name: 'B', teamIds: [], numbers: [2] }] });
        expect(r.status).toBe(403);
        expect(h.rpcs).toHaveLength(1);
    });
});
