/**
 * Football Module — BFF Queries
 *
 * Centraliza las llamadas al BFF para alineaciones, eventos de partido y
 * acumulados de temporada de fútbol (Fase 2 del módulo de rendimiento de
 * fútbol -- ver bff/src/routes/school/football.ts).
 */
import { bffClient } from '@/lib/api/bffClient';
import type { RosterSubject } from './performanceQueries';
import type { TacticalFrame } from './tacticalFrames';
import type { PlayNotes, PlayVideo } from './tacticalMedia';
import type { TacticalTeamsConfig } from '@/lib/school/tacticalTeams';

// Separados (P0, tablero táctico): un entrenamiento tiene alineación pero
// nunca eventos de partido (goles/tarjetas), así que solo el primero acepta
// 'training_session'. Ver docs/plan-p0-tablero-tactico.md.
export type LineupSourceType = 'team_match' | 'tournament_match' | 'training_session';
export type EventSourceType = 'team_match' | 'tournament_match';
/** @deprecated usa LineupSourceType o EventSourceType según el endpoint. */
export type FootballSourceType = EventSourceType;

export type LineupRole = 'starter' | 'bench';
export type PositionCode = 'arquero' | 'defensa' | 'medio' | 'delantero';
export type FootballEventType = 'goal' | 'own_goal' | 'yellow' | 'red' | 'assist';

export interface LineupPlayerInput {
  subject_type: RosterSubject['subject_type'];
  subject_id: string;
  position_code?: PositionCode | null;
  role: LineupRole;
  jersey_number?: number | null;
  minutes_played?: number | null;
  /** Tablero táctico (P0): posición libre, sin catálogo de formaciones. */
  slot_label?: string | null;
  /** 0–100, normalizado sobre el ancho/alto de la cancha. */
  x?: number | null;
  y?: number | null;
}

export interface LineupPlayer extends LineupPlayerInput {
  id: string;
}

export interface Lineup {
  id: string;
  team_id: string;
  source_type: LineupSourceType;
  source_id: string;
  formation: string | null;
  /** Modo pizarra (P2d) de ESTE partido/entrenamiento puntual -- distinto de
   *  team_tactical_presets.arrows, que vive en una plantilla con nombre. */
  arrows: TacticalArrow[];
  /** Jugada animada por cuadros (T1, migración 20261008155454). null/ausente =
   *  un solo cuadro armado con players + arrows. Con cuadros, el cuadro 1 se
   *  replica igual en players/arrows. */
  frames?: TacticalFrame[] | null;
  /** M6c: notas y videos de la jugada (migración 20261014163705). null/ausente = sin notas. */
  notes?: PlayNotes | null;
  videos?: PlayVideo[] | null;
  /** M6b: configuración de los equipos (null = aspecto de siempre). */
  teams?: TacticalTeamsConfig | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface LineupDetail extends Lineup {
  players: LineupPlayer[];
}

export async function getFootballLineups(params: {
  team_id?: string;
  source_type?: LineupSourceType;
  source_id?: string;
}): Promise<Lineup[]> {
  const query = new URLSearchParams();
  if (params.team_id) query.set('team_id', params.team_id);
  if (params.source_type) query.set('source_type', params.source_type);
  if (params.source_id) query.set('source_id', params.source_id);
  return bffClient.get<Lineup[]>(`/api/v1/school/football/lineups?${query}`);
}

export async function getFootballLineup(id: string): Promise<LineupDetail> {
  return bffClient.get<LineupDetail>(`/api/v1/school/football/lineups/${id}`);
}

export async function saveFootballLineup(payload: {
  team_id: string;
  source_type: LineupSourceType;
  source_id: string;
  formation?: string | null;
  players: LineupPlayerInput[];
  arrows?: TacticalArrow[];
  /** null = la jugada es un solo cuadro (borra la animación guardada);
   *  ausente = no toca la columna (LineupModal clásico). */
  frames?: TacticalFrame[] | null;
  /** ausente = no toca la columna; null = la borra. */
  notes?: PlayNotes | null;
  videos?: PlayVideo[] | null;
  /** M6b: configuración de los equipos (null = aspecto de siempre). */
  teams?: TacticalTeamsConfig | null;
}): Promise<LineupDetail> {
  return bffClient.post<LineupDetail>('/api/v1/school/football/lineups', payload);
}

export async function deleteFootballLineup(id: string): Promise<void> {
  await bffClient.delete(`/api/v1/school/football/lineups/${id}`);
}

export interface FootballMatchEvent {
  id: string;
  team_id: string;
  source_type: EventSourceType;
  source_id: string;
  subject_type: RosterSubject['subject_type'];
  subject_id: string;
  type: FootballEventType;
  minute: number | null;
  created_by: string;
  created_at: string;
}

export interface NewFootballMatchEvent {
  subject_type: RosterSubject['subject_type'];
  subject_id: string;
  type: FootballEventType;
  minute?: number | null;
}

export async function getFootballEvents(params: {
  team_id?: string;
  source_type?: EventSourceType;
  source_id?: string;
  subject_type?: string;
  subject_id?: string;
}): Promise<FootballMatchEvent[]> {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v) query.set(k, v); });
  return bffClient.get<FootballMatchEvent[]>(`/api/v1/school/football/events?${query}`);
}

export async function createFootballEvents(payload: {
  team_id: string;
  source_type: EventSourceType;
  source_id: string;
  events: NewFootballMatchEvent[];
}): Promise<FootballMatchEvent[]> {
  return bffClient.post<FootballMatchEvent[]>('/api/v1/school/football/events', payload);
}

export async function deleteFootballEvent(id: string): Promise<void> {
  await bffClient.delete(`/api/v1/school/football/events/${id}`);
}

export interface FootballSeasonStat {
  subject_type: RosterSubject['subject_type'];
  subject_id: string;
  matches_in_squad: number;
  matches_played: number;
  /** MOD-37: titular con minutos > 0. Ausente en BFF viejos. */
  matches_started?: number;
  minutes_played: number;
  /** MOD-37: Σ jugados ÷ Σ duración de todos los partidos jugados del equipo. null sin duración. */
  minutes_pct?: number | null;
  goals: number;
  own_goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
}

export interface FootballSeasonStatsResponse {
  team_id: string;
  stats: FootballSeasonStat[];
  /** MOD-37 */
  team_matches_played?: number;
  default_match_minutes?: number | null;
  minutes_possible?: number | null;
}

export async function getFootballSeasonStats(teamId: string): Promise<FootballSeasonStatsResponse> {
  return bffClient.get<FootballSeasonStatsResponse>(`/api/v1/school/football/season-stats?team_id=${teamId}`);
}

export interface TournamentMatch {
  id: string;
  event_id: string;
  event_title: string;
  round: number;
  is_home: boolean;
  opponent: string;
  home_score: number | null;
  away_score: number | null;
  status: string;
  scheduled_at: string | null;
  venue: string | null;
}

export async function getTournamentMatches(teamId: string): Promise<TournamentMatch[]> {
  return bffClient.get<TournamentMatch[]>(`/api/v1/school/football/tournament-matches?team_id=${teamId}`);
}

// ─── Plantillas tácticas guardadas (P2a/P2b) ───────────────────────────────
// Guardan SOLO layout (D8 de docs/plan-p2-estrategias-guardadas.md): sin
// subject_id -- reutilizable aunque cambie quién está disponible ese día.
export type TacticalSituation =
  | 'ataque' | 'defensa' | 'presion' | 'transicion'
  | 'corner' | 'tiro_libre' | 'penalti'
  // Trabajo específico de arqueros (Carmel 2026-09-24). Ampliar JUNTO con
  // SITUATION_LABEL (TacticalBoard.tsx), VALID_SITUATIONS (bff football.ts) y el
  // CHECK team_tactical_presets_situation_check (migración).
  | 'arqueros';

export interface TacticalPresetSlot {
  slot_label: string;
  x: number;
  y: number;
}

/** Figura del modo pizarra (P2d) -- mismo espacio de coordenadas 0-100 que
 *  los slots, para no manejar dos sistemas distintos en el frontend.
 *  "type" es opcional y por defecto 'arrow' -- así las flechas guardadas
 *  ANTES de agregar curva/zona se siguen leyendo sin romper. */
/** 9 colores (eran 4): marcar zonas por color con 4 no alcanzaba. Ampliar
 *  JUNTO con ARROW_COLOR_HEX (TacticalBoard.tsx) y VALID_ARROW_COLORS (bff). */
export type TacticalArrowColor =
  | 'white' | 'yellow' | 'red' | 'blue'
  | 'green' | 'orange' | 'purple' | 'pink' | 'black';
/** arrow/curve/zone/ball_path: figuras de 2 puntos. Del cono en adelante:
 *  objetos de UN punto (x1/y1) -- x2/y2 se guardan igual a x1/y1 por
 *  simplicidad de esquema (la misma columna jsonb sirve para los dos casos).
 *  Material de entrenamiento agregado 2026-09-24 (Carmel): plato, arco chico,
 *  maniquí, aro, escalera, estaca. Ampliar JUNTO con OBJECT_TYPES /
 *  renderObjectBody (tacticalGlyphs.tsx) y VALID_SHAPE_TYPES (bff footballShapes.ts). */
export type TacticalShapeType =
  | 'arrow' | 'curve' | 'zone' | 'ball_path'
  | 'cone' | 'marker' | 'ball' | 'goal' | 'mini_goal' | 'hurdle'
  | 'ring' | 'ladder' | 'pole' | 'mannequin' | 'opponent'
  /** Lápiz libre y texto (2026-09-30): escribir sobre la cancha como en una
   *  tablet. freehand guarda el trazo en `points`; text, la nota en `text`. */
  | 'freehand' | 'text'
  /** M6d (2026-10-14): foco/halo para resaltar a un jugador (objeto de un
   *  punto) y la pseudo-figura `court` con la presentación de la cancha del
   *  diálogo «Campo» (una por jugada; no se dibuja como figura). */
  | 'spotlight' | 'court';

/** Recorrido del balón (ball_path): pase raso, remate o penal. Cambia el
 *  dibujo (recta vs. comba) y la animación (remate/penal lo elevan). */
export type BallPathKind = 'pase' | 'remate' | 'penal';

/** Todos los campos nuevos son OPCIONALES a propósito: una figura guardada
 *  antes de 2026-09-24 se lee tal cual (sin size = 1×, sin rot = 0°). */
export interface TacticalArrow {
  type?: TacticalShapeType;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color?: TacticalArrowColor;
  /** Objetos de un punto: multiplicador de tamaño (0.5–3, default 1). */
  size?: number;
  /** Objetos de un punto: rotación en grados (default 0). */
  rot?: number;
  /** Solo ball_path. */
  kind?: BallPathKind;
  /** Solo freehand: [x,y,x,y,…] en % de cancha. x1..y2 = caja del trazo. */
  points?: number[];
  /** Solo text: la nota. x1/y1 (= x2/y2) es su centro; size la agranda. */
  text?: string;
  /** M6d. Flecha/curva: estilo con convención de leyenda (ausente = la línea de siempre). */
  line?: 'pass' | 'dribble' | 'run' | 'shot';
  /** M6d. Zona: forma (ausente = rectángulo redondeado). El polígono guarda sus
   *  vértices en `points` y su caja en x1..y2; rect/elipse giran con `rot`. */
  form?: 'rect' | 'ellipse' | 'polygon';
  /** M6d. Zona: opacidad del relleno (0.05-0.6; ausente = 0.14). */
  fill?: number;
  /** M6d. Orden del movimiento (1, 2, 3…) en flechas, curvas y recorridos. */
  seq?: number;
  /** M6d. Solo type court: presentación de la cancha (ver tacticalCourt.ts). */
  court?: TacticalCourtConfig;
}

/** Diálogo «Campo» (M6d): todo opcional; ausente = la cancha de siempre. */
export interface TacticalCourtConfig {
  tpl?: string;
  goals?: boolean;
  cam?: 'full' | 'half_bottom' | 'half_top' | 'three_quarters' | 'area';
  orient?: 'v' | 'h';
  surface?: 'grass_stripes' | 'grass' | 'synthetic' | 'wood' | 'blue' | 'whiteboard';
  grass?: string;
  lines?: string;
  outline?: string;
}

export interface TacticalPreset {
  id: string;
  team_id: string;
  name: string;
  situation: TacticalSituation;
  slots: TacticalPresetSlot[];
  arrows: TacticalArrow[];
  /** Mis jugadas animadas: mismo formato que Lineup.frames, con key =
   *  presetSlotKey(i) (índice del slot en `slots`), no un jugador. */
  frames?: TacticalFrame[] | null;
  /** M6c: notas y videos de la jugada (migración 20261014163705). null/ausente = sin notas. */
  notes?: PlayNotes | null;
  videos?: PlayVideo[] | null;
  /** M6b: configuración de los equipos (null = aspecto de siempre). */
  teams?: TacticalTeamsConfig | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export async function getTacticalPresets(params: { team_id?: string; situation?: TacticalSituation }): Promise<TacticalPreset[]> {
  const query = new URLSearchParams();
  if (params.team_id) query.set('team_id', params.team_id);
  if (params.situation) query.set('situation', params.situation);
  return bffClient.get<TacticalPreset[]>(`/api/v1/school/football/tactical-presets?${query}`);
}

export async function createTacticalPreset(payload: {
  team_id: string;
  name: string;
  situation: TacticalSituation;
  slots: TacticalPresetSlot[];
  arrows?: TacticalArrow[];
  frames?: TacticalFrame[] | null;
  notes?: PlayNotes | null;
  videos?: PlayVideo[] | null;
  /** M6b: configuración de los equipos (null = aspecto de siempre). */
  teams?: TacticalTeamsConfig | null;
}): Promise<TacticalPreset> {
  return bffClient.post<TacticalPreset>('/api/v1/school/football/tactical-presets', payload);
}

export async function deleteTacticalPreset(id: string): Promise<void> {
  await bffClient.delete(`/api/v1/school/football/tactical-presets/${id}`);
}

/** El PUT ya existía en el BFF desde que se creó el CRUD de presets -- nunca
 *  se había llamado desde el frontend, así que "editar" una plantilla
 *  cargada en realidad siempre creaba una nueva (POST) en vez de guardar los
 *  cambios sobre la misma. */
export async function updateTacticalPreset(
  id: string,
  payload: { name?: string; situation?: TacticalSituation; slots?: TacticalPresetSlot[]; arrows?: TacticalArrow[]; frames?: TacticalFrame[] | null; notes?: PlayNotes | null; videos?: PlayVideo[] | null; teams?: TacticalTeamsConfig | null },
): Promise<TacticalPreset> {
  return bffClient.put<TacticalPreset>(`/api/v1/school/football/tactical-presets/${id}`, payload);
}
