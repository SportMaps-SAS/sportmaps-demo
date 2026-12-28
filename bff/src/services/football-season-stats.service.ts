/**
 * Acumulados de temporada de fútbol por jugador: partidos, minutos, goles, asistencias,
 * tarjetas, atajadas y vallas invictas.
 *
 * Es el ÚNICO cálculo: lo usan `GET /school/football/season-stats` (FootballSeasonStats) y
 * la ficha del deportista (services/ficha-jugador.service.ts), para que den el mismo número
 * (spec ficha-tecnica-global §4.5). Extraído tal cual de la ruta; lo nuevo es `saves`,
 * `clean_sheets_gk` y `clean_sheets_def`.
 *
 * "Partido jugado" = tuvo minutes_played > 0 cargado; si el coach no carga minutos, esa
 * presencia cuenta en matches_in_squad pero no en matches_played.
 *
 * Vallas invictas (D10): partido de EQUIPO jugado, con el marcador cargado y el lado
 * (is_home) conocido, en el que el equipo recibió 0 goles y el jugador estuvo ≥ 75 % de la
 * duración del partido. Arquero: `position_code = 'arquero'`. Defensa: `'defensa'` y titular.
 * Sin duración conocida, sin marcador o sin lado: no cuenta (no se inventa).
 *
 * Atajadas: suma de match_lineup_players.saves; `null` si ninguna alineación del jugador
 * trae el dato (no es lo mismo que 0).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export const MINUTOS_VALLA = 0.75;

export interface StatJugador {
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
    saves: number | null;
    clean_sheets_gk: number;
    clean_sheets_def: number;
}

export interface StatsTemporada {
    team_id: string;
    team_matches_played: number;
    default_match_minutes: number | null;
    minutes_possible: number | null;
    stats: StatJugador[];
}

export class EquipoAjenoError extends Error {
    constructor() { super('El equipo no pertenece a esta escuela.'); }
}

const isDate = (v?: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const NIL = '00000000-0000-0000-0000-000000000000';

/** Pura: ¿cuenta como valla invicta? */
export function esVallaInvicta(o: {
    rol: 'arquero' | 'defensa'; position_code: string | null; role: string | null;
    minutos: number | null; duracion: number | null; recibidos: number | null;
}): boolean {
    if (o.recibidos !== 0 || !o.duracion || o.duracion <= 0 || !o.minutos) return false;
    if (o.minutos < MINUTOS_VALLA * o.duracion) return false;
    if (o.rol === 'arquero') return o.position_code === 'arquero';
    return o.position_code === 'defensa' && o.role === 'starter';
}

export async function calcularStatsTemporada(
    db: SupabaseClient,
    o: { schoolId: string; teamId: string; from?: string | null; to?: string | null },
): Promise<StatsTemporada> {
    const { schoolId, teamId: team_id, from, to } = o;
    const ranged = isDate(from) || isDate(to);

    // MOD-37: duración de cada partido jugado = formato del partido (periodos × minutos) o la
    // de su categoría (D15). Denominador del % de minutos = suma de TODOS los partidos jugados
    // del equipo (el que no jugó o no fue convocado suma 0 arriba).
    // default_match_minutes nace en 20261125190617: sin la migración (42703) queda null.
    const leerEquipo = (cols: string) => db.from('teams').select(cols).eq('id', team_id)
        .maybeSingle<{ id: string; school_id: string; default_match_minutes?: number | null }>();
    let { data: team, error: teamErr } = await leerEquipo('id, school_id, default_match_minutes');
    if (teamErr?.code === '42703') ({ data: team, error: teamErr } = await leerEquipo('id, school_id'));
    if (teamErr) throw teamErr;
    if (!team || team.school_id !== schoolId) throw new EquipoAjenoError();
    const defaultMinutes = (team as any).default_match_minutes ?? null;

    let matchQuery = db
        .from('match_results')
        .select('id, match_date, is_home, home_score, away_score, live_periods_count, live_period_minutes')
        .eq('team_id', team_id)
        .eq('status', 'played');
    if (isDate(from)) matchQuery = matchQuery.gte('match_date', from);
    if (isDate(to)) matchQuery = matchQuery.lte('match_date', to);
    const { data: matches, error: matchesErr } = await matchQuery;
    if (matchesErr) throw matchesErr;

    const durationById = new Map<string, number | null>();
    const recibidosById = new Map<string, number | null>();
    for (const m of (matches ?? []) as any[]) {
        const own = m.live_periods_count && m.live_period_minutes ? m.live_periods_count * m.live_period_minutes : null;
        durationById.set(m.id, own ?? defaultMinutes);
        // Goles que recibió NUESTRO equipo: sin el lado o sin marcador no se sabe.
        const rival = m.is_home === true ? m.away_score : m.is_home === false ? m.home_score : null;
        recibidosById.set(m.id, rival === null || rival === undefined || m.home_score == null || m.away_score == null ? null : Number(rival));
    }
    const durations = [...durationById.values()];
    const minutesPossible = durations.length > 0 && durations.every((d) => d !== null)
        ? durations.reduce<number>((a, d) => a + (d as number), 0)
        : null;

    let lineupQuery = db
        .from('match_lineups')
        .select('id, source_type, source_id')
        .eq('school_id', schoolId)
        .eq('team_id', team_id);
    if (ranged) lineupQuery = lineupQuery.eq('source_type', 'team_match').in('source_id', [...durationById.keys(), NIL]);
    const { data: lineups, error: lineupsErr } = await lineupQuery;
    if (lineupsErr) throw lineupsErr;

    const lineupIds = (lineups ?? []).map((l: any) => l.id);
    const teamMatchLineups = new Set(
        (lineups ?? []).filter((l: any) => l.source_type === 'team_match' && durationById.has(l.source_id)).map((l: any) => l.id),
    );
    const matchDeLineup = new Map<string, string>(
        (lineups ?? []).filter((l: any) => l.source_type === 'team_match' && durationById.has(l.source_id)).map((l: any) => [l.id, l.source_id]),
    );

    const stats = new Map<string, StatJugador>();
    const getOrInit = (subject_type: string, subject_id: string): StatJugador => {
        const key = `${subject_type}:${subject_id}`;
        let s = stats.get(key);
        if (!s) {
            s = {
                subject_type, subject_id,
                matches_in_squad: 0, matches_played: 0, matches_started: 0, minutes_played: 0,
                minutes_in_team_matches: 0, minutes_pct: null,
                goals: 0, own_goals: 0, assists: 0, yellow_cards: 0, red_cards: 0,
                saves: null, clean_sheets_gk: 0, clean_sheets_def: 0,
            };
            stats.set(key, s);
        }
        return s;
    };

    if (lineupIds.length > 0) {
        const { data: players, error: playersErr } = await db
            .from('match_lineup_players')
            .select('lineup_id, subject_type, subject_id, role, position_code, minutes_played, saves')
            .in('lineup_id', lineupIds);
        if (playersErr) throw playersErr;

        for (const p of (players ?? []) as any[]) {
            const s = getOrInit(p.subject_type, p.subject_id);
            s.matches_in_squad += 1;
            if (p.saves !== null && p.saves !== undefined) s.saves = (s.saves ?? 0) + Number(p.saves);
            if (p.minutes_played && p.minutes_played > 0) {
                s.matches_played += 1;
                s.minutes_played += p.minutes_played;
                if (teamMatchLineups.has(p.lineup_id)) {
                    s.minutes_in_team_matches += p.minutes_played;
                    const matchId = matchDeLineup.get(p.lineup_id)!;
                    const base = { position_code: p.position_code ?? null, role: p.role ?? null, minutos: p.minutes_played as number,
                        duracion: durationById.get(matchId) ?? null, recibidos: recibidosById.get(matchId) ?? null };
                    if (esVallaInvicta({ ...base, rol: 'arquero' })) s.clean_sheets_gk += 1;
                    if (esVallaInvicta({ ...base, rol: 'defensa' })) s.clean_sheets_def += 1;
                }
                if (p.role === 'starter') s.matches_started += 1;
            }
        }
    }

    let eventsQuery = db
        .from('football_match_events')
        .select('subject_type, subject_id, type')
        .eq('school_id', schoolId)
        .eq('team_id', team_id);
    if (ranged) eventsQuery = eventsQuery.eq('source_type', 'team_match').in('source_id', [...durationById.keys(), NIL]);
    const { data: events, error: eventsErr } = await eventsQuery;
    if (eventsErr) throw eventsErr;

    for (const e of (events ?? []) as any[]) {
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

    return {
        team_id,
        team_matches_played: durationById.size,
        default_match_minutes: defaultMinutes,
        minutes_possible: minutesPossible,
        stats: Array.from(stats.values()),
    };
}
