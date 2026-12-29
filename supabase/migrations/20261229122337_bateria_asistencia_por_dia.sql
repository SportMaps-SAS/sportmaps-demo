-- =============================================================================
-- Batería de pruebas · asistencia DÍA POR DÍA a las jornadas
-- (Monster, 2026-12-29: una convocatoria dura varias sesiones —4, 5, 6, 11, 12 y
-- 13 de diciembre— y la escuela quiere en el informe de cada deportista a
-- cuáles fue. `bateria_asistencias` guarda UNA marca por persona y jornada; eso
-- se queda como está. Aquí va el detalle por fecha.)
--
--  · bateria_sesiones: las sesiones PROYECTADAS de una jornada (una por fecha).
--    Una sesión sin marcas cuenta como «no asistió»: por eso se guardan aparte.
--  · bateria_asistencias_dia: quién fue a cada sesión.
--  · bateria_guardar_asistencia_dias(jornada, fechas, filas, reemplazar): la
--    ÚNICA escritura. Todo en una transacción (sesiones + marcas).
--
-- La familia NO lee estas tablas: el dato le llega solo dentro del PDF del
-- resultado cerrado, que arma el BFF con service_role.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.bateria_sesiones (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  jornada_id  uuid        NOT NULL REFERENCES public.bateria_jornadas(id) ON DELETE CASCADE,
  fecha       date        NOT NULL,
  creada_por  uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bateria_sesiones_uq UNIQUE (jornada_id, fecha)
);
CREATE INDEX IF NOT EXISTS idx_bateria_sesiones_school ON public.bateria_sesiones (school_id);
COMMENT ON TABLE public.bateria_sesiones IS
  'Sesiones proyectadas de una jornada de la batería (una por fecha). Solo la escribe bateria_guardar_asistencia_dias.';

CREATE TABLE IF NOT EXISTS public.bateria_asistencias_dia (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  jornada_id    uuid        NOT NULL REFERENCES public.bateria_jornadas(id) ON DELETE CASCADE,
  fecha         date        NOT NULL,
  subject_type  text        NOT NULL CHECK (subject_type = ANY (ARRAY['child','profile','unregistered','aspirante'])),
  subject_id    uuid        NOT NULL,
  asistio       boolean     NOT NULL DEFAULT true,
  marcado_por   uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  marcado_en    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bateria_asistencias_dia_uq UNIQUE (jornada_id, fecha, subject_type, subject_id),
  CONSTRAINT bateria_asistencias_dia_sesion_fk FOREIGN KEY (jornada_id, fecha)
    REFERENCES public.bateria_sesiones (jornada_id, fecha) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_bateria_asistencias_dia_school ON public.bateria_asistencias_dia (school_id);
CREATE INDEX IF NOT EXISTS idx_bateria_asistencias_dia_sujeto ON public.bateria_asistencias_dia (jornada_id, subject_type, subject_id);
COMMENT ON TABLE public.bateria_asistencias_dia IS
  'Quién asistió a cada sesión de una jornada de la batería. Solo la escribe bateria_guardar_asistencia_dias. La familia nunca la lee.';

ALTER TABLE public.bateria_sesiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bateria_asistencias_dia ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bateria_sesiones_select ON public.bateria_sesiones;
CREATE POLICY bateria_sesiones_select ON public.bateria_sesiones
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

DROP POLICY IF EXISTS bateria_asistencias_dia_select ON public.bateria_asistencias_dia;
CREATE POLICY bateria_asistencias_dia_select ON public.bateria_asistencias_dia
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

REVOKE ALL ON public.bateria_sesiones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bateria_sesiones TO authenticated;
GRANT ALL ON public.bateria_sesiones TO service_role;

REVOKE ALL ON public.bateria_asistencias_dia FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bateria_asistencias_dia TO authenticated;
GRANT ALL ON public.bateria_asistencias_dia TO service_role;

-- -----------------------------------------------------------------------------
-- Guardar sesiones + asistencia por día (lote, una transacción).
--   p_fechas:     las sesiones proyectadas (fechas). Se agregan a las que haya.
--   p_filas:      [{subject_type, subject_id, fecha, asistio}]
--   p_reemplazar: true = borra antes TODAS las sesiones y marcas de la jornada
--                 (cargar de nuevo una planilla corregida). Solo admin o metodólogo.
-- A diferencia de bateria_marcar_asistencia NO exige la jornada abierta: la
-- planilla de asistencia suele llegar después de cerrar, y esto no toca resultados.
-- -----------------------------------------------------------------------------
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
    v_asis  := COALESCE((f->>'asistio')::boolean, true);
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

    INSERT INTO public.bateria_asistencias_dia (school_id, jornada_id, fecha, subject_type, subject_id, asistio, marcado_por)
    VALUES (j.school_id, j.id, v_fecha, v_st, v_sid, v_asis, auth.uid())
    ON CONFLICT (jornada_id, fecha, subject_type, subject_id)
    DO UPDATE SET asistio = EXCLUDED.asistio, marcado_por = EXCLUDED.marcado_por, marcado_en = now();
    v_n := v_n + 1;
  END LOOP;

  RETURN jsonb_build_object('sesiones', v_ses, 'marcadas', v_n);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_guardar_asistencia_dias(uuid, date[], jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bateria_guardar_asistencia_dias(uuid, date[], jsonb, boolean) TO authenticated;
