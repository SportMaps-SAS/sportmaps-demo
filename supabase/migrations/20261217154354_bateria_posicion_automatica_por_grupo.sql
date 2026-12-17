-- =============================================================================
-- 20261217154354_bateria_posicion_automatica_por_grupo.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-17   Versión anterior: 20261217135126
-- Objetivo: que a los grupos de los más chicos la posición «No aplica» les quede
--   SOLA, sin que el entrenador tenga que elegirla deportista por deportista.
--   Monster (2026-12-17): «U9, U11 y U13 todavía no tienen posición definida».
--
--   1) ficha_jugador_posiciones.auto_team_ids: grupos cuyos deportistas toman esa
--      posición en la batería cuando no tienen otra. NULL = nadie (como hoy).
--   2) _bateria_posicion_auto(escuela, deporte, grupo): la posición automática
--      del grupo, o NULL. Interna.
--   3) _bateria_resultado_para: al crear el resultado, si la persona no tiene
--      posición toma la automática de su grupo; y si un resultado en borrador
--      sigue sin posición, la completa al volver a tocarlo. La posición que el
--      deportista ya tenga (ficha o aspirante) MANDA: esto solo llena el vacío.
--      No se escribe en la ficha ni en enrollments.position: «No aplica» vive
--      solo en el resultado de la batería.
--   4) Monster: «No aplica» (sin_posicion, 20261217135126) automática en
--      «U9 Y U11 MIXTO» y «U13 MIXTO», y se completan los resultados en borrador
--      de esos grupos que estaban sin posición.
--
--   No cambia permisos: _bateria_resultado_para sigue siendo interna (sin EXECUTE
--   para nadie) y el alcance lo valida quien la llama (_bateria_alcance).
--   Re-ejecutable.
-- =============================================================================

BEGIN;

ALTER TABLE public.ficha_jugador_posiciones
  ADD COLUMN IF NOT EXISTS auto_team_ids uuid[];
COMMENT ON COLUMN public.ficha_jugador_posiciones.auto_team_ids IS
  'Grupos (teams.id) cuyos deportistas toman esta posición en la batería cuando no tienen otra (p. ej. «No aplica» en los más chicos). NULL = nadie. Solo en posiciones del club (school_id).';

CREATE OR REPLACE FUNCTION public._bateria_posicion_auto(p_school uuid, p_sport text, p_team uuid)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p.position_key
    FROM public.ficha_jugador_posiciones p
   WHERE p_team IS NOT NULL
     AND p.school_id = p_school AND p.sport_key = p_sport AND p.activo
     AND p_team = ANY (p.auto_team_ids)
   ORDER BY p.orden, p.position_key
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._bateria_posicion_auto(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- Igual a la de 20261203154948 más la posición automática del grupo.
CREATE OR REPLACE FUNCTION public._bateria_resultado_para(
  p_jornada public.bateria_jornadas, p_st text, p_sid uuid, p_team uuid)
RETURNS public.bateria_resultados
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r       public.bateria_resultados;
  v_hoy   date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_nac   date := public._bateria_nacimiento(p_st, p_sid);
  v_sport text := (SELECT d.sport_key FROM public.bateria_definiciones d WHERE d.id = p_jornada.bateria_id);
  v_auto  text;
BEGIN
  INSERT INTO public.bateria_resultados
    (jornada_id, school_id, subject_type, subject_id, team_id, posicion_key, sexo,
     fecha_nacimiento, edad, categoria, fecha_prueba, evaluado_por)
  VALUES
    (p_jornada.id, p_jornada.school_id, p_st, p_sid, p_team,
     COALESCE(public._bateria_posicion(p_jornada.school_id, p_st, p_sid),
              public._bateria_posicion_auto(p_jornada.school_id, v_sport, p_team)),
     public._bateria_sexo(p_st, p_sid),
     v_nac,
     CASE WHEN v_nac IS NOT NULL THEN date_part('year', age(v_hoy, v_nac))::smallint END,
     public.bateria_categoria(p_jornada.school_id, v_sport, p_jornada.temporada, date_part('year', v_nac)::int),
     v_hoy, auth.uid())
  ON CONFLICT (jornada_id, subject_type, subject_id) WHERE estado <> 'anulado' DO NOTHING;

  SELECT * INTO r FROM public.bateria_resultados
   WHERE jornada_id = p_jornada.id AND subject_type = p_st AND subject_id = p_sid AND estado <> 'anulado'
   FOR UPDATE;
  IF r.team_id IS NULL AND p_team IS NOT NULL THEN
    UPDATE public.bateria_resultados SET team_id = p_team WHERE id = r.id RETURNING * INTO r;
  END IF;
  -- Resultado en borrador que quedó sin posición: toma la automática de su grupo.
  IF r.posicion_key IS NULL AND r.estado = 'borrador' THEN
    v_auto := public._bateria_posicion_auto(p_jornada.school_id, v_sport, r.team_id);
    IF v_auto IS NOT NULL THEN
      UPDATE public.bateria_resultados SET posicion_key = v_auto WHERE id = r.id RETURNING * INTO r;
    END IF;
  END IF;
  RETURN r;
END;
$$;
REVOKE ALL ON FUNCTION public._bateria_resultado_para(public.bateria_jornadas, text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Monster: «No aplica» automática en U9/U11 y U13.
DO $$
DECLARE
  v_school CONSTANT uuid := 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
  v_teams  uuid[];
  v_n      integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.ficha_jugador_posiciones
                  WHERE school_id = v_school AND sport_key = 'voleibol' AND position_key = 'sin_posicion') THEN
    RAISE NOTICE 'Monster no tiene la posición sin_posicion en esta base: se omite';
    RETURN;
  END IF;

  SELECT array_agg(t.id ORDER BY t.id) INTO v_teams
    FROM public.teams t
   WHERE t.school_id = v_school
     AND t.id = ANY (ARRAY['b45bd5cb-1ac5-457c-bb4e-129477f99108',    -- U9 Y U11 MIXTO
                           'a3dd05d2-228c-4c70-a9d4-95a37c919f2d']::uuid[]);  -- U13 MIXTO
  IF v_teams IS NULL THEN
    RAISE NOTICE 'Los grupos U9/U11 y U13 de Monster no existen en esta base: se omite';
    RETURN;
  END IF;

  UPDATE public.ficha_jugador_posiciones
     SET auto_team_ids = v_teams, updated_at = now()
   WHERE school_id = v_school AND sport_key = 'voleibol' AND position_key = 'sin_posicion'
     AND auto_team_ids IS DISTINCT FROM v_teams;

  UPDATE public.bateria_resultados r
     SET posicion_key = 'sin_posicion'
   WHERE r.school_id = v_school AND r.estado = 'borrador' AND r.posicion_key IS NULL
     AND r.team_id = ANY (v_teams);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'No aplica automática: % resultado(s) en borrador completados', v_n;
END $$;

COMMIT;
