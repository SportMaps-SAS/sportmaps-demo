-- Mediciones corporales F0: consentimiento expreso + RLS de body_metrics.
-- Spec: docs/specs/mediciones-corporales-f0-plan-migraciones.md (aprobado 2026-12-10).
-- Radio medido: 3 filas, 2 personas, 1 escuela de entrenador personal. Sin backfill de
-- consentimientos: tienen que ser expresos. No se amplía quién puede ver: el acceso del
-- entrenador sigue siendo el de hoy (dueño de la escuela personal_trainer), ahora con consentimiento.
BEGIN;

-- 1. Columnas aditivas (ChildProgressPage no se rompe) --------------------------------
ALTER TABLE public.body_metrics
  ADD COLUMN IF NOT EXISTS measured_ts timestamptz,
  ADD COLUMN IF NOT EXISTS confidence  numeric(3,2),
  ADD COLUMN IF NOT EXISTS condition   text,
  ADD COLUMN IF NOT EXISTS voided_at   timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by   uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS external_id text;

ALTER TABLE public.body_metrics DROP CONSTRAINT IF EXISTS body_metrics_source_check;
ALTER TABLE public.body_metrics ADD CONSTRAINT body_metrics_source_check CHECK (source IN
  ('self','trainer','scale_photo','health_connect','apple_health','device_api','import'));

ALTER TABLE public.body_metrics
  ADD CONSTRAINT body_metrics_condition_check  CHECK (condition IS NULL OR condition IN ('ayunas','post_entreno','otro')),
  ADD CONSTRAINT body_metrics_confidence_check CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  -- NOT VALID: una fila vieja tiene estatura 1.70 (metros en columna de cm). Rige para filas
  -- nuevas y editadas; se valida cuando esa fila se corrija.
  ADD CONSTRAINT body_metrics_weight_range CHECK (weight_kg    IS NULL OR weight_kg    BETWEEN 10 AND 300) NOT VALID,
  ADD CONSTRAINT body_metrics_height_range CHECK (height_cm    IS NULL OR height_cm    BETWEEN 50 AND 250) NOT VALID,
  ADD CONSTRAINT body_metrics_fat_range    CHECK (body_fat_pct IS NULL OR body_fat_pct BETWEEN 2  AND 70)  NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_body_metrics_external
  ON public.body_metrics (client_id, source, external_id) WHERE external_id IS NOT NULL;

-- 2. Consentimientos --------------------------------------------------------------------
CREATE TABLE public.body_metric_consents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type   text NOT NULL CHECK (subject_type IN ('registered','child')),
  subject_id     uuid NOT NULL,  -- profiles.id o children.id según subject_type
  school_id      uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  grantor_id     uuid NOT NULL REFERENCES public.profiles(id),
  scope          text[] NOT NULL CHECK (cardinality(scope) > 0 AND scope <@ ARRAY['peso','composicion','recuperacion']),
  policy_version text NOT NULL CHECK (length(policy_version) > 0),
  granted_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz,
  revoked_by     uuid REFERENCES public.profiles(id)
);
CREATE UNIQUE INDEX uniq_body_consent_vigente
  ON public.body_metric_consents (subject_id, school_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_body_consent_grantor ON public.body_metric_consents (grantor_id);

ALTER TABLE public.body_metric_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.body_metric_consents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.body_metric_consents TO authenticated;

CREATE POLICY body_consents_select ON public.body_metric_consents
  FOR SELECT TO authenticated
  USING (
    grantor_id = (SELECT auth.uid())
    OR subject_id = (SELECT auth.uid())
    OR subject_id IN (SELECT c.id FROM public.children c WHERE c.parent_id = (SELECT auth.uid()))
  );

-- Helper que usa una POLICY: lleva GRANT a authenticated (si no, 42501 en toda consulta).
CREATE OR REPLACE FUNCTION public.body_consent_vigente(p_subject uuid, p_school uuid, p_scope text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.body_metric_consents bc
     WHERE bc.subject_id = p_subject
       AND bc.school_id  = p_school
       AND bc.revoked_at IS NULL
       AND p_scope = ANY (bc.scope)
  );
$$;
REVOKE ALL ON FUNCTION public.body_consent_vigente(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.body_consent_vigente(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.otorgar_consentimiento_cuerpo(
  p_subject_type text, p_subject_id uuid, p_school_id uuid, p_scope text[], p_policy_version text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
  v_dob    date;
  v_id     uuid;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Sesión requerida' USING ERRCODE = '42501'; END IF;
  IF p_subject_type NOT IN ('registered','child') THEN RAISE EXCEPTION 'Tipo de sujeto inválido' USING ERRCODE = '22023'; END IF;
  IF p_scope IS NULL OR cardinality(p_scope) = 0 OR NOT (p_scope <@ ARRAY['peso','composicion','recuperacion']) THEN
    RAISE EXCEPTION 'Alcance inválido' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_policy_version, '') = '' THEN RAISE EXCEPTION 'Falta la versión de la política' USING ERRCODE = '22023'; END IF;

  IF p_subject_type = 'registered' THEN
    IF p_subject_id <> v_caller THEN RAISE EXCEPTION 'Solo la propia persona puede autorizar' USING ERRCODE = '42501'; END IF;
    SELECT date_of_birth INTO v_dob FROM public.profiles WHERE id = v_caller;
    IF v_dob IS NULL THEN RAISE EXCEPTION 'Completa tu fecha de nacimiento para autorizar' USING ERRCODE = '22023'; END IF;
    IF v_dob > (current_date - interval '18 years')::date THEN
      RAISE EXCEPTION 'Pídele a tu acudiente que lo autorice' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.enrollments e
                    WHERE e.school_id = p_school_id AND e.status = 'active'
                      AND e.user_id = p_subject_id AND e.child_id IS NULL) THEN
      RAISE EXCEPTION 'No tienes una inscripción activa en esa escuela' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.children c WHERE c.id = p_subject_id AND c.parent_id = v_caller) THEN
      RAISE EXCEPTION 'Solo el acudiente puede autorizar por un menor' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.enrollments e
                    WHERE e.school_id = p_school_id AND e.status = 'active' AND e.child_id = p_subject_id) THEN
      RAISE EXCEPTION 'El menor no tiene una inscripción activa en esa escuela' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Un consentimiento vigente se reemplaza (misma transacción).
  UPDATE public.body_metric_consents
     SET revoked_at = now(), revoked_by = v_caller
   WHERE subject_id = p_subject_id AND school_id = p_school_id AND revoked_at IS NULL;

  INSERT INTO public.body_metric_consents (subject_type, subject_id, school_id, grantor_id, scope, policy_version)
  VALUES (p_subject_type, p_subject_id, p_school_id, v_caller, p_scope, p_policy_version)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.otorgar_consentimiento_cuerpo(text, uuid, uuid, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.otorgar_consentimiento_cuerpo(text, uuid, uuid, text[], text) TO authenticated;

CREATE OR REPLACE FUNCTION public.revocar_consentimiento_cuerpo(p_subject_id uuid, p_school_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_caller uuid := (SELECT auth.uid());
  v_n      int;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Sesión requerida' USING ERRCODE = '42501'; END IF;
  IF p_subject_id <> v_caller
     AND NOT EXISTS (SELECT 1 FROM public.children c WHERE c.id = p_subject_id AND c.parent_id = v_caller) THEN
    RAISE EXCEPTION 'No puedes revocar este consentimiento' USING ERRCODE = '42501';
  END IF;
  -- Revocar no borra lo medido: solo corta el acceso de la escuela.
  UPDATE public.body_metric_consents
     SET revoked_at = now(), revoked_by = v_caller
   WHERE subject_id = p_subject_id AND school_id = p_school_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END;
$$;
REVOKE ALL ON FUNCTION public.revocar_consentimiento_cuerpo(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revocar_consentimiento_cuerpo(uuid, uuid) TO authenticated;

-- 3. Policies de body_metrics: se reemplazan las 7 (son permisivas y se suman con OR) ----------
DROP POLICY IF EXISTS body_metrics_delete_own      ON public.body_metrics;
DROP POLICY IF EXISTS body_metrics_insert_own      ON public.body_metrics;
DROP POLICY IF EXISTS body_metrics_insert_trainer  ON public.body_metrics;
DROP POLICY IF EXISTS body_metrics_select_own      ON public.body_metrics;
DROP POLICY IF EXISTS body_metrics_select_parent   ON public.body_metrics;
DROP POLICY IF EXISTS body_metrics_select_trainer  ON public.body_metrics;
DROP POLICY IF EXISTS body_metrics_update_own      ON public.body_metrics;

CREATE POLICY body_metrics_select_own ON public.body_metrics
  FOR SELECT TO authenticated
  USING (client_id = (SELECT auth.uid()));

CREATE POLICY body_metrics_select_parent ON public.body_metrics
  FOR SELECT TO authenticated
  USING (client_id IN (SELECT c.id FROM public.children c WHERE c.parent_id = (SELECT auth.uid())));

-- Entrenador personal (dueño de su escuela personal_trainer): como hoy, pero con consentimiento vigente.
CREATE POLICY body_metrics_select_trainer ON public.body_metrics
  FOR SELECT TO authenticated
  USING (
    school_id = (SELECT public.get_personal_trainer_school_id((SELECT auth.uid())))
    AND client_id IN (SELECT public.get_trainer_athlete_ids((SELECT public.get_personal_trainer_school_id((SELECT auth.uid())))))
    AND (SELECT public.body_consent_vigente(client_id, school_id, 'peso'))
  );

CREATE POLICY body_metrics_insert_own ON public.body_metrics
  FOR INSERT TO authenticated
  WITH CHECK (
    client_id = (SELECT auth.uid())
    AND recorded_by = (SELECT auth.uid())
    AND source IN ('self','scale_photo','health_connect','apple_health')
  );

CREATE POLICY body_metrics_insert_trainer ON public.body_metrics
  FOR INSERT TO authenticated
  WITH CHECK (
    source = 'trainer'
    AND recorded_by = (SELECT auth.uid())
    AND school_id = (SELECT public.get_personal_trainer_school_id((SELECT auth.uid())))
    AND client_id IN (SELECT public.get_trainer_athlete_ids((SELECT public.get_personal_trainer_school_id((SELECT auth.uid())))))
    AND (SELECT public.body_consent_vigente(client_id, school_id, 'peso'))
  );

-- Editar o borrar: solo la propia persona sobre lo suyo (el entrenador pasa por el BFF, que valida
-- consentimiento). WITH CHECK impide mover la fila a otra persona.
CREATE POLICY body_metrics_update_own ON public.body_metrics
  FOR UPDATE TO authenticated
  USING (client_id = (SELECT auth.uid()))
  WITH CHECK (client_id = (SELECT auth.uid()) AND recorded_by IS NOT NULL);

CREATE POLICY body_metrics_delete_own ON public.body_metrics
  FOR DELETE TO authenticated
  USING (client_id = (SELECT auth.uid()));

-- 4. Privilegios: anon no tiene flujo público sobre dato de salud ---------------------------
REVOKE ALL ON public.body_metrics FROM anon;

COMMIT;
