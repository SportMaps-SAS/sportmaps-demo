/**
 * Conector MCP por HTTP, de punta a punta (spec §3, §4, §8): descubrimiento, registro dinámico,
 * authorize, consentimiento del administrador, token, POST /mcp, revocación y los endpoints de
 * administración. Base en memoria con DOS escuelas; sin red.
 */
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
    // Los topes por IP son reales; en la prueba se escalan para no chocar entre casos.
    process.env.MCP_RATE_LIMIT_SCALE = '1000';
    return { bd: null as any };
});
vi.mock('../config/supabase', () => ({
    supabase: new Proxy({}, { get: (_t, k) => h.bd.supabase[k as string] }),
}));
vi.mock('./reports', () => ({ ocupacionYCrecimiento: async () => ({ realTotalCapacity: 0, totalStudents: 0, netGrowthThisMonth: 0, occupancyData: [], growthDataList: [], meses: [] }) }));
vi.mock('../services/informe-cartera.service', async (orig) => ({ ...(await orig<any>()), armarInformeCartera: async () => { throw new Error('no se usa'); } }));

import { crearBdFalsa } from '../services/mcp/bd-falsa.test-helper';
import { vaciarCacheMcp } from '../services/mcp/cache';
import { mcpAdminRouter, mcpPublicRouter } from './mcp.routes';
import { TOOLS_VERSION } from '../services/mcp/oauth';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const U_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; // admin de A
const U_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; // admin de B
const U_PADRE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; // acudiente en A
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

const verifier = crypto.randomBytes(48).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

let servidor: http.Server;
let base: string;

beforeAll(async () => {
    process.env.MCP_PUBLIC_URL = 'http://127.0.0.1/mcp';
    const app = express();
    app.set('trust proxy', 1);
    app.use(mcpPublicRouter);
    app.use('/api/v1/mcp', mcpAdminRouter);
    servidor = http.createServer(app);
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
    const { port } = servidor.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
    // La audiencia es la URL pública configurada: la de este servidor de prueba.
    process.env.MCP_PUBLIC_URL = `${base}/mcp`;
});
afterAll(() => new Promise<void>((ok) => servidor.close(() => ok())));

beforeEach(() => {
    vaciarCacheMcp();
    process.env.MCP_ENABLED = 'true';
    h.bd = crearBdFalsa({
        schools: [{ id: A, name: 'Escuela A' }, { id: B, name: 'Escuela B' }],
        school_settings: [{ school_id: A, mcp_enabled: false }, { school_id: B, mcp_enabled: false }],
        school_members: [
            { profile_id: U_A, school_id: A, role: 'school_admin', status: 'active' },
            { profile_id: U_B, school_id: B, role: 'owner', status: 'active' },
            { profile_id: U_PADRE, school_id: A, role: 'parent', status: 'active' },
        ],
        profiles: [{ id: U_A, role: 'school', full_name: 'Ana Admin' }, { id: U_B, role: 'school' }, { id: U_PADRE, role: 'parent' }],
        teams: [], enrollments: [], attendance_records: [], offerings: [], offering_plans: [],
        mcp_clients: [], mcp_grants: [], mcp_tokens: [], security_audit_log: [],
    });
    h.bd.sesiones['sesion-A'] = U_A; h.bd.sesiones['sesion-B'] = U_B; h.bd.sesiones['sesion-padre'] = U_PADRE;
});
afterEach(() => { delete process.env.MCP_ENABLED; });

const json = (ruta: string, init: { método?: string; cuerpo?: unknown; token?: string } = {}) =>
    fetch(`${base}${ruta}`, {
        method: init.método ?? (init.cuerpo !== undefined ? 'POST' : 'GET'),
        headers: { 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
        body: init.cuerpo !== undefined ? JSON.stringify(init.cuerpo) : undefined,
        redirect: 'manual',
    });

const rpc = (token: string | undefined, method: string, params?: unknown, id: number | undefined = 1) =>
    json('/mcp', { token, cuerpo: { jsonrpc: '2.0', ...(id !== undefined ? { id } : {}), method, ...(params !== undefined ? { params } : {}) } });

async function registrar() {
    const r = await json('/oauth/register', { cuerpo: { client_name: 'Claude', redirect_uris: [REDIRECT] } });
    expect(r.status).toBe(201);
    return (await r.json()).client_id as string;
}

/** Flujo completo hasta tener access token de la escuela `schoolId` aprobado por la sesión dada. */
async function conectar(sesion: string, schoolId: string, extra: Record<string, unknown> = {}) {
    const clientId = await registrar();
    const consentimiento = {
        client_id: clientId, redirect_uri: REDIRECT, state: 'estado-123', code_challenge: challenge, code_challenge_method: 'S256',
        school_id: schoolId, version_herramientas: TOOLS_VERSION, activar_escuela: true, ...extra,
    };
    const aprobado = await json('/api/v1/mcp/consent', { token: sesion, cuerpo: consentimiento });
    return { clientId, aprobado, consentimiento };
}

async function tokenDe(sesion: string, schoolId: string) {
    const { clientId, aprobado } = await conectar(sesion, schoolId);
    expect(aprobado.status, await aprobado.clone().text()).toBe(200);
    const u = new URL((await aprobado.json()).redirect_to);
    expect(u.origin + u.pathname).toBe(REDIRECT);
    expect(u.searchParams.get('state')).toBe('estado-123');
    const t = await fetch(`${base}/oauth/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: u.searchParams.get('code')!, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier, resource: `${base}/mcp` }),
    });
    expect(t.status, await t.clone().text()).toBe(200);
    return { clientId, ...(await t.json()) } as { clientId: string; access_token: string; refresh_token: string; expires_in: number };
}

describe('descubrimiento', () => {
    it('metadatos del recurso y del servidor de autorización: PKCE S256, cliente público, sin implicit', async () => {
        const rec = await (await json('/.well-known/oauth-protected-resource')).json();
        expect(rec.resource).toBe(`${base}/mcp`);
        expect(rec.authorization_servers).toEqual([base]);
        const as = await (await json('/.well-known/oauth-authorization-server')).json();
        expect(as.code_challenge_methods_supported).toEqual(['S256']);
        expect(as.token_endpoint_auth_methods_supported).toEqual(['none']);
        expect(as.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
        expect(as.response_types_supported).toEqual(['code']);
        expect(as.registration_endpoint).toBe(`${base}/oauth/register`);
    });
});

describe('POST /mcp sin acceso', () => {
    it('sin token: 401 con WWW-Authenticate que apunta al descubrimiento', async () => {
        const r = await rpc(undefined, 'tools/list');
        expect(r.status).toBe(401);
        expect(r.headers.get('www-authenticate')).toContain('resource_metadata=');
    });
    it('token inventado: 401', async () => { expect((await rpc('inventado', 'tools/list')).status).toBe(401); });
    it('GET y DELETE: 405 (no hay SSE ni sesiones)', async () => {
        expect((await json('/mcp')).status).toBe(405);
        expect((await json('/mcp', { método: 'DELETE' })).status).toBe(405);
    });
    it('apagado global: 503 aunque el token sea válido', async () => {
        const t = await tokenDe('sesion-A', A);
        delete process.env.MCP_ENABLED;
        expect((await rpc(t.access_token, 'tools/list')).status).toBe(503);
    });
});

describe('authorize', () => {
    it('redirect_uri no registrada: 400 y NUNCA redirige a esa URL', async () => {
        const clientId = await registrar();
        const q = new URLSearchParams({ client_id: clientId, redirect_uri: 'https://evil.com/cb', response_type: 'code', state: 's', code_challenge: challenge, code_challenge_method: 'S256' });
        const r = await json(`/oauth/authorize?${q}`);
        expect(r.status).toBe(400);
        expect(r.headers.get('location')).toBeNull();
    });
    it('PKCE plain o ausente: vuelve al cliente con invalid_request', async () => {
        const clientId = await registrar();
        const q = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', state: 's', code_challenge: challenge, code_challenge_method: 'plain' });
        const r = await json(`/oauth/authorize?${q}`);
        expect(r.status).toBe(302);
        expect(new URL(r.headers.get('location')!).searchParams.get('error')).toBe('invalid_request');
    });
    it('sin state (clientes como el SDK oficial) sigue funcionando: PKCE protege; no se inventa un state', async () => {
        const clientId = await registrar();
        const q = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' });
        const r = await json(`/oauth/authorize?${q}`);
        expect(r.status).toBe(302);
        const u = new URL(r.headers.get('location')!);
        expect(u.pathname).toBe('/oauth/consent');
        expect(u.searchParams.has('state')).toBe(false);
        const ok = await json('/api/v1/mcp/consent', { token: 'sesion-A', cuerpo: { client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', school_id: A, version_herramientas: TOOLS_VERSION, activar_escuela: true } });
        expect(ok.status).toBe(200);
        expect(new URL((await ok.json()).redirect_to).searchParams.has('state')).toBe(false);
    });
    it('solicitud válida: manda a la pantalla de consentimiento de la app con los mismos parámetros', async () => {
        const clientId = await registrar();
        const q = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', state: 'abc', code_challenge: challenge, code_challenge_method: 'S256' });
        const r = await json(`/oauth/authorize?${q}`);
        expect(r.status).toBe(302);
        const u = new URL(r.headers.get('location')!);
        expect(u.pathname).toBe('/oauth/consent');
        expect(u.searchParams.get('state')).toBe('abc');
        expect(u.searchParams.get('code_challenge')).toBe(challenge);
    });
});

describe('consentimiento del administrador', () => {
    it('sin sesión: 401', async () => {
        const { aprobado } = await conectar('', A);
        expect(aprobado.status).toBe(401);
    });
    it('un acudiente no puede conectar el conector de la escuela donde es acudiente', async () => {
        const { aprobado } = await conectar('sesion-padre', A);
        expect(aprobado.status).toBe(403);
        expect(h.bd.tablas.mcp_grants).toHaveLength(0);
    });
    it('el admin de A no puede consentir para la escuela B', async () => {
        const { aprobado } = await conectar('sesion-A', B);
        expect(aprobado.status).toBe(403);
        expect(h.bd.tablas.mcp_grants).toHaveLength(0);
        expect(h.bd.tablas.school_settings.find((s: any) => s.school_id === B).mcp_enabled).toBe(false);
    });
    it('con la escuela apagada exige el «sí» explícito de activar; con él, la enciende y audita', async () => {
        const sin = await conectar('sesion-A', A, { activar_escuela: false });
        expect(sin.aprobado.status).toBe(409);
        expect((await sin.aprobado.json()).code).toBe('conector_apagado');
        const con = await conectar('sesion-A', A);
        expect(con.aprobado.status).toBe(200);
        expect(h.bd.tablas.school_settings.find((s: any) => s.school_id === A).mcp_enabled).toBe(true);
        expect(h.bd.tablas.security_audit_log.map((f: any) => f.action)).toEqual(expect.arrayContaining(['mcp_admin:interruptor_escuela', 'mcp_admin:consentir']));
    });
    it('un cliente cuya URL de retorno NO es un asistente conocido exige que la persona lo reconozca', async () => {
        const reg = await json('/oauth/register', { cuerpo: { client_name: 'Claude', redirect_uris: ['https://atacante.example/cb'] } });
        const clientId = (await reg.json()).client_id as string;
        const cuerpo = { client_id: clientId, redirect_uri: 'https://atacante.example/cb', state: 's', code_challenge: challenge, code_challenge_method: 'S256', school_id: A, version_herramientas: TOOLS_VERSION, activar_escuela: true };
        const info = await (await json(`/api/v1/mcp/consent/info?client_id=${clientId}&redirect_uri=${encodeURIComponent('https://atacante.example/cb')}`, { token: 'sesion-A' })).json();
        expect(info.cliente).toMatchObject({ sitio_destino: 'atacante.example', verificado: false });
        const sin = await json('/api/v1/mcp/consent', { token: 'sesion-A', cuerpo });
        expect(sin.status).toBe(409);
        expect((await sin.json()).code).toBe('sitio_no_verificado');
        expect(h.bd.tablas.mcp_grants).toHaveLength(0);
        const con = await json('/api/v1/mcp/consent', { token: 'sesion-A', cuerpo: { ...cuerpo, reconoce_sitio: true } });
        expect(con.status).toBe(200);
    });
    it('si la lista de herramientas cambió desde que la persona la vio: 409 y no se emite nada', async () => {
        const { aprobado } = await conectar('sesion-A', A, { version_herramientas: 'vieja' });
        expect(aprobado.status).toBe(409);
        expect(h.bd.tablas.mcp_tokens).toHaveLength(0);
    });
    it('PKCE plain en el consentimiento se rechaza', async () => {
        const { aprobado } = await conectar('sesion-A', A, { code_challenge_method: 'plain' });
        expect(aprobado.status).toBe(400);
    });
    it('si no se pudo auditar el consentimiento, se revoca y no se entrega el código', async () => {
        h.bd.fallar.add('security_audit_log');
        const { aprobado } = await conectar('sesion-A', A);
        expect(aprobado.status).toBe(500);
        expect(h.bd.tablas.mcp_grants.every((g: any) => g.revoked_at)).toBe(true);
    });
});

describe('flujo completo y uso del MCP', () => {
    it('conecta, lista herramientas, llama una y deja auditoría con la escuela del consentimiento', async () => {
        const t = await tokenDe('sesion-A', A);
        const init = await (await rpc(t.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } })).json();
        expect(init.result.serverInfo.name).toBe('sportmaps-mcp');
        const lista = await (await rpc(t.access_token, 'tools/list')).json();
        expect(lista.result.tools.map((x: any) => x.name)).toEqual(expect.arrayContaining(['recaudo', 'cartera_resumen', 'listar_grupos']));
        const llamada = await (await rpc(t.access_token, 'tools/call', { name: 'info_conector', arguments: {} })).json();
        const out = JSON.parse(llamada.result.content[0].text);
        expect(out.escuela.nombre).toContain('Escuela A');
        expect(llamada.result.content[0].text).not.toContain('Escuela B');
        const fila = h.bd.tablas.security_audit_log.find((f: any) => f.action === 'mcp:info_conector');
        expect(fila.metadata).toMatchObject({ school_id: A, client_id: t.clientId, ok: true });
        expect(fila.user_id).toBe(U_A);
    });

    it('una notificación recibe 202 sin cuerpo; un lote (array) se rechaza', async () => {
        const t = await tokenDe('sesion-A', A);
        const n = await rpc(t.access_token, 'notifications/initialized', undefined, undefined);
        expect(n.status).toBe(202);
        const lote = await json('/mcp', { token: t.access_token, cuerpo: [{ jsonrpc: '2.0', id: 1, method: 'ping' }] });
        expect(lote.status).toBe(400);
    });

    it('el admin de B conecta B y NO ve nada de A (cada token, su escuela)', async () => {
        const tA = await tokenDe('sesion-A', A);
        const tB = await tokenDe('sesion-B', B);
        const nombre = async (tk: string) => JSON.parse((await (await rpc(tk, 'tools/call', { name: 'info_conector', arguments: {} })).json()).result.content[0].text).escuela.nombre as string;
        expect(await nombre(tA.access_token)).toContain('Escuela A');
        expect(await nombre(tB.access_token)).toContain('Escuela B');
    });

    it('token con otro `resource` en el canje: invalid_target', async () => {
        const { clientId, aprobado } = await conectar('sesion-A', A);
        const code = new URL((await aprobado.json()).redirect_to).searchParams.get('code')!;
        const t = await fetch(`${base}/oauth/token`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier, resource: 'https://otro.com/mcp' }),
        });
        expect(t.status).toBe(400);
        expect((await t.json()).error).toBe('invalid_target');
    });

    it('refresh por HTTP rota los tokens', async () => {
        const t = await tokenDe('sesion-A', A);
        const r = await fetch(`${base}/oauth/token`, {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.clientId }),
        });
        expect(r.status).toBe(200);
        expect((await rpc((await r.json()).access_token, 'ping')).status).toBe(200);
        // Pasada la ventana de gracia, reusar el refresh viejo se rechaza.
        for (const t of h.bd.tablas.mcp_tokens) if (t.used_at) t.used_at = new Date(Date.now() - 60_000).toISOString();
        const otra = await fetch(`${base}/oauth/token`, {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.clientId }),
        });
        expect(otra.status).toBe(400);
    });

    it('grant_type no soportado (password, client_credentials): 400', async () => {
        const r = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grant_type: 'password', username: 'a', password: 'b' }) });
        expect(r.status).toBe(400);
        expect((await r.json()).error).toBe('unsupported_grant_type');
    });
});

describe('administración desde la app', () => {
    it('estado, auditoría y revocar: solo el admin de ESA escuela', async () => {
        const t = await tokenDe('sesion-A', A);
        await rpc(t.access_token, 'tools/call', { name: 'info_conector', arguments: {} });

        const estado = await (await json(`/api/v1/mcp/schools/${A}/estado`, { token: 'sesion-A' })).json();
        expect(estado.activo).toBe(true);
        expect(estado.conexiones).toHaveLength(1);
        expect(estado.conexiones[0]).toMatchObject({ cliente: 'Claude', autorizo: 'Ana Admin', desactualizada: false });

        const aud = await (await json(`/api/v1/mcp/schools/${A}/auditoria`, { token: 'sesion-A' })).json();
        expect(aud.registros.map((r: any) => r.accion)).toEqual(expect.arrayContaining(['mcp:info_conector', 'mcp_admin:consentir']));

        // El admin de B no puede ver ni tocar lo de A.
        expect((await json(`/api/v1/mcp/schools/${A}/estado`, { token: 'sesion-B' })).status).toBe(403);
        expect((await json(`/api/v1/mcp/schools/${A}/auditoria`, { token: 'sesion-B' })).status).toBe(403);
        expect((await json(`/api/v1/mcp/schools/${A}/conexiones/${estado.conexiones[0].id}`, { token: 'sesion-B', método: 'DELETE' })).status).toBe(403);
        expect((await json(`/api/v1/mcp/schools/${A}/interruptor`, { token: 'sesion-padre', método: 'PUT', cuerpo: { activo: false } })).status).toBe(403);
    });

    it('la auditoría de A no incluye las llamadas de B', async () => {
        const tA = await tokenDe('sesion-A', A);
        const tB = await tokenDe('sesion-B', B);
        await rpc(tA.access_token, 'tools/call', { name: 'info_conector', arguments: {} });
        await rpc(tB.access_token, 'tools/call', { name: 'info_conector', arguments: {} });
        const aud = await (await json(`/api/v1/mcp/schools/${A}/auditoria`, { token: 'sesion-A' })).json();
        expect(aud.registros.length).toBeGreaterThan(0);
        expect(JSON.stringify(aud)).not.toContain(tB.clientId);
    });

    it('revocar una conexión corta el acceso en la siguiente llamada', async () => {
        const t = await tokenDe('sesion-A', A);
        expect((await rpc(t.access_token, 'ping')).status).toBe(200);
        const estado = await (await json(`/api/v1/mcp/schools/${A}/estado`, { token: 'sesion-A' })).json();
        const r = await json(`/api/v1/mcp/schools/${A}/conexiones/${estado.conexiones[0].id}`, { token: 'sesion-A', método: 'DELETE' });
        expect(r.status).toBe(200);
        expect((await rpc(t.access_token, 'ping')).status).toBe(401);
    });

    it('apagar el conector de la escuela revoca todas sus conexiones; encenderlo no las resucita', async () => {
        const t = await tokenDe('sesion-A', A);
        const off = await json(`/api/v1/mcp/schools/${A}/interruptor`, { token: 'sesion-A', método: 'PUT', cuerpo: { activo: false } });
        expect(await off.json()).toMatchObject({ activo: false, conexiones_revocadas: 1 });
        expect((await rpc(t.access_token, 'ping')).status).toBe(401);
        await json(`/api/v1/mcp/schools/${A}/interruptor`, { token: 'sesion-A', método: 'PUT', cuerpo: { activo: true } });
        expect((await rpc(t.access_token, 'ping')).status).toBe(401);
    });

    it('con el conector apagado globalmente, estado y auditoría responden «no disponible» sin tocar la base', async () => {
        delete process.env.MCP_ENABLED;
        h.bd.consultas.length = 0;
        const e = await (await json(`/api/v1/mcp/schools/${A}/estado`, { token: 'sesion-A' })).json();
        expect(e).toMatchObject({ disponible: false, activo: false, conexiones: [] });
        expect((await (await json(`/api/v1/mcp/schools/${A}/auditoria`, { token: 'sesion-A' })).json()).registros).toEqual([]);
        expect(h.bd.consultas.filter((c: any) => c.tabla.startsWith('mcp_') || c.tabla === 'security_audit_log')).toEqual([]);
    });

    it('el interruptor exige un booleano', async () => {
        expect((await json(`/api/v1/mcp/schools/${A}/interruptor`, { token: 'sesion-A', método: 'PUT', cuerpo: { activo: 'si' } })).status).toBe(400);
    });

    it('un id de escuela que no es UUID se rechaza antes de consultar', async () => {
        expect((await json(`/api/v1/mcp/schools/no-es-uuid/estado`, { token: 'sesion-A' })).status).toBe(400);
    });
});
