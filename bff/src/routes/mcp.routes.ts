/**
 * mcp.routes — conector MCP de SportMaps (docs/specs/mcp-sportmaps.md §3, §4, §8).
 *
 * Dos routers:
 *   · `mcpPublicRouter` (raíz, ANTES del CORS global): descubrimiento OAuth (RFC 9728 / 8414),
 *     registro dinámico (RFC 7591), authorize, token, revoke y `POST /mcp`. Lleva su propio CORS
 *     abierto SIN credenciales (los clientes de IA no son nuestra app; no hay cookies) y sus
 *     propios límites de uso.
 *   · `mcpAdminRouter` (/api/v1/mcp): lo que usa el administrador desde la app — pantalla de
 *     consentimiento, interruptor de la escuela, conexiones y auditoría. Sesión de Supabase +
 *     verificación EN CÓDIGO de que es admin de ESA escuela.
 *
 * El conector nace APAGADO: MCP_ENABLED=true (global) y school_settings.mcp_enabled (por escuela).
 */

import express, { Router, type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { supabase } from '../config/supabase';
import { storeClientIp } from '../middlewares/storeRateLimit';
import {
    OAuthError, SCOPE, TOOLS_VERSION, canjearCodigo, crearOReutilizarGrant, emitirCodigo, esChallengeValido,
    anfitrionDe, obtenerCliente, redirectUriValida, redirectVerificada, refrescar, registrarCliente, revocarGrant, revocarGrantsDeEscuela, revocarToken,
    sha256Hex, urlDelMcp,
} from '../services/mcp/oauth';
import { escuelasQueAdministra, esAdminDeEscuela, mcpApagadoGlobal, resolverAlcance } from '../services/mcp/alcance-mcp';
import { listarHerramientas, procesarMensaje } from '../services/mcp/protocolo';
import { auditarEventoConector } from '../services/mcp/auditoria';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─── Utilidades ─────────────────────────────────────────────────────────────

const origenDe = (req: Request) => new URL(urlDelMcp(req)).origin;
const urlMetadataRecurso = (req: Request) => `${origenDe(req)}/.well-known/oauth-protected-resource`;
const frontendUrl = () => (process.env.FRONTEND_URL || 'https://app.sportmaps.co').replace(/\/+$/, '');

function errorOAuth(res: Response, e: unknown) {
    if (e instanceof OAuthError) {
        if (e.status === 401) res.setHeader('WWW-Authenticate', 'Basic realm="oauth"');
        return res.status(e.status).json({ error: e.code, error_description: e.message });
    }
    return res.status(500).json({ error: 'server_error', error_description: 'Error interno.' });
}

/** MCP_RATE_LIMIT_SCALE multiplica los topes por IP (solo para pruebas de carga o ensayo; por defecto 1). */
const escalaLimites = () => Math.max(1, Number(process.env.MCP_RATE_LIMIT_SCALE) || 1);

const limitePorIp = (max: number, ventanaMs = 60_000) => rateLimit({
    windowMs: ventanaMs, max: () => max * escalaLimites(), standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `mcp-ip:${ipKeyGenerator(storeClientIp(req))}`,
    handler: (_req, res) => { res.status(429).json({ error: 'rate_limited', error_description: 'Demasiadas solicitudes. Espera un momento.' }); },
});

/** Límite del MCP por token (o IP si no trae): un cliente desbocado no gasta el cupo de otros. */
const limiteMcp = rateLimit({
    windowMs: 60_000, max: Number(process.env.MCP_RATE_LIMIT_PER_MIN) || 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => {
        const t = /^Bearer\s+(\S+)/i.exec(String(req.headers.authorization ?? ''))?.[1];
        return t ? `mcp-tok:${sha256Hex(t).slice(0, 32)}` : `mcp-ip:${ipKeyGenerator(storeClientIp(req))}`;
    },
    handler: (_req, res) => { res.status(429).json({ jsonrpc: '2.0', id: null, error: { code: -32029, message: 'Demasiadas solicitudes. Espera un momento.' } }); },
});

// ═══ Router público (raíz) ═══════════════════════════════════════════════════

export const mcpPublicRouter = Router();

// CORS propio: abierto, sin credenciales. Va antes del CORS global del BFF.
mcpPublicRouter.use(['/mcp', '/oauth', '/.well-known'], cors({
    origin: true, credentials: false, methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Accept', 'Mcp-Session-Id', 'Mcp-Protocol-Version'],
    exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'],
}));

// ── Descubrimiento ──
const metadataRecurso = (req: Request, res: Response) => res.json({
    resource: urlDelMcp(req),
    authorization_servers: [origenDe(req)],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'SportMaps',
});
mcpPublicRouter.get('/.well-known/oauth-protected-resource', metadataRecurso);
mcpPublicRouter.get('/.well-known/oauth-protected-resource/mcp', metadataRecurso);

mcpPublicRouter.get('/.well-known/oauth-authorization-server', (req, res) => {
    const o = origenDe(req);
    res.json({
        issuer: o,
        authorization_endpoint: `${o}/oauth/authorize`,
        token_endpoint: `${o}/oauth/token`,
        registration_endpoint: `${o}/oauth/register`,
        revocation_endpoint: `${o}/oauth/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: [SCOPE],
    });
});

// ── Registro dinámico de clientes (RFC 7591) ──
mcpPublicRouter.post('/oauth/register', limitePorIp(10, 60 * 60_000), express.json({ limit: '20kb' }), async (req, res) => {
    if (mcpApagadoGlobal()) return res.status(503).json({ error: 'server_error', error_description: 'Conector no disponible.' });
    try {
        const c = await registrarCliente(req.body ?? {});
        return res.status(201).json({
            client_id: c.client_id, client_name: c.client_name, redirect_uris: c.redirect_uris,
            grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
            token_endpoint_auth_method: 'none', scope: SCOPE,
        });
    } catch (e) { return errorOAuth(res, e); }
});

// ── Autorizar: valida y manda a la pantalla de consentimiento de la app ──
mcpPublicRouter.get('/oauth/authorize', limitePorIp(60), async (req, res) => {
    if (mcpApagadoGlobal()) return res.status(503).json({ error: 'temporarily_unavailable', error_description: 'Conector no disponible.' });
    const q = req.query as Record<string, string | undefined>;
    // Cliente y redirect_uri se validan ANTES de redirigir a ninguna parte (nunca a una URL sin validar).
    const cliente = await obtenerCliente(q.client_id);
    if (!cliente) return res.status(400).json({ error: 'invalid_client', error_description: 'client_id desconocido.' });
    if (!q.redirect_uri || !cliente.redirect_uris.includes(q.redirect_uri) || !redirectUriValida(q.redirect_uri)) {
        return res.status(400).json({ error: 'invalid_request', error_description: 'redirect_uri no coincide con la registrada.' });
    }
    const volver = (error: string, descripcion: string) => {
        const u = new URL(q.redirect_uri!);
        u.searchParams.set('error', error);
        u.searchParams.set('error_description', descripcion);
        if (q.state) u.searchParams.set('state', q.state);
        return res.redirect(302, u.toString());
    };
    if (q.response_type !== 'code') return volver('unsupported_response_type', 'Solo response_type=code.');
    // state es opcional: con PKCE obligatorio ya protege contra CSRF (RFC 9700 §2.1.7); si viene, se devuelve tal cual.
    if (q.state && q.state.length > 500) return volver('invalid_request', 'state demasiado largo.');
    if (q.code_challenge_method !== 'S256' || !esChallengeValido(q.code_challenge)) return volver('invalid_request', 'PKCE S256 es obligatorio.');
    const recurso = urlDelMcp(req);
    if (q.resource && q.resource.replace(/\/+$/, '') !== recurso) return volver('invalid_target', 'resource no es este servidor MCP.');

    const destino = new URL(`${frontendUrl()}/oauth/consent`);
    for (const k of ['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method'] as const) destino.searchParams.set(k, q[k]!);
    if (q.state) destino.searchParams.set('state', q.state);
    return res.redirect(302, destino.toString());
});

// ── Token (authorization_code + PKCE; refresh rotativo) ──
mcpPublicRouter.post('/oauth/token', limitePorIp(30), express.urlencoded({ extended: false, limit: '20kb' }), express.json({ limit: '20kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (mcpApagadoGlobal()) return res.status(503).json({ error: 'temporarily_unavailable', error_description: 'Conector no disponible.' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const recurso = urlDelMcp(req);
    try {
        if (b.grant_type === 'authorization_code') {
            return res.json(await canjearCodigo({
                code: b.code, clientId: b.client_id, redirectUri: b.redirect_uri, codeVerifier: b.code_verifier, resource: b.resource, resourceEsperado: recurso,
            }));
        }
        if (b.grant_type === 'refresh_token') {
            return res.json(await refrescar({ refreshToken: b.refresh_token, clientId: b.client_id, resourceEsperado: recurso }));
        }
        throw new OAuthError('unsupported_grant_type', 'Solo authorization_code y refresh_token.');
    } catch (e) { return errorOAuth(res, e); }
});

// ── Revocar (RFC 7009): siempre 200 ──
mcpPublicRouter.post('/oauth/revoke', limitePorIp(30), express.urlencoded({ extended: false, limit: '20kb' }), express.json({ limit: '20kb' }), async (req, res) => {
    try { await revocarToken((req.body as any)?.token); } catch { /* no revelar nada */ }
    res.status(200).json({});
});

// ── El MCP (Streamable HTTP, stateless, respuesta JSON) ──
const sinSoporte = (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Método no permitido. Usa POST.' } });
};
mcpPublicRouter.get('/mcp', sinSoporte);
mcpPublicRouter.delete('/mcp', sinSoporte);

mcpPublicRouter.post('/mcp', limiteMcp, express.json({ limit: '100kb' }), async (req: Request, res: Response) => {
    const token = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ''))?.[1] ?? '';
    const sinAcceso = (status: number, motivo: string) => {
        if (status === 401) res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${urlMetadataRecurso(req)}", scope="${SCOPE}"`);
        return res.status(status).json({ jsonrpc: '2.0', id: null, error: { code: status === 401 ? -32001 : -32002, message: motivo } });
    };
    if (!token) return sinAcceso(401, 'Falta el token de acceso.');
    try {
        const r = await resolverAlcance(token, urlDelMcp(req));
        if (!r.ok) {
            if (r.motivo === 'token') return sinAcceso(401, 'Token inválido, vencido o revocado.');
            if (r.motivo === 'apagado_global') return sinAcceso(503, 'El conector está apagado.');
            return sinAcceso(403, 'El conector no está habilitado para esta escuela o la persona ya no es administradora.');
        }
        // Arreglos (batch) no están en la versión 2025-06-18: se rechazan (evita amplificar).
        if (Array.isArray(req.body)) return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'No se admiten lotes de mensajes.' } });
        const respuesta = await procesarMensaje(req.body, {
            alcance: r.alcance,
            ip: storeClientIp(req),
            userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
            requestId: (req as any).id ?? null,
            log: (req as any).log ?? null,
        });
        if (respuesta === null) return res.status(202).end();
        return res.json(respuesta);
    } catch (err: any) {
        (req as any).log?.error({ err: err?.message }, 'mcp POST falló');
        return res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Error interno.' } });
    }
});

// ═══ Router del administrador (/api/v1/mcp) ══════════════════════════════════

export const mcpAdminRouter = Router();

/** Sesión de Supabase de la persona (sin exigir membresía: el consentimiento la valida por escuela). */
async function conSesion(req: Request, res: Response, next: NextFunction) {
    const token = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ''))?.[1];
    if (!token) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
    try {
        const { data: { user }, error } = await supabase.auth.getUser(token);
        if (error || !user) return res.status(401).json({ error: 'Sesión inválida.' });
        (req as any).mcpUser = { id: user.id };
        return next();
    } catch (e) { return next(e); }
}
mcpAdminRouter.use(limitePorIp(60), conSesion);

const usuarioId = (req: Request) => String((req as any).mcpUser.id);

/** Exige admin de ESA escuela (la del parámetro), nunca «admin de alguna». */
async function exigirAdminDe(req: Request, res: Response, schoolId: string): Promise<boolean> {
    if (!UUID_RE.test(schoolId)) { res.status(400).json({ error: 'Escuela inválida.' }); return false; }
    if (!(await esAdminDeEscuela(usuarioId(req), schoolId))) { res.status(403).json({ error: 'Solo la administración de la escuela puede gestionar el conector.' }); return false; }
    return true;
}

const resumenHerramientas = () => listarHerramientas().map((h) => ({ nombre: h.name, titulo: h.title, descripcion: h.description }));

/** Datos para la pantalla de consentimiento: cliente, escuelas que administra y qué ve el asistente. */
mcpAdminRouter.get('/consent/info', async (req, res) => {
    try {
        const cliente = await obtenerCliente(req.query.client_id);
        const uri = String(req.query.redirect_uri ?? '');
        if (!cliente || !cliente.redirect_uris.includes(uri)) return res.status(400).json({ error: 'La solicitud de conexión no es válida.' });
        const escuelas = await escuelasQueAdministra(usuarioId(req));
        const ids = escuelas.map((e) => e.id);
        const { data: ajustes } = ids.length ? await supabase.from('school_settings').select('school_id, mcp_enabled').in('school_id', ids) : { data: [] };
        const encendida = new Map<string, boolean>(((ajustes as any[]) ?? []).map((a) => [String(a.school_id), a.mcp_enabled === true]));
        return res.json({
            cliente: { nombre: cliente.client_name, sitio_destino: anfitrionDe(uri), verificado: redirectVerificada(uri) },
            escuelas: escuelas.map((e) => ({ ...e, conector_activo: encendida.get(e.id) === true })),
            herramientas: resumenHerramientas(),
            version_herramientas: TOOLS_VERSION,
            conector_disponible: !mcpApagadoGlobal(),
            no_ve: ['Nombres de deportistas o menores', 'Teléfonos y correos', 'Documentos de identidad', 'Datos de salud', 'Nada de otras escuelas'],
        });
    } catch (e: any) {
        req.log?.error({ err: e?.message }, 'mcp consent/info falló');
        return res.status(500).json({ error: 'No pudimos cargar la solicitud.' });
    }
});

/** El administrador aprueba: queda el grant fijado a UNA escuela y vuelve el código al cliente. */
mcpAdminRouter.post('/consent', express.json({ limit: '20kb' }), async (req, res) => {
    if (mcpApagadoGlobal()) return res.status(503).json({ error: 'El conector todavía no está disponible.' });
    const b = (req.body ?? {}) as Record<string, any>;
    try {
        const cliente = await obtenerCliente(b.client_id);
        if (!cliente || typeof b.redirect_uri !== 'string' || !cliente.redirect_uris.includes(b.redirect_uri)) return res.status(400).json({ error: 'La solicitud de conexión no es válida.' });
        if (b.code_challenge_method !== 'S256' || !esChallengeValido(b.code_challenge) || String(b.state ?? '').length > 500) return res.status(400).json({ error: 'La solicitud de conexión no es válida.' });
        if (b.version_herramientas !== TOOLS_VERSION) return res.status(409).json({ error: 'La lista de herramientas cambió. Recarga la pantalla y revisa lo que verá el asistente.' });
        const schoolId = String(b.school_id ?? '');
        if (!(await exigirAdminDe(req, res, schoolId))) return;
        // Cliente de un sitio que no es un conector conocido: la persona tiene que haberlo reconocido de forma explícita.
        if (!redirectVerificada(b.redirect_uri) && b.reconoce_sitio !== true) {
            return res.status(409).json({ error: `Esta conexión vuelve a ${anfitrionDe(b.redirect_uri) ?? 'un sitio desconocido'}, que no es un asistente conocido. Confirma que lo reconoces para continuar.`, code: 'sitio_no_verificado' });
        }

        // Interruptor de la escuela: si estaba apagado, solo se enciende con el «sí» explícito de ESTE admin.
        const { data: aj } = await supabase.from('school_settings').select('mcp_enabled').eq('school_id', schoolId).maybeSingle();
        if ((aj as any)?.mcp_enabled !== true) {
            if (b.activar_escuela !== true) return res.status(409).json({ error: 'Activa el conector para esta escuela para continuar.', code: 'conector_apagado' });
            const { error } = await supabase.from('school_settings').update({ mcp_enabled: true }).eq('school_id', schoolId);
            if (error) return res.status(500).json({ error: 'No pudimos activar el conector.' });
            await auditarEventoConector({ accion: 'interruptor_escuela', userId: usuarioId(req), schoolId, ip: storeClientIp(req), detalle: { enabled: true } });
        }

        const grant = await crearOReutilizarGrant({ profileId: usuarioId(req), schoolId, clientId: cliente.client_id });
        const codigo = await emitirCodigo({ grantId: grant.id, redirectUri: b.redirect_uri, codeChallenge: b.code_challenge, resource: urlDelMcp(req) });
        if (!(await auditarEventoConector({ accion: 'consentir', userId: usuarioId(req), schoolId, grantId: grant.id, ip: storeClientIp(req), userAgent: req.headers['user-agent'] as string, detalle: { client_id: cliente.client_id, tools_version: TOOLS_VERSION } }))) {
            await revocarGrant(grant.id, schoolId, usuarioId(req));
            return res.status(500).json({ error: 'No pudimos registrar tu autorización. Intenta de nuevo.' });
        }
        const u = new URL(b.redirect_uri);
        u.searchParams.set('code', codigo);
        if (b.state) u.searchParams.set('state', String(b.state));
        return res.json({ redirect_to: u.toString() });
    } catch (e: any) {
        req.log?.error({ err: e?.message }, 'mcp consent falló');
        return res.status(500).json({ error: 'No pudimos completar la conexión.' });
    }
});

/** Estado del conector en la escuela: interruptor y conexiones vigentes. */
mcpAdminRouter.get('/schools/:schoolId/estado', async (req, res) => {
    const schoolId = String(req.params.schoolId);
    if (!(await exigirAdminDe(req, res, schoolId))) return;
    // Conector apagado globalmente (o migración sin aplicar): no se toca la base, la pantalla dice «no disponible».
    if (mcpApagadoGlobal()) return res.json({ disponible: false, activo: false, version_herramientas: TOOLS_VERSION, herramientas: [], conexiones: [] });
    const [{ data: aj }, { data: grants }] = await Promise.all([
        supabase.from('school_settings').select('mcp_enabled').eq('school_id', schoolId).maybeSingle(),
        supabase.from('mcp_grants').select('id, profile_id, client_id, created_at, last_used_at, tools_version').eq('school_id', schoolId).is('revoked_at', null).order('created_at', { ascending: false }).limit(50),
    ]);
    const lista = (grants as any[]) ?? [];
    const clientes = [...new Set(lista.map((g) => g.client_id))];
    const personas = [...new Set(lista.map((g) => g.profile_id))];
    const [{ data: cs }, { data: ps }] = await Promise.all([
        clientes.length ? supabase.from('mcp_clients').select('client_id, client_name').in('client_id', clientes) : Promise.resolve({ data: [] as any[] }),
        personas.length ? supabase.from('profiles').select('id, full_name').in('id', personas) : Promise.resolve({ data: [] as any[] }),
    ]);
    const nombreCliente = new Map<string, string>(((cs as any[]) ?? []).map((c) => [c.client_id, c.client_name]));
    const nombrePersona = new Map<string, string>(((ps as any[]) ?? []).map((p) => [p.id, p.full_name ?? 'Administrador']));
    return res.json({
        disponible: !mcpApagadoGlobal(),
        activo: (aj as any)?.mcp_enabled === true,
        version_herramientas: TOOLS_VERSION,
        herramientas: resumenHerramientas(),
        conexiones: lista.map((g) => ({
            id: g.id, cliente: nombreCliente.get(g.client_id) ?? 'Cliente', autorizo: nombrePersona.get(g.profile_id) ?? 'Administrador',
            desde: g.created_at, ultimo_uso: g.last_used_at, version_herramientas: g.tools_version, desactualizada: g.tools_version !== TOOLS_VERSION,
        })),
    });
});

/** Encender/apagar el conector de la escuela. Apagar revoca todas las conexiones de una vez. */
mcpAdminRouter.put('/schools/:schoolId/interruptor', express.json({ limit: '5kb' }), async (req, res) => {
    const schoolId = String(req.params.schoolId);
    if (!(await exigirAdminDe(req, res, schoolId))) return;
    const activo = (req.body as any)?.activo;
    if (typeof activo !== 'boolean') return res.status(400).json({ error: 'Falta «activo» (true/false).' });
    if (activo && mcpApagadoGlobal()) return res.status(503).json({ error: 'El conector todavía no está disponible.' });
    const { data: existe } = await supabase.from('school_settings').select('school_id').eq('school_id', schoolId).maybeSingle();
    const { error } = existe
        ? await supabase.from('school_settings').update({ mcp_enabled: activo }).eq('school_id', schoolId)
        : await supabase.from('school_settings').insert({ school_id: schoolId, mcp_enabled: activo });
    if (error) return res.status(500).json({ error: 'No pudimos cambiar el conector.' });
    const revocadas = activo ? 0 : await revocarGrantsDeEscuela(schoolId, usuarioId(req));
    await auditarEventoConector({ accion: 'interruptor_escuela', userId: usuarioId(req), schoolId, ip: storeClientIp(req), detalle: { enabled: activo, conexiones_revocadas: revocadas } });
    return res.json({ activo, conexiones_revocadas: revocadas });
});

/** Revocar UNA conexión: el asistente pierde el acceso en la siguiente llamada. */
mcpAdminRouter.delete('/schools/:schoolId/conexiones/:grantId', async (req, res) => {
    const schoolId = String(req.params.schoolId);
    const grantId = String(req.params.grantId);
    if (!(await exigirAdminDe(req, res, schoolId))) return;
    if (!UUID_RE.test(grantId)) return res.status(400).json({ error: 'Conexión inválida.' });
    const ok = await revocarGrant(grantId, schoolId, usuarioId(req));
    if (!ok) return res.status(404).json({ error: 'No encontramos esa conexión.' });
    await auditarEventoConector({ accion: 'revocar', userId: usuarioId(req), schoolId, grantId, ip: storeClientIp(req) });
    return res.json({ revocada: true });
});

/** Qué consultó el asistente: lo que la política promete (§8.3). Solo lo de ESTA escuela. */
mcpAdminRouter.get('/schools/:schoolId/auditoria', async (req, res) => {
    const schoolId = String(req.params.schoolId);
    if (!(await exigirAdminDe(req, res, schoolId))) return;
    if (mcpApagadoGlobal()) return res.json({ registros: [] });
    const limite = Math.min(200, Math.max(1, Number(req.query.limite) || 50));
    const { data, error } = await supabase.from('security_audit_log')
        .select('id, ts, action, user_id, metadata')
        .eq('metadata->>school_id', schoolId).like('action', 'mcp%').order('ts', { ascending: false }).limit(limite);
    if (error) return res.status(500).json({ error: 'No pudimos leer la auditoría.' });
    return res.json({
        registros: ((data as any[]) ?? []).map((r) => ({
            id: r.id, cuando: r.ts, accion: r.action, ok: r.metadata?.ok ?? null, parametros: r.metadata?.params ?? null,
            cliente_id: r.metadata?.client_id ?? null, motivo: r.metadata?.motivo ?? null,
        })),
    });
});
