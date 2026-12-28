/**
 * Regresión de la auditoría de seguridad del conector MCP (2026-12-17). Cada bloque afirma el
 * comportamiento CORREGIDO de un hallazgo. Mismo montaje que mcp.routes.test.ts (HTTP real contra una
 * base en memoria con dos escuelas), pero con los topes de uso reales, sin escalar.
 *
 * Ojo con el orden: el tope por IP es un contador compartido por todo el archivo; la prueba que lo
 * agota va de última.
 */
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ bd: null as any }));
vi.mock('../config/supabase', () => ({
    supabase: new Proxy({}, { get: (_t, k) => h.bd.supabase[k as string] }),
}));
vi.mock('./reports', () => ({ ocupacionYCrecimiento: async () => ({ realTotalCapacity: 0, totalStudents: 0, netGrowthThisMonth: 0, occupancyData: [], growthDataList: [], meses: [] }) }));
vi.mock('../services/informe-cartera.service', async (orig) => ({ ...(await orig<any>()), armarInformeCartera: async () => { throw new Error('no se usa'); } }));

import { crearBdFalsa } from '../services/mcp/bd-falsa.test-helper';
import { vaciarCacheMcp } from '../services/mcp/cache';
import { _reiniciarCuposMcp, mcpAdminRouter, mcpPublicRouter } from './mcp.routes';
import { TOOLS_VERSION } from '../services/mcp/oauth';
import { _reiniciarDenegados } from '../services/mcp/auditoria';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const U_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

const verifier = crypto.randomBytes(48).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

let servidor: http.Server;
let base: string;

beforeAll(async () => {
    const app = express();
    app.set('trust proxy', 1);
    app.use(mcpPublicRouter);
    app.use('/api/v1/mcp', mcpAdminRouter);
    servidor = http.createServer(app);
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => servidor.close(() => ok())));

beforeEach(() => {
    vaciarCacheMcp();
    process.env.MCP_ENABLED = 'true';
    process.env.MCP_PUBLIC_URL = `${base}/mcp`;
    _reiniciarCuposMcp();
    h.bd = crearBdFalsa({
        schools: [{ id: A, name: 'Escuela A' }, { id: B, name: 'Escuela B' }],
        school_settings: [{ school_id: A, mcp_enabled: true }, { school_id: B, mcp_enabled: true }],
        school_members: [{ profile_id: U_A, school_id: A, role: 'school_admin', status: 'active' }],
        profiles: [{ id: U_A, role: 'school', full_name: 'Ana Admin' }],
        teams: [], enrollments: [], attendance_records: [], offerings: [], offering_plans: [],
        mcp_clients: [], mcp_grants: [], mcp_tokens: [], security_audit_log: [],
    });
    h.bd.sesiones['sesion-A'] = U_A;
});
afterEach(() => {
    for (const k of ['MCP_ENABLED', 'MCP_PUBLIC_URL', 'MCP_RATE_LIMIT_PER_MIN', 'MCP_SCHOOL_RATE_LIMIT_PER_MIN']) delete process.env[k];
});

const json = (ruta: string, init: { cuerpo?: unknown; token?: string; cabeceras?: Record<string, string> } = {}) =>
    fetch(`${base}${ruta}`, {
        method: init.cuerpo !== undefined ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), ...(init.cabeceras ?? {}) },
        body: init.cuerpo !== undefined ? JSON.stringify(init.cuerpo) : undefined,
        redirect: 'manual',
    });
const ping = (token: string) => json('/mcp', { token, cuerpo: { jsonrpc: '2.0', id: 1, method: 'ping' } });
const formulario = (campos: Record<string, string>) =>
    fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(campos) });

async function registrar() {
    const r = await json('/oauth/register', { cuerpo: { client_name: 'Claude', redirect_uris: [REDIRECT] } });
    expect(r.status).toBe(201);
    return (await r.json()).client_id as string;
}
async function consentir(clientId: string) {
    const r = await json('/api/v1/mcp/consent', {
        token: 'sesion-A',
        cuerpo: { client_id: clientId, redirect_uri: REDIRECT, state: 's', code_challenge: challenge, code_challenge_method: 'S256', school_id: A, version_herramientas: TOOLS_VERSION },
    });
    expect(r.status, await r.clone().text()).toBe(200);
    return new URL((await r.json()).redirect_to).searchParams.get('code')!;
}
async function conectar(clientId?: string) {
    const id = clientId ?? await registrar();
    const t = await formulario({ grant_type: 'authorization_code', code: await consentir(id), client_id: id, redirect_uri: REDIRECT, code_verifier: verifier });
    expect(t.status, await t.clone().text()).toBe(200);
    return { clientId: id, ...(await t.json()) } as { clientId: string; access_token: string; refresh_token: string };
}
const renovar = (clientId: string, refresh: string) => formulario({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId });
const consultasA = (tabla: string) => h.bd.consultas.filter((c: any) => c.tabla === tabla).length;

describe('H-02 · el cupo va por conexión y por escuela, no por token', () => {
    it('un token que no tiene la forma de los nuestros recibe 401 sin consultar la base', async () => {
        for (const t of ['x', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}.`, 'a'.repeat(200)]) {
            const antes = h.bd.consultas.length;
            expect((await ping(t)).status).toBe(401);
            expect(h.bd.consultas.length).toBe(antes);
        }
    });

    it('renovar el token no estrena cupo: los dos tokens de una conexión comparten el mismo', async () => {
        process.env.MCP_RATE_LIMIT_PER_MIN = '5';
        const c = await conectar();
        for (let i = 0; i < 3; i++) expect((await ping(c.access_token)).status).toBe(200);
        const r = await renovar(c.clientId, c.refresh_token);
        expect(r.status).toBe(200);
        const nuevo = (await r.json()).access_token as string;
        expect((await ping(nuevo)).status).toBe(200);
        expect((await ping(nuevo)).status).toBe(200);
        const sexto = await ping(nuevo);
        expect(sexto.status).toBe(429);
        expect(Number(sexto.headers.get('retry-after'))).toBeGreaterThan(0);
        expect((await sexto.json()).error.code).toBe(-32029);
    });

    it('dos conexiones de la misma escuela comparten el cupo de la escuela', async () => {
        process.env.MCP_SCHOOL_RATE_LIMIT_PER_MIN = '4';
        const uno = await conectar();
        const dos = await conectar();
        expect(h.bd.tablas.mcp_grants).toHaveLength(2);
        for (const t of [uno, dos, uno, dos]) expect((await ping(t.access_token)).status).toBe(200);
        expect((await ping(uno.access_token)).status).toBe(429);
        expect((await ping(dos.access_token)).status).toBe(429);
    });
});

describe('H-04 · la versión del consentimiento se hace cumplir (D10)', () => {
    it('una conexión con otra versión del catálogo da 401 en /mcp e invalid_grant al renovar; consentir de nuevo la arregla', async () => {
        const c = await conectar();
        expect((await ping(c.access_token)).status).toBe(200);

        h.bd.tablas.mcp_grants[0].tools_version = '2026-01-01.0';
        const viejo = await ping(c.access_token);
        expect(viejo.status).toBe(401);
        expect(viejo.headers.get('www-authenticate')).toContain('resource_metadata=');
        expect((await viejo.json()).error.message).toMatch(/Vuelve a autorizar/);

        const r = await renovar(c.clientId, c.refresh_token);
        expect(r.status).toBe(400);
        expect((await r.json()).error).toBe('invalid_grant');

        const otra = await conectar(c.clientId);
        expect(h.bd.tablas.mcp_grants).toHaveLength(1);
        expect(h.bd.tablas.mcp_grants[0].tools_version).toBe(TOOLS_VERSION);
        expect((await ping(otra.access_token)).status).toBe(200);
    });
});

describe('H-06 · lo que pasa con una conexión queda en la auditoría de la escuela', () => {
    const acciones = () => h.bd.tablas.security_audit_log.map((f: any) => f.action as string);

    it('canjear el código deja «token_emitido»; renovar no escribe fila; cada fila lleva id de petición', async () => {
        const c = await conectar();
        expect(acciones()).toEqual(['mcp_admin:consentir', 'mcp_admin:token_emitido']);
        const emitido = h.bd.tablas.security_audit_log.at(-1);
        expect(emitido.metadata).toMatchObject({ canal: 'mcp', client_id: c.clientId });
        expect(emitido.request_id ?? emitido.metadata?.request_id).toMatch(/^[0-9a-f-]{36}$/);
        expect((await renovar(c.clientId, c.refresh_token)).status).toBe(200);
        expect(acciones()).toHaveLength(2);
    });

    it('token válido con la escuela apagada: «mcp:denegado» una sola vez aunque insista', async () => {
        _reiniciarDenegados();
        const c = await conectar();
        h.bd.tablas.school_settings.find((x: any) => x.school_id === A).mcp_enabled = false;
        for (let i = 0; i < 5; i++) expect((await ping(c.access_token)).status).toBe(403);
        const denegados = h.bd.tablas.security_audit_log.filter((f: any) => f.action === 'mcp:denegado');
        expect(denegados).toHaveLength(1);
        expect(denegados[0].metadata).toMatchObject({ motivo: 'interruptor_escuela', ok: false, client_id: c.clientId });
    });

    it('reusar un refresh pasada la ventana revoca la conexión y deja «reuso_detectado»', async () => {
        const c = await conectar();
        expect((await renovar(c.clientId, c.refresh_token)).status).toBe(200);
        for (const t of h.bd.tablas.mcp_tokens) if (t.used_at) t.used_at = new Date(Date.now() - 60_000).toISOString();
        expect((await renovar(c.clientId, c.refresh_token)).status).toBe(400);
        expect(h.bd.tablas.mcp_grants[0].revoked_at).toBeTruthy();
        const fila = h.bd.tablas.security_audit_log.at(-1);
        expect(fila.action).toBe('mcp_admin:reuso_detectado');
        expect(fila.metadata).toMatchObject({ origen: 'refresh', client_id: c.clientId });
    });

    it('100 tokens inventados no escriben ni una fila', async () => {
        const antes = h.bd.tablas.security_audit_log.length;
        await Promise.all(Array.from({ length: 100 }, () => ping(crypto.randomBytes(32).toString('base64url'))));
        expect(h.bd.tablas.security_audit_log.length).toBe(antes);
    });
});

describe('H-16 y H-12 · consentimiento', () => {
    const cuerpo = (clientId: string, extra: Record<string, unknown> = {}) => ({
        client_id: clientId, redirect_uri: REDIRECT, state: 's', code_challenge: challenge, code_challenge_method: 'S256', school_id: A, version_herramientas: TOOLS_VERSION, ...extra,
    });

    it('el super admin de plataforma no puede consentir: 403, sin conexión y sin encender la escuela', async () => {
        const clientId = await registrar();
        h.bd.tablas.profiles[0].role = 'super_admin';
        h.bd.tablas.school_settings.find((x: any) => x.school_id === A).mcp_enabled = false;
        const info = await json(`/api/v1/mcp/consent/info?client_id=${clientId}&redirect_uri=${encodeURIComponent(REDIRECT)}`, { token: 'sesion-A' });
        expect(info.status).toBe(403);
        const r = await json('/api/v1/mcp/consent', { token: 'sesion-A', cuerpo: cuerpo(clientId, { activar_escuela: true }) });
        expect(r.status).toBe(403);
        expect((await r.json()).code).toBe('super_admin');
        expect(h.bd.tablas.mcp_grants).toHaveLength(0);
        expect(h.bd.tablas.school_settings.find((x: any) => x.school_id === A).mcp_enabled).toBe(false);
    });

    it('si la auditoría falla, la escuela NO queda encendida (el interruptor va después de crear y auditar la conexión)', async () => {
        const clientId = await registrar();
        h.bd.tablas.school_settings.find((x: any) => x.school_id === A).mcp_enabled = false;
        h.bd.fallar.add('security_audit_log');
        const r = await json('/api/v1/mcp/consent', { token: 'sesion-A', cuerpo: cuerpo(clientId, { activar_escuela: true }) });
        expect(r.status).toBe(500);
        expect(h.bd.tablas.school_settings.find((x: any) => x.school_id === A).mcp_enabled).toBe(false);
        expect(h.bd.tablas.mcp_grants.every((g: any) => g.revoked_at)).toBe(true);
    });

    it('con dos conexiones vigentes iguales no se crea una tercera: se reutiliza la más antigua', async () => {
        const clientId = await registrar();
        const fila = (id: string, creada: string) => ({ id, profile_id: U_A, school_id: A, client_id: clientId, scope: 'school:read', tools_version: 'vieja', created_at: creada, last_used_at: null, revoked_at: null });
        h.bd.tablas.mcp_grants.push(fila('99999999-0000-4000-8000-000000000002', '2026-12-02T00:00:00Z'), fila('99999999-0000-4000-8000-000000000001', '2026-12-01T00:00:00Z'));
        const r = await json('/api/v1/mcp/consent', { token: 'sesion-A', cuerpo: cuerpo(clientId) });
        expect(r.status, await r.clone().text()).toBe(200);
        expect(h.bd.tablas.mcp_grants).toHaveLength(2);
        expect(h.bd.tablas.mcp_grants.find((g: any) => g.id.endsWith('1')).tools_version).toBe(TOOLS_VERSION);
    });
});

describe('H-13 · sin MCP_PUBLIC_URL válida el conector no enciende', () => {
    it.each([
        ['ausente', undefined],
        ['http remoto', 'http://bff.example.com/mcp'],
        ['con usuario', 'https://u:p@bff.example.com/mcp'],
        ['no es URL', 'bff.example.com/mcp'],
    ])('%s: /mcp responde 503 y el descubrimiento no usa la cabecera Host', async (_n, valor) => {
        if (valor === undefined) delete process.env.MCP_PUBLIC_URL; else process.env.MCP_PUBLIC_URL = valor;
        expect((await ping(crypto.randomBytes(32).toString('base64url'))).status).toBe(503);
        for (const ruta of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server']) {
            const r = await json(ruta, { cabeceras: { 'X-Forwarded-Host': 'evil.example' } });
            expect(r.status).toBe(503);
            expect(await r.text()).not.toContain('evil.example');
        }
    });

    it('con la URL configurada, los metadatos salen de ella y no de quien pregunta', async () => {
        process.env.MCP_PUBLIC_URL = 'https://bffprod.example.com/mcp/';
        const r = await (await json('/.well-known/oauth-protected-resource')).json();
        expect(r.resource).toBe('https://bffprod.example.com/mcp');
        expect(r.authorization_servers).toEqual(['https://bffprod.example.com']);
    });
});

describe('H-02 · tope por IP antes de mirar el token (va de última: agota el cupo del archivo)', () => {
    it('700 tokens inventados desde una IP: 429 desde el que pasa el tope y nunca más de 600 consultas', async () => {
        const antesTokens = consultasA('mcp_tokens');
        const estados: number[] = [];
        for (let lote = 0; lote < 14; lote++) {
            const r = await Promise.all(Array.from({ length: 50 }, () => ping(crypto.randomBytes(32).toString('base64url'))));
            estados.push(...r.map((x) => x.status));
        }
        const rechazados = estados.filter((s) => s === 429).length;
        const sinToken = estados.filter((s) => s === 401).length;
        expect(sinToken + rechazados).toBe(700);
        expect(sinToken).toBeLessThanOrEqual(600);
        expect(rechazados).toBeGreaterThanOrEqual(100);
        expect(consultasA('mcp_tokens') - antesTokens).toBeLessThanOrEqual(600);
        // Y sigue cerrado para la siguiente petición de esa IP.
        expect((await ping(crypto.randomBytes(32).toString('base64url'))).status).toBe(429);
    }, 60_000);
});
