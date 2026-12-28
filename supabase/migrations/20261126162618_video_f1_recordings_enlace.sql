-- =============================================================================
-- 20261126162618_video_f1_recordings_enlace.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-26   Versión anterior: 20261126162610
-- Objetivo: M2 de docs/specs/video-partidos-bunny.md (fase F1, VID-1).
--   «La grabación de este partido» como ENLACE externo (Veo, YouTube, Facebook,
--   Vimeo). Link-out: no se incrusta ni se firma nada (V-7). Costo cero.
--
--   · Tabla public.recordings (V-3). Envuelve a school_videos (V-1) pero en F1
--     el CHECK temporal recordings_f1_sin_bunny_check prohíbe provider='bunny':
--     lo levanta M4 (F3) en una migración NUEVA.
--   · RLS (V-6, capa 1 = quién sabe que existe), solo SELECT:
--       - staff de la escuela (user_staff_school_ids) → todas las de su escuela;
--       - familia / atleta del equipo (calendar_family_team_ids) → solo
--         visibility='team' de SU equipo;
--       - admin de plataforma → todas (soporte);
--       - anon → nada (sin GRANT y sin policy).
--     Las filas borradas (deleted_at) no las ve nadie por RLS.
--   · Sin GRANT de INSERT/UPDATE/DELETE: toda escritura va por las RPCs
--     SECURITY DEFINER create_recording / update_recording /
--     soft_delete_recording, que validan el alcance ADENTRO y atado a la escuela
--     del partido:
--       - crear / editar / borrar: user_tactical_edit_school_ids() (coach y
--         administración, igual que M6h) o user_admin_school_ids();
--       - pasar a visibility='team': además user_staff_school_ids() (V-6);
--       - borrar es lógico (deleted_at), nunca DELETE.
--   · external_url: https y lista de hosts, mismo criterio que validateStreamUrl
--     (y que match_results_stream_url_check, 20261126162610). El provider lo
--     DEDUCE la RPC del host (el cliente no lo elige) y un CHECK lo amarra.
--
-- Lo que NO hace (fases siguientes, ver §4 y §5 del spec):
--   · Consentimiento de imagen (F2/M3): en F1 la familia del equipo ve el ENLACE
--     cuando el staff lo comparte (visibility='team'). Con M3 la policy de
--     familia pasa a exigir consentimiento (recording_visible_to_family, V-12).
--   · Video propio en Bunny, can_play_recording, clips (F3/F4).
--   · live_status / live_input_id (M8, F5).
--
-- PRECONDICIÓN: school_videos existe (20261015171131, aplicada), match_results con
--   school_id/team_id/tournament_match_id (20260926131340), tournament_matches y
--   events.school_id. Helpers user_staff_school_ids, user_admin_school_ids,
--   user_tactical_edit_school_ids, calendar_family_team_ids, is_platform_admin.
-- IDEMPOTENTE: CREATE TABLE IF NOT EXISTS, DROP POLICY IF EXISTS, CREATE OR REPLACE.
-- RADIO: tabla nueva, vacía. No toca ninguna tabla existente.
-- REVERSA: DROP FUNCTION de las 3 RPCs; DROP TABLE public.recordings.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

-- ─── 1. Tabla ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.recordings (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Dueña: el club; en torneo, la escuela organizadora (events.school_id).
  school_id           uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  -- Equipo grabado: alcance de las familias. NULL = solo staff.
  team_id             uuid        NULL REFERENCES public.teams(id) ON DELETE SET NULL,
  match_id            uuid        NULL REFERENCES public.match_results(id) ON DELETE SET NULL,
  tournament_match_id uuid        NULL REFERENCES public.tournament_matches(id) ON DELETE SET NULL,
  provider            text        NOT NULL,
  kind                text        NOT NULL DEFAULT 'link',
  video_id            uuid        NULL UNIQUE REFERENCES public.school_videos(id) ON DELETE RESTRICT,
  external_url        text        NULL,
  title               text        NULL,
  part_label          text        NULL,
  -- Desfase video ↔ reloj del partido (V-15). Se usa desde F4.
  recorded_offset_s   integer     NULL,
  visibility          text        NOT NULL DEFAULT 'staff',
  -- Retención (§9). NULL = política de la escuela.
  keep_until          date        NULL,
  created_by          uuid        NOT NULL REFERENCES public.profiles(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  deleted_at          timestamptz NULL,
  deleted_by          uuid        NULL REFERENCES public.profiles(id),

  CONSTRAINT recordings_provider_check   CHECK (provider IN ('bunny', 'veo', 'youtube', 'link')),
  CONSTRAINT recordings_kind_check       CHECK (kind IN ('upload', 'live', 'link')),
  CONSTRAINT recordings_visibility_check CHECK (visibility IN ('staff', 'team')),
  -- v1: toda grabación es de UN partido. «<= 1» y no «= 1» porque las FKs son
  -- ON DELETE SET NULL: si se borra el partido, la grabación queda huérfana para
  -- el staff en vez de bloquear el borrado. Crear exige exactamente uno (RPC).
  CONSTRAINT recordings_un_partido_check CHECK (num_nonnulls(match_id, tournament_match_id) <= 1),
  -- Asset propio ⇔ video_id; enlace ⇔ external_url.
  CONSTRAINT recordings_asset_o_enlace_check CHECK (
    (provider = 'bunny' AND video_id IS NOT NULL AND external_url IS NULL)
    OR (provider <> 'bunny' AND video_id IS NULL AND external_url IS NOT NULL)
  ),
  -- https + lista de hosts (misma expresión que match_results_stream_url_check),
  -- y el provider amarrado al host.
  CONSTRAINT recordings_external_url_check CHECK (
    external_url IS NULL
    OR (
      char_length(external_url) <= 500
      AND external_url ~* '^https://([a-z0-9-]+\.)*(youtube\.com|youtu\.be|facebook\.com|fb\.watch|vimeo\.com|veo\.co)([/?#][^[:space:]]*)?$'
      AND (
        (provider = 'veo'     AND external_url ~* '^https://([a-z0-9-]+\.)*veo\.co([/?#]|$)')
        OR (provider = 'youtube' AND external_url ~* '^https://([a-z0-9-]+\.)*(youtube\.com|youtu\.be)([/?#]|$)')
        OR (provider = 'link'    AND external_url ~* '^https://([a-z0-9-]+\.)*(facebook\.com|fb\.watch|vimeo\.com)([/?#]|$)')
      )
    )
  ),
  -- F1: solo enlaces. M4 (F3) borra este CHECK en una migración nueva.
  CONSTRAINT recordings_f1_sin_bunny_check CHECK (provider <> 'bunny'),
  CONSTRAINT recordings_title_check      CHECK (title IS NULL OR char_length(title) <= 120),
  CONSTRAINT recordings_part_label_check CHECK (part_label IS NULL OR char_length(part_label) <= 30),
  CONSTRAINT recordings_offset_check     CHECK (recorded_offset_s IS NULL OR recorded_offset_s BETWEEN -86400 AND 86400),
  CONSTRAINT recordings_borrado_check    CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);

COMMENT ON TABLE public.recordings IS
  'Grabación de un partido (del club o de torneo): enlace externo (veo/youtube/link) o asset propio en Bunny (school_videos, desde F3). Escritura SOLO por RPC. Spec docs/specs/video-partidos-bunny.md V-1..V-3.';

CREATE INDEX IF NOT EXISTS recordings_match_idx
  ON public.recordings (match_id) WHERE deleted_at IS NULL AND match_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS recordings_tournament_match_idx
  ON public.recordings (tournament_match_id) WHERE deleted_at IS NULL AND tournament_match_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS recordings_school_idx
  ON public.recordings (school_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS recordings_team_idx
  ON public.recordings (team_id) WHERE deleted_at IS NULL AND visibility = 'team';
-- El mismo enlace no se carga dos veces en el mismo partido.
CREATE UNIQUE INDEX IF NOT EXISTS recordings_match_url_uniq
  ON public.recordings (match_id, lower(external_url))
  WHERE deleted_at IS NULL AND match_id IS NOT NULL AND external_url IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS recordings_tmatch_url_uniq
  ON public.recordings (tournament_match_id, lower(external_url))
  WHERE deleted_at IS NULL AND tournament_match_id IS NOT NULL AND external_url IS NOT NULL;

-- ─── 2. RLS: solo lectura ───────────────────────────────────────────────────
ALTER TABLE public.recordings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS recordings_select ON public.recordings;
CREATE POLICY recordings_select ON public.recordings
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      (SELECT public.is_platform_admin())
      -- Staff de la escuela (coaches incluidos): todas las de su escuela.
      OR school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[])
      -- Familia o atleta del equipo: solo lo compartido con el equipo.
      OR (visibility = 'team'
          AND team_id IS NOT NULL
          AND team_id = ANY ((SELECT public.calendar_family_team_ids())::uuid[]))
    )
  );

-- Sin policies de INSERT/UPDATE/DELETE y sin GRANT de escritura: las RPCs
-- (SECURITY DEFINER, dueño postgres) son el único camino.
REVOKE ALL ON TABLE public.recordings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.recordings TO authenticated;
GRANT ALL ON TABLE public.recordings TO service_role;

-- updated_at
CREATE OR REPLACE FUNCTION public.recordings_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.recordings_touch_updated_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_recordings_touch_updated_at ON public.recordings;
CREATE TRIGGER trg_recordings_touch_updated_at
  BEFORE UPDATE ON public.recordings
  FOR EACH ROW EXECUTE FUNCTION public.recordings_touch_updated_at();

-- ─── 3. RPCs ────────────────────────────────────────────────────────────────

-- Provider a partir del host (el cliente no lo elige). NULL = enlace no admitido.
-- Helper puro que solo llaman las RPCs SECURITY DEFINER: sin GRANT.
CREATE OR REPLACE FUNCTION public.recording_provider_for_url(p_url text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
    WHEN p_url IS NULL OR char_length(p_url) > 500
      OR p_url !~* '^https://([a-z0-9-]+\.)*(youtube\.com|youtu\.be|facebook\.com|fb\.watch|vimeo\.com|veo\.co)([/?#][^[:space:]]*)?$'
      THEN NULL
    WHEN p_url ~* '^https://([a-z0-9-]+\.)*veo\.co([/?#]|$)' THEN 'veo'
    WHEN p_url ~* '^https://([a-z0-9-]+\.)*(youtube\.com|youtu\.be)([/?#]|$)' THEN 'youtube'
    ELSE 'link'
  END;
$$;
REVOKE ALL ON FUNCTION public.recording_provider_for_url(text) FROM PUBLIC, anon, authenticated;

-- create_recording: cuelga un enlace de UN partido (del club o de torneo).
CREATE OR REPLACE FUNCTION public.create_recording(
  p_match_id            uuid,
  p_tournament_match_id uuid,
  p_external_url        text,
  p_title               text DEFAULT NULL,
  p_part_label          text DEFAULT NULL,
  p_visibility          text DEFAULT 'staff'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_match    uuid := p_match_id;
  v_tmatch   uuid := p_tournament_match_id;
  v_school   uuid;
  v_team     uuid;
  v_url      text := NULLIF(btrim(COALESCE(p_external_url, '')), '');
  v_provider text;
  v_vis      text := COALESCE(NULLIF(btrim(p_visibility), ''), 'staff');
  v_title    text := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_part     text := NULLIF(btrim(COALESCE(p_part_label, '')), '');
  v_id       uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF num_nonnulls(v_match, v_tmatch) <> 1 THEN
    RAISE EXCEPTION 'La grabación debe ser de un partido' USING ERRCODE = '22023';
  END IF;

  IF v_match IS NOT NULL THEN
    SELECT m.school_id, m.team_id INTO v_school, v_team
      FROM public.match_results m WHERE m.id = v_match;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Partido no encontrado' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    SELECT e.school_id INTO v_school
      FROM public.tournament_matches tm
      JOIN public.events e ON e.id = tm.event_id
     WHERE tm.id = v_tmatch;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Partido no encontrado' USING ERRCODE = 'P0002';
    END IF;
    IF v_school IS NULL THEN
      RAISE EXCEPTION 'Este torneo no es de una escuela' USING ERRCODE = '22023';
    END IF;
    -- Si el club ya tiene su partido enlazado a este juego de torneo, la
    -- grabación se cuelga de ese match_results (V-3: no dos grabaciones del mismo juego).
    SELECT m.id, m.team_id INTO v_match, v_team
      FROM public.match_results m
     WHERE m.tournament_match_id = v_tmatch AND m.school_id = v_school
     ORDER BY m.created_at NULLS LAST
     LIMIT 1;
    IF v_match IS NOT NULL THEN
      v_tmatch := NULL;
    END IF;
  END IF;

  -- Alcance atado a la escuela DE ESTE partido.
  IF NOT (
       v_school = ANY (public.user_tactical_edit_school_ids())
       OR v_school = ANY (public.user_admin_school_ids())
       OR public.is_platform_admin()
     ) THEN
    RAISE EXCEPTION 'Sin permiso sobre esta escuela' USING ERRCODE = '42501';
  END IF;

  IF v_vis NOT IN ('staff', 'team') THEN
    RAISE EXCEPTION 'Visibilidad no válida' USING ERRCODE = '22023';
  END IF;
  IF v_vis = 'team' THEN
    IF NOT (v_school = ANY (public.user_staff_school_ids()) OR public.is_platform_admin()) THEN
      RAISE EXCEPTION 'Sin permiso para compartir con las familias' USING ERRCODE = '42501';
    END IF;
    IF v_team IS NULL THEN
      RAISE EXCEPTION 'Este partido no tiene equipo: la grabación queda solo para el cuerpo técnico' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_provider := public.recording_provider_for_url(v_url);
  IF v_provider IS NULL THEN
    RAISE EXCEPTION 'Solo se admiten enlaces https de YouTube, Facebook, Vimeo o Veo' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_title) > 120 THEN
    RAISE EXCEPTION 'El título supera 120 caracteres' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_part) > 30 THEN
    RAISE EXCEPTION 'La parte supera 30 caracteres' USING ERRCODE = '22023';
  END IF;

  BEGIN
    INSERT INTO public.recordings (
      school_id, team_id, match_id, tournament_match_id, provider, kind,
      external_url, title, part_label, visibility, created_by
    ) VALUES (
      v_school, v_team, v_match, v_tmatch, v_provider, 'link',
      v_url, v_title, v_part, v_vis, v_uid
    )
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Ese enlace ya está cargado en este partido' USING ERRCODE = '22023';
  END;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_recording(uuid, uuid, text, text, text, text) IS
  'Cuelga un enlace (Veo/YouTube/Facebook/Vimeo) de un partido del club o de torneo. Coach o administración de la escuela del partido; visibility=team exige staff y equipo. Spec video-partidos-bunny F1.';

REVOKE ALL ON FUNCTION public.create_recording(uuid, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_recording(uuid, uuid, text, text, text, text) TO authenticated, service_role;

-- update_recording: título, parte y visibilidad (solo las claves presentes en p).
CREATE OR REPLACE FUNCTION public.update_recording(p_recording uuid, p jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  r       public.recordings%ROWTYPE;
  v_vis   text;
  v_title text;
  v_part  text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'Faltan datos' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO r FROM public.recordings WHERE id = p_recording AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Grabación no encontrada' USING ERRCODE = 'P0002';
  END IF;

  IF NOT (
       r.school_id = ANY (public.user_tactical_edit_school_ids())
       OR r.school_id = ANY (public.user_admin_school_ids())
       OR public.is_platform_admin()
     ) THEN
    RAISE EXCEPTION 'Sin permiso sobre esta escuela' USING ERRCODE = '42501';
  END IF;

  v_vis   := CASE WHEN p ? 'visibility' THEN COALESCE(NULLIF(btrim(p->>'visibility'), ''), 'staff') ELSE r.visibility END;
  v_title := CASE WHEN p ? 'title'      THEN NULLIF(btrim(COALESCE(p->>'title', '')), '') ELSE r.title END;
  v_part  := CASE WHEN p ? 'part_label' THEN NULLIF(btrim(COALESCE(p->>'part_label', '')), '') ELSE r.part_label END;

  IF v_vis NOT IN ('staff', 'team') THEN
    RAISE EXCEPTION 'Visibilidad no válida' USING ERRCODE = '22023';
  END IF;
  IF v_vis = 'team' AND r.visibility <> 'team' THEN
    IF NOT (r.school_id = ANY (public.user_staff_school_ids()) OR public.is_platform_admin()) THEN
      RAISE EXCEPTION 'Sin permiso para compartir con las familias' USING ERRCODE = '42501';
    END IF;
    IF r.team_id IS NULL THEN
      RAISE EXCEPTION 'Este partido no tiene equipo: la grabación queda solo para el cuerpo técnico' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF char_length(v_title) > 120 THEN
    RAISE EXCEPTION 'El título supera 120 caracteres' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_part) > 30 THEN
    RAISE EXCEPTION 'La parte supera 30 caracteres' USING ERRCODE = '22023';
  END IF;

  UPDATE public.recordings
     SET visibility = v_vis, title = v_title, part_label = v_part
   WHERE id = p_recording;
END;
$$;

COMMENT ON FUNCTION public.update_recording(uuid, jsonb) IS
  'Edita título, parte y visibilidad (staff|team) de una grabación. Coach o administración de su escuela; pasar a team exige staff y equipo.';

REVOKE ALL ON FUNCTION public.update_recording(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_recording(uuid, jsonb) TO authenticated, service_role;

-- soft_delete_recording: borrado lógico (nunca DELETE).
CREATE OR REPLACE FUNCTION public.soft_delete_recording(p_recording uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_school uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT school_id INTO v_school
    FROM public.recordings
   WHERE id = p_recording AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Grabación no encontrada' USING ERRCODE = 'P0002';
  END IF;

  IF NOT (
       v_school = ANY (public.user_tactical_edit_school_ids())
       OR v_school = ANY (public.user_admin_school_ids())
       OR public.is_platform_admin()
     ) THEN
    RAISE EXCEPTION 'Sin permiso sobre esta escuela' USING ERRCODE = '42501';
  END IF;

  UPDATE public.recordings
     SET deleted_at = now(), deleted_by = v_uid
   WHERE id = p_recording;
END;
$$;

COMMENT ON FUNCTION public.soft_delete_recording(uuid) IS
  'Borrado lógico de una grabación. Coach o administración de su escuela.';

REVOKE ALL ON FUNCTION public.soft_delete_recording(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.soft_delete_recording(uuid) TO authenticated, service_role;

COMMIT;
