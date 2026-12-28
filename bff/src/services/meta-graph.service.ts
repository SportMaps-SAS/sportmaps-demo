/**
 * meta-graph.service — cliente mínimo de la Graph API de Meta para la conexión
 * de cada escuela y su tablero de métricas (spec
 * docs/specs/community-manager-y-metricas-meta.md §3, migración 20261202195609).
 *
 *   · OAuth de Facebook Login for Business: URL del diálogo, code → token,
 *     token de larga duración, state firmado con HMAC (escuela, usuario, 10 min).
 *   · Listados: cuentas publicitarias (`me/adaccounts`) y Páginas con su
 *     Instagram profesional (`me/accounts{instagram_business_account}`).
 *   · Insights de anuncios por día (`act_<id>/insights`, level=ad|campaign).
 *   · Insights de la cuenta de Instagram por día y medios de los últimos 30 días.
 *
 * Errores de Meta (`MetaGraphError.tipo`):
 *   'token'      → código 190 (o 102): vencido o revocado. Quien llama marca la
 *                  conexión 'vencida' | 'revocada' (`estadoPorErrorDeToken`).
 *   'rate_limit' → 4, 17, 32, 613 y 80000–80014 (throttling de Ads Insights):
 *                  NO se reintenta en el momento; se deja para la próxima pasada.
 *   'permiso'    → 10, 200–299: falta un permiso o la cuenta no lo da.
 *   'metrica'    → 100 con una métrica o parámetro inválido: la métrica se
 *                  descarta y las demás siguen.
 *   'otro'       → lo demás (incluye red).
 *
 * Nada de esto toca la base: es fetch puro, para probarlo con fetch simulado.
 * La versión de Graph es la del canal de WhatsApp (`WHATSAPP_GRAPH_VERSION`),
 * con `META_GRAPH_VERSION` para moverla solo acá si hiciera falta.
 */

import crypto from 'crypto';

// ─── Configuración ───────────────────────────────────────────────────────────

export function versionGraph(env: NodeJS.ProcessEnv = process.env): string {
    return env.META_GRAPH_VERSION || env.WHATSAPP_GRAPH_VERSION || 'v21.0';
}

export function baseGraph(env: NodeJS.ProcessEnv = process.env): string {
    return `https://graph.facebook.com/${versionGraph(env)}`;
}

/** Permisos que se piden cuando no hay `META_LOGIN_CONFIG_ID` (solo lo que se usa: App Review). */
export const SCOPES_META = [
    'ads_read', 'instagram_basic', 'instagram_manage_insights', 'pages_show_list',
    'pages_read_engagement', 'business_management',
] as const;

export interface ConfigMeta {
    appId: string;
    appSecret: string;
    configId: string | null;
    redirectUri: string;
    frontendUrl: string;
}

/** `null` si falta algo imprescindible (app id, secreto o URL de retorno). */
export function configMeta(env: NodeJS.ProcessEnv = process.env): ConfigMeta | null {
    const appId = (env.META_APP_ID ?? '').trim();
    const appSecret = (env.META_APP_SECRET ?? '').trim();
    const publica = (env.BFF_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
    const redirectUri = (env.META_OAUTH_REDIRECT_URI ?? '').trim()
        || (publica ? `${publica}/api/v1/meta/oauth/callback` : '');
    if (!appId || !appSecret || !redirectUri) return null;
    return {
        appId,
        appSecret,
        configId: (env.META_LOGIN_CONFIG_ID ?? '').trim() || null,
        redirectUri,
        frontendUrl: ((env.FRONTEND_URL ?? '').trim() || 'https://app.sportmaps.co').replace(/\/+$/, ''),
    };
}

export function metaConfigurado(env: NodeJS.ProcessEnv = process.env): boolean {
    return configMeta(env) !== null;
}

// ─── Errores ─────────────────────────────────────────────────────────────────

export type TipoErrorMeta = 'token' | 'rate_limit' | 'permiso' | 'metrica' | 'otro';

export class MetaGraphError extends Error {
    constructor(
        message: string,
        public readonly tipo: TipoErrorMeta,
        public readonly status: number,
        public readonly code: number | null,
        public readonly subcode: number | null,
    ) {
        super(message);
        this.name = 'MetaGraphError';
    }
}

const RATE_LIMIT = new Set([4, 17, 32, 613]);

export function clasificarErrorMeta(code: number | null, subcode: number | null): TipoErrorMeta {
    if (code === 190 || code === 102) return 'token';
    if (code !== null && (RATE_LIMIT.has(code) || (code >= 80000 && code <= 80014))) return 'rate_limit';
    if (code === 10 || (code !== null && code >= 200 && code <= 299)) return 'permiso';
    if (code === 100) return 'metrica';
    void subcode;
    return 'otro';
}

/**
 * Código 190: subcódigo 463 (vencido) o 467 (token inválido, típicamente por
 * vencimiento) → 'vencida'; el resto (458 app quitada, 460 cambio de clave,
 * 464 sesión de usuario no confirmado, sin subcódigo…) → 'revocada'.
 */
export function estadoPorErrorDeToken(e: MetaGraphError): 'vencida' | 'revocada' {
    return e.subcode === 463 || e.subcode === 467 ? 'vencida' : 'revocada';
}

export function esMetaGraphError(e: unknown): e is MetaGraphError {
    return e instanceof MetaGraphError;
}

// ─── Transporte ──────────────────────────────────────────────────────────────

/** appsecret_proof: Meta lo acepta (y lo puede exigir) en llamadas con token de usuario. */
function appsecretProof(token: string, env: NodeJS.ProcessEnv = process.env): string | null {
    const secret = (env.META_APP_SECRET ?? '').trim();
    if (!secret || !token) return null;
    return crypto.createHmac('sha256', secret).update(token).digest('hex');
}

export function urlGraph(ruta: string, params: Record<string, string | number | undefined | null>,
    token?: string | null): string {
    const u = new URL(/^https?:\/\//.test(ruta) ? ruta : `${baseGraph()}/${ruta.replace(/^\/+/, '')}`);
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
    }
    if (token) {
        u.searchParams.set('access_token', token);
        const proof = appsecretProof(token);
        if (proof) u.searchParams.set('appsecret_proof', proof);
    }
    return u.toString();
}

/** GET a Graph. Lanza `MetaGraphError` con el tipo ya clasificado. */
export async function graphGet<T = any>(url: string): Promise<T> {
    let res: Response;
    try {
        res = await fetch(url, { method: 'GET' });
    } catch (e: any) {
        throw new MetaGraphError(`red: ${e?.message ?? e}`, 'otro', 0, null, null);
    }
    let body: any = null;
    try { body = await res.json(); } catch { body = null; }
    if (!res.ok || body?.error) {
        const err = body?.error ?? {};
        const code = typeof err.code === 'number' ? err.code : null;
        const subcode = typeof err.error_subcode === 'number' ? err.error_subcode : null;
        const msg = String(err.message ?? `HTTP ${res.status}`).slice(0, 300);
        throw new MetaGraphError(msg, clasificarErrorMeta(code, subcode), res.status, code, subcode);
    }
    return body as T;
}

/** Recorre `paging.next` hasta agotar o llegar a `maxPaginas`. */
export async function graphPaginado<T = any>(urlInicial: string, maxPaginas = 50,
    seguir: (pagina: T[]) => boolean = () => true): Promise<T[]> {
    const todo: T[] = [];
    let url: string | null = urlInicial;
    for (let i = 0; url && i < maxPaginas; i++) {
        const body: any = await graphGet<any>(url);
        const datos: T[] = Array.isArray(body?.data) ? body.data : [];
        todo.push(...datos);
        if (!seguir(datos)) break;
        url = typeof body?.paging?.next === 'string' ? body.paging.next : null;
    }
    return todo;
}

// ─── state firmado (OAuth) ───────────────────────────────────────────────────

export const STATE_VIGENCIA_MS = 10 * 60 * 1000;

function claveState(appSecret: string): Buffer {
    return crypto.createHash('sha256').update(`sportmaps:meta-oauth-state:${appSecret}`).digest();
}

const b64u = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

/** `<payload base64url>.<hmac base64url>`; payload = escuela, usuario, vence, nonce. */
export function firmarState(p: { schoolId: string; userId: string }, appSecret: string,
    ahora: number = Date.now()): string {
    const payload = b64u(JSON.stringify({
        s: p.schoolId, u: p.userId, e: ahora + STATE_VIGENCIA_MS, n: crypto.randomBytes(8).toString('hex'),
    }));
    const firma = crypto.createHmac('sha256', claveState(appSecret)).update(payload).digest('base64url');
    return `${payload}.${firma}`;
}

export type StateVerificado =
    | { ok: true; schoolId: string; userId: string }
    | { ok: false; motivo: 'formato' | 'firma' | 'vencido' };

export function verificarState(state: unknown, appSecret: string, ahora: number = Date.now()): StateVerificado {
    if (typeof state !== 'string' || state.length > 1000) return { ok: false, motivo: 'formato' };
    const partes = state.split('.');
    if (partes.length !== 2 || !partes[0] || !partes[1]) return { ok: false, motivo: 'formato' };
    const [payload, firma] = partes;
    const esperada = crypto.createHmac('sha256', claveState(appSecret)).update(payload).digest();
    let recibida: Buffer;
    try { recibida = Buffer.from(firma, 'base64url'); } catch { return { ok: false, motivo: 'firma' }; }
    if (recibida.length !== esperada.length || !crypto.timingSafeEqual(recibida, esperada)) {
        return { ok: false, motivo: 'firma' };
    }
    let datos: any;
    try { datos = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return { ok: false, motivo: 'formato' }; }
    if (typeof datos?.s !== 'string' || typeof datos?.u !== 'string' || typeof datos?.e !== 'number') {
        return { ok: false, motivo: 'formato' };
    }
    if (ahora > datos.e) return { ok: false, motivo: 'vencido' };
    return { ok: true, schoolId: datos.s, userId: datos.u };
}

// ─── OAuth ───────────────────────────────────────────────────────────────────

export function urlDeLogin(cfg: ConfigMeta, state: string): string {
    const u = new URL(`https://www.facebook.com/${versionGraph()}/dialog/oauth`);
    u.searchParams.set('client_id', cfg.appId);
    u.searchParams.set('redirect_uri', cfg.redirectUri);
    u.searchParams.set('state', state);
    u.searchParams.set('response_type', 'code');
    if (cfg.configId) u.searchParams.set('config_id', cfg.configId);
    else u.searchParams.set('scope', SCOPES_META.join(','));
    return u.toString();
}

export interface TokenMeta { token: string; venceEn: string | null }

function venceDe(expiresIn: unknown, ahora: number): string | null {
    const s = Number(expiresIn);
    return Number.isFinite(s) && s > 0 ? new Date(ahora + s * 1000).toISOString() : null;
}

export async function intercambiarCode(cfg: ConfigMeta, code: string, ahora: number = Date.now()): Promise<TokenMeta> {
    const body = await graphGet<any>(urlGraph('oauth/access_token', {
        client_id: cfg.appId, client_secret: cfg.appSecret, redirect_uri: cfg.redirectUri, code,
    }));
    if (!body?.access_token) throw new MetaGraphError('sin access_token', 'otro', 200, null, null);
    return { token: String(body.access_token), venceEn: venceDe(body.expires_in, ahora) };
}

/**
 * Token de larga duración (~60 días). Con Login for Business y usuario de
 * sistema el token ya puede venir sin vencimiento: si el canje falla por algo
 * que no sea el token, se sigue con el que hay.
 */
export async function tokenLargaDuracion(cfg: ConfigMeta, corto: TokenMeta, ahora: number = Date.now()): Promise<TokenMeta> {
    try {
        const body = await graphGet<any>(urlGraph('oauth/access_token', {
            grant_type: 'fb_exchange_token', client_id: cfg.appId, client_secret: cfg.appSecret,
            fb_exchange_token: corto.token,
        }));
        if (!body?.access_token) return corto;
        return { token: String(body.access_token), venceEn: venceDe(body.expires_in, ahora) };
    } catch (e) {
        if (esMetaGraphError(e) && (e.tipo === 'token' || e.tipo === 'rate_limit')) throw e;
        return corto;
    }
}

/** id del usuario de Meta y permisos concedidos. Tolerante: no tumba la conexión. */
export async function identidadYPermisos(token: string): Promise<{ metaUserId: string | null; scopes: string[] }> {
    const [yo, permisos] = await Promise.allSettled([
        graphGet<any>(urlGraph('me', { fields: 'id' }, token)),
        graphGet<any>(urlGraph('me/permissions', {}, token)),
    ]);
    const metaUserId = yo.status === 'fulfilled' && yo.value?.id ? String(yo.value.id) : null;
    const scopes = permisos.status === 'fulfilled' && Array.isArray(permisos.value?.data)
        ? permisos.value.data.filter((p: any) => p?.status === 'granted').map((p: any) => String(p.permission))
        : [];
    return { metaUserId, scopes };
}

// ─── Listados ────────────────────────────────────────────────────────────────

export interface CuentaPublicitaria { id: string; nombre: string; moneda: string | null; estado: number | null }
export interface CuentaInstagram { id: string; usuario: string | null; page_id: string; page_nombre: string | null }
export interface Opciones { cuentas_publicitarias: CuentaPublicitaria[]; instagram: CuentaInstagram[] }

/** `act_123` o `123` → `123` (así se guarda; la ruta de Graph le antepone `act_`). */
export function idCuentaPublicitaria(v: unknown): string {
    return String(v ?? '').trim().replace(/^act_/, '');
}

export async function listarCuentasPublicitarias(token: string): Promise<CuentaPublicitaria[]> {
    const filas = await graphPaginado<any>(urlGraph('me/adaccounts', {
        fields: 'name,account_id,currency,account_status', limit: 100,
    }, token), 10);
    return filas.map((f) => ({
        id: idCuentaPublicitaria(f.account_id ?? f.id),
        nombre: String(f.name ?? f.account_id ?? ''),
        moneda: f.currency ? String(f.currency) : null,
        estado: typeof f.account_status === 'number' ? f.account_status : null,
    })).filter((c) => c.id);
}

export async function listarInstagramDePaginas(token: string): Promise<CuentaInstagram[]> {
    const paginas = await graphPaginado<any>(urlGraph('me/accounts', {
        fields: 'id,name,instagram_business_account{id,username}', limit: 100,
    }, token), 10);
    return paginas
        .filter((p) => p?.instagram_business_account?.id)
        .map((p) => ({
            id: String(p.instagram_business_account.id),
            usuario: p.instagram_business_account.username ? String(p.instagram_business_account.username) : null,
            page_id: String(p.id),
            page_nombre: p.name ? String(p.name) : null,
        }));
}

export async function listarOpciones(token: string): Promise<Opciones> {
    const [cuentas_publicitarias, instagram] = await Promise.all([
        listarCuentasPublicitarias(token), listarInstagramDePaginas(token),
    ]);
    return { cuentas_publicitarias, instagram };
}

// ─── Insights de anuncios ────────────────────────────────────────────────────

/** Conversaciones de mensajería iniciadas (lo que cuenta un anuncio a WhatsApp). */
export const ACCION_CONVERSACION = 'onsite_conversion.messaging_conversation_started_7d';

export const CAMPOS_INSIGHTS_ADS = [
    'campaign_id', 'campaign_name', 'adset_id', 'adset_name', 'ad_id', 'ad_name',
    'spend', 'reach', 'impressions', 'frequency', 'clicks', 'actions', 'account_currency',
] as const;

export interface FilaAds {
    fecha: string;
    nivel: 'campaign' | 'adset' | 'ad';
    objeto_id: string;
    objeto_nombre: string | null;
    campaign_id: string | null;
    campaign_nombre: string | null;
    adset_id: string | null;
    adset_nombre: string | null;
    gasto: number;
    moneda: string | null;
    alcance: number;
    impresiones: number;
    frecuencia: number | null;
    clics: number;
    conversaciones: number;
}

const n = (v: unknown): number => {
    const x = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(x) ? x : 0;
};
const s = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : String(v));

export function conversacionesDeAcciones(actions: unknown): number {
    if (!Array.isArray(actions)) return 0;
    return actions
        .filter((a: any) => a?.action_type === ACCION_CONVERSACION)
        .reduce((acc: number, a: any) => acc + n(a?.value), 0);
}

/** Una fila de `act_<id>/insights` → fila de `meta_ads_diario`. `null` si no trae fecha o id. Pura. */
export function parsearFilaInsight(r: any, nivel: 'campaign' | 'adset' | 'ad', monedaCuenta: string | null = null): FilaAds | null {
    const fecha = s(r?.date_start);
    const objetoId = nivel === 'ad' ? s(r?.ad_id) : nivel === 'adset' ? s(r?.adset_id) : s(r?.campaign_id);
    if (!fecha || !objetoId) return null;
    const frecuencia = r?.frequency === undefined || r?.frequency === null ? null : n(r.frequency);
    return {
        fecha: fecha.slice(0, 10),
        nivel,
        objeto_id: objetoId,
        objeto_nombre: nivel === 'ad' ? s(r?.ad_name) : nivel === 'adset' ? s(r?.adset_name) : s(r?.campaign_name),
        campaign_id: s(r?.campaign_id),
        campaign_nombre: s(r?.campaign_name),
        adset_id: s(r?.adset_id),
        adset_nombre: s(r?.adset_name),
        gasto: Math.round(n(r?.spend) * 100) / 100,
        moneda: s(r?.account_currency) ?? monedaCuenta,
        alcance: Math.round(n(r?.reach)),
        impresiones: Math.round(n(r?.impressions)),
        frecuencia: frecuencia === null ? null : Math.round(frecuencia * 10000) / 10000,
        clics: Math.round(n(r?.clicks)),
        conversaciones: Math.round(conversacionesDeAcciones(r?.actions)),
    };
}

/** Insights diarios de la cuenta publicitaria a un nivel, con paginación por `paging.next`. */
export async function insightsDeAnuncios(token: string, adAccountId: string, desde: string, hasta: string,
    nivel: 'campaign' | 'ad' = 'ad', monedaCuenta: string | null = null): Promise<FilaAds[]> {
    const campos = nivel === 'ad'
        ? CAMPOS_INSIGHTS_ADS
        : CAMPOS_INSIGHTS_ADS.filter((c) => !c.startsWith('ad_') && !c.startsWith('adset_'));
    const filas = await graphPaginado<any>(urlGraph(`act_${idCuentaPublicitaria(adAccountId)}/insights`, {
        level: nivel,
        time_increment: 1,
        time_range: JSON.stringify({ since: desde, until: hasta }),
        fields: campos.join(','),
        limit: 500,
    }, token), 40);
    return filas.map((r) => parsearFilaInsight(r, nivel, monedaCuenta)).filter((f): f is FilaAds => f !== null);
}

// ─── Instagram: insights de la cuenta ────────────────────────────────────────

/** Métricas con serie diaria (period=day sin metric_type). */
export const IG_METRICAS_SERIE = ['reach', 'follower_count'] as const;
/** Métricas que Meta solo da con metric_type=total_value (se piden día por día). */
export const IG_METRICAS_TOTAL = ['views', 'total_interactions', 'profile_views', 'accounts_engaged', 'website_clicks'] as const;

export interface FilaOrganica { fecha: string; metrica: string; valor: number }

const DIA_MS = 24 * 60 * 60 * 1000;
const OFFSET_BOGOTA_MS = -5 * 60 * 60 * 1000;

/** Día de Bogotá `YYYY-MM-DD` → segundos unix de su 00:00 en Bogotá. */
export function inicioDiaBogota(fecha: string): number {
    return Math.floor((Date.parse(`${fecha}T00:00:00Z`) - OFFSET_BOGOTA_MS) / 1000);
}

export function diasEntre(desde: string, hasta: string): string[] {
    const out: string[] = [];
    for (let t = Date.parse(`${desde}T00:00:00Z`); t <= Date.parse(`${hasta}T00:00:00Z`); t += DIA_MS) {
        out.push(new Date(t).toISOString().slice(0, 10));
    }
    return out;
}

/** `end_time` de Meta (fin del día) → el día al que corresponde. */
function fechaDeEndTime(endTime: unknown): string | null {
    const t = Date.parse(String(endTime ?? ''));
    if (Number.isNaN(t)) return null;
    return new Date(t - 12 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Respuesta de `/<ig>/insights` → filas. Acepta serie (`values`) y `total_value`. Pura. */
export function parsearInsightsIg(body: any, fechaTotal: string | null = null): FilaOrganica[] {
    const out: FilaOrganica[] = [];
    for (const m of Array.isArray(body?.data) ? body.data : []) {
        const metrica = s(m?.name);
        if (!metrica) continue;
        if (m?.total_value && fechaTotal) {
            out.push({ fecha: fechaTotal, metrica, valor: n(m.total_value.value) });
            continue;
        }
        for (const v of Array.isArray(m?.values) ? m.values : []) {
            const fecha = fechaDeEndTime(v?.end_time);
            if (fecha && typeof v?.value !== 'object') out.push({ fecha, metrica, valor: n(v?.value) });
        }
    }
    return out;
}

/**
 * Pide varias métricas juntas; si Meta rechaza el pedido por una métrica o
 * parámetro (no por token ni por límite), las pide de a una y descarta solo
 * las que fallan. Devuelve las filas y las métricas rechazadas.
 */
export async function insightsTolerantes(
    metricas: readonly string[],
    pedir: (lista: readonly string[]) => Promise<FilaOrganica[]>,
): Promise<{ filas: FilaOrganica[]; rechazadas: string[] }> {
    if (metricas.length === 0) return { filas: [], rechazadas: [] };
    try {
        return { filas: await pedir(metricas), rechazadas: [] };
    } catch (e) {
        if (esMetaGraphError(e) && (e.tipo === 'token' || e.tipo === 'rate_limit')) throw e;
        if (metricas.length === 1) return { filas: [], rechazadas: [...metricas] };
    }
    const filas: FilaOrganica[] = [];
    const rechazadas: string[] = [];
    for (const m of metricas) {
        try {
            filas.push(...await pedir([m]));
        } catch (e) {
            if (esMetaGraphError(e) && (e.tipo === 'token' || e.tipo === 'rate_limit')) throw e;
            rechazadas.push(m);
        }
    }
    return { filas, rechazadas };
}

export async function insightsDeInstagram(token: string, igUserId: string, desde: string, hasta: string,
    hoy: string): Promise<{ filas: FilaOrganica[]; rechazadas: string[] }> {
    const filas: FilaOrganica[] = [];
    const rechazadas = new Set<string>();

    // 1) Serie diaria en un solo pedido.
    const serie = await insightsTolerantes(IG_METRICAS_SERIE, async (lista) => parsearInsightsIg(
        await graphGet(urlGraph(`${igUserId}/insights`, {
            metric: lista.join(','), period: 'day',
            since: inicioDiaBogota(desde), until: inicioDiaBogota(hasta) + 86400,
        }, token)),
    ));
    filas.push(...serie.filas.filter((f) => f.fecha >= desde && f.fecha <= hasta));
    serie.rechazadas.forEach((m) => rechazadas.add(m));

    // 2) total_value, un pedido por día (Meta no da serie para estas).
    for (const dia of diasEntre(desde, hasta)) {
        const pendientes = IG_METRICAS_TOTAL.filter((m) => !rechazadas.has(m));
        const r = await insightsTolerantes(pendientes, async (lista) => parsearInsightsIg(
            await graphGet(urlGraph(`${igUserId}/insights`, {
                metric: lista.join(','), period: 'day', metric_type: 'total_value',
                since: inicioDiaBogota(dia), until: inicioDiaBogota(dia) + 86400,
            }, token)),
            dia,
        ));
        filas.push(...r.filas);
        r.rechazadas.forEach((m) => rechazadas.add(m));
    }

    // 3) Seguidores totales hoy (la «variación» sale de comparar días).
    try {
        const yo = await graphGet<any>(urlGraph(igUserId, { fields: 'followers_count,media_count' }, token));
        if (yo?.followers_count !== undefined) filas.push({ fecha: hoy, metrica: 'followers_total', valor: n(yo.followers_count) });
    } catch (e) {
        if (esMetaGraphError(e) && (e.tipo === 'token' || e.tipo === 'rate_limit')) throw e;
        rechazadas.add('followers_total');
    }
    return { filas, rechazadas: [...rechazadas] };
}

// ─── Instagram: medios ───────────────────────────────────────────────────────

export const IG_METRICAS_MEDIO = ['reach', 'views', 'likes', 'comments', 'saved', 'shares', 'total_interactions'] as const;

export interface Publicacion {
    media_id: string;
    tipo: string | null;
    permalink: string | null;
    miniatura_url: string | null;
    texto: string | null;
    publicado_en: string | null;
    alcance: number;
    vistas: number;
    interacciones: number;
    me_gusta: number;
    comentarios: number;
    guardados: number;
    compartidos: number;
}

const MEDIOS_MAX = 60;

export async function mediosDeInstagram(token: string, igUserId: string, desdeIso: string):
    Promise<{ publicaciones: Publicacion[]; rechazadas: string[] }> {
    const desdeT = Date.parse(desdeIso);
    const medios = (await graphPaginado<any>(urlGraph(`${igUserId}/media`, {
        fields: 'id,media_type,media_product_type,permalink,thumbnail_url,media_url,caption,timestamp', limit: 50,
    }, token), 5, (pagina) => pagina.every((m) => Date.parse(String(m?.timestamp ?? '')) >= desdeT)))
        .filter((m) => m?.id && Date.parse(String(m?.timestamp ?? '')) >= desdeT)
        .slice(0, MEDIOS_MAX);

    // Una métrica que Meta no da para un tipo de medio (p. ej. un álbum) se
    // aprende una vez y no se vuelve a pedir para ese tipo en esta pasada.
    const rechazadasPorTipo = new Map<string, Set<string>>();
    const rechazadas = new Set<string>();
    const publicaciones: Publicacion[] = [];
    for (const m of medios) {
        const tipo = String(m.media_product_type ?? m.media_type ?? 'otro');
        const yaRechazadas = rechazadasPorTipo.get(tipo) ?? new Set<string>();
        rechazadasPorTipo.set(tipo, yaRechazadas);
        const r = await insightsTolerantes(IG_METRICAS_MEDIO.filter((x) => !yaRechazadas.has(x)), async (lista) =>
            parsearInsightsMedio(await graphGet(urlGraph(`${m.id}/insights`, { metric: lista.join(',') }, token))));
        r.rechazadas.forEach((x) => { yaRechazadas.add(x); rechazadas.add(`${tipo}:${x}`); });
        const val = (k: string) => r.filas.filter((f) => f.metrica === k).reduce((a, f) => a + f.valor, 0);
        const texto = s(m.caption);
        publicaciones.push({
            media_id: String(m.id),
            tipo: s(m.media_product_type ?? m.media_type),
            permalink: s(m.permalink),
            miniatura_url: s(m.thumbnail_url ?? m.media_url),
            texto: texto ? texto.slice(0, 500) : null,
            publicado_en: s(m.timestamp) ? new Date(Date.parse(String(m.timestamp))).toISOString() : null,
            alcance: val('reach'),
            vistas: val('views'),
            interacciones: val('total_interactions'),
            me_gusta: val('likes'),
            comentarios: val('comments'),
            guardados: val('saved'),
            compartidos: val('shares'),
        });
    }
    return { publicaciones, rechazadas: [...rechazadas] };
}

/**
 * Insights de un medio (`period=lifetime`): vienen en `values[0].value` sin
 * `end_time`, o en `total_value.value`. Se devuelven como filas sin fecha. Pura.
 */
export function parsearInsightsMedio(body: any): FilaOrganica[] {
    const out: FilaOrganica[] = [];
    for (const m of Array.isArray(body?.data) ? body.data : []) {
        const metrica = s(m?.name);
        if (!metrica) continue;
        const v = m?.total_value?.value ?? (Array.isArray(m?.values) ? m.values[0]?.value : undefined);
        if (v !== undefined && typeof v !== 'object') out.push({ fecha: '', metrica, valor: n(v) });
    }
    return out;
}
