/**
 * Video del partido — F0 y F1 (VID-1) de docs/specs/video-partidos-bunny.md.
 *
 *   GET    /api/v1/match-video?match_ids=&calendar_event_ids=&tournament_match_ids=
 *          Transmisión (match_results.stream_url) y grabaciones (recordings) de
 *          varios partidos en UNA llamada. La RLS decide qué ve cada uno: el staff
 *          todo lo de su escuela; la familia del equipo solo lo compartido
 *          (visibility='team'); nadie más, nada.
 *   POST   /api/v1/match-video/recordings          cuelga un enlace (create_recording)
 *   PATCH  /api/v1/match-video/recordings/:id      título, parte, visibilidad (update_recording)
 *   DELETE /api/v1/match-video/recordings/:id      borrado lógico (soft_delete_recording)
 *   PUT    /api/v1/match-video/matches/:id/stream-url   enlace de transmisión (set_match_stream_url)
 *   PUT    /api/v1/match-video/schools/:id/live-match   «Partido en vivo» de la escuela (set_school_live_match)
 *
 * Todo con la SESIÓN DEL USUARIO (userDb): las RPCs validan el alcance adentro y
 * atado al id. requireRole es una segunda capa. Enlaces = link-out: el BFF no
 * firma nada ni incrusta (V-7); la privacidad del video la pone el proveedor.
 */
import { Router, type Request, type Response } from 'express';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middlewares/authMiddleware';
import { userDb } from '../services/video/db';
import { isUuid } from '../services/video/policy';

const router = Router();

/** Cuelgan, editan y borran grabaciones: coach y administración (RPC: user_tactical_edit + user_admin). */
export const RECORDING_EDIT_ROLES = ['owner', 'super_admin', 'admin', 'school_admin', 'coach'] as const;
/** Ponen el enlace de transmisión: el staff (RPC: user_staff_school_ids). */
export const STREAM_EDIT_ROLES = ['owner', 'super_admin', 'admin', 'school_admin', 'coach', 'staff'] as const;
/** Encienden «Partido en vivo»: la administración (RPC: user_admin_school_ids o plataforma). */
export const LIVE_MATCH_ROLES = ['owner', 'super_admin', 'admin', 'school_admin'] as const;

export const MAX_IDS = 50;
export const MAX_URL = 500;

/** Mismos hosts que validateStreamUrl (frontend) y que los CHECK de la base. */
export const VIDEO_LINK_HOSTS = ['youtube.com', 'youtu.be', 'facebook.com', 'fb.watch', 'vimeo.com', 'veo.co'] as const;
export type LinkProvider = 'veo' | 'youtube' | 'link';

const hostIs = (host: string, h: string) => host === h || host.endsWith(`.${h}`);

/**
 * Provider de un enlace, o null si no se admite. Espejo de
 * recording_provider_for_url (20261126162618): https, sin puerto ni usuario,
 * host de la lista (con subdominios), ≤ 500 caracteres.
 */
export function providerForUrl(raw: unknown): LinkProvider | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (!v || v.length > MAX_URL || /\s/.test(v)) return null;
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!VIDEO_LINK_HOSTS.some((h) => hostIs(host, h))) return null;
  if (hostIs(host, 'veo.co')) return 'veo';
  if (hostIs(host, 'youtube.com') || hostIs(host, 'youtu.be')) return 'youtube';
  return 'link';
}

const LINK_ERROR = 'Solo se admiten enlaces https de YouTube, Facebook, Vimeo o Veo.';

/** Lista de uuids de la query (?ids=a,b), deduplicada. null = alguno inválido o demasiados. */
export function parseIds(raw: unknown): string[] | null {
  if (raw === undefined || raw === null || raw === '') return [];
  if (typeof raw !== 'string') return null;
  const ids = Array.from(new Set(raw.split(',').map((s) => s.trim()).filter(Boolean)));
  if (ids.length > MAX_IDS || !ids.every(isUuid)) return null;
  return ids;
}

function cleanText(v: unknown, max: number): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!t) return null;
  return t.length > max ? undefined : t;
}

/** Columna o tabla que todavía no existe en la base (migración sin aplicar). */
export function isNotReady(err: any): boolean {
  const code = String(err?.code ?? '');
  return ['42703', '42P01', '42883', 'PGRST202', 'PGRST204', 'PGRST205', 'PGRST200'].includes(code);
}

/** Error de Postgres/PostgREST → respuesta HTTP en español. */
export function mapDbError(err: any, notFound = 'No encontramos lo que buscas.'): { status: number; body: Record<string, unknown> } {
  const msg = String(err?.message ?? '');
  const code = String(err?.code ?? '');
  if (isNotReady(err)) return { status: 503, body: { error: 'El video del partido todavía no está disponible.', code: 'VIDEO_NOT_READY' } };
  if (code === '42501') return { status: 403, body: { error: msg && !/permission denied/i.test(msg) ? msg : 'No tienes permiso para hacer esto en esta escuela.' } };
  if (code === 'P0002') return { status: 404, body: { error: notFound } };
  if (code === '22023' || code === '23514' || code === '23505') return { status: 422, body: { error: msg || 'Datos inválidos.' } };
  return { status: 500, body: { error: 'Error interno del servidor.' } };
}

function fail(res: Response, req: Request, err: any, where: string, notFound?: string) {
  const m = mapDbError(err, notFound);
  if (m.status >= 500) (req as any).log?.error({ err }, `match-video ${where}`);
  return res.status(m.status).json(m.body);
}

const RECORDING_COLS = 'id, match_id, tournament_match_id, team_id, provider, kind, external_url, title, part_label, visibility, created_at';

export interface RecordingOut {
  id: string;
  match_id: string | null;
  tournament_match_id: string | null;
  team_id: string | null;
  provider: string;
  external_url: string | null;
  title: string | null;
  part_label: string | null;
  visibility: 'staff' | 'team';
  created_at: string;
}

/** Solo enlaces externos salen con URL: un asset de Bunny se reproduce con token (F3), nunca por acá. */
function toOut(r: any): RecordingOut {
  return {
    id: r.id,
    match_id: r.match_id ?? null,
    tournament_match_id: r.tournament_match_id ?? null,
    team_id: r.team_id ?? null,
    provider: r.provider,
    external_url: r.provider === 'bunny' ? null : (r.external_url ?? null),
    title: r.title ?? null,
    part_label: r.part_label ?? null,
    visibility: r.visibility,
    created_at: r.created_at,
  };
}

// GET /match-video
router.get('/', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const matchIds = parseIds(req.query.match_ids);
  const eventIds = parseIds(req.query.calendar_event_ids);
  const tMatchIds = parseIds(req.query.tournament_match_ids);
  if (!matchIds || !eventIds || !tMatchIds) return res.status(422).json({ error: `Hasta ${MAX_IDS} ids válidos por lista.` });
  res.set('Cache-Control', 'private, no-store');
  if (!matchIds.length && !eventIds.length && !tMatchIds.length) return res.json({ available: true, items: [], tournament: [] });
  try {
    const db = userDb(req);
    const matches: any[] = [];
    if (matchIds.length) {
      const { data, error } = await db.from('match_results').select('id, calendar_event_id, team_id, stream_url').in('id', matchIds);
      if (error) throw error;
      matches.push(...(data ?? []));
    }
    if (eventIds.length) {
      const { data, error } = await db.from('match_results').select('id, calendar_event_id, team_id, stream_url').in('calendar_event_id', eventIds);
      if (error) throw error;
      for (const m of data ?? []) if (!matches.some((x) => x.id === m.id)) matches.push(m);
    }
    const ids = matches.map((m) => m.id);
    let recs: any[] = [];
    if (ids.length) {
      const { data, error } = await db.from('recordings').select(RECORDING_COLS).in('match_id', ids).is('deleted_at', null).order('created_at', { ascending: true });
      if (error) throw error;
      recs = data ?? [];
    }
    let tRecs: any[] = [];
    if (tMatchIds.length) {
      const { data, error } = await db.from('recordings').select(RECORDING_COLS).in('tournament_match_id', tMatchIds).is('deleted_at', null).order('created_at', { ascending: true });
      if (error) throw error;
      tRecs = data ?? [];
    }
    return res.json({
      available: true,
      items: matches.map((m) => ({
        match_id: m.id,
        calendar_event_id: m.calendar_event_id ?? null,
        team_id: m.team_id ?? null,
        stream_url: providerForUrl(m.stream_url) ? m.stream_url : null,
        recordings: recs.filter((r) => r.match_id === m.id).map(toOut),
      })),
      tournament: tMatchIds.map((id) => ({ tournament_match_id: id, recordings: tRecs.filter((r) => r.tournament_match_id === id).map(toOut) })),
    });
  } catch (err) {
    // Migración sin aplicar: la pantalla sigue funcionando, sin el bloque de video.
    if (isNotReady(err)) return res.json({ available: false, items: [], tournament: [] });
    return fail(res, req, err, 'list');
  }
});

// POST /match-video/recordings
router.post('/recordings', requireAuth, requireRole(...RECORDING_EDIT_ROLES), async (req: AuthenticatedRequest, res: Response) => {
  const b = req.body ?? {};
  const matchId = b.match_id ?? null;
  const tMatchId = b.tournament_match_id ?? null;
  if ((matchId === null) === (tMatchId === null)) return res.status(422).json({ error: 'La grabación debe ser de un partido.' });
  if ((matchId !== null && !isUuid(matchId)) || (tMatchId !== null && !isUuid(tMatchId))) return res.status(422).json({ error: 'Partido inválido.' });
  if (!providerForUrl(b.url)) return res.status(422).json({ error: LINK_ERROR });
  const title = cleanText(b.title, 120);
  const part = cleanText(b.part_label, 30);
  if ((b.title !== undefined && title === undefined) || (b.part_label !== undefined && part === undefined)) {
    return res.status(422).json({ error: 'Título (máx. 120) o parte (máx. 30) inválidos.' });
  }
  const visibility = b.visibility ?? 'staff';
  if (visibility !== 'staff' && visibility !== 'team') return res.status(422).json({ error: 'Visibilidad no válida.' });
  try {
    const { data, error } = await userDb(req).rpc('create_recording', {
      p_match_id: matchId,
      p_tournament_match_id: tMatchId,
      p_external_url: String(b.url).trim(),
      p_title: title ?? null,
      p_part_label: part ?? null,
      p_visibility: visibility,
    });
    if (error) return fail(res, req, error, 'create', 'Partido no encontrado.');
    return res.status(201).json({ id: data });
  } catch (err) { return fail(res, req, err, 'create'); }
});

// PATCH /match-video/recordings/:id
router.patch('/recordings/:id', requireAuth, requireRole(...RECORDING_EDIT_ROLES), async (req: AuthenticatedRequest, res: Response) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Grabación no encontrada.' });
  const b = req.body ?? {};
  const p: Record<string, unknown> = {};
  if ('title' in b) {
    const t = cleanText(b.title, 120);
    if (t === undefined) return res.status(422).json({ error: 'Título inválido (máx. 120).' });
    p.title = t;
  }
  if ('part_label' in b) {
    const t = cleanText(b.part_label, 30);
    if (t === undefined) return res.status(422).json({ error: 'Parte inválida (máx. 30).' });
    p.part_label = t;
  }
  if ('visibility' in b) {
    if (b.visibility !== 'staff' && b.visibility !== 'team') return res.status(422).json({ error: 'Visibilidad no válida.' });
    p.visibility = b.visibility;
  }
  if (!Object.keys(p).length) return res.status(422).json({ error: 'Nada que cambiar.' });
  try {
    const { error } = await userDb(req).rpc('update_recording', { p_recording: req.params.id, p });
    if (error) return fail(res, req, error, 'update', 'Grabación no encontrada.');
    return res.json({ ok: true });
  } catch (err) { return fail(res, req, err, 'update'); }
});

// DELETE /match-video/recordings/:id
router.delete('/recordings/:id', requireAuth, requireRole(...RECORDING_EDIT_ROLES), async (req: AuthenticatedRequest, res: Response) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Grabación no encontrada.' });
  try {
    const { error } = await userDb(req).rpc('soft_delete_recording', { p_recording: req.params.id });
    if (error) return fail(res, req, error, 'delete', 'Grabación no encontrada.');
    return res.json({ ok: true });
  } catch (err) { return fail(res, req, err, 'delete'); }
});

// PUT /match-video/matches/:id/stream-url
router.put('/matches/:id/stream-url', requireAuth, requireRole(...STREAM_EDIT_ROLES), async (req: AuthenticatedRequest, res: Response) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Partido no encontrado.' });
  const raw = req.body?.url;
  const url = typeof raw === 'string' ? raw.trim() : raw;
  if (url !== null && url !== '' && !providerForUrl(url)) return res.status(422).json({ error: LINK_ERROR });
  try {
    const { data, error } = await userDb(req).rpc('set_match_stream_url', { p_match: req.params.id, p_url: url || null });
    if (error) return fail(res, req, error, 'stream-url', 'Partido no encontrado.');
    return res.json({ stream_url: data ?? null });
  } catch (err) { return fail(res, req, err, 'stream-url'); }
});

// PUT /match-video/schools/:id/live-match
router.put('/schools/:id/live-match', requireAuth, requireRole(...LIVE_MATCH_ROLES), async (req: AuthenticatedRequest, res: Response) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Escuela no encontrada.' });
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') return res.status(422).json({ error: 'Falta «enabled» (true o false).' });
  try {
    const { data, error } = await userDb(req).rpc('set_school_live_match', { p_school: req.params.id, p_enabled: enabled });
    if (error) return fail(res, req, error, 'live-match', 'Escuela no encontrada.');
    return res.json({ live_match_enabled: data === true });
  } catch (err) { return fail(res, req, err, 'live-match'); }
});

export default router;
