/**
 * OAuth del conector + capas de alcance + kill switches (spec §3, §8.2).
 * Base en memoria: se prueba el flujo real código → token → llamada, y que cada capa cierre.
 */
import crypto from 'node:crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({ bd: null as any }));
vi.mock('../../config/supabase', () => ({
    supabase: new Proxy({}, { get: (_t, k) => h.bd.supabase[k as string] }),
}));

import { crearBdFalsa } from './bd-falsa.test-helper';
import {
    OAuthError, canjearCodigo, crearOReutilizarGrant, emitirCodigo, pkceValido, redirectUriValida, refrescar,
    registrarCliente, revocarGrant, revocarGrantsDeEscuela, revocarToken, sha256Hex,
} from './oauth';
import { mcpApagadoGlobal, resolverAlcance } from './alcance-mcp';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const U_ADMIN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const U_COACH_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const U_SUPER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const RECURSO = 'https://api.sportmaps.test/mcp';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

const verifier = crypto.randomBytes(48).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

function datos() {
    return {
        schools: [{ id: A, name: 'Escuela A' }, { id: B, name: 'Escuela B' }],
        school_settings: [{ school_id: A, mcp_enabled: true }, { school_id: B, mcp_enabled: false }],
        school_members: [
            { profile_id: U_ADMIN_A, school_id: A, role: 'school_admin', status: 'active' },
            { profile_id: U_COACH_A, school_id: A, role: 'coach', status: 'active' },
            { profile_id: U_SUPER, school_id: A, role: 'owner', status: 'active' },
        ],
        profiles: [{ id: U_ADMIN_A, role: 'school' }, { id: U_COACH_A, role: 'coach' }, { id: U_SUPER, role: 'super_admin' }],
        mcp_clients: [], mcp_grants: [], mcp_tokens: [], security_audit_log: [],
    };
}

/** Flujo completo hasta tener un par de tokens para (persona, escuela). */
async function conectar(profileId: string, schoolId: string) {
    const cliente = await registrarCliente({ client_name: 'Claude', redirect_uris: [REDIRECT] });
    const grant = await crearOReutilizarGrant({ profileId, schoolId, clientId: cliente.client_id });
    const code = await emitirCodigo({ grantId: grant.id, redirectUri: REDIRECT, codeChallenge: challenge, resource: RECURSO });
    const tokens = await canjearCodigo({ code, clientId: cliente.client_id, redirectUri: REDIRECT, codeVerifier: verifier, resource: RECURSO, resourceEsperado: RECURSO });
    return { cliente, grant, code, tokens };
}

beforeEach(() => { h.bd = crearBdFalsa(datos()); process.env.MCP_ENABLED = 'true'; process.env.MCP_PUBLIC_URL = 'https://bff.prueba.example/mcp'; });
afterEach(() => { delete process.env.MCP_ENABLED; });

describe('primitivas', () => {
    it('PKCE S256: acepta el verifier correcto y rechaza otro o uno corto', () => {
        expect(pkceValido(verifier, challenge)).toBe(true);
        expect(pkceValido(crypto.randomBytes(48).toString('base64url'), challenge)).toBe(false);
        expect(pkceValido('corto', challenge)).toBe(false);
    });
    it('redirect_uri: https o loopback http; nada de fragmentos, javascript: ni http público', () => {
        expect(redirectUriValida('https://chatgpt.com/connector_platform_oauth_redirect')).toBe(true);
        expect(redirectUriValida('http://localhost:6274/oauth/callback')).toBe(true);
        expect(redirectUriValida('http://evil.com/cb')).toBe(false);
        expect(redirectUriValida('https://a.com/cb#frag')).toBe(false);
        expect(redirectUriValida('javascript:alert(1)')).toBe(false);
        expect(redirectUriValida('https://*.example.com/cb')).toBe(false);
        expect(redirectUriValida('https://claude.ai@evil.com/cb')).toBe(false);
    });
    it('registrar cliente exige redirect_uris válidas', async () => {
        await expect(registrarCliente({ client_name: 'x', redirect_uris: [] })).rejects.toBeInstanceOf(OAuthError);
        await expect(registrarCliente({ client_name: 'x', redirect_uris: ['http://evil.com/cb'] })).rejects.toBeInstanceOf(OAuthError);
    });
});

describe('flujo código → token → llamada', () => {
    it('el token resuelve a la ESCUELA del grant, la que consintió la persona', async () => {
        const { tokens } = await conectar(U_ADMIN_A, A);
        const r = await resolverAlcance(tokens.access_token, RECURSO);
        expect(r.ok).toBe(true);
        if (r.ok) { expect(r.alcance.schoolId).toBe(A); expect(r.alcance.userId).toBe(U_ADMIN_A); }
    });

    it('en base solo queda el HASH del token, nunca el valor', async () => {
        const { tokens, code } = await conectar(U_ADMIN_A, A);
        const guardado = JSON.stringify(h.bd.tablas.mcp_tokens);
        expect(guardado).not.toContain(tokens.access_token);
        expect(guardado).not.toContain(tokens.refresh_token);
        expect(guardado).not.toContain(code);
        expect(guardado).toContain(sha256Hex(tokens.access_token));
    });

    it('H-12 · dos consentimientos a la vez: el que choca con el índice único reutiliza la conexión del otro', async () => {
        const c = await registrarCliente({ client_name: 'Claude', redirect_uris: [REDIRECT] });
        const ganadora = { id: '99999999-0000-4000-8000-000000000001', profile_id: U_ADMIN_A, school_id: A, client_id: c.client_id, scope: 'school:read', tools_version: 'vieja', created_at: '2026-12-01T00:00:00Z', last_used_at: null, revoked_at: null };
        // La otra petición inserta justo entre la lectura y el insert de esta: la base responde 23505.
        h.bd.alInsertar((tabla: string) => {
            if (tabla !== 'mcp_grants') return null;
            h.bd.tablas.mcp_grants.push(ganadora);
            return { message: 'duplicate key value violates unique constraint "mcp_grants_vigente_uidx"', code: '23505' };
        });
        const g = await crearOReutilizarGrant({ profileId: U_ADMIN_A, schoolId: A, clientId: c.client_id });
        expect(g.id).toBe(ganadora.id);
        expect(h.bd.tablas.mcp_grants).toHaveLength(1);
    });

    it('H-11 · un cliente deshabilitado se comporta como desconocido y sus tokens dejan de servir; al rehabilitarlo vuelven', async () => {
        const { cliente, tokens } = await conectar(U_ADMIN_A, A);
        expect((await resolverAlcance(tokens.access_token, RECURSO)).ok).toBe(true);
        h.bd.tablas.mcp_clients.find((x: any) => x.client_id === cliente.client_id).disabled_at = '2026-12-18T00:00:00Z';
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'cliente_deshabilitado' });
        await expect(refrescar({ clientId: cliente.client_id, refreshToken: tokens.refresh_token, resourceEsperado: RECURSO })).rejects.toMatchObject({ code: 'invalid_client' });
        // No se revocó nada: es un interruptor.
        expect(h.bd.tablas.mcp_grants.every((x: any) => !x.revoked_at)).toBe(true);
        h.bd.tablas.mcp_clients.find((x: any) => x.client_id === cliente.client_id).disabled_at = null;
        expect((await resolverAlcance(tokens.access_token, RECURSO)).ok).toBe(true);
    });

    it('verifier equivocado, redirect distinta o cliente ajeno: invalid_grant / invalid_client', async () => {
        const c = await registrarCliente({ client_name: 'Claude', redirect_uris: [REDIRECT] });
        const otro = await registrarCliente({ client_name: 'Otro', redirect_uris: [REDIRECT] });
        const g = await crearOReutilizarGrant({ profileId: U_ADMIN_A, schoolId: A, clientId: c.client_id });
        const nuevo = () => emitirCodigo({ grantId: g.id, redirectUri: REDIRECT, codeChallenge: challenge, resource: RECURSO });
        const base = { clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier, resource: RECURSO, resourceEsperado: RECURSO };

        await expect(canjearCodigo({ ...base, code: await nuevo(), codeVerifier: crypto.randomBytes(48).toString('base64url') })).rejects.toMatchObject({ code: 'invalid_grant' });
        await expect(canjearCodigo({ ...base, code: await nuevo(), redirectUri: 'https://otra.com/cb' })).rejects.toMatchObject({ code: 'invalid_grant' });
        await expect(canjearCodigo({ ...base, code: await nuevo(), clientId: otro.client_id })).rejects.toMatchObject({ code: 'invalid_grant' });
        await expect(canjearCodigo({ ...base, code: await nuevo(), clientId: 'no-existe-no-existe' })).rejects.toMatchObject({ code: 'invalid_client' });
        await expect(canjearCodigo({ ...base, code: await nuevo(), resource: 'https://otro.com/mcp' })).rejects.toMatchObject({ code: 'invalid_target' });
    });

    it('el código es de UN solo uso y reusarlo revoca el consentimiento entero', async () => {
        const { cliente, grant, code, tokens } = await conectar(U_ADMIN_A, A);
        await expect(canjearCodigo({ code, clientId: cliente.client_id, redirectUri: REDIRECT, codeVerifier: verifier, resource: RECURSO, resourceEsperado: RECURSO }))
            .rejects.toMatchObject({ code: 'invalid_grant' });
        expect(h.bd.tablas.mcp_grants.find((g: any) => g.id === grant.id).revoked_at).toBeTruthy();
        // …y el token que ya se había emitido dejó de servir.
        expect((await resolverAlcance(tokens.access_token, RECURSO)).ok).toBe(false);
    });

    it('un código vencido no se canjea', async () => {
        const c = await registrarCliente({ client_name: 'Claude', redirect_uris: [REDIRECT] });
        const g = await crearOReutilizarGrant({ profileId: U_ADMIN_A, schoolId: A, clientId: c.client_id });
        const code = await emitirCodigo({ grantId: g.id, redirectUri: REDIRECT, codeChallenge: challenge, resource: RECURSO });
        h.bd.tablas.mcp_tokens.find((t: any) => t.kind === 'code').expires_at = new Date(Date.now() - 1000).toISOString();
        await expect(canjearCodigo({ code, clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: verifier, resource: RECURSO, resourceEsperado: RECURSO }))
            .rejects.toMatchObject({ code: 'invalid_grant' });
    });

    it('refresh rota: el nuevo sirve, y reusar el viejo pasada la ventana de gracia revoca el grant', async () => {
        const { cliente, grant, tokens } = await conectar(U_ADMIN_A, A);
        const nuevo = await refrescar({ refreshToken: tokens.refresh_token, clientId: cliente.client_id, resourceEsperado: RECURSO });
        expect((await resolverAlcance(nuevo.access_token, RECURSO)).ok).toBe(true);
        for (const t of h.bd.tablas.mcp_tokens) if (t.used_at) t.used_at = new Date(Date.now() - 60_000).toISOString();
        await expect(refrescar({ refreshToken: tokens.refresh_token, clientId: cliente.client_id, resourceEsperado: RECURSO })).rejects.toMatchObject({ code: 'invalid_grant' });
        expect(h.bd.tablas.mcp_grants.find((g: any) => g.id === grant.id).revoked_at).toBeTruthy();
        expect((await resolverAlcance(nuevo.access_token, RECURSO)).ok).toBe(false);
    });

    it('H-09 · reintento del refresh dentro de la ventana de gracia: entrega otro par y la conexión sigue', async () => {
        const { cliente, grant, tokens } = await conectar(U_ADMIN_A, A);
        const uno = await refrescar({ refreshToken: tokens.refresh_token, clientId: cliente.client_id, resourceEsperado: RECURSO });
        const dos = await refrescar({ refreshToken: tokens.refresh_token, clientId: cliente.client_id, resourceEsperado: RECURSO });
        expect(dos.access_token).not.toBe(uno.access_token);
        expect(h.bd.tablas.mcp_grants.find((g: any) => g.id === grant.id).revoked_at).toBeFalsy();
        expect((await resolverAlcance(uno.access_token, RECURSO)).ok).toBe(true);
        expect((await resolverAlcance(dos.access_token, RECURSO)).ok).toBe(true);
    });

    it('H-09 · con MCP_REFRESH_GRACE_S=0 no hay ventana: el reuso inmediato revoca', async () => {
        process.env.MCP_REFRESH_GRACE_S = '0';
        try {
            const { cliente, grant, tokens } = await conectar(U_ADMIN_A, A);
            await refrescar({ refreshToken: tokens.refresh_token, clientId: cliente.client_id, resourceEsperado: RECURSO });
            await expect(refrescar({ refreshToken: tokens.refresh_token, clientId: cliente.client_id, resourceEsperado: RECURSO })).rejects.toMatchObject({ code: 'invalid_grant' });
            expect(h.bd.tablas.mcp_grants.find((g: any) => g.id === grant.id).revoked_at).toBeTruthy();
        } finally { delete process.env.MCP_REFRESH_GRACE_S; }
    });

    it('H-09 · un verificador errado no quema el código: el correcto después sí entrega tokens, y una sola vez', async () => {
        const c = await registrarCliente({ client_name: 'Claude', redirect_uris: [REDIRECT] });
        const g = await crearOReutilizarGrant({ profileId: U_ADMIN_A, schoolId: A, clientId: c.client_id });
        const code = await emitirCodigo({ grantId: g.id, redirectUri: REDIRECT, codeChallenge: challenge, resource: RECURSO });
        const base = { code, clientId: c.client_id, redirectUri: REDIRECT, resource: RECURSO, resourceEsperado: RECURSO };
        await expect(canjearCodigo({ ...base, codeVerifier: 'x'.repeat(50) })).rejects.toMatchObject({ code: 'invalid_grant' });
        await expect(canjearCodigo({ ...base, redirectUri: 'https://claude.ai/otra', codeVerifier: verifier })).rejects.toMatchObject({ code: 'invalid_grant' });
        const t = await canjearCodigo({ ...base, codeVerifier: verifier });
        expect((await resolverAlcance(t.access_token, RECURSO)).ok).toBe(true);
        await expect(canjearCodigo({ ...base, codeVerifier: verifier })).rejects.toMatchObject({ code: 'invalid_grant' });
        expect(h.bd.tablas.mcp_grants.find((x: any) => x.id === g.id).revoked_at).toBeTruthy();
    });

    it('H-08 · verificado es la URL exacta del conector oficial: otra ruta, puerto o subdominio no lo es', async () => {
        const { redirectVerificada } = await import('./oauth');
        expect(redirectVerificada('https://claude.ai/api/mcp/auth_callback')).toBe(true);
        expect(redirectVerificada('https://claude.com/api/mcp/auth_callback')).toBe(true);
        for (const u of [
            'https://claude.ai/otra/ruta', 'https://claude.ai/api/mcp/auth_callback/x', 'https://claude.ai:8443/api/mcp/auth_callback',
            'https://x.claude.ai/api/mcp/auth_callback', 'https://claude.ai.evil.example/api/mcp/auth_callback',
            'http://claude.ai/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback?next=x', 'https://chatgpt.com/cualquier/cosa',
            'http://localhost:3000/cb', 'no-es-url',
        ]) expect(redirectVerificada(u), u).toBe(false);
        process.env.MCP_VERIFIED_REDIRECT_URIS = 'https://asistente.example/oauth/cb, http://inseguro.example/cb';
        try {
            expect(redirectVerificada('https://asistente.example/oauth/cb')).toBe(true);
            expect(redirectVerificada('https://asistente.example/otra')).toBe(false);
            expect(redirectVerificada('http://inseguro.example/cb')).toBe(false);
        } finally { delete process.env.MCP_VERIFIED_REDIRECT_URIS; }
    });

    it('un access token con otra audiencia no sirve', async () => {
        const { tokens } = await conectar(U_ADMIN_A, A);
        const r = await resolverAlcance(tokens.access_token, 'https://otro-servidor.com/mcp');
        expect(r).toMatchObject({ ok: false, motivo: 'token' });
    });

    it('un access token vencido no sirve', async () => {
        const { tokens } = await conectar(U_ADMIN_A, A);
        h.bd.tablas.mcp_tokens.find((t: any) => t.kind === 'access').expires_at = new Date(Date.now() - 1000).toISOString();
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'token' });
    });
});

describe('revocar corta el acceso YA', () => {
    it('revocar el grant: el siguiente uso falla y los tokens desaparecen', async () => {
        const { grant, tokens } = await conectar(U_ADMIN_A, A);
        expect(await revocarGrant(grant.id, A, U_ADMIN_A)).toBe(true);
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'token' });
        expect(h.bd.tablas.mcp_tokens).toHaveLength(0);
    });
    it('no se puede revocar un grant de OTRA escuela (se ata a la escuela del admin)', async () => {
        const { grant, tokens } = await conectar(U_ADMIN_A, A);
        expect(await revocarGrant(grant.id, B, U_ADMIN_A)).toBe(false);
        expect((await resolverAlcance(tokens.access_token, RECURSO)).ok).toBe(true);
    });
    it('apagar la escuela revoca todas sus conexiones', async () => {
        const uno = await conectar(U_ADMIN_A, A);
        expect(await revocarGrantsDeEscuela(A, U_ADMIN_A)).toBe(1);
        expect((await resolverAlcance(uno.tokens.access_token, RECURSO)).ok).toBe(false);
    });
    it('RFC 7009: revocar el refresh corta también los access', async () => {
        const { tokens } = await conectar(U_ADMIN_A, A);
        await revocarToken(tokens.refresh_token);
        expect((await resolverAlcance(tokens.access_token, RECURSO)).ok).toBe(false);
    });
});

describe('kill switches y rol (cada llamada los revalida)', () => {
    it('sin MCP_ENABLED=true el conector está apagado, aunque todo lo demás esté bien', async () => {
        const { tokens } = await conectar(U_ADMIN_A, A);
        delete process.env.MCP_ENABLED;
        expect(mcpApagadoGlobal()).toBe(true);
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'apagado_global' });
        process.env.MCP_ENABLED = 'false';
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'apagado_global' });
    });
    it('interruptor de la escuela apagado: cierra (y una escuela sin fila de ajustes también)', async () => {
        const { tokens } = await conectar(U_ADMIN_A, A);
        h.bd.tablas.school_settings.find((s: any) => s.school_id === A).mcp_enabled = false;
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'interruptor_escuela' });
        h.bd.tablas.school_settings = [];
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'interruptor_escuela' });
    });
    it('si la persona deja de ser admin de la escuela, el grant deja de servir', async () => {
        const { tokens } = await conectar(U_ADMIN_A, A);
        h.bd.tablas.school_members.find((m: any) => m.profile_id === U_ADMIN_A).status = 'inactive';
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'sin_rol_admin' });
    });
    it('un coach no usa el conector aunque tenga un grant', async () => {
        const { tokens } = await conectar(U_COACH_A, A);
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'sin_rol_admin' });
    });
    it('el super admin de plataforma no usa el conector', async () => {
        const { tokens } = await conectar(U_SUPER, A);
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'super_admin' });
    });
    it('ser admin de la escuela A no da acceso a la B: el grant ata la escuela', async () => {
        // La persona es admin de A; el grant se fija a B a mano (el consentimiento lo impide, esto prueba la última capa).
        h.bd.tablas.school_settings.find((s: any) => s.school_id === B).mcp_enabled = true;
        const { tokens } = await conectar(U_ADMIN_A, B);
        expect(await resolverAlcance(tokens.access_token, RECURSO)).toMatchObject({ ok: false, motivo: 'sin_rol_admin' });
    });
});
