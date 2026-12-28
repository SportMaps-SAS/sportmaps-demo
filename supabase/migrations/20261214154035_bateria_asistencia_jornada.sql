-- =============================================================================
-- Batería de pruebas · asistencia a la jornada + informe para el admin
-- (Monster, 2026-12-14: los entrenadores toman asistencia en las jornadas de
-- convocatoria —de los del club y de los aspirantes que no lo son— y el admin
-- ve, solo en lectura, qué hizo cada entrenador).
--
--  · bateria_asistencias: quién asistió a una jornada. Una fila por persona y
--    jornada. Solo se escribe por RPC; el personal de la escuela la lee.
--  · bateria_marcar_asistencia(jornada, filas): cualquier personal de la escuela
--    marca (también a quien no es de su grupo: en una convocatoria llegan de todos).
--  · bateria_informe_jornada(jornada): solo admin o metodólogo (gate adentro).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.bateria_asistencias (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  jornada_id    uuid        NOT NULL REFERENCES public.bateria_jornadas(id) ON DELETE CASCADE,
  subject_type  text        NOT NULL CHECK (subject_type = ANY (ARRAY['child','profile','unregistered','aspirante'])),
  subject_id    uuid        NOT NULL,
  asistio       boolean     NOT NULL DEFAULT true,
  marcado_por   uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  marcado_en    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bateria_asistencias_uq UNIQUE (jornada_id, subject_type, subject_id)
);
CREATE INDEX IF NOT EXISTS idx_bateria_asistencias_school ON public.bateria_asistencias (school_id, jornada_id);
COMMENT ON TABLE public.bateria_asistencias IS
  'Quién asistió a una jornada de la batería (convocatoria incluida). Solo la escribe bateria_marcar_asistencia. La familia nunca la lee.';

ALTER TABLE public.bateria_asistencias ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bateria_asistencias_select ON public.bateria_asistencias;
CREATE POLICY bateria_asistencias_select ON public.bateria_asistencias
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

REVOKE ALL ON public.bateria_asistencias FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bateria_asistencias TO authenticated;
GRANT ALL ON public.bateria_asistencias TO service_role;

-- -----------------------------------------------------------------------------
-- Marcar asistencia (por lote). p_filas: [{subject_type, subject_id, asistio}]
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bateria_marcar_asistencia(p_jornada_id uuid, p_filas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  j       public.bateria_jornadas;
  f       jsonb;
  v_st    text;
  v_sid   uuid;
  v_asis  boolean;
  v_n     integer := 0;
BEGIN
  SELECT * INTO j FROM public.bateria_jornadas WHERE id = p_jornada_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'jornada_no_existe' USING ERRCODE = '22023';
  END IF;
  -- Habilitada + personal de la escuela (admin, metodólogo o entrenador). Sin persona: no mira el grupo.
  PERFORM public._bateria_alcance(j.school_id, NULL, NULL, NULL, 'captura');
  IF j.estado <> 'abierta' THEN
    RAISE EXCEPTION 'jornada_cerrada' USING ERRCODE = '22023';
  END IF;
  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' THEN
    RAISE EXCEPTION 'filas_invalidas' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_filas) > 500 THEN
    RAISE EXCEPTION 'demasiadas_filas (max 500)' USING ERRCODE = '22023';
  END IF;

  FOR f IN SELECT * FROM jsonb_array_elements(p_filas) LOOP
    v_st   := f->>'subject_type';
    v_sid  := nullif(f->>'subject_id', '')::uuid;
    v_asis := COALESCE((f->>'asistio')::boolean, true);
    IF v_st IS NULL OR v_st <> ALL (ARRAY['child','profile','unregistered','aspirante']) OR v_sid IS NULL THEN
      RAISE EXCEPTION 'fila_invalida' USING ERRCODE = '22023';
    END IF;
    -- La persona tiene que ser de ESTA escuela (y el aspirante, de ESTA jornada).
    IF v_st = 'aspirante' THEN
      IF NOT EXISTS (SELECT 1 FROM public.bateria_aspirantes a
                      WHERE a.id = v_sid AND a.school_id = j.school_id AND a.jornada_id = j.id) THEN
        RAISE EXCEPTION 'aspirante_de_otra_jornada' USING ERRCODE = '42501';
      END IF;
    ELSIF NOT public._ficha_jugador_sujeto_en_escuela(j.school_id, v_st, v_sid) THEN
      RAISE EXCEPTION 'deportista_de_otra_escuela' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.bateria_asistencias (school_id, jornada_id, subject_type, subject_id, asistio, marcado_por)
    VALUES (j.school_id, j.id, v_st, v_sid, v_asis, auth.uid())
    ON CONFLICT (jornada_id, subject_type, subject_id)
    DO UPDATE SET asistio = EXCLUDED.asistio, marcado_por = EXCLUDED.marcado_por,
                  marcado_en = now(), updated_at = now();
    v_n := v_n + 1;
  END LOOP;
  RETURN jsonb_build_object('marcadas', v_n);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_marcar_asistencia(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_marcar_asistencia(uuid, jsonb) TO authenticated;

-- -----------------------------------------------------------------------------
-- Informe de la jornada (solo lectura; admin o metodólogo)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bateria_informe_jornada(p_jornada_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  j          public.bateria_jornadas;
  v_totales  jsonb;
  v_coaches  jsonb;
  v_personas jsonb;
BEGIN
  SELECT * INTO j FROM public.bateria_jornadas WHERE id = p_jornada_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'jornada_no_existe' USING ERRCODE = '22023';
  END IF;
  PERFORM public._bateria_alcance(j.school_id, NULL, NULL, NULL, 'gestion');

  SELECT jsonb_build_object(
    'aspirantes',      (SELECT count(*) FROM public.bateria_aspirantes a WHERE a.jornada_id = j.id),
    'asistieron',      (SELECT count(*) FROM public.bateria_asistencias s WHERE s.jornada_id = j.id AND s.asistio),
    'no_asistieron',   (SELECT count(*) FROM public.bateria_asistencias s WHERE s.jornada_id = j.id AND NOT s.asistio),
    'evaluados',       (SELECT count(*) FROM public.bateria_resultados r WHERE r.jornada_id = j.id AND r.estado <> 'anulado'),
    'cerrados',        (SELECT count(*) FROM public.bateria_resultados r WHERE r.jornada_id = j.id AND r.estado = 'cerrado'),
    'decididos',       (SELECT count(*) FROM public.bateria_aspirantes a WHERE a.jornada_id = j.id AND a.decision <> 'pendiente')
  ) INTO v_totales;

  -- Qué hizo cada entrenador (solo quien hizo algo; quien no, no aparece: el admin lo compara con su lista).
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'nombre'), '[]'::jsonb) INTO v_coaches FROM (
    SELECT jsonb_build_object(
      'profile_id', p.id,
      'nombre', p.full_name,
      'asistencias_marcadas', COALESCE(a.n, 0),
      'asistieron',           COALESCE(a.n_si, 0),
      'mediciones',           COALESCE(m.n, 0),
      'cerrados',             COALESCE(c.n, 0),
      'ultima_actividad',     GREATEST(a.ult, m.ult, c.ult)
    ) AS x
    FROM public.profiles p
    LEFT JOIN (SELECT marcado_por AS id, count(*) AS n, count(*) FILTER (WHERE asistio) AS n_si, max(marcado_en) AS ult
                 FROM public.bateria_asistencias WHERE jornada_id = j.id GROUP BY marcado_por) a ON a.id = p.id
    LEFT JOIN (SELECT me.anotado_por AS id, count(*) AS n, max(me.anotado_en) AS ult
                 FROM public.bateria_mediciones me JOIN public.bateria_resultados r ON r.id = me.resultado_id
                WHERE r.jornada_id = j.id GROUP BY me.anotado_por) m ON m.id = p.id
    LEFT JOIN (SELECT cerrado_por AS id, count(*) AS n, max(cerrado_en) AS ult
                 FROM public.bateria_resultados WHERE jornada_id = j.id AND estado = 'cerrado' GROUP BY cerrado_por) c ON c.id = p.id
    WHERE a.id IS NOT NULL OR m.id IS NOT NULL OR c.id IS NOT NULL
  ) q;

  -- Cada persona: si asistió, quién lo marcó, si ya tiene resultado.
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'nombre'), '[]'::jsonb) INTO v_personas FROM (
    SELECT jsonb_build_object(
      'subject_type', s.subject_type,
      'subject_id', s.subject_id,
      'nombre', CASE s.subject_type
                  WHEN 'aspirante'    THEN (SELECT a.nombre FROM public.bateria_aspirantes a WHERE a.id = s.subject_id)
                  WHEN 'child'        THEN (SELECT c.full_name FROM public.children c WHERE c.id = s.subject_id)
                  WHEN 'unregistered' THEN (SELECT u.full_name FROM public.unregistered_athletes u WHERE u.id = s.subject_id)
                  WHEN 'profile'      THEN (SELECT p.full_name FROM public.profiles p WHERE p.id = s.subject_id)
                END,
      'asistio', s.asistio,
      'marcado_por', (SELECT p.full_name FROM public.profiles p WHERE p.id = s.marcado_por),
      'marcado_en', s.marcado_en,
      'evaluado', EXISTS (SELECT 1 FROM public.bateria_resultados r
                           WHERE r.jornada_id = j.id AND r.subject_type = s.subject_type
                             AND r.subject_id = s.subject_id AND r.estado <> 'anulado')
    ) AS x
    FROM public.bateria_asistencias s WHERE s.jornada_id = j.id
  ) q;

  RETURN jsonb_build_object(
    'jornada', jsonb_build_object('id', j.id, 'nombre', j.nombre, 'tipo', j.tipo, 'estado', j.estado,
                                  'fecha_inicio', j.fecha_inicio, 'fecha_fin', j.fecha_fin),
    'totales', v_totales,
    'entrenadores', v_coaches,
    'personas', v_personas
  );
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_informe_jornada(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_informe_jornada(uuid) TO authenticated;
