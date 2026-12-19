/**
 * oauth — servidor OAuth 2.1 mínimo del conector MCP (docs/specs/mcp-sportmaps.md §3).
 *
 *   · Cliente público + PKCE S256 obligatorio. Sin secreto, sin implicit, sin password.
 *   · Token OPACO: en la base solo vive su hash SHA-256 (nunca el valor).
 *   · La escuela queda fijada en el GRANT (consentimiento); el cliente nunca la elige.
 *   · Código de un solo uso (60 s). Refresh rotativo: reusar uno ya usado revoca el grant entero.
 *   · Revocar = poner revoked_at en el grant y borrar sus tokens: corta en la siguiente llamada.
 *
 * Todo acceso a base es con service_role (las tablas no tienen policies ni GRANT para otros roles).
 */

import crypto from 'node:crypto';
import { supabase } from '../../config/supabase';
import { sanitizeFreeText } from '../../utils/sanitize';

/**
 * Versión del catálogo de herramientas que la persona ve al consentir (D10). Una conexión con otra versión
 * deja de servir (401 en /mcp, invalid_grant al renovar) hasta que la persona vuelve a consentir.
 * REGLA: solo sube cuando cambia lo que el asistente puede VER o HACER (tool nueva, dato nuevo en una
 * respuesta). Corregir errores o reducir exposición NO la sube: subirla desconecta a todas las escuelas.
 */
export const TOOLS_VERSION = '2026-12-17.1';
export const SCOPE = 'school:read';

export const CODE_TTL_S = 60;
export const ACCESS_TTL_S = 15 * 60;
export const REFRESH_TTL_S = 30 * 24 * 3600;

export type ErrorOAuth =
    | 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'invalid_target'
    | 'unsupported_grant_type' | 'invalid_redirect_uri' | 'server_error';

export class OAuthError extends Error {
    /** Si el error vino de reusar un código o refresh ya gastado, la conexión que se revocó (para auditarlo). */
    public reuso?: { grantId: string; schoolId: string; profileId: string; clientId: string };
    constructor(public readonly code: ErrorOAuth, message: string, public readonly status = 400) {
        super(message);
        this.name = 'OAuthError';
    }
}

// ─── Primitivas ─────────────────────────────────────────────────────────────

export const sha256Hex = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const tokenAleatorio = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

/** PKCE S256: BASE64URL(SHA256(verifier)) === challenge, en tiempo constante. */
export function pkceValido(verifier: string, challenge: string): boolean {
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
    const calculado = crypto.createHash('sha256').update(verifier).digest('base64url');
    const a = Buffer.from(calculado);
    const b = Buffer.from(challenge);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const esChallengeValido = (c: unknown): c is string => typeof c === 'string' && /^[A-Za-z0-9_-]{43}$/.test(c);

/** https en cualquier host, o http solo en loopback (clientes locales y MCP Inspector). Sin fragmento. */
export function redirectUriValida(uri: unknown): uri is string {
    if (typeof uri !== 'string' || uri.length > 500) return false;
    let u: URL;
    try { u = new URL(uri); } catch { return false; }
    if (u.hash || u.username || u.password || u.hostname.includes('*')) return false;
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]');
}

/**
 * URL pública del MCP, tomada SOLO de MCP_PUBLIC_URL (https, o http de loopback para pruebas). null = no está
 * o no sirve, y entonces el conector no enciende (ver mcpApagadoGlobal). Nunca se deduce de la cabecera Host:
 * la manda quien hace la petición, y de ahí salían la audiencia de los tokens y los metadatos de OAuth.
 */
export function urlPublicaDelMcp(): string | null {
    const fija = process.env.MCP_PUBLIC_URL?.trim();
    if (!fija) return null;
    let u: URL;
    try { u = new URL(fija); } catch { return null; }
    if (u.username || u.password || u.hash || u.search) return null;
    const loopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) return null;
    return fija.replace(/\/+$/, '');
}

/** Audiencia (RFC 8707). Sin URL pública válida el conector está apagado; el valor de relleno no se llega a usar. */
export function urlDelMcp(): string {
    return urlPublicaDelMcp() ?? 'https://mcp.invalid/mcp';
}

/** Forma de los tokens que emitimos (32 bytes en base64url). Lo que no la tenga se rechaza sin consultar la base. */
export const tieneFormaDeToken = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(t);

/**
 * URLs de retorno de los conectores oficiales, EXACTAS. El registro dinámico es abierto: cualquiera puede
 * registrar un cliente llamado «Claude» con SU URL de retorno (phishing de consentimiento). Por eso la pantalla
 * muestra el sitio de destino y, si la URL no es una de estas, exige que la persona lo reconozca.
 * No basta el anfitrión: otra ruta, otro puerto o un subdominio del mismo sitio NO es el conector oficial.
 * Ampliable con MCP_VERIFIED_REDIRECT_URIS (CSV de URLs https completas), tras confirmar cada una en la
 * documentación oficial del asistente.
 */
const RETORNOS_OFICIALES = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];

const normalizar = (uri: string): string | null => {
    try {
        const u = new URL(uri);
        if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null;
        return `${u.origin}${u.pathname}`;
    } catch { return null; }
};

export function retornosVerificados(): string[] {
    const extra = (process.env.MCP_VERIFIED_REDIRECT_URIS ?? '').split(',').map((x) => normalizar(x.trim())).filter((x): x is string => !!x);
    return [...RETORNOS_OFICIALES, ...extra];
}

export function anfitrionDe(uri: string): string | null {
    try { return new URL(uri).hostname.toLowerCase(); } catch { return null; }
}

/** Verificado = la URL completa (origen y ruta, sin parámetros) es la de un conector oficial. Loopback NO cuenta. */
export function redirectVerificada(uri: string): boolean {
    const n = normalizar(uri);
    return !!n && retornosVerificados().includes(n);
}

/** Misma URL aunque venga con/sin barra final. */
const mismaUrl = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

const enSegundos = (s: number) => new Date(Date.now() + s * 1000).toISOString();

// ─── Clientes (registro dinámico, RFC 7591) ─────────────────────────────────

export interface ClienteMcp { client_id: string; client_name: string; redirect_uris: string[] }

export async function registrarCliente(entrada: { client_name?: unknown; redirect_uris?: unknown }): Promise<ClienteMcp> {
    const uris = Array.isArray(entrada.redirect_uris) ? entrada.redirect_uris : [];
    if (!uris.length || uris.length > 10 || !uris.every(redirectUriValida)) {
        throw new OAuthError('invalid_redirect_uri', 'redirect_uris debe traer de 1 a 10 URLs https (o http de loopback), sin fragmento.');
    }
    // El nombre se le muestra a la persona al consentir: sin marcas de dirección de texto ni invisibles, y cortado
    // por puntos de código (no parte un emoji).
    const nombre = sanitizeFreeText(typeof entrada.client_name === 'string' ? entrada.client_name.replace(/[<>]/g, '') : '', { max: 120 }) || 'Cliente MCP';
    const fila = { client_id: tokenAleatorio(24), client_name: nombre, redirect_uris: [...new Set(uris as string[])] };
    const { error } = await supabase.from('mcp_clients').insert(fila);
    if (error) throw new OAuthError('server_error', 'No se pudo registrar el cliente.', 500);
    return fila;
}

export async function obtenerCliente(clientId: unknown): Promise<ClienteMcp | null> {
    if (typeof clientId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(clientId)) return null;
    const { data } = await supabase.from('mcp_clients').select('client_id, client_name, redirect_uris, disabled_at').eq('client_id', clientId).maybeSingle();
    // Interruptor por cliente (spec §8.2): deshabilitado se comporta como desconocido en todo el flujo OAuth.
    if (!data || (data as any).disabled_at) return null;
    const { client_id, client_name, redirect_uris } = data as ClienteMcp;
    return { client_id, client_name, redirect_uris };
}

// ─── Grants (consentimiento por escuela) ────────────────────────────────────

export interface Grant {
    id: string; profile_id: string; school_id: string; client_id: string; scope: string;
    tools_version: string; created_at: string; last_used_at: string | null; revoked_at: string | null;
}

const COLS_GRANT = 'id, profile_id, school_id, client_id, scope, tools_version, created_at, last_used_at, revoked_at';

/** Un grant vigente por (persona, escuela, cliente): consentir otra vez lo reutiliza y actualiza la versión. */
export async function crearOReutilizarGrant(e: { profileId: string; schoolId: string; clientId: string }): Promise<Grant> {
    // El índice único «mcp_grants_vigente_uidx» garantiza una sola vigente. Se lee sin maybeSingle por si quedara
    // alguna duplicada de antes del índice: se toma la más antigua.
    const vigente = async (): Promise<Grant | null> => {
        const { data: previos } = await supabase.from('mcp_grants').select(COLS_GRANT)
            .eq('profile_id', e.profileId).eq('school_id', e.schoolId).eq('client_id', e.clientId).is('revoked_at', null)
            .order('created_at', { ascending: true }).limit(1);
        return ((previos as Grant[] | null) ?? [])[0] ?? null;
    };
    const previo = await vigente();
    if (previo) {
        await supabase.from('mcp_grants').update({ tools_version: TOOLS_VERSION }).eq('id', (previo as any).id);
        return { ...(previo as Grant), tools_version: TOOLS_VERSION };
    }
    const { data, error } = await supabase.from('mcp_grants').insert({
        profile_id: e.profileId, school_id: e.schoolId, client_id: e.clientId, scope: SCOPE, tools_version: TOOLS_VERSION,
    }).select(COLS_GRANT).single();
    // Dos consentimientos a la vez: el segundo choca con el índice único (23505) y reutiliza la conexión del primero.
    if (error && (error as any).code === '23505') {
        const ganadora = await vigente();
        if (ganadora) {
            await supabase.from('mcp_grants').update({ tools_version: TOOLS_VERSION }).eq('id', ganadora.id);
            return { ...ganadora, tools_version: TOOLS_VERSION };
        }
    }
    if (error || !data) throw new OAuthError('server_error', 'No se pudo guardar el consentimiento.', 500);
    return data as Grant;
}

/** Corta el acceso YA: marca el grant y borra todos sus tokens. Solo toca grants de la escuela dada. */
export async function revocarGrant(grantId: string, schoolId: string, porUserId: string | null): Promise<boolean> {
    const { data } = await supabase.from('mcp_grants')
        .update({ revoked_at: new Date().toISOString(), revoked_by: porUserId })
        .eq('id', grantId).eq('school_id', schoolId).is('revoked_at', null).select('id');
    if (!(data as any[] | null)?.length) return false;
    await supabase.from('mcp_tokens').delete().eq('grant_id', grantId);
    return true;
}

/** Revocar todo lo de una escuela (apagar el interruptor o salir de la escuela). */
export async function revocarGrantsDeEscuela(schoolId: string, porUserId: string | null): Promise<number> {
    const { data } = await supabase.from('mcp_grants')
        .update({ revoked_at: new Date().toISOString(), revoked_by: porUserId })
        .eq('school_id', schoolId).is('revoked_at', null).select('id');
    const ids = ((data as any[]) ?? []).map((g) => g.id);
    if (ids.length) await supabase.from('mcp_tokens').delete().in('grant_id', ids);
    return ids.length;
}

// ─── Códigos y tokens ───────────────────────────────────────────────────────

export async function emitirCodigo(e: {
    grantId: string; redirectUri: string; codeChallenge: string; resource: string;
}): Promise<string> {
    const codigo = tokenAleatorio(32);
    const { error } = await supabase.from('mcp_tokens').insert({
        token_hash: sha256Hex(codigo), kind: 'code', grant_id: e.grantId, expires_at: enSegundos(CODE_TTL_S),
        code_challenge: e.codeChallenge, redirect_uri: e.redirectUri, resource: e.resource,
    });
    if (error) throw new OAuthError('server_error', 'No se pudo emitir el código.', 500);
    return codigo;
}

export interface ParDeTokens {
    access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string;
}

async function emitirPar(grantId: string, resource: string): Promise<ParDeTokens> {
    const access = tokenAleatorio(32);
    const refresh = tokenAleatorio(32);
    const { error } = await supabase.from('mcp_tokens').insert([
        { token_hash: sha256Hex(access), kind: 'access', grant_id: grantId, expires_at: enSegundos(ACCESS_TTL_S), resource },
        { token_hash: sha256Hex(refresh), kind: 'refresh', grant_id: grantId, expires_at: enSegundos(REFRESH_TTL_S), resource },
    ]);
    if (error) throw new OAuthError('server_error', 'No se pudieron emitir los tokens.', 500);
    // Limpieza ocasional de vencidos (barata, sin job aparte).
    if (Math.random() < 0.02) {
        // Perezoso: hace falta .then() para que se envíe.
        supabase.from('mcp_tokens').delete().lt('expires_at', new Date(Date.now() - 24 * 3600_000).toISOString())
            .then(() => undefined, () => undefined);
    }
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: SCOPE };
}

async function grantVigente(grantId: string): Promise<Grant | null> {
    const { data } = await supabase.from('mcp_grants').select(COLS_GRANT).eq('id', grantId).maybeSingle();
    const g = (data as Grant | null) ?? null;
    return g && !g.revoked_at ? g : null;
}

/** Marca el token como usado SOLO si estaba libre y vigente (un solo ganador, sin carrera). */
async function consumir(hash: string, kind: 'code' | 'refresh') {
    const { data } = await supabase.from('mcp_tokens')
        .update({ used_at: new Date().toISOString() })
        .eq('token_hash', hash).eq('kind', kind).is('used_at', null).gt('expires_at', new Date().toISOString())
        .select('token_hash, grant_id, code_challenge, redirect_uri, resource');
    return ((data as any[]) ?? [])[0] ?? null;
}

/** Si el token ya estaba usado, alguien lo está reusando: se revoca el grant entero. */
async function detectarReuso(hash: string, kind: 'code' | 'refresh'): Promise<OAuthError['reuso']> {
    const { data } = await supabase.from('mcp_tokens').select('grant_id, used_at').eq('token_hash', hash).eq('kind', kind).maybeSingle();
    const t = data as { grant_id: string; used_at: string | null } | null;
    if (!t?.used_at) return undefined;
    const { data: fila } = await supabase.from('mcp_grants').select('school_id, profile_id, client_id').eq('id', t.grant_id).maybeSingle();
    const g = fila as { school_id: string; profile_id: string; client_id: string } | null;
    if (!g?.school_id) return undefined;
    const revocado = await revocarGrant(t.grant_id, g.school_id, null);
    return revocado ? { grantId: t.grant_id, schoolId: g.school_id, profileId: g.profile_id, clientId: g.client_id } : undefined;
}

/** invalid_grant por token gastado; si eso revocó una conexión, el error lo lleva para que la ruta lo audite. */
async function errorPorGastado(hash: string, kind: 'code' | 'refresh', mensaje: string): Promise<OAuthError> {
    const err = new OAuthError('invalid_grant', mensaje);
    err.reuso = await detectarReuso(hash, kind);
    return err;
}

export async function canjearCodigo(e: {
    code: unknown; clientId: unknown; redirectUri: unknown; codeVerifier: unknown; resource: unknown; resourceEsperado: string;
}): Promise<ParDeTokens> {
    return (await canjearCodigoConGrant(e)).tokens;
}

/** Igual que canjearCodigo, pero dice además a qué conexión se le emitieron los tokens (para auditarlo). */
export async function canjearCodigoConGrant(e: {
    code: unknown; clientId: unknown; redirectUri: unknown; codeVerifier: unknown; resource: unknown; resourceEsperado: string;
}): Promise<{ tokens: ParDeTokens; grant: Grant }> {
    if (typeof e.code !== 'string' || typeof e.codeVerifier !== 'string' || typeof e.redirectUri !== 'string') {
        throw new OAuthError('invalid_request', 'Faltan code, code_verifier o redirect_uri.');
    }
    const cliente = await obtenerCliente(e.clientId);
    if (!cliente) throw new OAuthError('invalid_client', 'Cliente desconocido.', 401);

    const hash = sha256Hex(e.code);
    // Primero se valida TODO sin gastar el código: un verificador errado o un reintento con otro dato no lo quema.
    const { data: vista } = await supabase.from('mcp_tokens').select('grant_id, code_challenge, redirect_uri, used_at')
        .eq('token_hash', hash).eq('kind', 'code').gt('expires_at', new Date().toISOString()).maybeSingle();
    const previa = vista as { grant_id: string; code_challenge: string | null; redirect_uri: string | null; used_at: string | null } | null;
    if (!previa || previa.used_at) {
        throw await errorPorGastado(hash, 'code', 'Código inválido, vencido o ya usado.');
    }
    const grant = await grantVigente(previa.grant_id);
    if (!grant || grant.client_id !== cliente.client_id) throw new OAuthError('invalid_grant', 'Código inválido.');
    if (previa.redirect_uri !== e.redirectUri) throw new OAuthError('invalid_grant', 'redirect_uri no coincide con la de la autorización.');
    if (!pkceValido(e.codeVerifier, String(previa.code_challenge))) throw new OAuthError('invalid_grant', 'PKCE inválido.');
    if (e.resource !== undefined && e.resource !== null && e.resource !== '' && !mismaUrl(String(e.resource), e.resourceEsperado)) {
        throw new OAuthError('invalid_target', 'resource no es este servidor MCP.');
    }
    // El consumo atómico sigue siendo la compuerta de un solo uso: de dos canjes a la vez, gana uno.
    const fila = await consumir(hash, 'code');
    if (!fila) {
        throw await errorPorGastado(hash, 'code', 'Código inválido, vencido o ya usado.');
    }
    return { tokens: await emitirPar(grant.id, e.resourceEsperado), grant };
}

/** Segundos en que un refresh ya usado se acepta otra vez (MCP_REFRESH_GRACE_S; 0 la apaga). */
export const graciaRefreshS = () => {
    const n = Number(process.env.MCP_REFRESH_GRACE_S);
    return Number.isFinite(n) && n >= 0 && process.env.MCP_REFRESH_GRACE_S !== undefined && process.env.MCP_REFRESH_GRACE_S !== '' ? Math.min(n, 300) : 30;
};

async function usadoHaceNada(hash: string): Promise<{ grant_id: string } | null> {
    const gracia = graciaRefreshS();
    if (!gracia) return null;
    const { data } = await supabase.from('mcp_tokens').select('grant_id, used_at')
        .eq('token_hash', hash).eq('kind', 'refresh').gt('expires_at', new Date().toISOString()).maybeSingle();
    const t = data as { grant_id: string; used_at: string | null } | null;
    if (!t?.used_at) return null;
    return Date.now() - Date.parse(t.used_at) <= gracia * 1000 ? { grant_id: t.grant_id } : null;
}

export async function refrescar(e: { refreshToken: unknown; clientId: unknown; resourceEsperado: string }): Promise<ParDeTokens> {
    if (typeof e.refreshToken !== 'string') throw new OAuthError('invalid_request', 'Falta refresh_token.');
    const cliente = await obtenerCliente(e.clientId);
    if (!cliente) throw new OAuthError('invalid_client', 'Cliente desconocido.', 401);
    const hash = sha256Hex(e.refreshToken);
    let fila = await consumir(hash, 'refresh');
    if (!fila) {
        // Reintento legítimo (la respuesta se perdió o llegaron dos peticiones a la vez): dentro de la ventana
        // de gracia se emite otro par y no se revoca nada. Pasada la ventana, reusar revoca la conexión.
        fila = await usadoHaceNada(hash);
        if (!fila) {
            throw await errorPorGastado(hash, 'refresh', 'refresh_token inválido, vencido o ya usado.');
        }
    }
    const grant = await grantVigente(fila.grant_id);
    if (!grant || grant.client_id !== cliente.client_id) throw new OAuthError('invalid_grant', 'refresh_token inválido.');
    // D10: el catálogo cambió desde que la persona consintió → tiene que volver a autorizar.
    if (grant.tools_version !== TOOLS_VERSION) throw new OAuthError('invalid_grant', 'La lista de herramientas cambió. Vuelve a autorizar la conexión.');
    return emitirPar(grant.id, e.resourceEsperado);
}

/** RFC 7009: borra el token y, si es refresh, corta también sus access. Siempre «ok» (no revela si existía). */
export async function revocarToken(token: unknown): Promise<void> {
    if (typeof token !== 'string' || !token) return;
    const hash = sha256Hex(token);
    const { data } = await supabase.from('mcp_tokens').select('grant_id, kind').eq('token_hash', hash).maybeSingle();
    const t = data as { grant_id: string; kind: string } | null;
    if (!t) return;
    if (t.kind === 'refresh') await supabase.from('mcp_tokens').delete().eq('grant_id', t.grant_id).in('kind', ['access', 'refresh']);
    else await supabase.from('mcp_tokens').delete().eq('token_hash', hash);
}

// ─── Autenticación de una llamada al MCP ────────────────────────────────────

/** `last_used_at` se actualiza como mucho cada 5 min por grant (Disk IO). */
const ultimoToque = new Map<string, number>();

export async function autenticarAcceso(token: string, resourceEsperado: string): Promise<Grant | null> {
    if (!tieneFormaDeToken(token)) return null;
    const { data } = await supabase.from('mcp_tokens').select('grant_id, resource, expires_at')
        .eq('token_hash', sha256Hex(token)).eq('kind', 'access').gt('expires_at', new Date().toISOString()).maybeSingle();
    const t = data as { grant_id: string; resource: string | null } | null;
    if (!t) return null;
    if (t.resource && !mismaUrl(t.resource, resourceEsperado)) return null;
    const grant = await grantVigente(t.grant_id);
    if (!grant) return null;
    const ahora = Date.now();
    if (ahora - (ultimoToque.get(grant.id) ?? 0) > 5 * 60_000) {
        ultimoToque.set(grant.id, ahora);
        // El builder de supabase-js es perezoso: sin .then() la consulta NO se envía (`void` no basta).
        supabase.from('mcp_grants').update({ last_used_at: new Date(ahora).toISOString() }).eq('id', grant.id)
            .then(() => undefined, () => undefined);
    }
    return grant;
}
