-- =============================================================================
-- 20261126162610_video_f0_stream_url_partido_y_live_match.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-26   Versión anterior: 20261126162436
-- Objetivo: M1 de docs/specs/video-partidos-bunny.md (fase F0, PAR-3a/b).
--   1. match_results.stream_url (V-17): enlace de transmisión del partido del
--      club, link-out, igual que tournament_matches.stream_url. CHECK en la base
--      con el MISMO criterio que validateStreamUrl del frontend (https y lista de
--      hosts: YouTube, Facebook, Vimeo, Veo, con subdominios). El CHECK es la
--      última barrera: match_results tiene policy de UPDATE para el staff, así que
--      un PATCH directo también pasa por acá.
--   2. RPC set_match_stream_url(p_match, p_url): la escribe el staff de la escuela
--      del partido (mismo gate que update_match: user_staff_school_ids() o
--      is_platform_admin()).
--   3. RPC set_school_live_match(p_school, p_enabled) (V-18): enciende o apaga
--      school_settings.live_match_enabled sin migración por cliente. Gate ADENTRO
--      atado a ESA escuela: admin de plataforma (is_platform_admin) o
--      administración de p_school (user_admin_school_ids(), que excluye coaches,
--      padres y atletas). Deja rastro en audit_logs.
--      Nota vs. V-18 del spec («solo super admin»): hoy la policy «Admin puede
--      escribir school_settings» YA deja al admin de la escuela cambiar esta
--      columna con un PATCH directo, así que incluirlo no abre nada nuevo. Si se
--      decide que sea solo de plataforma, va un guardián como
--      guard_hours_plan_enabled_super_admin_only (20261124113656) en otra migración.
--
-- PRECONDICIÓN: school_settings.live_match_enabled existe
--   (20261105231554_partido_vivo_flag_agenda_y_dorsal). Con guarda: si no existe,
--   la migración se detiene con un mensaje claro.
-- IDEMPOTENTE: ADD COLUMN IF NOT EXISTS, constraint con guarda, CREATE OR REPLACE.
-- RADIO: columna nueva nullable (metadatos, sin reescribir la tabla). El CHECK se
--   valida sobre filas con stream_url NULL: no puede fallar.
-- NO toca: v_school_entitlements, update_match, create_match ni ninguna policy.
-- REVERSA:
--   DROP FUNCTION public.set_school_live_match(uuid, boolean);
--   DROP FUNCTION public.set_match_stream_url(uuid, text);
--   ALTER TABLE public.match_results DROP COLUMN stream_url;
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'school_settings'
       AND column_name = 'live_match_enabled'
  ) THEN
    RAISE EXCEPTION 'Falta school_settings.live_match_enabled: aplicar antes 20261105231554_partido_vivo_flag_agenda_y_dorsal.';
  END IF;
END $$;

-- ─── 1. match_results.stream_url ────────────────────────────────────────────
ALTER TABLE public.match_results
  ADD COLUMN IF NOT EXISTS stream_url text NULL;

-- Misma expresión que frontend/src/lib/video/matchVideo.ts (VIDEO_LINK_RE) y que
-- el CHECK de recordings.external_url (20261126162618). Si se agrega un host,
-- cambiar los tres sitios (migración nueva para la base).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.match_results'::regclass
       AND conname = 'match_results_stream_url_check'
  ) THEN
    ALTER TABLE public.match_results
      ADD CONSTRAINT match_results_stream_url_check CHECK (
        stream_url IS NULL
        OR (
          char_length(stream_url) <= 500
          AND stream_url ~* '^https://([a-z0-9-]+\.)*(youtube\.com|youtu\.be|facebook\.com|fb\.watch|vimeo\.com|veo\.co)([/?#][^[:space:]]*)?$'
        )
      );
  END IF;
END $$;

COMMENT ON COLUMN public.match_results.stream_url IS
  'Enlace de transmisión del partido (link-out; no se incrusta). https y solo YouTube, Facebook, Vimeo o Veo (CHECK match_results_stream_url_check). Se escribe con set_match_stream_url. Spec video-partidos-bunny V-17.';

-- ─── 2. set_match_stream_url ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_match_stream_url(p_match uuid, p_url text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_school uuid;
  v_url    text := NULLIF(btrim(COALESCE(p_url, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT m.school_id INTO v_school
    FROM public.match_results m
   WHERE m.id = p_match
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Partido no encontrado' USING ERRCODE = 'P0002';
  END IF;

  -- Alcance atado a la escuela DE ESTE partido (mismo gate que update_match).
  IF NOT (v_school = ANY (public.user_staff_school_ids()) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'Sin permiso sobre esta escuela' USING ERRCODE = '42501';
  END IF;

  IF v_url IS NOT NULL AND (
       char_length(v_url) > 500
       OR v_url !~* '^https://([a-z0-9-]+\.)*(youtube\.com|youtu\.be|facebook\.com|fb\.watch|vimeo\.com|veo\.co)([/?#][^[:space:]]*)?$'
     ) THEN
    RAISE EXCEPTION 'Solo se admiten enlaces https de YouTube, Facebook, Vimeo o Veo'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.match_results
     SET stream_url = v_url,
         updated_by = v_uid,
         updated_at = now()
   WHERE id = p_match;

  RETURN v_url;
END;
$$;

COMMENT ON FUNCTION public.set_match_stream_url(uuid, text) IS
  'Pone o quita (NULL o vacío) el enlace de transmisión de un partido del club. Staff de la escuela del partido o admin de plataforma. Spec video-partidos-bunny V-17.';

REVOKE ALL ON FUNCTION public.set_match_stream_url(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_match_stream_url(uuid, text) TO authenticated, service_role;

-- ─── 3. set_school_live_match ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_school_live_match(p_school uuid, p_enabled boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_before boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_school IS NULL OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'Faltan datos' USING ERRCODE = '22023';
  END IF;

  -- Gate ADENTRO y atado a ESTA escuela: plataforma, o la administración de
  -- p_school. «Es admin de alguna escuela» no alcanza. Plataforma se pregunta a
  -- is_platform_admin() (platform_admins), NO a is_super_admin() (profiles.role).
  IF NOT (
       public.is_platform_admin()
       OR p_school = ANY (public.user_admin_school_ids())
     ) THEN
    RAISE EXCEPTION 'Sin permiso sobre esta escuela' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.schools s WHERE s.id = p_school) THEN
    RAISE EXCEPTION 'Escuela no encontrada' USING ERRCODE = 'P0002';
  END IF;

  SELECT ss.live_match_enabled INTO v_before
    FROM public.school_settings ss
   WHERE ss.school_id = p_school
   FOR UPDATE;

  IF FOUND THEN
    UPDATE public.school_settings
       SET live_match_enabled = p_enabled
     WHERE school_id = p_school;
  ELSE
    INSERT INTO public.school_settings (school_id, live_match_enabled)
    VALUES (p_school, p_enabled);
  END IF;

  IF v_before IS DISTINCT FROM p_enabled THEN
    INSERT INTO public.audit_logs (school_id, profile_id, table_name, record_id, action, old_data, new_data)
    VALUES (p_school, v_uid, 'school_settings', p_school::text, 'live_match_enabled_set',
            jsonb_build_object('live_match_enabled', COALESCE(v_before, false)),
            jsonb_build_object('live_match_enabled', p_enabled));
  END IF;

  RETURN p_enabled;
END;
$$;

COMMENT ON FUNCTION public.set_school_live_match(uuid, boolean) IS
  'Enciende/apaga «Partido en vivo» (school_settings.live_match_enabled) de UNA escuela. Admin de plataforma o administración de esa escuela (user_admin_school_ids). Registra en audit_logs. Spec video-partidos-bunny V-18.';

REVOKE ALL ON FUNCTION public.set_school_live_match(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_school_live_match(uuid, boolean) TO authenticated, service_role;

COMMIT;
