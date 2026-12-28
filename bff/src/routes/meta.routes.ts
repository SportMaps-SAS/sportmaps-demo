/**
 * meta.routes — conexión de la escuela con Meta y tablero de métricas
 * (spec docs/specs/community-manager-y-metricas-meta.md §3; migración
 * 20261202195609_meta_conexion_y_metricas.sql).
 *
 *   GET    /api/v1/meta/:schoolId/estado       (admin o CM)  conexión sin token
 *   GET    /api/v1/meta/:schoolId/conectar     (admin)       { url } de Facebook Login for Business
 *   GET    /api/v1/meta/oauth/callback         (público)     lo llama Meta; redirige al frontend
 *   GET    /api/v1/meta/:schoolId/opciones     (admin)       cuentas publicitarias e Instagram
 *   POST   /api/v1/meta/:schoolId/seleccion    (admin)       elige cuentas y dispara el primer sync
 *   DELETE /api/v1/meta/:schoolId              (admin)       borra el token (las métricas quedan)
 *   POST   /api/v1/meta/:schoolId/sincronizar  (admin o CM)  «Actualizar ahora», 1 cada 30 min
 *   GET    /api/v1/meta/:schoolId/metricas     (admin o CM)  tablero
 *
 * D-CM6: conectar, elegir cuentas y desconectar = SOLO admin (otorga acceso a
 * datos de la escuela). D-CM4: la CM nunca ve montos recaudados; el gasto de
 * anuncios sí.
 *
 * Sin META_APP_ID / META_APP_SECRET (o sin URL de retorno) todo lo que
 * necesita a Meta responde 503 {code:'meta_no_configurado'}; `estado`,
 * `metricas` y desconectar siguen con lo que haya en la base.
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { supabase } from '../config/supabase';
import { requireAuth, type AuthenticatedRequest } from '../middlewares/authMiddleware';
import { administraEstaEscuela, rolDeComunicacion, type RolDeComunicacion } from './whatsapp-admin.routes';
import { embudoSinMontos } from './whatsapp-anuncios.routes';
import { embudoDeAnuncios, leerRangoAnuncios, type FilaEmbudo } from '../services/whatsapp-anuncios.service';
import { decryptToken, encryptToken } from '../services/whatsapp.service';
import {
    configMeta, esMetaGraphError, estadoPorErrorDeToken, firmarState, identidadYPermisos, idCuentaPublicitaria,
    intercambiarCode, listarOpciones, metaConfigurado, tokenLargaDuracion, urlDeLogin, verificarState,
    type Opciones,
} from '../services/meta-graph.service';
import { COLUMNAS_CONEXION_SYNC, sincronizarEscuela, type ConexionSync } from '../services/meta-sync.service';

const router = Router();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SYNC_MANUAL_CADA_MS = 30 * 60 * 1000;
export const OPCIONES_VIGENCIA_MS = 15 * 60 * 1000;

/** Columnas publicables de `meta_conexion` (nunca el token). */
const COLUMNAS_ESTADO = 'school_id, estado, ad_account_id, ad_account_nombre, moneda, page_id, page_nombre, '
    + 'ig_user_id, ig_usuario, token_vence_en, scopes, ultimo_sync, ultimo_error, sync_manual_en, updated_at';

const NO_CONFIGURADO = { code: 'meta_no_configurado', error: 'La conexión con Meta no está configurada en este servidor.' };

// ─── Opciones en memoria (15 min) ────────────────────────────────────────────
// Tras el callback, el paso de «elegir cuenta» no vuelve a pedirle a Meta. Si
// el pedido cae en otro proceso (o pasaron 15 min), se vuelve a listar con el
// token guardado.
const opcionesEnMemoria = new Map<string, { opciones: Opciones; vence: number }>();
export function _limpiarOpcionesEnMemoria(): void { opcionesEnMemoria.clear(); }

function guardarOpciones(schoolId: string, opciones: Opciones): void {
    opcionesEnMemoria.set(schoolId, { opciones, vence: Date.now() + OPCIONES_VIGENCIA_MS });
}

// ─── Gate ────────────────────────────────────────────────────────────────────

async function autorizar(req: AuthenticatedRequest, res: Response, nivel: 'admin' | 'comunicar'): Promise<string | null> {
    const { schoolId } = req.params as { schoolId: string };
    if (!UUID.test(schoolId)) {
        res.status(400).json({ error: 'id inválido' });
        return null;
    }
    const rol = await rolDeComunicacion(req.user.id, schoolId);
    if (!rol || (nivel === 'admin' && rol !== 'admin')) {
        res.status(403).json({ error: 'forbidden' });
        return null;
    }
    res.locals.rolComunicacion = rol satisfies RolDeComunicacion;
    return schoolId;
}

async function conexionDe(schoolId: string, columnas: string): Promise<any | null> {
    const { data, error } = await supabase.from('meta_conexion').select(columnas).eq('school_id', schoolId).maybeSingle();
    if (error) throw new Error(`meta_conexion: ${error.message}`);
    return data ?? null;
}

async function marcarToken(schoolId: string, estado: 'vencida' | 'revocada', mensaje: string): Promise<void> {
    await supabase.from('meta_conexion')
        .update({ estado, ultimo_error: `meta_token: ${mensaje}`.slice(0, 1000), updated_at: new Date().toISOString() })
        .eq('school_id', schoolId);
}

/** Primer sync sin hacer esperar al usuario. Nunca lanza. */
function dispararSync(schoolId: string): void {
    void (async () => {
        try {
            const con = await conexionDe(schoolId, COLUMNAS_CONEXION_SYNC) as ConexionSync | null;
            if (con && con.estado === 'conectada') await sincronizarEscuela(con);
        } catch (e: any) {
            console.error('[meta] primer sync falló', { schoolId, err: e?.message ?? e });
        }
    })();
}

// ─── OAuth callback (público: lo llama Meta) ─────────────────────────────────
// Va ANTES de las rutas con :schoolId.

function redirigir(res: Response, resultado: 'ok' | 'elegir' | 'error', motivo?: string): void {
    const cfg = configMeta();
    const base = cfg?.frontendUrl ?? ((process.env.FRONTEND_URL ?? '').replace(/\/+$/, '') || 'https://app.sportmaps.co');
    const extra = motivo ? `&motivo=${encodeURIComponent(motivo)}` : '';
    res.redirect(302, `${base}/whatsapp?tab=meta&meta=${resultado}${extra}`);
}

router.get('/oauth/callback', async (req: Request, res: Response) => {
    const cfg = configMeta();
    if (!cfg) return redirigir(res, 'error', 'no_configurado');
    const q = req.query as Record<string, unknown>;

    const st = verificarState(q.state, cfg.appSecret);
    if (!st.ok) return redirigir(res, 'error', `state_${st.motivo}`);
    if (!UUID.test(st.schoolId)) return redirigir(res, 'error', 'state_formato');
    if (typeof q.error === 'string' && q.error) return redirigir(res, 'error', 'cancelado');
    if (typeof q.code !== 'string' || !q.code || q.code.length > 2000) return redirigir(res, 'error', 'sin_code');

    try {
        // Quien abrió el diálogo tiene que seguir administrando esa escuela.
        if (!(await administraEstaEscuela(st.userId, st.schoolId))) return redirigir(res, 'error', 'forbidden');

        const corto = await intercambiarCode(cfg, q.code);
        const largo = await tokenLargaDuracion(cfg, corto);
        const [{ metaUserId, scopes }, opciones] = await Promise.all([
            identidadYPermisos(largo.token), listarOpciones(largo.token),
        ]);
        guardarOpciones(st.schoolId, opciones);

        const cuentas = opciones.cuentas_publicitarias;
        const igs = opciones.instagram;
        const sinNada = cuentas.length === 0 && igs.length === 0;
        const ambiguo = cuentas.length > 1 || igs.length > 1;
        const cuenta = cuentas.length === 1 ? cuentas[0] : null;
        const ig = igs.length === 1 ? igs[0] : null;
        const estado = sinNada ? 'error' : ambiguo ? 'pendiente' : 'conectada';

        const fila: Record<string, unknown> = {
            school_id: st.schoolId,
            conectado_por: st.userId,
            meta_user_id: metaUserId,
            token_encrypted: encryptToken(largo.token),
            token_vence_en: largo.venceEn,
            scopes,
            estado,
            ultimo_error: sinNada ? 'sin_cuentas: Meta no devolvió cuentas publicitarias ni Instagram' : null,
            updated_at: new Date().toISOString(),
            // Solo cuando la elección es obvia; si hay que elegir, se limpia lo de antes.
            ad_account_id: estado === 'conectada' ? cuenta?.id ?? null : null,
            ad_account_nombre: estado === 'conectada' ? cuenta?.nombre ?? null : null,
            moneda: estado === 'conectada' ? cuenta?.moneda ?? null : null,
            ig_user_id: estado === 'conectada' ? ig?.id ?? null : null,
            ig_usuario: estado === 'conectada' ? ig?.usuario ?? null : null,
            page_id: estado === 'conectada' ? ig?.page_id ?? null : null,
            page_nombre: estado === 'conectada' ? ig?.page_nombre ?? null : null,
        };
        const { error } = await supabase.from('meta_conexion').upsert(fila, { onConflict: 'school_id' });
        if (error) throw new Error(`meta_conexion: ${error.message}`);

        if (estado === 'conectada') {
            dispararSync(st.schoolId);
            return redirigir(res, 'ok');
        }
        if (estado === 'pendiente') return redirigir(res, 'elegir');
        return redirigir(res, 'error', 'sin_cuentas');
    } catch (e: any) {
        console.error('[meta] callback falló', { schoolId: st.schoolId, err: e?.message ?? e });
        return redirigir(res, 'error', esMetaGraphError(e) ? `meta_${e.tipo}` : 'interno');
    }
});

// ─── estado ──────────────────────────────────────────────────────────────────

export function estadoPublico(con: any | null, rol: RolDeComunicacion, ahora: number = Date.now()) {
    const syncManual = con?.sync_manual_en ? Date.parse(con.sync_manual_en) : NaN;
    const disponibleEn = Number.isFinite(syncManual) && syncManual + SYNC_MANUAL_CADA_MS > ahora
        ? new Date(syncManual + SYNC_MANUAL_CADA_MS).toISOString() : null;
    return {
        configurado: metaConfigurado(),
        puede_administrar: rol === 'admin',
        estado: (con?.estado as string | undefined) ?? 'sin_conexion',
        conectada: con?.estado === 'conectada',
        debe_elegir: con?.estado === 'pendiente',
        cuenta_publicitaria: con?.ad_account_id
            ? { id: con.ad_account_id, nombre: con.ad_account_nombre ?? null, moneda: con.moneda ?? null } : null,
        instagram: con?.ig_user_id ? { id: con.ig_user_id, usuario: con.ig_usuario ?? null } : null,
        pagina: con?.page_id ? { id: con.page_id, nombre: con.page_nombre ?? null } : null,
        token_vence_en: con?.token_vence_en ?? null,
        ultimo_sync: con?.ultimo_sync ?? null,
        ultimo_error: con?.ultimo_error ?? null,
        sync_manual_disponible_en: disponibleEn,
    };
}

router.get('/:schoolId/estado', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schoolId = await autorizar(req, res, 'comunicar');
    if (!schoolId) return;
    try {
        const con = await conexionDe(schoolId, COLUMNAS_ESTADO);
        return res.json(estadoPublico(con, res.locals.rolComunicacion));
    } catch (e: any) {
        console.error('[meta] estado falló', { schoolId, err: e?.message });
        return res.status(500).json({ error: 'No se pudo leer la conexión con Meta' });
    }
});

// ─── conectar ────────────────────────────────────────────────────────────────

router.get('/:schoolId/conectar', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schoolId = await autorizar(req, res, 'admin');
    if (!schoolId) return;
    const cfg = configMeta();
    if (!cfg) return res.status(503).json(NO_CONFIGURADO);
    const state = firmarState({ schoolId, userId: req.user.id }, cfg.appSecret);
    return res.json({ url: urlDeLogin(cfg, state) });
});

// ─── opciones ────────────────────────────────────────────────────────────────

async function opcionesDe(schoolId: string, tokenCifrado: string): Promise<Opciones> {
    const enMemoria = opcionesEnMemoria.get(schoolId);
    if (enMemoria && enMemoria.vence > Date.now()) return enMemoria.opciones;
    const opciones = await listarOpciones(decryptToken(tokenCifrado));
    guardarOpciones(schoolId, opciones);
    return opciones;
}

/** Errores de Meta al hablar con el token guardado → respuesta HTTP. */
async function responderErrorMeta(res: Response, schoolId: string, e: unknown, contexto: string) {
    if (esMetaGraphError(e) && e.tipo === 'token') {
        const estado = estadoPorErrorDeToken(e);
        await marcarToken(schoolId, estado, e.message);
        return res.status(409).json({ code: 'reconectar', estado, error: 'Meta ya no acepta la conexión: hay que volver a conectar.' });
    }
    if (esMetaGraphError(e) && e.tipo === 'rate_limit') {
        return res.status(503).json({ code: 'meta_limite', error: 'Meta pidió esperar. Intenta más tarde.' });
    }
    console.error(`[meta] ${contexto} falló`, { schoolId, err: (e as any)?.message ?? e });
    return res.status(502).json({ code: 'meta_error', error: 'Meta no respondió como se esperaba.' });
}

router.get('/:schoolId/opciones', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schoolId = await autorizar(req, res, 'admin');
    if (!schoolId) return;
    if (!metaConfigurado()) return res.status(503).json(NO_CONFIGURADO);
    let con: any;
    try {
        con = await conexionDe(schoolId, 'school_id, estado, token_encrypted');
    } catch (e: any) {
        return res.status(500).json({ error: 'No se pudo leer la conexión con Meta' });
    }
    if (!con?.token_encrypted) return res.status(409).json({ code: 'sin_conexion', error: 'Primero conecta Meta.' });
    try {
        return res.json(await opcionesDe(schoolId, con.token_encrypted));
    } catch (e) {
        return responderErrorMeta(res, schoolId, e, 'opciones');
    }
});

// ─── selección ───────────────────────────────────────────────────────────────

const ID_META = z.string().trim().min(1).max(64).regex(/^(act_)?[0-9]+$/);
const SeleccionSchema = z.object({
    ad_account_id: ID_META.optional().nullable(),
    ig_user_id: ID_META.optional().nullable(),
    page_id: ID_META.optional().nullable(),
}).refine((b) => !!(b.ad_account_id || b.ig_user_id || b.page_id), { message: 'elige al menos una cuenta' });

router.post('/:schoolId/seleccion', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schoolId = await autorizar(req, res, 'admin');
    if (!schoolId) return;
    if (!metaConfigurado()) return res.status(503).json(NO_CONFIGURADO);
    const body = SeleccionSchema.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: 'seleccion_invalida', detalle: body.error.issues[0]?.message });

    let con: any;
    try {
        con = await conexionDe(schoolId, 'school_id, estado, token_encrypted');
    } catch {
        return res.status(500).json({ error: 'No se pudo leer la conexión con Meta' });
    }
    if (!con?.token_encrypted) return res.status(409).json({ code: 'sin_conexion', error: 'Primero conecta Meta.' });

    let opciones: Opciones;
    try {
        opciones = await opcionesDe(schoolId, con.token_encrypted);
    } catch (e) {
        return responderErrorMeta(res, schoolId, e, 'seleccion');
    }

    const cambios: Record<string, unknown> = {};
    if (body.data.ad_account_id) {
        const id = idCuentaPublicitaria(body.data.ad_account_id);
        const cuenta = opciones.cuentas_publicitarias.find((c) => c.id === id);
        if (!cuenta) return res.status(400).json({ error: 'cuenta_no_disponible', campo: 'ad_account_id' });
        Object.assign(cambios, { ad_account_id: cuenta.id, ad_account_nombre: cuenta.nombre, moneda: cuenta.moneda });
    }
    if (body.data.ig_user_id) {
        const ig = opciones.instagram.find((c) => c.id === body.data.ig_user_id);
        if (!ig) return res.status(400).json({ error: 'cuenta_no_disponible', campo: 'ig_user_id' });
        if (body.data.page_id && body.data.page_id !== ig.page_id) {
            return res.status(400).json({ error: 'cuenta_no_disponible', campo: 'page_id' });
        }
        Object.assign(cambios, { ig_user_id: ig.id, ig_usuario: ig.usuario, page_id: ig.page_id, page_nombre: ig.page_nombre });
    } else if (body.data.page_id) {
        const pag = opciones.instagram.find((c) => c.page_id === body.data.page_id);
        if (!pag) return res.status(400).json({ error: 'cuenta_no_disponible', campo: 'page_id' });
        Object.assign(cambios, { page_id: pag.page_id, page_nombre: pag.page_nombre });
    }

    const { data, error } = await supabase.from('meta_conexion')
        .update({ ...cambios, estado: 'conectada', ultimo_error: null, updated_at: new Date().toISOString() })
        .eq('school_id', schoolId)
        .select(COLUMNAS_ESTADO)
        .maybeSingle();
    if (error) {
        console.error('[meta] seleccion no se guardó', { schoolId, err: error.message });
        return res.status(500).json({ error: 'No se pudo guardar la selección' });
    }
    dispararSync(schoolId);
    return res.json({ ...estadoPublico(data, res.locals.rolComunicacion), sync: 'en_curso' });
});

// ─── desconectar ─────────────────────────────────────────────────────────────

router.delete('/:schoolId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schoolId = await autorizar(req, res, 'admin');
    if (!schoolId) return;
    const { error } = await supabase.from('meta_conexion')
        .update({ token_encrypted: null, token_vence_en: null, estado: 'desconectada', ultimo_error: null,
            updated_at: new Date().toISOString() })
        .eq('school_id', schoolId);
    if (error) {
        console.error('[meta] desconectar falló', { schoolId, err: error.message });
        return res.status(500).json({ error: 'No se pudo desconectar' });
    }
    opcionesEnMemoria.delete(schoolId);
    return res.json({ ok: true, estado: 'desconectada' });
});

// ─── sincronizar ahora ───────────────────────────────────────────────────────

router.post('/:schoolId/sincronizar', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schoolId = await autorizar(req, res, 'comunicar');
    if (!schoolId) return;
    if (!metaConfigurado()) return res.status(503).json(NO_CONFIGURADO);

    let con: ConexionSync | null;
    try {
        con = await conexionDe(schoolId, `${COLUMNAS_CONEXION_SYNC}, sync_manual_en`);
    } catch {
        return res.status(500).json({ error: 'No se pudo leer la conexión con Meta' });
    }
    if (!con || con.estado !== 'conectada' || !con.token_encrypted) {
        return res.status(409).json({ code: 'sin_conexion', estado: con?.estado ?? 'sin_conexion', error: 'Meta no está conectada.' });
    }

    // Reclamo atómico del turno: solo pasa si el último manual fue hace más de
    // 30 min (vale entre los tres BFF y ante doble clic).
    const ahora = Date.now();
    const corte = new Date(ahora - SYNC_MANUAL_CADA_MS).toISOString();
    const { data: reclamo, error: errReclamo } = await supabase.from('meta_conexion')
        .update({ sync_manual_en: new Date(ahora).toISOString() })
        .eq('school_id', schoolId)
        .or(`sync_manual_en.is.null,sync_manual_en.lt.${corte}`)
        .select('school_id');
    if (errReclamo) return res.status(500).json({ error: 'No se pudo reservar la sincronización' });
    if (!reclamo || (reclamo as any[]).length === 0) {
        const previo = Date.parse(String((con as any).sync_manual_en ?? '')) || ahora;
        return res.status(429).json({ code: 'espera', reintentar_en: new Date(previo + SYNC_MANUAL_CADA_MS).toISOString() });
    }

    const r = await sincronizarEscuela(con, ahora);
    if (r.ok) {
        return res.json({ ok: true, ultimo_sync: new Date(ahora).toISOString(),
            filas: { anuncios: r.ads, instagram: r.organico, publicaciones: r.publicaciones } });
    }
    if (r.motivo === 'token') return res.status(409).json({ code: 'reconectar', estado: r.estado, error: 'Meta ya no acepta la conexión: hay que volver a conectar.' });
    if (r.motivo === 'rate_limit') return res.status(503).json({ code: 'meta_limite', error: 'Meta pidió esperar. Intenta más tarde.' });
    return res.status(502).json({ code: 'meta_error', error: 'La sincronización con Meta falló.' });
});

// ─── métricas ────────────────────────────────────────────────────────────────

const LOTE = 1000;
const MAX_FILAS = 50_000;

/** Lee en páginas de 1.000 (tope de PostgREST) hasta `MAX_FILAS`. */
async function leerTodo(armar: (desde: number, hasta: number) => any): Promise<any[]> {
    const out: any[] = [];
    for (let i = 0; i < MAX_FILAS; i += LOTE) {
        const { data, error } = await armar(i, i + LOTE - 1);
        if (error) throw new Error(error.message);
        const filas = (data as any[]) ?? [];
        out.push(...filas);
        if (filas.length < LOTE) break;
    }
    return out;
}

const num = (v: unknown): number => {
    const x = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(x) ? x : 0;
};
const r2 = (x: number) => Math.round(x * 100) / 100;
const ctr = (clics: number, impresiones: number) => (impresiones > 0 ? r2((clics / impresiones) * 100) : null);
const costoPor = (gasto: number, cuantos: number) => (cuantos > 0 ? r2(gasto / cuantos) : null);

interface Suma { gasto: number; alcance: number; impresiones: number; clics: number; conversaciones: number }
const sumaVacia = (): Suma => ({ gasto: 0, alcance: 0, impresiones: 0, clics: 0, conversaciones: 0 });
function sumar(a: Suma, f: any): void {
    a.gasto += num(f.gasto); a.alcance += num(f.alcance); a.impresiones += num(f.impresiones);
    a.clics += num(f.clics); a.conversaciones += num(f.conversaciones);
}
function cerrar(a: Suma) {
    return {
        gasto: r2(a.gasto), alcance: a.alcance, impresiones: a.impresiones, clics: a.clics,
        ctr: ctr(a.clics, a.impresiones), conversaciones: a.conversaciones,
        costo_por_conversacion: costoPor(a.gasto, a.conversaciones),
    };
}

/** Métricas orgánicas guardadas → nombres del tablero. */
const NOMBRES_IG: Record<string, string> = {
    reach: 'alcance', views: 'vistas', total_interactions: 'interacciones', profile_views: 'visitas_perfil',
    follower_count: 'seguidores_nuevos', followers_total: 'seguidores', accounts_engaged: 'cuentas_interactuaron',
    website_clicks: 'clics_sitio_web',
};

/**
 * Arma el tablero con las filas de la base y el embudo de SportMaps (o null). Pura.
 * El embudo llega YA sin montos si es la CM; de todos modos solo se toman conteos.
 */
export function armarMetricas(p: {
    ads: any[]; organico: any[]; publicaciones: any[]; embudo: FilaEmbudo[] | null; moneda: string | null;
    ultimo_sync: string | null;
}) {
    const porAd = p.ads.filter((f) => f.nivel === 'ad');
    const porCamp = p.ads.filter((f) => f.nivel === 'campaign');

    const total = sumaVacia();
    porAd.forEach((f) => sumar(total, f));
    // El alcance de campaña es el que Meta deduplica entre anuncios (por día).
    if (porCamp.length) total.alcance = porCamp.reduce((a, f) => a + num(f.alcance), 0);

    const dias = new Map<string, Suma>();
    for (const f of porAd) { const d = dias.get(f.fecha) ?? sumaVacia(); sumar(d, f); dias.set(f.fecha, d); }
    if (porCamp.length) {
        for (const d of dias.values()) d.alcance = 0;
        for (const f of porCamp) { const d = dias.get(f.fecha) ?? sumaVacia(); d.alcance += num(f.alcance); dias.set(f.fecha, d); }
    }
    const por_dia = [...dias.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([fecha, s]) => ({ fecha, ...cerrar(s) }));

    const camp = new Map<string, { nombre: string | null; s: Suma }>();
    for (const f of (porCamp.length ? porCamp : porAd)) {
        const id = String(f.campaign_id ?? f.objeto_id);
        const c = camp.get(id) ?? { nombre: null, s: sumaVacia() };
        c.nombre = f.campaign_nombre ?? c.nombre;
        sumar(c.s, f);
        camp.set(id, c);
    }
    const por_campana = [...camp.entries()]
        .map(([campaign_id, c]) => ({ campaign_id, campaign_nombre: c.nombre, ...cerrar(c.s) }))
        .sort((a, b) => b.gasto - a.gasto);

    const embudoPorAd = new Map<string, FilaEmbudo>();
    for (const e of p.embudo ?? []) if (e.source_id) embudoPorAd.set(String(e.source_id), e);
    const ads = new Map<string, { f: any; s: Suma }>();
    for (const f of porAd) {
        const a = ads.get(f.objeto_id) ?? { f, s: sumaVacia() };
        a.f = f.fecha >= a.f.fecha ? f : a.f; // el nombre más reciente
        sumar(a.s, f);
        ads.set(f.objeto_id, a);
    }
    const por_anuncio = [...ads.entries()].map(([ad_id, { f, s }]) => {
        const e = embudoPorAd.get(ad_id) ?? null;
        const separaron = e ? num(e.separaron_o_agendaron) : null;
        return {
            ad_id,
            ad_nombre: f.objeto_nombre ?? null,
            campaign_id: f.campaign_id ?? null,
            campaign_nombre: f.campaign_nombre ?? null,
            adset_id: f.adset_id ?? null,
            adset_nombre: f.adset_nombre ?? null,
            ...cerrar(s),
            frecuencia: s.alcance > 0 ? r2(s.impresiones / s.alcance) : null,
            conversaciones_sportmaps: e ? num(e.conversaciones) : null,
            contestaron: e ? num(e.contestaron) : null,
            separaron_o_agendaron: separaron,
            pagaron: e ? num(e.pagaron) : null,
            matriculados: e ? num(e.matriculados) : null,
            costo_por_inscrito: separaron ? costoPor(s.gasto, separaron) : null,
        };
    }).sort((a, b) => b.gasto - a.gasto);

    const igDias = new Map<string, Record<string, number | null>>();
    for (const f of p.organico) {
        const nombre = NOMBRES_IG[f.metrica];
        if (!nombre) continue;
        const d = igDias.get(f.fecha) ?? {};
        d[nombre] = num(f.valor);
        igDias.set(f.fecha, d);
    }
    const columnas = [...new Set(Object.values(NOMBRES_IG))];
    const igPorDia = [...igDias.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([fecha, d]) => {
        const fila: Record<string, any> = { fecha };
        for (const c of columnas) fila[c] = d[c] ?? null;
        return fila;
    });
    const sumaIg = (c: string) => igPorDia.reduce((a, d) => a + (d[c] ?? 0), 0);
    const conSeguidores = igPorDia.filter((d) => d.seguidores !== null);
    const resumen = {
        seguidores: conSeguidores.length ? conSeguidores[conSeguidores.length - 1].seguidores : null,
        variacion_seguidores: conSeguidores.length >= 2
            ? conSeguidores[conSeguidores.length - 1].seguidores - conSeguidores[0].seguidores
            : (igPorDia.some((d) => d.seguidores_nuevos !== null) ? sumaIg('seguidores_nuevos') : null),
        alcance: sumaIg('alcance'),
        vistas: sumaIg('vistas'),
        interacciones: sumaIg('interacciones'),
        visitas_perfil: sumaIg('visitas_perfil'),
    };

    const publicaciones = [...p.publicaciones]
        .sort((a, b) => num(b.alcance) - num(a.alcance))
        .slice(0, 10)
        .map((x) => ({
            media_id: x.media_id, tipo: x.tipo ?? null, permalink: x.permalink ?? null, miniatura_url: x.miniatura_url ?? null,
            texto: x.texto ?? null, publicado_en: x.publicado_en ?? null, alcance: num(x.alcance), vistas: num(x.vistas),
            interacciones: num(x.interacciones), me_gusta: num(x.me_gusta), comentarios: num(x.comentarios),
            guardados: num(x.guardados), compartidos: num(x.compartidos),
        }));

    return {
        anuncios: {
            totales: { moneda: p.moneda ?? porAd.find((f) => f.moneda)?.moneda ?? null, ...cerrar(total) },
            por_dia,
            por_campana,
            por_anuncio,
            embudo_disponible: p.embudo !== null,
        },
        instagram: { por_dia: igPorDia, resumen },
        publicaciones,
        ultimo_sync: p.ultimo_sync,
    };
}

router.get('/:schoolId/metricas', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schoolId = await autorizar(req, res, 'comunicar');
    if (!schoolId) return;
    const q = req.query as Record<string, unknown>;
    const rango = leerRangoAnuncios(q.desde, q.hasta);
    if (!rango.ok) return res.status(400).json({ error: rango.error });
    const { desde, hasta } = rango;
    const esCm = res.locals.rolComunicacion === 'cm';
    // Publicaciones del periodo en hora de Bogotá.
    const desdeTs = `${desde}T05:00:00.000Z`;
    const hastaTs = new Date(Date.parse(`${hasta}T05:00:00.000Z`) + 24 * 60 * 60 * 1000).toISOString();
    try {
        const [con, ads, organico, publicaciones, embudo] = await Promise.all([
            conexionDe(schoolId, 'moneda, ultimo_sync'),
            leerTodo((a, b) => supabase.from('meta_ads_diario')
                .select('fecha, nivel, objeto_id, objeto_nombre, campaign_id, campaign_nombre, adset_id, adset_nombre, '
                    + 'gasto, moneda, alcance, impresiones, clics, conversaciones')
                .eq('school_id', schoolId).gte('fecha', desde).lte('fecha', hasta)
                .in('nivel', ['ad', 'campaign'])
                .order('fecha', { ascending: true }).order('nivel', { ascending: true }).order('objeto_id', { ascending: true })
                .range(a, b)),
            leerTodo((a, b) => supabase.from('meta_organico_diario')
                .select('fecha, metrica, valor')
                .eq('school_id', schoolId).eq('canal', 'instagram').gte('fecha', desde).lte('fecha', hasta)
                .order('fecha', { ascending: true }).order('metrica', { ascending: true })
                .range(a, b)),
            supabase.from('meta_publicaciones')
                .select('media_id, tipo, permalink, miniatura_url, texto, publicado_en, alcance, vistas, interacciones, '
                    + 'me_gusta, comentarios, guardados, compartidos')
                .eq('school_id', schoolId).eq('canal', 'instagram')
                .gte('publicado_en', desdeTs).lt('publicado_en', hastaTs)
                .order('alcance', { ascending: false }).limit(10)
                .then(({ data, error }: any) => { if (error) throw new Error(error.message); return (data as any[]) ?? []; }),
            embudoDeAnuncios(String(req.headers.authorization ?? ''), { schoolId, desde, hasta, branchId: null }),
        ]);

        let filasEmbudo: FilaEmbudo[] | null = null;
        if (embudo.ok) {
            // D-CM4: la CM nunca recibe montos recaudados (y del embudo solo se toman conteos).
            filasEmbudo = esCm ? embudo.anuncios.map((f) => embudoSinMontos(f) as unknown as FilaEmbudo) : embudo.anuncios;
        } else if (!('pendiente' in embudo) && embudo.status === 403) {
            return res.status(403).json({ error: 'forbidden' });
        }

        return res.json({
            rango: { desde, hasta },
            ...armarMetricas({
                ads, organico, publicaciones, embudo: filasEmbudo,
                moneda: con?.moneda ?? null, ultimo_sync: con?.ultimo_sync ?? null,
            }),
        });
    } catch (e: any) {
        console.error('[meta] metricas falló', { schoolId, err: e?.message });
        return res.status(500).json({ error: 'No se pudieron cargar las métricas de Meta' });
    }
});

export default router;
