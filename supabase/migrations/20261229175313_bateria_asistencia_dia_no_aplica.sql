-- =============================================================================
-- Batería de pruebas · asistencia por día: estado «no aplicaba»
-- (Monster, 2026-12-29: el 11 de diciembre llovió y la jornada se canceló para
-- todos menos U9-11. Las sesiones son una sola lista por jornada, así que a los
-- demás les salía «11 dic · No», una falta que no es.)
--
--  · bateria_asistencias_dia.no_aplica: esa sesión no era para esa persona. No
--    cuenta ni como asistencia ni como falta: el informe la deja fuera del «X de Y».
--    Va por PERSONA y día, no por categoría: los grupos de los entrenadores no
--    coinciden con las categorías registradas.
--  · bateria_guardar_asistencia_dias: cada fila puede traer no_aplica (misma firma).
-- =============================================================================

ALTER TABLE public.bateria_asistencias_dia
  ADD COLUMN IF NOT EXISTS no_aplica boolean NOT NULL DEFAULT false;

ALTER TABLE public.bateria_asistencias_dia
  DROP CONSTRAINT IF EXISTS bateria_asistencias_dia_no_aplica_chk;
ALTER TABLE public.bateria_asistencias_dia
  ADD CONSTRAINT bateria_asistencias_dia_no_aplica_chk CHECK (NOT (asistio AND no_aplica));

COMMENT ON COLUMN public.bateria_asistencias_dia.no_aplica IS
  'true = esa sesión no era para esta persona (jornada cancelada para su grupo). No cuenta como asistencia ni como falta.';

-- p_filas: [{subject_type, subject_id, fecha, asistio, no_aplica}]
CREATE OR REPLACE FUNCTION public.bateria_guardar_asistencia_dias(
  p_jornada_id uuid,
  p_fechas     date[],
  p_filas      jsonb,
  p_reemplazar boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  j        public.bateria_jornadas;
  f        jsonb;
  v_st     text;
  v_sid    uuid;
  v_fecha  date;
  v_asis   boolean;
  v_na     boolean;
  v_n      integer := 0;
  v_ses    integer := 0;
BEGIN
  SELECT * INTO j FROM public.bateria_jornadas WHERE id = p_jornada_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'jornada_no_existe' USING ERRCODE = '22023';
  END IF;
  -- Habilitada + personal de ESTA escuela (admin, metodólogo o entrenador).
  PERFORM public._bateria_alcance(j.school_id, NULL, NULL, NULL, 'captura');

  IF p_fechas IS NULL OR cardinality(p_fechas) = 0 THEN
    RAISE EXCEPTION 'sin_sesiones' USING ERRCODE = '22023';
  END IF;
  IF cardinality(p_fechas) > 60 THEN
    RAISE EXCEPTION 'demasiadas_sesiones (max 60)' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_fechas) d WHERE d IS NULL
                OR d < j.fecha_inicio - 120 OR d > COALESCE(j.fecha_fin, j.fecha_inicio) + 120) THEN
    RAISE EXCEPTION 'fecha_fuera_de_la_jornada' USING ERRCODE = '22023';
  END IF;
  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' THEN
    RAISE EXCEPTION 'filas_invalidas' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_filas) > 6000 THEN
    RAISE EXCEPTION 'demasiadas_filas (max 6000)' USING ERRCODE = '22023';
  END IF;

  IF COALESCE(p_reemplazar, false) THEN
    -- Borrar lo cargado es de quien administra las pruebas, no de cualquier entrenador.
    IF NOT (j.school_id = ANY (public.user_admin_school_ids())
            OR j.school_id = ANY (public.user_metodologo_school_ids())) THEN
      RAISE EXCEPTION 'solo_metodologo_o_admin' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.bateria_sesiones s WHERE s.jornada_id = j.id FOR UPDATE;
    DELETE FROM public.bateria_sesiones s WHERE s.jornada_id = j.id;  -- las marcas caen por la FK
  END IF;

  INSERT INTO public.bateria_sesiones (school_id, jornada_id, fecha, creada_por)
  SELECT j.school_id, j.id, d, auth.uid() FROM (SELECT DISTINCT unnest(p_fechas) AS d) x
  ON CONFLICT (jornada_id, fecha) DO NOTHING;
  SELECT count(*) INTO v_ses FROM public.bateria_sesiones s WHERE s.jornada_id = j.id;

  FOR f IN SELECT * FROM jsonb_array_elements(p_filas) LOOP
    v_st    := f->>'subject_type';
    v_sid   := nullif(f->>'subject_id', '')::uuid;
    v_fecha := nullif(f->>'fecha', '')::date;
    v_na    := COALESCE((f->>'no_aplica')::boolean, false);
    v_asis  := CASE WHEN v_na THEN false ELSE COALESCE((f->>'asistio')::boolean, true) END;
    IF v_st IS NULL OR v_st <> ALL (ARRAY['child','profile','unregistered','aspirante'])
       OR v_sid IS NULL OR v_fecha IS NULL THEN
      RAISE EXCEPTION 'fila_invalida' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.bateria_sesiones s WHERE s.jornada_id = j.id AND s.fecha = v_fecha) THEN
      RAISE EXCEPTION 'fecha_sin_sesion' USING ERRCODE = '22023';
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

    INSERT INTO public.bateria_asistencias_dia (school_id, jornada_id, fecha, subject_type, subject_id, asistio, no_aplica, marcado_por)
    VALUES (j.school_id, j.id, v_fecha, v_st, v_sid, v_asis, v_na, auth.uid())
    ON CONFLICT (jornada_id, fecha, subject_type, subject_id)
    DO UPDATE SET asistio = EXCLUDED.asistio, no_aplica = EXCLUDED.no_aplica, marcado_por = EXCLUDED.marcado_por, marcado_en = now();
    v_n := v_n + 1;
  END LOOP;

  RETURN jsonb_build_object('sesiones', v_ses, 'marcadas', v_n);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_guardar_asistencia_dias(uuid, date[], jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bateria_guardar_asistencia_dias(uuid, date[], jsonb, boolean) TO authenticated;
