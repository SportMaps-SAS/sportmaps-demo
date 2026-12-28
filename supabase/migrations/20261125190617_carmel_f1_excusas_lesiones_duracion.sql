-- =============================================================================
-- 20261125190617_carmel_f1_excusas_lesiones_duracion.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-26   Versión anterior: 20261125162425
-- Objetivo: MOD-37 F1 (docs/specs/evaluacion-por-etapas-y-contenidos.md §2.3, §3),
--   el «día a día» de Carmel:
--   1) school_settings.stage_evaluations_enabled (false para todas; true SOLO
--      Carmel) + columna AL FINAL de v_school_entitlements.
--   2) attendance_records.excuse_reason (motivo opcional de la «E», D14). Sin
--      CHECK cruzado con status: upsert_attendance_record solo cambia status y un
--      CHECK (reason → excused) rompería la lista al pasar de E a P. Quien lee
--      ignora el motivo si status <> 'excused'; el BFF lo limpia al guardar.
--   3) teams.default_match_minutes (45/60/90…, D15): duración del partido de la
--      categoría. El % de minutos lo calcula el BFF, el entrenador nunca lo escribe.
--   4) athlete_injury_log: lesiones del CLUB (no la historia clínica del
--      profesional, athlete_injuries). Sin diagnóstico ni fotos. Solo SELECT por
--      RLS (admin de la escuela o entrenador del equipo); escritura por RPC.
--   5) RPCs save_injury, delete_injury, set_team_match_minutes: validan ADENTRO el
--      flag y que quien llama sea admin de ESA escuela o entrenador de ESE equipo.
-- PRECONDICIÓN: la última columna viva de v_school_entitlements es
--   live_match_enabled (extraída con pg_get_viewdef el 2026-11-25). Si cambió, PARAR.
-- RADIO: ADD COLUMN nullable / default constante = solo metadatos en PG15. Los
--   CHECK de columnas existentes van NOT VALID + VALIDATE (sin AccessExclusive
--   durante el escaneo). attendance_records y teams son tablas vivas de TODAS las
--   escuelas: nada de esto cambia su comportamiento para quien no manda el campo.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

-- 1. Flag ---------------------------------------------------------------------
ALTER TABLE public.school_settings
  ADD COLUMN IF NOT EXISTS stage_evaluations_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.school_settings.stage_evaluations_enabled IS
  'MOD-37: evaluación por etapas, ficha informativa, lesiones del club, motivo de excusa y % de minutos. Solo Carmel. Las RPCs validan este flag ADENTRO.';

UPDATE public.school_settings
   SET stage_evaluations_enabled = true
 WHERE school_id = '374a6716-af42-4745-afe1-8d089153e01b';

DO $$
DECLARE v_last text;
BEGIN
  SELECT a.attname INTO v_last
    FROM pg_attribute a
   WHERE a.attrelid = 'public.v_school_entitlements'::regclass AND a.attnum > 0 AND NOT a.attisdropped
   ORDER BY a.attnum DESC LIMIT 1;
  IF v_last NOT IN ('live_match_enabled', 'stage_evaluations_enabled') THEN
    RAISE EXCEPTION 'v_school_entitlements cambió: la última columna es %, se esperaba live_match_enabled. Re-extraer la definición viva.', v_last;
  END IF;
END $$;

CREATE OR REPLACE VIEW public.v_school_entitlements
WITH (security_invoker = true) AS
SELECT s.id AS school_id,
    s.school_type,
    COALESCE(sub.plan_code, 'starter'::text) AS plan_code,
    COALESCE(sub.tier, 'free'::text) AS tier,
    COALESCE(sub.status, 'trialing'::text) AS subscription_status,
    COALESCE(sub.trial_ends_at, s.created_at + '1 mon'::interval) AS trial_ends_at,
    sub.current_period_start,
    sub.current_period_end,
    sub.billing_cycle,
    s.school_type IS NULL OR (s.school_type = ANY (ARRAY['academy'::text, 'hybrid'::text, 'club'::text, 'escuela'::text, 'gimnasio'::text, 'personal_trainer'::text])) AS has_academy,
    s.school_type = 'venue'::text OR (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'reservations'::text AND a.enabled)) AS has_reservations,
    s.school_type = 'venue'::text OR (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'reservations'::text AND a.enabled)) AS has_wallet,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'tournaments'::text AND a.enabled)) AS has_tournaments,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'access_control'::text AND a.enabled)) AS has_access_control,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'biomech'::text AND a.enabled)) AS has_biomech,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'nutrition'::text AND a.enabled)) AS has_nutrition,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'whitelabel'::text AND a.enabled)) AS has_whitelabel,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'whatsapp'::text AND a.enabled)) AS has_whatsapp,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'wompi'::text AND a.enabled)) AS has_wompi,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'mp'::text AND a.enabled)) AS has_mp,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'store'::text AND a.enabled)) AS has_store,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'accounting'::text AND a.enabled)) AS has_accounting,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND a.addon_key = 'invoicing'::text AND a.enabled)) AS has_invoicing,
    s.created_at AS school_created_at,
    s.account_type,
    sub.school_id IS NOT NULL AS has_subscription_row,
    sub.trial_months,
    COALESCE(sub.blocking_exempt, false) AS blocking_exempt,
    sub.blocking_exempt_reason,
    school_is_operational(s.id) AS is_operational,
    (EXISTS ( SELECT 1
           FROM school_addons a
          WHERE a.school_id = s.id AND (a.addon_key = ANY (ARRAY['pwa_branding'::text, 'whitelabel'::text])) AND a.enabled)) AS has_pwa_branding,
    COALESCE(sset.billing_enabled, true) AS has_billing,
    ( SELECT jsonb_object_agg(m.module_key, m.enabled) AS jsonb_object_agg
           FROM school_module_overrides m
          WHERE m.school_id = s.id) AS module_overrides,
    COALESCE(sset.coach_can_create_athletes, false) AS coach_can_create_athletes,
    COALESCE(sset.coach_can_create_teams, false) AS coach_can_create_teams,
    COALESCE(sset.parent_email_optional, false) AS parent_email_optional,
    COALESCE(sset.coach_hide_financial_info, false) AS coach_hide_financial_info,
    COALESCE(sset.coach_can_edit_categories, false) AS coach_can_edit_categories,
    COALESCE(sset.military_discount_enabled, false) AS military_discount_enabled,
    COALESCE(sset.allow_secondary_team_enrollment, false) AS allow_secondary_team_enrollment,
    COALESCE(sset.coach_attendance_retro_days, 7) AS coach_attendance_retro_days,
    COALESCE(sset.rubric_allow_na, false) AS rubric_allow_na,
    COALESCE(sset.live_match_enabled, false) AS live_match_enabled,
    COALESCE(sset.stage_evaluations_enabled, false) AS stage_evaluations_enabled
   FROM schools s
     LEFT JOIN school_subscriptions sub ON sub.school_id = s.id
     LEFT JOIN school_settings sset ON sset.school_id = s.id;

-- 2. Motivo de la excusa ------------------------------------------------------
ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS excuse_reason text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'attendance_records_excuse_reason_check'
                    AND conrelid = 'public.attendance_records'::regclass) THEN
    ALTER TABLE public.attendance_records
      ADD CONSTRAINT attendance_records_excuse_reason_check
      CHECK (excuse_reason IS NULL OR excuse_reason = ANY (ARRAY[
        'enfermedad','cita_medica','viaje','lesion','colegio','familiar','otro'])) NOT VALID;
  END IF;
END $$;
COMMENT ON COLUMN public.attendance_records.excuse_reason IS
  'MOD-37: motivo opcional de la excusa. Solo tiene sentido con status = excused (quien lee lo ignora en otro caso). Lo escribe el BFF.';

-- 3. Duración del partido de la categoría -------------------------------------
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS default_match_minutes smallint;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'teams_default_match_minutes_check'
                    AND conrelid = 'public.teams'::regclass) THEN
    ALTER TABLE public.teams
      ADD CONSTRAINT teams_default_match_minutes_check
      CHECK (default_match_minutes IS NULL OR default_match_minutes BETWEEN 10 AND 120) NOT VALID;
  END IF;
END $$;
COMMENT ON COLUMN public.teams.default_match_minutes IS
  'MOD-37: duración total del partido de la categoría (45, 60, 90…). Precarga cada partido nuevo y es la duración de los partidos viejos sin formato (D15).';

-- 4. Lesiones del club ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.athlete_injury_log (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id          uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  team_id            uuid        REFERENCES public.teams(id) ON DELETE SET NULL,
  subject_type       text        NOT NULL CHECK (subject_type = ANY (ARRAY['child','profile','unregistered'])),
  subject_id         uuid        NOT NULL,
  started_on         date        NOT NULL,
  expected_return_on date,
  returned_on        date,
  body_zone          text        NOT NULL CHECK (body_zone = ANY (ARRAY[
                       'cabeza','cuello','hombro','brazo','codo','muneca_mano','espalda',
                       'abdomen','cadera','muslo','rodilla','pierna','tobillo','pie','otra'])),
  context            text        NOT NULL CHECK (context = ANY (ARRAY['entreno','partido','fuera','otro'])),
  note               text        CHECK (note IS NULL OR char_length(note) <= 500),
  recorded_by        uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT athlete_injury_log_fechas_check CHECK (
    (returned_on IS NULL OR returned_on >= started_on)
    AND (expected_return_on IS NULL OR expected_return_on >= started_on))
);
COMMENT ON TABLE public.athlete_injury_log IS
  'MOD-37: lesiones registradas por el club (fechas, zona, contexto). NO es historia clínica: sin diagnóstico ni fotos. Solo escuela (admin o entrenador del equipo); familias no.';

CREATE INDEX IF NOT EXISTS idx_athlete_injury_log_subject ON public.athlete_injury_log (subject_type, subject_id, started_on DESC);
CREATE INDEX IF NOT EXISTS idx_athlete_injury_log_team    ON public.athlete_injury_log (team_id, started_on DESC);
CREATE INDEX IF NOT EXISTS idx_athlete_injury_log_school  ON public.athlete_injury_log (school_id, started_on DESC);

ALTER TABLE public.athlete_injury_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS athlete_injury_log_select ON public.athlete_injury_log;
CREATE POLICY athlete_injury_log_select ON public.athlete_injury_log
  FOR SELECT TO authenticated
  USING (
    school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
    OR team_id = ANY ((SELECT public.coach_team_ids())::uuid[])
  );

REVOKE ALL ON public.athlete_injury_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.athlete_injury_log TO authenticated;
GRANT ALL ON public.athlete_injury_log TO service_role;

-- 5. RPCs ------------------------------------------------------------------------
-- Alcance común: flag encendido en la escuela del equipo + (admin de ESA escuela,
-- entrenador de ESE equipo o admin de plataforma). Devuelve la escuela del equipo.
-- Helper que solo llaman otras SECURITY DEFINER: sin EXECUTE para nadie.
CREATE OR REPLACE FUNCTION public._stage_eval_team_scope(p_team uuid, p_admin_only boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_school uuid;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT t.school_id INTO v_school FROM public.teams t WHERE t.id = p_team;
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'Equipo no encontrado' USING ERRCODE = '02000';
  END IF;
  IF NOT COALESCE((SELECT ss.stage_evaluations_enabled FROM public.school_settings ss WHERE ss.school_id = v_school), false) THEN
    RAISE EXCEPTION 'Función no habilitada para esta escuela' USING ERRCODE = '42501';
  END IF;
  IF public.is_platform_admin()
     OR v_school = ANY (public.user_admin_school_ids())
     OR (NOT p_admin_only AND p_team = ANY (public.coach_team_ids())) THEN
    RETURN v_school;
  END IF;
  RAISE EXCEPTION 'Sin permiso sobre este equipo' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION public._stage_eval_team_scope(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- save_injury: crea (p_injury NULL) o edita una lesión. El deportista debe estar
-- en el equipo (matrícula o children.team_id).
CREATE OR REPLACE FUNCTION public.save_injury(
  p_injury             uuid,
  p_team               uuid,
  p_subject_type       text,
  p_subject_id         uuid,
  p_started_on         date,
  p_body_zone          text,
  p_context            text,
  p_expected_return_on date DEFAULT NULL,
  p_returned_on        date DEFAULT NULL,
  p_note               text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_school uuid;
  v_id     uuid;
  v_old    public.athlete_injury_log%ROWTYPE;
BEGIN
  v_school := public._stage_eval_team_scope(p_team, false);

  IF p_subject_type IS NULL OR p_subject_id IS NULL OR p_started_on IS NULL THEN
    RAISE EXCEPTION 'Faltan datos de la lesión' USING ERRCODE = '22023';
  END IF;
  IF p_started_on > (now() AT TIME ZONE 'America/Bogota')::date THEN
    RAISE EXCEPTION 'La lesión no puede empezar en el futuro' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.enrollments e
     WHERE e.team_id = p_team
       AND ((p_subject_type = 'child'        AND e.child_id = p_subject_id)
         OR (p_subject_type = 'profile'      AND e.user_id = p_subject_id)
         OR (p_subject_type = 'unregistered' AND e.unregistered_athlete_id = p_subject_id))
  ) AND NOT (p_subject_type = 'child' AND EXISTS (
    SELECT 1 FROM public.children c WHERE c.id = p_subject_id AND c.team_id = p_team
  )) THEN
    RAISE EXCEPTION 'El deportista no pertenece a este equipo' USING ERRCODE = '42501';
  END IF;

  IF p_injury IS NULL THEN
    INSERT INTO public.athlete_injury_log (
      school_id, team_id, subject_type, subject_id, started_on, expected_return_on,
      returned_on, body_zone, context, note, recorded_by)
    VALUES (
      v_school, p_team, p_subject_type, p_subject_id, p_started_on, p_expected_return_on,
      p_returned_on, p_body_zone, p_context, NULLIF(btrim(p_note), ''), (SELECT auth.uid()))
    RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v_old FROM public.athlete_injury_log WHERE id = p_injury FOR UPDATE;
    IF NOT FOUND OR v_old.school_id <> v_school
       OR v_old.subject_type <> p_subject_type OR v_old.subject_id <> p_subject_id THEN
      RAISE EXCEPTION 'Lesión no encontrada' USING ERRCODE = '02000';
    END IF;
    -- El entrenador solo edita lesiones de SU equipo (la de otro equipo la edita el admin).
    IF v_old.team_id IS DISTINCT FROM p_team
       AND NOT (public.is_platform_admin() OR v_school = ANY (public.user_admin_school_ids())) THEN
      RAISE EXCEPTION 'Sin permiso sobre esta lesión' USING ERRCODE = '42501';
    END IF;
    UPDATE public.athlete_injury_log
       SET team_id = p_team, started_on = p_started_on, expected_return_on = p_expected_return_on,
           returned_on = p_returned_on, body_zone = p_body_zone, context = p_context,
           note = NULLIF(btrim(p_note), ''), updated_at = now()
     WHERE id = p_injury
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_injury(p_injury uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_team   uuid;
  v_school uuid;
BEGIN
  SELECT team_id, school_id INTO v_team, v_school FROM public.athlete_injury_log WHERE id = p_injury;
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'Lesión no encontrada' USING ERRCODE = '02000';
  END IF;
  IF v_team IS NULL THEN
    -- Equipo borrado: solo el admin de la escuela.
    IF (SELECT auth.uid()) IS NULL
       OR NOT (public.is_platform_admin() OR v_school = ANY (public.user_admin_school_ids())) THEN
      RAISE EXCEPTION 'Sin permiso sobre esta lesión' USING ERRCODE = '42501';
    END IF;
  ELSE
    PERFORM public._stage_eval_team_scope(v_team, false);
  END IF;
  DELETE FROM public.athlete_injury_log WHERE id = p_injury;
END;
$$;

-- set_team_match_minutes: solo el admin (es configuración de la categoría).
CREATE OR REPLACE FUNCTION public.set_team_match_minutes(p_team uuid, p_minutes integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM public._stage_eval_team_scope(p_team, true);
  IF p_minutes IS NOT NULL AND (p_minutes < 10 OR p_minutes > 120) THEN
    RAISE EXCEPTION 'La duración va entre 10 y 120 minutos' USING ERRCODE = '22023';
  END IF;
  UPDATE public.teams SET default_match_minutes = p_minutes WHERE id = p_team;
END;
$$;

REVOKE ALL ON FUNCTION public.save_injury(uuid, uuid, text, uuid, date, text, text, date, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_injury(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_team_match_minutes(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_injury(uuid, uuid, text, uuid, date, text, text, date, date, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_injury(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_team_match_minutes(uuid, integer) TO authenticated, service_role;

COMMIT;

-- Validación de los CHECK fuera de la transacción del DDL (SHARE UPDATE EXCLUSIVE,
-- no bloquea lecturas ni escrituras). Columnas nuevas: todas NULL, pasa al instante.
ALTER TABLE public.attendance_records VALIDATE CONSTRAINT attendance_records_excuse_reason_check;
ALTER TABLE public.teams VALIDATE CONSTRAINT teams_default_match_minutes_check;

NOTIFY pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────────────
-- Verificación (correr aparte, solo lectura)
-- ─────────────────────────────────────────────────────────────────────────────
-- select school_id, stage_evaluations_enabled from v_school_entitlements where stage_evaluations_enabled;
-- select cmd, policyname, permissive, roles, qual, with_check from pg_policies where tablename = 'athlete_injury_log';
-- select proname, proacl, proconfig from pg_proc where proname in ('save_injury','delete_injury','set_team_match_minutes','_stage_eval_team_scope');
-- set local role anon; select count(*) from public.athlete_injury_log;  -- debe dar 42501 (sin GRANT)
