/**
 * Video del partido — F0 (transmisión por enlace) y F1/VID-1 (grabación por
 * enlace) de docs/specs/video-partidos-bunny.md. Link-out: nunca se incrusta.
 *
 * La validación reutiliza validateStreamUrl (la de los torneos, LiveSettingsPanel)
 * y le suma lo que la base rechaza además (puerto, usuario en la URL, > 500):
 * misma regla que match_results_stream_url_check y recordings_external_url_check
 * (20261126162610 / 20261126162618) y que providerForUrl del BFF. Si se agrega un
 * host, cambiar los cuatro sitios (y la base por migración nueva).
 */
import { bffClient } from '@/lib/api/bffClient';
import { validateStreamUrl } from '@/lib/tournamentDisplay';

export const MAX_URL = 500;
export type LinkProvider = 'veo' | 'youtube' | 'link';
export type RecordingVisibility = 'staff' | 'team';

export interface MatchRecording {
  id: string;
  match_id: string | null;
  tournament_match_id: string | null;
  team_id: string | null;
  provider: string;
  external_url: string | null;
  title: string | null;
  part_label: string | null;
  visibility: RecordingVisibility;
  created_at: string;
}

export interface MatchVideo {
  match_id: string;
  calendar_event_id: string | null;
  team_id: string | null;
  stream_url: string | null;
  recordings: MatchRecording[];
}

export interface MatchVideoResponse {
  /** false = la migración aún no está en la base: no se muestra el bloque. */
  available: boolean;
  items: MatchVideo[];
}

/** null si es válido (o vacío); si no, el mensaje de error en español. */
export function validarEnlaceVideo(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  const base = validateStreamUrl(v);
  if (base) return base;
  if (v.length > MAX_URL || /\s/.test(v)) return 'El enlace es demasiado largo o tiene espacios.';
  const u = new URL(v);
  if (u.port || u.username || u.password) return 'Pega el enlace tal como lo copias del navegador, sin puerto ni usuario.';
  return null;
}

const hostIs = (host: string, h: string) => host === h || host.endsWith(`.${h}`);

/** Proveedor de un enlace válido (mismo criterio que la base); null si no es válido. */
export function proveedorDeEnlace(raw: string | null | undefined): LinkProvider | null {
  const v = (raw ?? '').trim();
  if (!v || validarEnlaceVideo(v)) return null;
  const host = new URL(v).hostname.toLowerCase();
  if (hostIs(host, 'veo.co')) return 'veo';
  if (hostIs(host, 'youtube.com') || hostIs(host, 'youtu.be')) return 'youtube';
  return 'link';
}

/** Nombre del sitio que controla el enlace (la privacidad la pone él, V-7). */
export function sitioDelEnlace(raw: string | null | undefined): string {
  const v = (raw ?? '').trim();
  const p = proveedorDeEnlace(v);
  if (p === 'veo') return 'Veo';
  if (p === 'youtube') return 'YouTube';
  if (p === 'link') {
    const host = new URL(v).hostname.toLowerCase();
    if (hostIs(host, 'vimeo.com')) return 'Vimeo';
    return 'Facebook';
  }
  return 'el sitio del enlace';
}

/** «Ver grabación · 1T» / «Ver grabación · Partido completo». */
export function etiquetaGrabacion(r: Pick<MatchRecording, 'title' | 'part_label'>, total = 1): string {
  const extra = [r.title, r.part_label].filter(Boolean).join(' · ');
  if (extra) return `Ver grabación · ${extra}`;
  return total > 1 ? 'Ver grabación' : 'Ver grabación del partido';
}

/** Solo se abre un enlace que vuelve a pasar la validación (defensa ante datos viejos). */
export function enlaceAbrible(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim();
  return v && proveedorDeEnlace(v) ? v : null;
}

// ── BFF ─────────────────────────────────────────────────────────────────────

export async function fetchVideoDePartidos(q: { matchIds?: string[]; calendarEventIds?: string[] }): Promise<MatchVideoResponse> {
  const params = new URLSearchParams();
  const m = Array.from(new Set(q.matchIds ?? [])).slice(0, 50);
  const e = Array.from(new Set(q.calendarEventIds ?? [])).slice(0, 50);
  if (m.length) params.set('match_ids', m.join(','));
  if (e.length) params.set('calendar_event_ids', e.join(','));
  if (!m.length && !e.length) return { available: true, items: [] };
  const r = await bffClient.get<MatchVideoResponse>(`/api/v1/match-video?${params.toString()}`);
  return { available: r?.available !== false, items: r?.items ?? [] };
}

export function crearGrabacion(body: { matchId: string; url: string; title?: string; partLabel?: string; visibility: RecordingVisibility }) {
  return bffClient.post<{ id: string }>('/api/v1/match-video/recordings', {
    match_id: body.matchId,
    url: body.url.trim(),
    title: body.title?.trim() || null,
    part_label: body.partLabel?.trim() || null,
    visibility: body.visibility,
  });
}

export function editarGrabacion(id: string, patch: { title?: string | null; part_label?: string | null; visibility?: RecordingVisibility }) {
  return bffClient.patch<{ ok: true }>(`/api/v1/match-video/recordings/${encodeURIComponent(id)}`, patch);
}

export function borrarGrabacion(id: string) {
  return bffClient.delete<{ ok: true }>(`/api/v1/match-video/recordings/${encodeURIComponent(id)}`);
}

export function guardarTransmision(matchId: string, url: string | null) {
  return bffClient.put<{ stream_url: string | null }>(`/api/v1/match-video/matches/${encodeURIComponent(matchId)}/stream-url`, { url: url?.trim() || null });
}

export function cambiarPartidoEnVivo(schoolId: string, enabled: boolean) {
  return bffClient.put<{ live_match_enabled: boolean }>(`/api/v1/match-video/schools/${encodeURIComponent(schoolId)}/live-match`, { enabled });
}

/** Mensaje en español para un error del BFF (trae `error` en el cuerpo). */
export function mensajeVideoError(e: unknown, porDefecto: string): string {
  const err = e as { status?: number; body?: { error?: string }; message?: string } | null;
  if (err?.status === 403) return err.body?.error || 'No tienes permiso para hacer esto en esta escuela.';
  if (err?.status === 422 && err.body?.error) return err.body.error;
  if (err?.status === 503) return 'El video del partido todavía no está disponible.';
  return porDefecto;
}
