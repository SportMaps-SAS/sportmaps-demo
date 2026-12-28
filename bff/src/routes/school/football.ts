import { Router, Response } from 'express';
import { supabase } from '../../config/supabase';
import { requireAuth, requireRole, AuthenticatedRequest } from '../../middlewares/authMiddleware';
// Validación de figuras de la pizarra: vive aparte para probarla en unidad
// sin cargar este router (ver footballShapes.ts).
import {
  validateArrows, sanitizeArrows, validatePresetSlots, sanitizeSlots, MAX_PRESET_NAME,
  validateFrames, sanitizeFrames, isMissingFramesColumn,
} from './footballShapes';
// M6c: notas y videos de la jugada (columnas notes/videos, migración 20261014163705).
import { parseMediaBody, isMissingMediaColumn } from './tacticalMediaShapes';
// M6b: configuración de los equipos por jugada (columna `teams`, mig 20261015142003).
import { validateTeamsConfig, sanitizeTeamsConfig, isMissingTeamsColumn } from './tacticalTeamsShapes';

const router = Router();

// ── Jugada animada por cuadros (T1) ──────────────────────────────────────────
// `frames` llega con la migración 20261008155454. Mientras no esté aplicada en
// una base, leer o escribir la columna falla (42703 / PGRST204): en vez de
// tumbar la pizarra entera, se lee sin ella y se escribe sin ella cuando la
// jugada es de un solo cuadro (frames = null). Con cuadros de verdad se avisa.
const LINEUP_COLS = 'id, team_id, source_type, source_id, formation, arrows, created_by, created_at, updated_at';
const FRAMES_UNAVAILABLE = 'La animación por cuadros todavía no está habilitada. Guarda la jugada con un solo cuadro.';

const MEDIA_UNAVAILABLE = 'Las notas y los videos de la jugada todavía no están habilitados. Quítalos para guardar.';

/** Corre un SELECT pidiendo `frames`, `notes, videos` (M6c) y `teams` (M6b);
 *  si una columna no existe todavía (migración sin aplicar), lo repite sin ella. */
async function selectWithFrames<R extends { error: unknown }>(base: string, run: (cols: string) => PromiseLike<R>): Promise<R> {
  const optional: Array<{ cols: string; missing: (e: unknown) => boolean }> = [
    { cols: 'frames', missing: isMissingFramesColumn },
    { cols: 'notes, videos', missing: isMissingMediaColumn },
    { cols: 'teams', missing: isMissingTeamsColumn },
  ];
  let active = optional;
  let r = await run([base, ...active.map((o) => o.cols)].join(', '));
  while (r.error) {
    const drop = active.find((o) => o.missing(r.error));
    if (!drop) break;
    active = active.filter((o) => o !== drop);
    r = await run([base, ...active.map((o) => o.cols)].join(', '));
  }
  return r;
}

/** Corre un INSERT/UPDATE con `frames` / `notes` / `videos` en el payload. Si
 *  la columna no existe: con valor null la quita y repite; con contenido de
 *  verdad devuelve 'unavailable' (cuadros) o 'media_unavailable' (notas/videos). */
async function writeWithFrames<R extends { error: unknown }>(
  payload: Record<string, unknown>,
  run: (p: Record<string, unknown>) => PromiseLike<R>,
): Promise<R | 'unavailable' | 'media_unavailable'> {
  let p = payload;
  let r = await run(p);
  // M6b: sin la columna `teams` la jugada se guarda igual, sin la
  // configuración de equipos (vuelve al aspecto de siempre).
  if (r.error && 'teams' in p && isMissingTeamsColumn(r.error)) {
    const { teams: _t, ...noTeams } = p;
    p = noTeams;
    r = await run(p);
  }
  if (r.error && ('notes' in p || 'videos' in p) && isMissingMediaColumn(r.error)) {
    if ((p.notes ?? null) !== null || (p.videos ?? null) !== null) return 'media_unavailable';
    const { notes: _n, videos: _v, ...rest } = p;
    p = rest;
    r = await run(p);
  }
  // Puede faltar `teams` después de quitar notas/videos (una columna por error).
  if (r.error && 'teams' in p && isMissingTeamsColumn(r.error)) {
    const { teams: _t, ...noTeams } = p;
    p = noTeams;
    r = await run(p);
  }
  if (r.error && 'frames' in p && isMissingFramesColumn(r.error)) {
    if (p.frames !== null) return 'unavailable';
    const { frames: _omit, ...rest } = p;
    return run(rest);
  }
  return r;
}

/** `teams` del body: undefined = no tocar; null = aspecto de siempre. */
function parseTeams(teams: unknown): { provided: false } | { provided: true; value: Record<string, unknown> | null } | { errors: string[] } {
  if (teams === undefined) return { provided: false };
  const errors = validateTeamsConfig(teams);
  if (errors.length > 0) return { errors };
  return { provided: true, value: sanitizeTeamsConfig(teams as Record<string, any> | null) };
}

/** `frames` del body: undefined = no tocar la columna; null = un solo cuadro;
 *  lista = validada y saneada. */
function parseFrames(frames: unknown): { provided: false } | { provided: true; value: Record<string, unknown>[] | null } | { errors: string[] } {
  if (frames === undefined) return { provided: false };
  const errors = validateFrames(frames);
  if (errors.length > 0) return { errors };
  return { provided: true, value: frames === null ? null : sanitizeFrames(frames as any[]) };
}

const STAFF_ROLES = ['owner', 'super_admin', 'admin', 'school_admin', 'coach', 'staff'] as const;
// Editar el tablero táctico (alineación, plantillas guardadas, flechas) es
// SOLO de owner/coach -- admin/school_admin/staff pueden ver (STAFF_ROLES en
// los GET), pero no tocar la táctica. super_admin queda como el rol de
// soporte de la plataforma, no "alguien más" del staff de la escuela.
const TACTICAL_EDIT_ROLES = ['owner', 'super_admin', 'coach'] as const;
// Separados a propósito (P0): un entrenamiento puede tener alineación pero
// nunca goles/tarjetas, así que solo el primero acepta 'training_session'.
const VALID_LINEUP_SOURCE_TYPES = ['team_match', 'tournament_match', 'training_session'] as const;
const VALID_EVENT_SOURCE_TYPES = ['team_match', 'tournament_match'] as const;
const VALID_SUBJECT_TYPES = ['profile', 'child', 'unregistered'] as const;
const VALID_POSITION_CODES = ['arquero', 'defensa', 'medio', 'delantero'] as const;
const VALID_ROLES = ['starter', 'bench'] as const;
const VALID_EVENT_TYPES = ['goal', 'own_goal', 'yellow', 'red', 'assist'] as const;
const MAX_STARTERS = 11;

/**
 * Valida la lista de jugadores de una alineación: subject_type/role válidos,
 * sin duplicados, sin números de camiseta repetidos, máximo 11 titulares.
 * Igual que la validación de sets de voleibol en competition-results.ts, vive
 * en el BFF -- no hay constraint SQL equivalente.
 */
function validateLineupPlayers(players: any[]): string[] {
  const errors: string[] = [];
  const seenSubjects = new Set<string>();
  const seenJerseys = new Set<number>();
  let starters = 0;

  for (const p of players) {
    if (!p.subject_type || !VALID_SUBJECT_TYPES.includes(p.subject_type)) {
      errors.push(`subject_type inválido: ${p.subject_type}`);
      continue;
    }
    if (!p.subject_id) {
      errors.push('subject_id es requerido en cada jugador.');
      continue;
    }
    if (!p.role || !VALID_ROLES.includes(p.role)) {
      errors.push(`role inválido para ${p.subject_id}: debe ser 'starter' o 'bench'.`);
      continue;
    }
    if (p.position_code && !VALID_POSITION_CODES.includes(p.position_code)) {
      errors.push(`position_code inválido: ${p.position_code}`);
    }
    // Slot libre del tablero táctico (P0, D1). x/y opcionales -- filas viejas
    // sin tablero siguen sin ellas.
    if (p.x !== undefined && p.x !== null && (typeof p.x !== 'number' || p.x < 0 || p.x > 100)) {
      errors.push(`x inválido para ${p.subject_id}: debe estar entre 0 y 100.`);
    }
    if (p.y !== undefined && p.y !== null && (typeof p.y !== 'number' || p.y < 0 || p.y > 100)) {
      errors.push(`y inválido para ${p.subject_id}: debe estar entre 0 y 100.`);
    }

    const subjectKey = `${p.subject_type}:${p.subject_id}`;
    if (seenSubjects.has(subjectKey)) {
      errors.push(`Jugador duplicado en la alineación: ${p.subject_id}`);
    }
    seenSubjects.add(subjectKey);

    if (p.jersey_number !== undefined && p.jersey_number !== null) {
      if (seenJerseys.has(p.jersey_number)) {
        errors.push(`Número de camiseta repetido: ${p.jersey_number}`);
      }
      seenJerseys.add(p.jersey_number);
    }

    if (p.role === 'starter') starters++;
  }

  if (starters > MAX_STARTERS) {
    errors.push(`Máximo ${MAX_STARTERS} titulares, se recibieron ${starters}.`);
  }

  return errors;
}

async function assertTeamBelongsToSchool(teamId: string, schoolId: string) {
  const { data: team, error } = await supabase
    .from('teams')
    .select('id, school_id')
    .eq('id', teamId)
    .maybeSingle();
  if (error) throw error;
  return !!team && team.school_id === schoolId;
}

// ==========================================
// GET /api/v1/school/football/tournament-matches?team_id=...
// Partidos de TORNEO (tournament_matches) que involucran a este equipo.
//
// No hay FK real entre event_teams y teams -- event_teams solo tiene
// team_name (texto libre) por delegación. Se resuelve por mejor esfuerzo:
// delegaciones de esta escuela + coincidencia de nombre (mismo criterio que
// ya usa el resto del código para resolver sport_category_id desde
// team.sport vía ilike). Va por el BFF con service_role porque event_teams/
// event_delegations solo son legibles por el organizador del torneo via RLS,
// no por la escuela participante.
// ==========================================
router.get(
  '/football/tournament-matches',
  requireAuth,
  requireRole(...STAFF_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId } = req;
      const { team_id } = req.query as Record<string, string>;
      if (!team_id) {
        return res.status(400).json({ error: 'team_id es requerido.' });
      }

      const { data: team, error: teamErr } = await supabase
        .from('teams')
        .select('id, name, school_id')
        .eq('id', team_id)
        .maybeSingle();
      if (teamErr) throw teamErr;
      if (!team || team.school_id !== schoolId) {
        return res.status(403).json({ error: 'El equipo no pertenece a esta escuela.' });
      }

      const { data: delegations, error: delErr } = await supabase
        .from('event_delegations')
        .select('id')
        .eq('school_id', schoolId);
      if (delErr) throw delErr;
      const delegationIds = (delegations ?? []).map((d: any) => d.id);
      if (delegationIds.length === 0) return res.json([]);

      const { data: eventTeams, error: etErr } = await supabase
        .from('event_teams')
        .select('id')
        .in('delegation_id', delegationIds)
        .ilike('team_name', team.name);
      if (etErr) throw etErr;
      const ourEventTeamIds: string[] = (eventTeams ?? []).map((t: any) => t.id);
      if (ourEventTeamIds.length === 0) return res.json([]);

      const [homeRes, awayRes] = await Promise.all([
        supabase
          .from('tournament_matches')
          .select('id, event_id, round, home_team_id, away_team_id, home_score, away_score, status, scheduled_at, venue')
          .in('home_team_id', ourEventTeamIds),
        supabase
          .from('tournament_matches')
          .select('id, event_id, round, home_team_id, away_team_id, home_score, away_score, status, scheduled_at, venue')
          .in('away_team_id', ourEventTeamIds),
      ]);
      if (homeRes.error) throw homeRes.error;
      if (awayRes.error) throw awayRes.error;

      const seen = new Set<string>();
      const matches = [...(homeRes.data ?? []), ...(awayRes.data ?? [])].filter((m: any) => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });

      const opponentIds = new Set<string>();
      for (const m of matches) {
        const oppId = ourEventTeamIds.includes(m.home_team_id) ? m.away_team_id : m.home_team_id;
        if (oppId) opponentIds.add(oppId);
      }
      const { data: opponents } = opponentIds.size > 0
        ? await supabase.from('event_teams').select('id, team_name').in('id', [...opponentIds])
        : { data: [] as any[] };
      const opponentMap = new Map((opponents ?? []).map((o: any) => [o.id, o.team_name]));

      const eventIds = [...new Set(matches.map((m: any) => m.event_id))];
      const { data: events } = eventIds.length > 0
        ? await supabase.from('events').select('id, title').in('id', eventIds)
        : { data: [] as any[] };
      const eventMap = new Map((events ?? []).map((e: any) => [e.id, e.title]));

      const result = matches
        .map((m: any) => {
          const isHome = ourEventTeamIds.includes(m.home_team_id);
          const opponentEventTeamId = isHome ? m.away_team_id : m.home_team_id;
          return {
            id: m.id,
            event_id: m.event_id,
            event_title: eventMap.get(m.event_id) ?? 'Torneo',
            round: m.round,
            is_home: isHome,
            opponent: opponentEventTeamId ? (opponentMap.get(opponentEventTeamId) ?? 'Rival por definir') : 'Rival por definir',
            home_score: m.home_score,
            away_score: m.away_score,
            status: m.status,
            scheduled_at: m.scheduled_at,
            venue: m.venue,
          };
        })
        .sort((a, b) => (b.scheduled_at ?? '').localeCompare(a.scheduled_at ?? ''));

      res.json(result);
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// ==========================================
// GET /api/v1/school/football/lineups
// Filtros: team_id, source_type, source_id
// ==========================================
router.get(
  '/football/lineups',
  requireAuth,
  requireRole(...STAFF_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId } = req;
      const { team_id, source_type, source_id } = req.query as Record<string, string>;

      const { data, error } = await selectWithFrames(LINEUP_COLS, (cols) => {
        let query = supabase
          .from('match_lineups')
          .select(cols)
          .eq('school_id', schoolId)
          .order('created_at', { ascending: false });

        if (team_id) query = query.eq('team_id', team_id);
        if (source_type) query = query.eq('source_type', source_type);
        if (source_id) query = query.eq('source_id', source_id);
        return query.limit(200);
      });
      if (error) throw error;

      res.json(data ?? []);
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// ==========================================
// GET /api/v1/school/football/lineups/:id
// Alineación + jugadores.
// ==========================================
router.get(
  '/football/lineups/:id',
  requireAuth,
  requireRole(...STAFF_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId } = req;
      const { id } = req.params;

      const { data: lineup, error: lineupErr } = await selectWithFrames(LINEUP_COLS, (cols) => supabase
        .from('match_lineups')
        .select(cols)
        .eq('id', id)
        .eq('school_id', schoolId)
        .maybeSingle());
      if (lineupErr) throw lineupErr;
      if (!lineup) return res.status(404).json({ error: 'Alineación no encontrada.' });

      const { data: players, error: playersErr } = await supabase
        .from('match_lineup_players')
        .select('id, subject_type, subject_id, position_code, role, jersey_number, minutes_played, slot_label, x, y')
        .eq('lineup_id', id)
        .order('role', { ascending: true });
      if (playersErr) throw playersErr;

      res.json({ ...(lineup as unknown as Record<string, unknown>), players: players ?? [] });
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// ==========================================
// POST /api/v1/school/football/lineups
// Crea o reemplaza la alineación de un partido (upsert por source_type+source_id).
// Body: { team_id, source_type, source_id, formation?, players: [{subject_type,
//         subject_id, position_code?, role, jersey_number?, minutes_played?}] }
// ==========================================
router.post(
  '/football/lineups',
  requireAuth,
  requireRole(...TACTICAL_EDIT_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId, user } = req;
      const { team_id, source_type, source_id, formation, players, arrows, frames, teams } = req.body;

      if (!team_id || !source_type || !VALID_LINEUP_SOURCE_TYPES.includes(source_type) || !source_id) {
        return res.status(400).json({
          error: 'team_id, source_type (team_match|tournament_match|training_session) y source_id son requeridos.',
        });
      }

      const playerList = Array.isArray(players) ? players : [];
      const playerErrors = validateLineupPlayers(playerList);
      if (playerErrors.length > 0) {
        return res.status(422).json({ error: 'Alineación inválida.', details: playerErrors });
      }

      // Modo pizarra (P2d): mismas figuras y misma validación que
      // team_tactical_presets.arrows, pero acá viajan con LA alineación de
      // este partido/entrenamiento puntual, no con una plantilla con nombre.
      // `arrows === undefined` (LineupModal.tsx, la vista clásica, no manda
      // este campo) se distingue de "mandó []" -- si no, guardar la
      // alineación desde la vista clásica borraría en silencio las flechas
      // que el coach ya había dibujado en el tablero táctico nuevo.
      const arrowsProvided = arrows !== undefined;
      // Un `arrows` que no es lista (string, objeto) NO se trata como []:
      // con arrowsProvided eso borraría en silencio las figuras guardadas.
      if (arrowsProvided && !Array.isArray(arrows)) {
        return res.status(400).json({ error: 'arrows debe ser una lista de figuras.' });
      }
      let arrowList: Record<string, unknown>[] = [];
      if (arrowsProvided) {
        const arrowErrors = validateArrows(arrows);
        if (arrowErrors.length > 0) {
          return res.status(422).json({ error: 'Flechas inválidas.', details: arrowErrors });
        }
        arrowList = sanitizeArrows(arrows);
      }

      // Jugada animada (T1): el cuadro 1 viaja igual en players/arrows (el
      // frontend lo manda así), `frames` guarda la animación completa.
      const parsedFrames = parseFrames(frames);
      if ('errors' in parsedFrames) {
        return res.status(422).json({ error: 'Cuadros inválidos.', details: parsedFrames.errors });
      }
      // M6c: notas y videos (ausentes = no se tocan, p. ej. LineupModal clásico).
      const media = parseMediaBody(req.body);
      if (media.errors.length > 0) {
        return res.status(422).json({ error: 'Notas o videos inválidos.', details: media.errors.slice(0, 20) });
      }
      const parsedTeams = parseTeams(teams);
      if ('errors' in parsedTeams) {
        return res.status(422).json({ error: 'Configuración de equipos inválida.', details: parsedTeams.errors });
      }

      if (!(await assertTeamBelongsToSchool(team_id, schoolId!))) {
        return res.status(403).json({ error: 'El equipo no pertenece a esta escuela.' });
      }

      const { data: existing } = await supabase
        .from('match_lineups')
        .select('id')
        .eq('source_type', source_type)
        .eq('source_id', source_id)
        .maybeSingle();

      let lineupId: string;
      if (existing) {
        const updatePayload: Record<string, any> = {
          team_id, formation: formation ?? null, updated_at: new Date().toISOString(),
        };
        if (arrowsProvided) updatePayload.arrows = arrowList;
        if (parsedFrames.provided) updatePayload.frames = parsedFrames.value;
        Object.assign(updatePayload, media.fields);
        if (parsedTeams.provided) updatePayload.teams = parsedTeams.value;

        const updatedRes = await writeWithFrames(updatePayload, (p) => supabase
          .from('match_lineups')
          .update(p)
          .eq('id', existing.id)
          .eq('school_id', schoolId)
          .select('id')
          .single());
        if (updatedRes === 'unavailable') return res.status(409).json({ error: FRAMES_UNAVAILABLE });
        if (updatedRes === 'media_unavailable') return res.status(409).json({ error: MEDIA_UNAVAILABLE });
        const { data: updated, error: updateErr } = updatedRes;
        if (updateErr) throw updateErr;
        lineupId = updated.id;

        const { error: delErr } = await supabase
          .from('match_lineup_players')
          .delete()
          .eq('lineup_id', lineupId);
        if (delErr) throw delErr;
      } else {
        const insertPayload: Record<string, unknown> = {
          school_id: schoolId,
          team_id,
          source_type,
          source_id,
          formation: formation ?? null,
          arrows: arrowList,
          created_by: user.id,
        };
        if (parsedFrames.provided) insertPayload.frames = parsedFrames.value;
        Object.assign(insertPayload, media.fields);
        if (parsedTeams.provided) insertPayload.teams = parsedTeams.value;
        const createdRes = await writeWithFrames(insertPayload, (p) => supabase
          .from('match_lineups')
          .insert(p)
          .select('id')
          .single());
        if (createdRes === 'unavailable') return res.status(409).json({ error: FRAMES_UNAVAILABLE });
        if (createdRes === 'media_unavailable') return res.status(409).json({ error: MEDIA_UNAVAILABLE });
        const { data: created, error: createErr } = createdRes;
        if (createErr) throw createErr;
        lineupId = created.id;
      }

      if (playerList.length > 0) {
        const rows = playerList.map((p: any) => ({
          lineup_id: lineupId,
          school_id: schoolId,
          subject_type: p.subject_type,
          subject_id: p.subject_id,
          position_code: p.position_code ?? null,
          role: p.role,
          jersey_number: p.jersey_number ?? null,
          minutes_played: p.minutes_played ?? null,
          slot_label: p.slot_label ?? null,
          x: p.x ?? null,
          y: p.y ?? null,
        }));

        const { error: insertErr } = await supabase.from('match_lineup_players').insert(rows);
        if (insertErr) throw insertErr;
      }

      const { data: fullLineup } = await selectWithFrames(LINEUP_COLS, (cols) => supabase
        .from('match_lineups')
        .select(cols)
        .eq('id', lineupId)
        .single());
      const { data: fullPlayers } = await supabase
        .from('match_lineup_players')
        .select('id, subject_type, subject_id, position_code, role, jersey_number, minutes_played, slot_label, x, y')
        .eq('lineup_id', lineupId);

      res.status(existing ? 200 : 201).json({ ...((fullLineup ?? {}) as unknown as Record<string, unknown>), players: fullPlayers ?? [] });
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// ==========================================
// DELETE /api/v1/school/football/lineups/:id
// ==========================================
router.delete(
  '/football/lineups/:id',
  requireAuth,
  requireRole(...TACTICAL_EDIT_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId } = req;
      const { id } = req.params;

      const { error } = await supabase
        .from('match_lineups')
        .delete()
        .eq('id', id)
        .eq('school_id', schoolId);

      if (error) throw error;
      res.json({ success: true });
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// ==========================================
// GET /api/v1/school/football/events
// Filtros: team_id, source_type, source_id, subject_type, subject_id
// ==========================================
router.get(
  '/football/events',
  requireAuth,
  requireRole(...STAFF_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId } = req;
      const { team_id, source_type, source_id, subject_type, subject_id } = req.query as Record<string, string>;

      let query = supabase
        .from('football_match_events')
        .select('id, team_id, source_type, source_id, subject_type, subject_id, type, minute, created_by, created_at')
        .eq('school_id', schoolId)
        .order('created_at', { ascending: false });

      if (team_id) query = query.eq('team_id', team_id);
      if (source_type) query = query.eq('source_type', source_type);
      if (source_id) query = query.eq('source_id', source_id);
      if (subject_type) query = query.eq('subject_type', subject_type);
      if (subject_id) query = query.eq('subject_id', subject_id);

      const { data, error } = await query.limit(500);
      if (error) throw error;

      res.json(data ?? []);
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// ==========================================
// POST /api/v1/school/football/events
// Crea uno o varios eventos en un solo request.
// Body: { team_id, source_type, source_id, events: [{subject_type, subject_id, type, minute?}] }
// ==========================================
router.post(
  '/football/events',
  requireAuth,
  requireRole(...STAFF_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId, user } = req;
      const { team_id, source_type, source_id, events } = req.body;

      if (!team_id || !source_type || !VALID_EVENT_SOURCE_TYPES.includes(source_type) || !source_id) {
        return res.status(400).json({
          error: 'team_id, source_type (team_match|tournament_match) y source_id son requeridos.',
        });
      }
      if (!Array.isArray(events) || events.length === 0) {
        return res.status(400).json({ error: 'events debe ser un array no vacío.' });
      }

      for (const e of events) {
        if (!e.subject_type || !VALID_SUBJECT_TYPES.includes(e.subject_type)) {
          return res.status(400).json({ error: `subject_type inválido: ${e.subject_type}` });
        }
        if (!e.subject_id) {
          return res.status(400).json({ error: 'subject_id es requerido en cada evento.' });
        }
        if (!e.type || !VALID_EVENT_TYPES.includes(e.type)) {
          return res.status(400).json({ error: `type inválido: ${e.type}. Debe ser uno de: ${VALID_EVENT_TYPES.join(', ')}` });
        }
        if (e.minute !== undefined && e.minute !== null && (!Number.isInteger(e.minute) || e.minute < 0)) {
          return res.status(400).json({ error: `minute inválido: ${e.minute}` });
        }
      }

      if (!(await assertTeamBelongsToSchool(team_id, schoolId!))) {
        return res.status(403).json({ error: 'El equipo no pertenece a esta escuela.' });
      }

      const rows = events.map((e: any) => ({
        school_id: schoolId,
        team_id,
        source_type,
        source_id,
        subject_type: e.subject_type,
        subject_id: e.subject_id,
        type: e.type,
        minute: e.minute ?? null,
        created_by: user.id,
      }));

      const { data, error } = await supabase.from('football_match_events').insert(rows).select();
      if (error) throw error;

      res.status(201).json(data);
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// ==========================================
// DELETE /api/v1/school/football/events/:id
// ==========================================
router.delete(
  '/football/events/:id',
  requireAuth,
  requireRole(...STAFF_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId } = req;
      const { id } = req.params;

      const { error } = await supabase
        .from('football_match_events')
        .delete()
        .eq('id', id)
        .eq('school_id', schoolId);

      if (error) throw error;
      res.json({ success: true });
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// ==========================================
// GET /api/v1/school/football/season-stats?team_id=...
// Acumulados por jugador: partidos, minutos, goles, asistencias, tarjetas.
// Calculado en el BFF combinando match_lineup_players + football_match_events
// (mismo criterio que report-snapshot.service.ts: el BFF agrega, SQL no).
// "Partido jugado" = tuvo minutes_played > 0 cargado; si el coach no carga
// minutos, esa presencia cuenta en matches_in_squad pero no en matches_played.
// ==========================================
router.get(
  '/football/season-stats',
  requireAuth,
  requireRole(...STAFF_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId } = req;
      const { team_id, from, to } = req.query as Record<string, string>;
      if (!team_id) {
        return res.status(400).json({ error: 'team_id es requerido.' });
      }
      const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
      const ranged = isDate(from) || isDate(to);

      // MOD-37: duración de cada partido jugado del equipo = formato del partido
      // (periodos × minutos) o, si no tiene, la duración de su categoría (D15).
      // Denominador del % de minutos = suma de TODOS los partidos jugados del
      // equipo (el que no jugó o no fue convocado suma 0 arriba).
      // default_match_minutes nace en 20261125190617: sin la migración (42703) queda null.
      const leerEquipo = (cols: string) => supabase.from('teams').select(cols).eq('id', team_id)
        .maybeSingle<{ id: string; school_id: string; default_match_minutes?: number | null }>();
      let { data: team, error: teamErr } = await leerEquipo('id, school_id, default_match_minutes');
      if (teamErr?.code === '42703') ({ data: team, error: teamErr } = await leerEquipo('id, school_id'));
      if (teamErr) throw teamErr;
      if (!team || team.school_id !== schoolId) {
        return res.status(403).json({ error: 'El equipo no pertenece a esta escuela.' });
      }
      let matchQuery = supabase
        .from('match_results')
        .select('id, match_date, live_periods_count, live_period_minutes')
        .eq('team_id', team_id)
        .eq('status', 'played');
      if (isDate(from)) matchQuery = matchQuery.gte('match_date', from);
      if (isDate(to)) matchQuery = matchQuery.lte('match_date', to);
      const { data: matches, error: matchesErr } = await matchQuery;
      if (matchesErr) throw matchesErr;

      const durationById = new Map<string, number | null>();
      for (const m of matches ?? []) {
        const own = m.live_periods_count && m.live_period_minutes ? m.live_periods_count * m.live_period_minutes : null;
        durationById.set(m.id, own ?? (team as any).default_match_minutes ?? null);
      }
      const durations = [...durationById.values()];
      const minutesPossible = durations.length > 0 && durations.every((d) => d !== null)
        ? durations.reduce<number>((a, d) => a + (d as number), 0)
        : null;

      let lineupQuery = supabase
        .from('match_lineups')
        .select('id, source_type, source_id')
        .eq('school_id', schoolId)
        .eq('team_id', team_id);
      if (ranged) lineupQuery = lineupQuery.eq('source_type', 'team_match').in('source_id', [...durationById.keys(), '00000000-0000-0000-0000-000000000000']);
      const { data: lineups, error: lineupsErr } = await lineupQuery;
      if (lineupsErr) throw lineupsErr;

      const lineupIds = (lineups ?? []).map((l: any) => l.id);
      const teamMatchLineups = new Set(
        (lineups ?? []).filter((l: any) => l.source_type === 'team_match' && durationById.has(l.source_id)).map((l: any) => l.id),
      );

      type Stat = {
        subject_type: string;
        subject_id: string;
        matches_in_squad: number;
        matches_played: number;
        matches_started: number;
        minutes_played: number;
        /** Minutos en partidos de equipo jugados (numerador del %). */
        minutes_in_team_matches: number;
        minutes_pct: number | null;
        goals: number;
        own_goals: number;
        assists: number;
        yellow_cards: number;
        red_cards: number;
      };
      const stats = new Map<string, Stat>();
      const getOrInit = (subject_type: string, subject_id: string): Stat => {
        const key = `${subject_type}:${subject_id}`;
        let s = stats.get(key);
        if (!s) {
          s = {
            subject_type, subject_id,
            matches_in_squad: 0, matches_played: 0, matches_started: 0, minutes_played: 0,
            minutes_in_team_matches: 0, minutes_pct: null,
            goals: 0, own_goals: 0, assists: 0, yellow_cards: 0, red_cards: 0,
          };
          stats.set(key, s);
        }
        return s;
      };

      if (lineupIds.length > 0) {
        const { data: players, error: playersErr } = await supabase
          .from('match_lineup_players')
          .select('lineup_id, subject_type, subject_id, role, minutes_played')
          .in('lineup_id', lineupIds);
        if (playersErr) throw playersErr;

        for (const p of players ?? []) {
          const s = getOrInit(p.subject_type, p.subject_id);
          s.matches_in_squad += 1;
          if (p.minutes_played && p.minutes_played > 0) {
            s.matches_played += 1;
            s.minutes_played += p.minutes_played;
            if (teamMatchLineups.has(p.lineup_id)) s.minutes_in_team_matches += p.minutes_played;
            if (p.role === 'starter') s.matches_started += 1;
          }
        }
      }

      let eventsQuery = supabase
        .from('football_match_events')
        .select('subject_type, subject_id, type')
        .eq('school_id', schoolId)
        .eq('team_id', team_id);
      if (ranged) eventsQuery = eventsQuery.eq('source_type', 'team_match').in('source_id', [...durationById.keys(), '00000000-0000-0000-0000-000000000000']);
      const { data: events, error: eventsErr } = await eventsQuery;
      if (eventsErr) throw eventsErr;

      for (const e of events ?? []) {
        const s = getOrInit(e.subject_type, e.subject_id);
        if (e.type === 'goal') s.goals += 1;
        else if (e.type === 'own_goal') s.own_goals += 1;
        else if (e.type === 'assist') s.assists += 1;
        else if (e.type === 'yellow') s.yellow_cards += 1;
        else if (e.type === 'red') s.red_cards += 1;
      }

      for (const s of stats.values()) {
        s.minutes_pct = minutesPossible && minutesPossible > 0
          ? Math.round((Math.min(s.minutes_in_team_matches, minutesPossible) / minutesPossible) * 100)
          : null;
      }

      res.json({
        team_id,
        team_matches_played: durationById.size,
        default_match_minutes: (team as any).default_match_minutes ?? null,
        minutes_possible: minutesPossible,
        stats: Array.from(stats.values()),
      });
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// ==========================================
// Plantillas tácticas guardadas (P2a/P2b) -- ver
// docs/plan-p2-estrategias-guardadas.md. Guardan SOLO layout (D8): slot_label
// + x/y, sin subject_id -- un preset viejo nunca intenta ubicar en silencio
// a un jugador que ya no está en la plantilla.
// ==========================================
const VALID_SITUATIONS = ['ataque', 'defensa', 'presion', 'transicion', 'corner', 'tiro_libre', 'penalti', 'arqueros'] as const;

/** 23505 = unique_violation: ya hay una plantilla con ese nombre para el
 *  equipo y la situación (índice único que agrega la migración de la
 *  auditoría de la pizarra). */
const isUniqueViolation = (err: any) => err?.code === '23505';

// GET /api/v1/school/football/tactical-presets?team_id=&situation=
router.get(
  '/football/tactical-presets',
  requireAuth,
  requireRole(...STAFF_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId } = req;
      const { team_id, situation } = req.query as Record<string, string>;

      const { data, error } = await selectWithFrames('id, team_id, name, situation, slots, arrows, created_by, created_at, updated_at', (cols) => {
        let query = supabase
          .from('team_tactical_presets')
          .select(cols)
          .eq('school_id', schoolId)
          .order('created_at', { ascending: false });

        if (team_id) query = query.eq('team_id', team_id);
        if (situation) query = query.eq('situation', situation);
        return query.limit(100);
      });
      if (error) throw error;

      res.json(data ?? []);
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// POST /api/v1/school/football/tactical-presets
// Body: { team_id, name, situation, slots: [{slot_label, x, y}] }
router.post(
  '/football/tactical-presets',
  requireAuth,
  requireRole(...TACTICAL_EDIT_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId, user } = req;
      const { team_id, name, situation, slots, arrows, frames, teams } = req.body;

      if (!team_id || typeof name !== 'string' || !name.trim() || !VALID_SITUATIONS.includes(situation)) {
        return res.status(400).json({
          error: `team_id, name y situation (${VALID_SITUATIONS.join('|')}) son requeridos.`,
        });
      }
      if (name.trim().length > MAX_PRESET_NAME) {
        return res.status(400).json({ error: `El nombre no puede pasar de ${MAX_PRESET_NAME} caracteres.` });
      }
      const slotList = Array.isArray(slots) ? slots : [];
      const arrowList = Array.isArray(arrows) ? arrows : [];
      // Una plantilla guarda formación, dibujos o ambos -- pero no nada.
      if (slotList.length === 0 && arrowList.length === 0) {
        return res.status(400).json({ error: 'La plantilla necesita al menos un slot o un dibujo.' });
      }
      const slotErrors = validatePresetSlots(slotList);
      if (slotErrors.length > 0) {
        return res.status(422).json({ error: 'Preset inválido.', details: slotErrors });
      }
      const arrowErrors = validateArrows(arrowList);
      if (arrowErrors.length > 0) {
        return res.status(422).json({ error: 'Flechas inválidas.', details: arrowErrors });
      }
      // Mis jugadas animadas (T1): claves = índice de slot, mismo formato.
      const parsedFrames = parseFrames(frames);
      if ('errors' in parsedFrames) {
        return res.status(422).json({ error: 'Cuadros inválidos.', details: parsedFrames.errors });
      }
      const media = parseMediaBody(req.body);
      if (media.errors.length > 0) {
        return res.status(422).json({ error: 'Notas o videos inválidos.', details: media.errors.slice(0, 20) });
      }

      if (!(await assertTeamBelongsToSchool(team_id, schoolId!))) {
        return res.status(403).json({ error: 'El equipo no pertenece a esta escuela.' });
      }

      const presetPayload: Record<string, unknown> = {
        school_id: schoolId,
        team_id,
        name: name.trim(),
        situation,
        slots: sanitizeSlots(slotList),
        arrows: sanitizeArrows(arrowList),
        created_by: user.id,
      };
      if (parsedFrames.provided) presetPayload.frames = parsedFrames.value;
      Object.assign(presetPayload, media.fields);
      const parsedTeams = parseTeams(teams);
      if ('errors' in parsedTeams) {
        return res.status(422).json({ error: 'Configuración de equipos inválida.', details: parsedTeams.errors });
      }
      if (parsedTeams.provided) presetPayload.teams = parsedTeams.value;
      const insertedRes = await writeWithFrames(presetPayload, (p) => supabase
        .from('team_tactical_presets')
        .insert(p)
        .select()
        .single());
      if (insertedRes === 'unavailable') return res.status(409).json({ error: FRAMES_UNAVAILABLE });
      if (insertedRes === 'media_unavailable') return res.status(409).json({ error: MEDIA_UNAVAILABLE });
      const { data, error } = insertedRes;
      if (error) {
        if (isUniqueViolation(error)) {
          return res.status(409).json({ error: 'Ya existe una plantilla con ese nombre para este equipo y situación.' });
        }
        throw error;
      }

      res.status(201).json(data);
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// PUT /api/v1/school/football/tactical-presets/:id
router.put(
  '/football/tactical-presets/:id',
  requireAuth,
  requireRole(...TACTICAL_EDIT_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { schoolId } = req;
      // `expected_updated_at` (opcional): la versión que el cliente tenía al
      // cargar la plantilla. Si otro miembro del cuerpo técnico la modificó
      // en el medio, se responde 409 en vez de pisarle el cambio en silencio.
      const { name, situation, slots, arrows, frames, teams, expected_updated_at } = req.body;

      const { data: current, error: currentErr } = await supabase
        .from('team_tactical_presets')
        .select('id, slots, arrows, updated_at')
        .eq('id', req.params.id)
        .eq('school_id', schoolId)
        .maybeSingle();
      if (currentErr) throw currentErr;
      if (!current) return res.status(404).json({ error: 'Preset no encontrado.' });
      if (expected_updated_at !== undefined && new Date(expected_updated_at).getTime() !== new Date(current.updated_at).getTime()) {
        return res.status(409).json({
          error: 'La plantilla cambió mientras la editabas. Recárgala o guárdala como una nueva.',
          current_updated_at: current.updated_at,
        });
      }

      const update: Record<string, any> = {};
      if (name !== undefined) {
        if (typeof name !== 'string' || !name.trim()) {
          return res.status(400).json({ error: 'name inválido.' });
        }
        if (name.trim().length > MAX_PRESET_NAME) {
          return res.status(400).json({ error: `El nombre no puede pasar de ${MAX_PRESET_NAME} caracteres.` });
        }
        update.name = name.trim();
      }
      if (situation !== undefined) {
        if (!VALID_SITUATIONS.includes(situation)) {
          return res.status(400).json({ error: `situation inválida: ${situation}` });
        }
        update.situation = situation;
      }
      if (slots !== undefined) {
        const slotList = Array.isArray(slots) ? slots : [];
        const slotErrors = validatePresetSlots(slotList);
        if (slotErrors.length > 0) {
          return res.status(422).json({ error: 'Preset inválido.', details: slotErrors });
        }
        update.slots = sanitizeSlots(slotList);
      }
      if (arrows !== undefined) {
        const arrowList = Array.isArray(arrows) ? arrows : [];
        const arrowErrors = validateArrows(arrowList);
        if (arrowErrors.length > 0) {
          return res.status(422).json({ error: 'Flechas inválidas.', details: arrowErrors });
        }
        update.arrows = sanitizeArrows(arrowList);
      }
      const parsedFrames = parseFrames(frames);
      if ('errors' in parsedFrames) {
        return res.status(422).json({ error: 'Cuadros inválidos.', details: parsedFrames.errors });
      }
      if (parsedFrames.provided) update.frames = parsedFrames.value;
      const media = parseMediaBody(req.body);
      if (media.errors.length > 0) {
        return res.status(422).json({ error: 'Notas o videos inválidos.', details: media.errors.slice(0, 20) });
      }
      Object.assign(update, media.fields);
      const parsedTeams = parseTeams(teams);
      if ('errors' in parsedTeams) {
        return res.status(422).json({ error: 'Configuración de equipos inválida.', details: parsedTeams.errors });
      }
      if (parsedTeams.provided) update.teams = parsedTeams.value;
      if (Object.keys(update).length === 0) {
        return res.status(400).json({ error: 'Nada para actualizar.' });
      }
      // Igual que en POST: la plantilla que queda no puede estar vacía del todo
      // (POST lo rechazaba; PUT aceptaba `slots: []` y dejaba una plantilla vacía).
      const finalSlots: unknown[] = update.slots ?? (current.slots as unknown[] | null) ?? [];
      const finalArrows: unknown[] = update.arrows ?? (current.arrows as unknown[] | null) ?? [];
      if (finalSlots.length === 0 && finalArrows.length === 0) {
        return res.status(400).json({ error: 'La plantilla necesita al menos un slot o un dibujo.' });
      }

      // Se actualiza solo si nadie la tocó desde que se leyó arriba.
      const updatedRes = await writeWithFrames(update, (p) => supabase
        .from('team_tactical_presets')
        .update(p)
        .eq('id', req.params.id)
        .eq('school_id', schoolId)
        .eq('updated_at', current.updated_at)
        .select()
        .maybeSingle());
      if (updatedRes === 'unavailable') return res.status(409).json({ error: FRAMES_UNAVAILABLE });
      if (updatedRes === 'media_unavailable') return res.status(409).json({ error: MEDIA_UNAVAILABLE });
      const { data, error } = updatedRes;
      if (error) {
        if (isUniqueViolation(error)) {
          return res.status(409).json({ error: 'Ya existe una plantilla con ese nombre para este equipo y situación.' });
        }
        throw error;
      }
      if (!data) {
        return res.status(409).json({ error: 'La plantilla cambió mientras la editabas. Recárgala e inténtalo de nuevo.' });
      }

      res.json(data);
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

// DELETE /api/v1/school/football/tactical-presets/:id
router.delete(
  '/football/tactical-presets/:id',
  requireAuth,
  requireRole(...TACTICAL_EDIT_ROLES),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { data, error } = await supabase
        .from('team_tactical_presets')
        .delete()
        .eq('id', req.params.id)
        .eq('school_id', req.schoolId)
        .select('id');
      if (error) throw error;
      // Antes respondía 204 aunque el id no existiera o fuera de otra escuela:
      // el cliente creía haber borrado algo que nunca existió.
      if (!data || data.length === 0) return res.status(404).json({ error: 'Preset no encontrado.' });
      res.status(204).send();
    } catch (err: any) {
      req.log?.error({ err }, 'school/football unhandled error');
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

export default router;
