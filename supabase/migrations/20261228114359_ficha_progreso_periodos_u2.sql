-- =============================================================================
-- 20261228114359_ficha_progreso_periodos_u2.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-28   Versión anterior: 20261218120552
-- Objetivo: U2 del plan unificado (docs/specs/ficha-y-progreso-unificado.md §5, §8).
--   La evaluación del deportista pasa a colgar de un PERIODO definido por el club
--   (mes, bimestre, trimestre, semestre, año, etapa de contenido, mesociclo o libre).
--   Se EXTIENDE el motor de PAR-1 (ficha_jugador_*): no se crean tablas de etapas
--   paralelas (MOD-37 F2–F5 queda cancelada).
--
--   1) ficha_jugador_atributos: tipo (técnico/táctico/físico/actitudinal/otro),
--      fijo_en_todas (actitud y disciplina en todas las etapas) y guia_por_nivel
--      (qué significa cada banda). Posición especial 'comun' = atributos del deporte
--      compartidos por todas sus posiciones (ej. «Conducción», «Disciplina»).
--   2) ficha_jugador_periodos (NUEVA): calendario por equipo. califica=false para los
--      periodos solo informativos (mes/bimestre). attr_keys = contenido de una etapa.
--   3) ficha_jugador_periodo_extra (NUEVA): observaciones del club por deportista y
--      periodo. photo_path queda reservado para U5 (foto + autorización de imagen).
--   4) ficha_jugador_evaluaciones: periodo_id + tipos de periodo ampliados + índice
--      único que admite etapas solapadas del mismo inicio.
--   5) ficha_jugador_evaluacion_puntajes.tipo copiado al guardar (promedio por tipo).
--   6) RPCs: guardar_periodo, borrar_periodo, generar_calendario, copiar_calendario,
--      asegurar_periodo_mesociclo, guardar_periodo_extra. Se REEMPLAZAN
--      guardar_evaluacion (acepta periodo_id) y ajustar_plantilla (tipo, guía, comun).
--
-- NO hace: no copia puntajes a performance_entries al firmar (decisión diferida por
--   la NOTA 4 de 20261126162436: la policy de lectura de esa tabla deja a la familia
--   leer todo lo de su hijo); no toca firmar, anular, media ni ninguna policy
--   existente; no siembra atributos de voleibol ni baloncesto (esperan a un
--   entrenador); no crea cron ni vistas.
-- PRECONDICIÓN: 20261126162436 aplicada (verificado 2026-12-24).
-- RADIO: ficha_jugador_evaluaciones está VACÍA (0 filas al 2026-12-24) y ninguna
--   escuela tiene ficha_tecnica_enabled: el cambio de índice y de CHECK no afecta a
--   nadie. ADD COLUMN con default constante o NULL = solo metadatos. Los CHECK de
--   tablas existentes van NOT VALID + VALIDATE.
-- ROLLBACK: DROP de las 6 funciones nuevas y de _ficha_jugador_plantilla_periodo;
--   restaurar guardar_evaluacion y ajustar_plantilla desde 20261126162436; DROP
--   COLUMN periodo_id / tipo / fijo_en_todas / guia_por_nivel; DROP TABLE
--   ficha_jugador_periodo_extra y ficha_jugador_periodos; restaurar el CHECK de
--   periodo_tipo y el índice ficha_jugador_evaluaciones_periodo_uq originales
--   (solo si no hay evaluaciones con los tipos nuevos).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

-- =============================================================================
-- 1. Atributos: tipo, fijo en todas, guía por nivel
-- =============================================================================
ALTER TABLE public.ficha_jugador_atributos
  ADD COLUMN IF NOT EXISTS tipo           text    NOT NULL DEFAULT 'otro',
  ADD COLUMN IF NOT EXISTS fijo_en_todas  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS guia_por_nivel jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ficha_jugador_atributos'::regclass
                  AND conname = 'ficha_jugador_atributos_tipo_check') THEN
    ALTER TABLE public.ficha_jugador_atributos ADD CONSTRAINT ficha_jugador_atributos_tipo_check
      CHECK (tipo = ANY (ARRAY['tecnico','tactico','fisico','actitudinal','otro'])) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ficha_jugador_atributos'::regclass
                  AND conname = 'ficha_jugador_atributos_fijo_comun_check') THEN
    ALTER TABLE public.ficha_jugador_atributos ADD CONSTRAINT ficha_jugador_atributos_fijo_comun_check
      CHECK (NOT fijo_en_todas OR position_key = 'comun') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ficha_jugador_atributos'::regclass
                  AND conname = 'ficha_jugador_atributos_guia_check') THEN
    ALTER TABLE public.ficha_jugador_atributos ADD CONSTRAINT ficha_jugador_atributos_guia_check
      CHECK (guia_por_nivel IS NULL OR (
               jsonb_typeof(guia_por_nivel) = 'object'
           AND (guia_por_nivel - 'inicial' - 'en_proceso' - 'logrado' - 'destacado') = '{}'::jsonb
           AND char_length(guia_por_nivel::text) <= 1200)) NOT VALID;
  END IF;
END $$;

COMMENT ON COLUMN public.ficha_jugador_atributos.tipo IS
  'U2: clase del atributo (tecnico, tactico, fisico, actitudinal, otro). Sirve para promediar por tipo en la ficha.';
COMMENT ON COLUMN public.ficha_jugador_atributos.fijo_en_todas IS
  'U2: solo con position_key = ''comun''. true = se califica en TODOS los periodos (actitud, disciplina). false + comun = solo si el periodo lo lista en attr_keys.';
COMMENT ON COLUMN public.ficha_jugador_atributos.guia_por_nivel IS
  'U2: significado de cada banda {inicial, en_proceso, logrado, destacado} (0–24, 25–49, 50–74, 75–100). Texto ≤ 140 por banda (lo valida la RPC).';

-- Backfill SOLO de las plantillas SportMaps (school_id NULL): clasificación inicial,
-- editable por el club al ajustar la plantilla. Genérico y natación: por clave exacta.
-- Fútbol: por patrón de la clave; lo que no cae en un patrón queda «tecnico».
UPDATE public.ficha_jugador_atributos a
   SET tipo = CASE
     WHEN a.sport_key = 'generico' AND a.attr_key = 'tecnica'             THEN 'tecnico'
     WHEN a.sport_key = 'generico' AND a.attr_key = 'tactica'             THEN 'tactico'
     WHEN a.sport_key = 'generico' AND a.attr_key IN ('condicion_fisica','coordinacion') THEN 'fisico'
     WHEN a.sport_key = 'generico' AND a.attr_key IN ('actitud_disciplina','trabajo_equipo') THEN 'actitudinal'
     WHEN a.sport_key = 'natacion' AND a.attr_key IN ('tecnica_nado','salida','virajes') THEN 'tecnico'
     WHEN a.sport_key = 'natacion' AND a.attr_key = 'ritmo_carrera'       THEN 'tactico'
     WHEN a.sport_key = 'natacion' AND a.attr_key IN ('resistencia_aerobica','potencia') THEN 'fisico'
     WHEN a.sport_key = 'futbol'   AND a.attr_key ~ '(resistencia|velocidad|potencia|fisic)' THEN 'fisico'
     WHEN a.sport_key = 'futbol'   AND a.attr_key ~ '(lectura|vision|ubicacion|anticipacion|marca|recuperacion|desmarque)' THEN 'tactico'
     WHEN a.sport_key = 'futbol'   THEN 'tecnico'
     ELSE a.tipo END
 WHERE a.school_id IS NULL AND a.tipo = 'otro';

-- =============================================================================
-- 2. Periodos (calendario por equipo)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.ficha_jugador_periodos (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  team_id        uuid        NOT NULL REFERENCES public.teams(id)   ON DELETE CASCADE,
  tipo           text        NOT NULL CHECK (tipo = ANY (ARRAY[
                   'mes','bimestre','trimestre','semestre','anual','etapa','mesociclo','libre'])),
  nombre         text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 60),
  inicio         date        NOT NULL,
  fin            date        NOT NULL,
  ventana_abre   date        NOT NULL,
  ventana_cierra date        NOT NULL,
  califica       boolean     NOT NULL DEFAULT true,
  estado         text        NOT NULL DEFAULT 'abierto' CHECK (estado = ANY (ARRAY['abierto','cerrado'])),
  mesociclo_id   uuid        REFERENCES public.training_mesocycles(id) ON DELETE SET NULL,
  attr_keys      text[]      CHECK (attr_keys IS NULL OR cardinality(attr_keys) BETWEEN 1 AND 8),
  created_by     uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by     uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ficha_jugador_periodos_fechas_check  CHECK (fin >= inicio AND fin - inicio <= 366),
  CONSTRAINT ficha_jugador_periodos_ventana_check CHECK (ventana_cierra >= ventana_abre)
);
CREATE UNIQUE INDEX IF NOT EXISTS ficha_jugador_periodos_uq
  ON public.ficha_jugador_periodos (team_id, tipo, inicio, nombre);
CREATE UNIQUE INDEX IF NOT EXISTS ficha_jugador_periodos_mesociclo_uq
  ON public.ficha_jugador_periodos (mesociclo_id) WHERE mesociclo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ficha_jugador_periodos_team   ON public.ficha_jugador_periodos (team_id, inicio DESC);
CREATE INDEX IF NOT EXISTS idx_ficha_jugador_periodos_school ON public.ficha_jugador_periodos (school_id, inicio DESC);
COMMENT ON TABLE public.ficha_jugador_periodos IS
  'U2: calendario de periodos de un equipo. califica=true = el entrenador califica al cierre; false = periodo informativo (vista viva). attr_keys = contenido de una etapa (NULL = toda la plantilla). Se pueden solapar (técnico y táctico a la vez). Escritura solo por RPC.';

CREATE TABLE IF NOT EXISTS public.ficha_jugador_periodo_extra (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id          uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  periodo_id         uuid        NOT NULL REFERENCES public.ficha_jugador_periodos(id) ON DELETE CASCADE,
  subject_type       text        NOT NULL CHECK (subject_type = ANY (ARRAY['profile','child','unregistered'])),
  subject_id         uuid        NOT NULL,
  photo_path         text        CHECK (photo_path IS NULL OR char_length(photo_path) <= 300),
  observaciones_club text        CHECK (observaciones_club IS NULL OR char_length(observaciones_club) <= 600),
  updated_by         uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (periodo_id, subject_type, subject_id)
);
CREATE INDEX IF NOT EXISTS idx_ficha_jugador_periodo_extra_subject
  ON public.ficha_jugador_periodo_extra (subject_type, subject_id);
COMMENT ON TABLE public.ficha_jugador_periodo_extra IS
  'U2: lo que se guarda por deportista y periodo y NO es una nota: observaciones del club (solo escuela). photo_path se usa desde U5, con la autorización de imagen del club.';

-- =============================================================================
-- 3. Evaluaciones y puntajes: periodo_id, tipos ampliados, índice único
-- =============================================================================
ALTER TABLE public.ficha_jugador_evaluaciones
  ADD COLUMN IF NOT EXISTS periodo_id uuid REFERENCES public.ficha_jugador_periodos(id) ON DELETE RESTRICT;
ALTER TABLE public.ficha_jugador_evaluacion_puntajes
  ADD COLUMN IF NOT EXISTS tipo text;

DO $$
DECLARE v_c text;
BEGIN
  SELECT c.conname INTO v_c
    FROM pg_constraint c
   WHERE c.conrelid = 'public.ficha_jugador_evaluaciones'::regclass AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) LIKE '%periodo_tipo%' AND pg_get_constraintdef(c.oid) LIKE '%trimestre%'
     AND c.conname <> 'ficha_jugador_evaluaciones_periodo_tipo_u2_check';
  IF v_c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.ficha_jugador_evaluaciones DROP CONSTRAINT %I', v_c);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ficha_jugador_evaluaciones'::regclass
                  AND conname = 'ficha_jugador_evaluaciones_periodo_tipo_u2_check') THEN
    ALTER TABLE public.ficha_jugador_evaluaciones ADD CONSTRAINT ficha_jugador_evaluaciones_periodo_tipo_u2_check
      CHECK (periodo_tipo = ANY (ARRAY['mes','bimestre','trimestre','semestre','anual','etapa','mesociclo','libre'])) NOT VALID;
  END IF;
END $$;

-- Dos etapas distintas pueden empezar el mismo día: el periodo_id entra en la unicidad.
DROP INDEX IF EXISTS public.ficha_jugador_evaluaciones_periodo_uq;
CREATE UNIQUE INDEX IF NOT EXISTS ficha_jugador_evaluaciones_periodo_u2_uq
  ON public.ficha_jugador_evaluaciones
     (school_id, subject_type, subject_id, periodo_tipo, periodo_inicio,
      (COALESCE(periodo_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  WHERE status <> 'anulada';
CREATE INDEX IF NOT EXISTS idx_ficha_jugador_evaluaciones_periodo
  ON public.ficha_jugador_evaluaciones (periodo_id) WHERE periodo_id IS NOT NULL;

-- =============================================================================
-- 4. RLS y grants de las tablas nuevas (solo SELECT; escritura por RPC)
-- =============================================================================
ALTER TABLE public.ficha_jugador_periodos      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ficha_jugador_periodo_extra ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ficha_jugador_periodos_select ON public.ficha_jugador_periodos;
CREATE POLICY ficha_jugador_periodos_select ON public.ficha_jugador_periodos
  FOR SELECT TO authenticated
  USING (
       school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
    OR team_id   = ANY ((SELECT public.coach_team_ids())::uuid[])
  );

-- Observaciones del club: solo escuela (admin o entrenador del deportista). La familia no.
DROP POLICY IF EXISTS ficha_jugador_periodo_extra_select ON public.ficha_jugador_periodo_extra;
CREATE POLICY ficha_jugador_periodo_extra_select ON public.ficha_jugador_periodo_extra
  FOR SELECT TO authenticated
  USING (
       school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
    OR public.ficha_jugador_coach_ve(school_id, subject_type, subject_id)
  );

REVOKE ALL ON public.ficha_jugador_periodos      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ficha_jugador_periodo_extra FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ficha_jugador_periodos      TO authenticated;
GRANT SELECT ON public.ficha_jugador_periodo_extra TO authenticated;
GRANT ALL    ON public.ficha_jugador_periodos      TO service_role;
GRANT ALL    ON public.ficha_jugador_periodo_extra TO service_role;

-- =============================================================================
-- 5. Plantilla efectiva de un periodo
--    = atributos de la posición (club si ajustó, si no SportMaps)
--    + atributos 'comun' del deporte (club si ajustó, si no SportMaps)
--    filtrados por el periodo: fijo_en_todas entra siempre; si el periodo trae
--    attr_keys solo entran esos; sin attr_keys entran los de la posición.
--    Sin periodo (p_periodo NULL) = lo de siempre más los fijos.
-- =============================================================================
CREATE OR REPLACE FUNCTION public._ficha_jugador_plantilla_periodo(
  p_school uuid, p_sport text, p_pos text, p_periodo uuid)
RETURNS SETOF public.ficha_jugador_atributos
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_keys text[];
BEGIN
  IF p_periodo IS NOT NULL THEN
    SELECT p.attr_keys INTO v_keys FROM public.ficha_jugador_periodos p
     WHERE p.id = p_periodo AND p.school_id = p_school;
  END IF;

  RETURN QUERY
  SELECT x.*
    FROM (
      SELECT pl.* FROM public._ficha_jugador_plantilla(p_school, p_sport, p_pos) pl
      UNION ALL
      SELECT a.* FROM public.ficha_jugador_atributos a
       WHERE a.sport_key = p_sport AND a.position_key = 'comun' AND a.activo
         AND CASE WHEN EXISTS (SELECT 1 FROM public.ficha_jugador_atributos c
                                WHERE c.school_id = p_school AND c.sport_key = p_sport AND c.position_key = 'comun')
                  THEN a.school_id = p_school
                  ELSE a.school_id IS NULL END
    ) x
   WHERE x.fijo_en_todas
      OR (v_keys IS NULL AND x.position_key <> 'comun')
      OR x.attr_key = ANY (v_keys)
   ORDER BY x.orden, x.attr_key;
END;
$$;
REVOKE ALL ON FUNCTION public._ficha_jugador_plantilla_periodo(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 6. RPCs de periodos (admin; asegurar_periodo_mesociclo también el entrenador)
-- =============================================================================

-- 6.1 Crear o editar un periodo. p_payload: { id?, school_id, team_id, tipo, nombre,
--   inicio, fin, ventana_abre?, ventana_cierra?, califica?, estado?, attr_keys? }
-- Los periodos de mesociclo no se crean aquí (asegurar_periodo_mesociclo).
-- Con evaluaciones ya guardadas no se cambian tipo, fechas ni contenido.
CREATE OR REPLACE FUNCTION public.ficha_jugador_guardar_periodo(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_old     public.ficha_jugador_periodos%ROWTYPE;
  v_row     public.ficha_jugador_periodos%ROWTYPE;
  v_school  uuid;
  v_team    uuid;
  v_tipo    text;
  v_nombre  text;
  v_ini     date;
  v_fin     date;
  v_abre    date;
  v_cierra  date;
  v_keys    text[];
  v_malo    text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'payload_invalido' USING ERRCODE = '22023';
  END IF;
  v_id := nullif(p_payload->>'id', '')::uuid;

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.ficha_jugador_periodos WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'periodo_no_encontrado' USING ERRCODE = 'P0002';
    END IF;
    v_school := v_old.school_id;
    v_team   := v_old.team_id;
  ELSE
    v_school := nullif(p_payload->>'school_id', '')::uuid;
    v_team   := nullif(p_payload->>'team_id', '')::uuid;
  END IF;
  IF v_team IS NULL THEN
    RAISE EXCEPTION 'faltan_datos: team_id es obligatorio' USING ERRCODE = '22023';
  END IF;
  PERFORM public._ficha_jugador_alcance(v_school, v_team, NULL, NULL, true);

  v_tipo   := COALESCE(nullif(p_payload->>'tipo', ''),   v_old.tipo);
  v_nombre := btrim(COALESCE(nullif(p_payload->>'nombre', ''), v_old.nombre));
  v_ini    := COALESCE(nullif(p_payload->>'inicio', '')::date, v_old.inicio);
  v_fin    := COALESCE(nullif(p_payload->>'fin', '')::date,    v_old.fin);
  IF v_tipo IS NULL OR v_nombre IS NULL OR v_ini IS NULL OR v_fin IS NULL THEN
    RAISE EXCEPTION 'faltan_datos: tipo, nombre, inicio y fin son obligatorios' USING ERRCODE = '22023';
  END IF;
  IF v_tipo = 'mesociclo' THEN
    RAISE EXCEPTION 'periodo_mesociclo_se_crea_desde_el_mesociclo' USING ERRCODE = '22023';
  END IF;
  IF v_id IS NOT NULL AND v_old.tipo = 'mesociclo' THEN
    RAISE EXCEPTION 'periodo_mesociclo_no_editable' USING ERRCODE = '22023';
  END IF;
  v_abre   := COALESCE(nullif(p_payload->>'ventana_abre', '')::date,   v_old.ventana_abre,   v_fin - 7);
  v_cierra := COALESCE(nullif(p_payload->>'ventana_cierra', '')::date, v_old.ventana_cierra, v_fin + 14);

  IF p_payload ? 'attr_keys' THEN
    IF jsonb_typeof(p_payload->'attr_keys') = 'null' THEN
      v_keys := NULL;
    ELSIF jsonb_typeof(p_payload->'attr_keys') = 'array' THEN
      SELECT array_agg(k ORDER BY o) INTO v_keys
        FROM jsonb_array_elements_text(p_payload->'attr_keys') WITH ORDINALITY AS t(k, o);
      IF v_keys IS NULL THEN
        RAISE EXCEPTION 'attr_keys_vacio' USING ERRCODE = '22023';
      END IF;
      IF cardinality(v_keys) > 8 OR cardinality(v_keys) <> (SELECT count(DISTINCT k) FROM unnest(v_keys) k) THEN
        RAISE EXCEPTION 'attr_keys_invalido' USING ERRCODE = '22023';
      END IF;
      SELECT k INTO v_malo FROM unnest(v_keys) k
       WHERE NOT EXISTS (SELECT 1 FROM public.ficha_jugador_atributos a
                          WHERE a.attr_key = k AND (a.school_id IS NULL OR a.school_id = v_school))
       LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'atributo_desconocido: %', v_malo USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'attr_keys_invalido' USING ERRCODE = '22023';
    END IF;
  ELSE
    v_keys := v_old.attr_keys;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.ficha_jugador_periodos
      (school_id, team_id, tipo, nombre, inicio, fin, ventana_abre, ventana_cierra,
       califica, estado, attr_keys, created_by, updated_by)
    VALUES (v_school, v_team, v_tipo, v_nombre, v_ini, v_fin, v_abre, v_cierra,
            COALESCE((p_payload->>'califica')::boolean, true),
            COALESCE(nullif(p_payload->>'estado', ''), 'abierto'),
            v_keys, v_uid, v_uid)
    ON CONFLICT (team_id, tipo, inicio, nombre) DO NOTHING
    RETURNING * INTO v_row;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'periodo_duplicado' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.ficha_jugador_evaluaciones e WHERE e.periodo_id = v_id AND e.status <> 'anulada')
       AND (v_tipo <> v_old.tipo OR v_ini <> v_old.inicio OR v_fin <> v_old.fin
            OR v_keys IS DISTINCT FROM v_old.attr_keys) THEN
      RAISE EXCEPTION 'periodo_con_evaluaciones' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.ficha_jugador_periodos
       SET tipo = v_tipo, nombre = v_nombre, inicio = v_ini, fin = v_fin,
           ventana_abre = v_abre, ventana_cierra = v_cierra,
           califica = COALESCE((p_payload->>'califica')::boolean, califica),
           estado   = COALESCE(nullif(p_payload->>'estado', ''), estado),
           attr_keys = v_keys, updated_by = v_uid, updated_at = now()
     WHERE id = v_id
    RETURNING * INTO v_row;
  END IF;
  RETURN to_jsonb(v_row);
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_guardar_periodo(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_guardar_periodo(jsonb) TO authenticated;

-- 6.2 Borrar un periodo sin evaluaciones vivas.
CREATE OR REPLACE FUNCTION public.ficha_jugador_borrar_periodo(p_periodo uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_p public.ficha_jugador_periodos%ROWTYPE;
BEGIN
  SELECT * INTO v_p FROM public.ficha_jugador_periodos WHERE id = p_periodo FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'periodo_no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._ficha_jugador_alcance(v_p.school_id, v_p.team_id, NULL, NULL, true);
  IF EXISTS (SELECT 1 FROM public.ficha_jugador_evaluaciones e WHERE e.periodo_id = p_periodo) THEN
    RAISE EXCEPTION 'periodo_con_evaluaciones' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM public.ficha_jugador_periodos WHERE id = p_periodo;
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_borrar_periodo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_borrar_periodo(uuid) TO authenticated;

-- 6.3 Genera el calendario de una temporada para un equipo. La cadencia escogida
-- queda con califica = true. Idempotente: lo que ya existe no se duplica.
-- p_cadencia: mensual | bimestral | trimestral | semestral | anual. Devuelve cuántos creó.
CREATE OR REPLACE FUNCTION public.ficha_jugador_generar_calendario(
  p_team uuid, p_cadencia text, p_temporada integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_school uuid;
  v_mes    integer;
  v_base   date;
  v_paso   integer;
  v_n      integer;
  v_tipo   text;
  v_i      integer;
  v_ini    date;
  v_fin    date;
  v_nom    text;
  v_cnt    integer := 0;
  v_ins    integer;
  v_meses  text[] := ARRAY['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  SELECT t.school_id INTO v_school FROM public.teams t WHERE t.id = p_team;
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'equipo_no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._ficha_jugador_alcance(v_school, p_team, NULL, NULL, true);
  IF p_temporada IS NULL OR p_temporada NOT BETWEEN 2000 AND 2100 THEN
    RAISE EXCEPTION 'temporada_invalida' USING ERRCODE = '22023';
  END IF;

  SELECT CASE p_cadencia WHEN 'mensual' THEN 1 WHEN 'bimestral' THEN 2 WHEN 'trimestral' THEN 3
                         WHEN 'semestral' THEN 6 WHEN 'anual' THEN 12 END,
         CASE p_cadencia WHEN 'mensual' THEN 'mes' WHEN 'bimestral' THEN 'bimestre' WHEN 'trimestral' THEN 'trimestre'
                         WHEN 'semestral' THEN 'semestre' WHEN 'anual' THEN 'anual' END
    INTO v_paso, v_tipo;
  IF v_paso IS NULL THEN
    RAISE EXCEPTION 'cadencia_invalida: %', coalesce(p_cadencia, 'null') USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(ss.ficha_temporada_mes_inicio, 1) INTO v_mes
    FROM public.school_settings ss WHERE ss.school_id = v_school;
  v_mes  := COALESCE(v_mes, 1);
  v_base := make_date(p_temporada, v_mes, 1);
  v_n    := 12 / v_paso;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_ini := (v_base + make_interval(months => v_i * v_paso))::date;
    v_fin := (v_base + make_interval(months => (v_i + 1) * v_paso))::date - 1;
    v_nom := CASE v_tipo
      WHEN 'mes'       THEN v_meses[extract(month FROM v_ini)::int] || ' ' || extract(year FROM v_ini)::int
      WHEN 'bimestre'  THEN 'Bimestre ' || (v_i + 1) || ' · ' || p_temporada
      WHEN 'trimestre' THEN 'T' || (v_i + 1) || ' · ' || p_temporada
      WHEN 'semestre'  THEN 'S' || (v_i + 1) || ' · ' || p_temporada
      ELSE 'Año ' || p_temporada END;
    INSERT INTO public.ficha_jugador_periodos
      (school_id, team_id, tipo, nombre, inicio, fin, ventana_abre, ventana_cierra, califica, created_by, updated_by)
    VALUES (v_school, p_team, v_tipo, v_nom, v_ini, v_fin, v_fin - 7, v_fin + 14, true, v_uid, v_uid)
    ON CONFLICT (team_id, tipo, inicio, nombre) DO NOTHING;
    GET DIAGNOSTICS v_ins = ROW_COUNT;
    v_cnt := v_cnt + v_ins;
  END LOOP;
  RETURN v_cnt;
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_generar_calendario(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_generar_calendario(uuid, text, integer) TO authenticated;

-- 6.4 Copia el calendario de una temporada de un equipo a otro de la MISMA escuela
-- (sin mesociclos, que dependen de cada equipo). Idempotente.
CREATE OR REPLACE FUNCTION public.ficha_jugador_copiar_calendario(
  p_origen uuid, p_destino uuid, p_temporada integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_s_ori   uuid;
  v_s_des   uuid;
  v_mes     integer;
  v_desde   date;
  v_cnt     integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  SELECT t.school_id INTO v_s_ori FROM public.teams t WHERE t.id = p_origen;
  SELECT t.school_id INTO v_s_des FROM public.teams t WHERE t.id = p_destino;
  IF v_s_ori IS NULL OR v_s_des IS NULL THEN
    RAISE EXCEPTION 'equipo_no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_s_ori <> v_s_des OR p_origen = p_destino THEN
    RAISE EXCEPTION 'equipos_invalidos' USING ERRCODE = '22023';
  END IF;
  PERFORM public._ficha_jugador_alcance(v_s_des, p_destino, NULL, NULL, true);
  IF p_temporada IS NULL OR p_temporada NOT BETWEEN 2000 AND 2100 THEN
    RAISE EXCEPTION 'temporada_invalida' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(ss.ficha_temporada_mes_inicio, 1) INTO v_mes
    FROM public.school_settings ss WHERE ss.school_id = v_s_des;
  v_desde := make_date(p_temporada, COALESCE(v_mes, 1), 1);

  INSERT INTO public.ficha_jugador_periodos
    (school_id, team_id, tipo, nombre, inicio, fin, ventana_abre, ventana_cierra,
     califica, estado, attr_keys, created_by, updated_by)
  SELECT p.school_id, p_destino, p.tipo, p.nombre, p.inicio, p.fin, p.ventana_abre, p.ventana_cierra,
         p.califica, 'abierto', p.attr_keys, v_uid, v_uid
    FROM public.ficha_jugador_periodos p
   WHERE p.team_id = p_origen AND p.tipo <> 'mesociclo'
     AND p.inicio >= v_desde AND p.inicio < (v_desde + interval '1 year')::date
  ON CONFLICT (team_id, tipo, inicio, nombre) DO NOTHING;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  RETURN v_cnt;
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_copiar_calendario(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_copiar_calendario(uuid, uuid, integer) TO authenticated;

-- 6.5 Asegura (idempotente) el periodo del cierre de un mesociclo. Lo llama la
-- pantalla al abrir la tarjeta «Cierre del mesociclo»: ningún proceso corre solo.
-- Entrenador del equipo o admin. Devuelve el id del periodo.
CREATE OR REPLACE FUNCTION public.ficha_jugador_asegurar_periodo_mesociclo(p_mesociclo uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_m   public.training_mesocycles%ROWTYPE;
  v_id  uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_m FROM public.training_mesocycles WHERE id = p_mesociclo;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'mesociclo_no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._ficha_jugador_alcance(v_m.school_id, v_m.team_id, NULL, NULL, false);

  INSERT INTO public.ficha_jugador_periodos
    (school_id, team_id, tipo, nombre, inicio, fin, ventana_abre, ventana_cierra,
     califica, mesociclo_id, created_by, updated_by)
  VALUES (v_m.school_id, v_m.team_id, 'mesociclo',
          'Mesociclo ' || to_char(v_m.starts_on, 'DD/MM/YYYY'),
          v_m.starts_on, v_m.ends_on, v_m.ends_on - 7, v_m.ends_on + 14,
          true, v_m.id, v_uid, v_uid)
  ON CONFLICT (mesociclo_id) WHERE mesociclo_id IS NOT NULL DO NOTHING;

  SELECT p.id INTO v_id FROM public.ficha_jugador_periodos p WHERE p.mesociclo_id = p_mesociclo;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_asegurar_periodo_mesociclo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_asegurar_periodo_mesociclo(uuid) TO authenticated;

-- 6.6 Observaciones del club por deportista y periodo (solo admin).
CREATE OR REPLACE FUNCTION public.ficha_jugador_guardar_periodo_extra(
  p_periodo uuid, p_subject_type text, p_subject_id uuid, p_observaciones text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_p   public.ficha_jugador_periodos%ROWTYPE;
  v_row public.ficha_jugador_periodo_extra%ROWTYPE;
  v_obs text := nullif(btrim(p_observaciones), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.ficha_jugador_periodos WHERE id = p_periodo;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'periodo_no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._ficha_jugador_alcance(v_p.school_id, v_p.team_id, p_subject_type, p_subject_id, true);
  IF NOT public._ficha_jugador_sujeto_en_equipo(v_p.team_id, p_subject_type, p_subject_id) THEN
    RAISE EXCEPTION 'deportista_no_pertenece_al_equipo' USING ERRCODE = '42501';
  END IF;
  IF v_obs IS NOT NULL AND char_length(v_obs) > 600 THEN
    RAISE EXCEPTION 'texto_demasiado_largo' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.ficha_jugador_periodo_extra
    (school_id, periodo_id, subject_type, subject_id, observaciones_club, updated_by)
  VALUES (v_p.school_id, p_periodo, p_subject_type, p_subject_id, v_obs, v_uid)
  ON CONFLICT (periodo_id, subject_type, subject_id)
  DO UPDATE SET observaciones_club = EXCLUDED.observaciones_club, updated_by = v_uid, updated_at = now()
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_guardar_periodo_extra(uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_guardar_periodo_extra(uuid, text, uuid, text) TO authenticated;

-- =============================================================================
-- 7. guardar_evaluacion: acepta periodo_id (REEMPLAZA la de 20261126162436)
--    Cambios contra la original, y solo estos:
--    · payload.periodo_id: toma tipo, fechas y temporada del periodo; exige que sea
--      del mismo equipo y escuela y que esté abierto (también al editar un borrador).
--    · La plantilla se resuelve con _ficha_jugador_plantilla_periodo (contenido de
--      la etapa + atributos comunes) y el máximo de 8 aplica a esa plantilla.
--    · Guarda el tipo del atributo en el puntaje; ON CONFLICT con el índice nuevo.
--    · La respuesta incluye periodo_id.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.ficha_jugador_guardar_evaluacion(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_id       uuid;
  v_version  integer;
  v_ev       public.ficha_jugador_evaluaciones%ROWTYPE;
  v_per      public.ficha_jugador_periodos%ROWTYPE;
  v_periodo  uuid;
  v_school   uuid;
  v_team     uuid;
  v_st       text;
  v_sid      uuid;
  v_tipo     text;
  v_ini      date;
  v_fin      date;
  v_temp     integer;
  v_sport    text;
  v_pos      text;
  v_punt     jsonb;
  v_n_plant  integer;
  v_malo     text;
  v_existe   uuid;
  v_cero     uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'payload_invalido' USING ERRCODE = '22023';
  END IF;
  v_punt := COALESCE(p_payload->'puntajes', '[]'::jsonb);
  IF jsonb_typeof(v_punt) <> 'array' THEN
    RAISE EXCEPTION 'puntajes_invalidos' USING ERRCODE = '22023';
  END IF;
  v_id      := nullif(p_payload->>'id', '')::uuid;
  v_version := nullif(p_payload->>'version', '')::integer;

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_ev FROM public.ficha_jugador_evaluaciones WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'evaluacion_no_encontrada' USING ERRCODE = 'P0002';
    END IF;
    PERFORM public._ficha_jugador_alcance(v_ev.school_id, v_ev.team_id, v_ev.subject_type, v_ev.subject_id, false);
    IF v_ev.status <> 'borrador' THEN
      RAISE EXCEPTION 'evaluacion_no_editable' USING ERRCODE = 'P0001',
        DETAIL = json_build_object('status', v_ev.status)::text;
    END IF;
    IF v_version IS DISTINCT FROM v_ev.version THEN
      RAISE EXCEPTION 'version_conflict' USING ERRCODE = 'P0001',
        DETAIL = json_build_object('id', v_ev.id, 'version', v_ev.version)::text;
    END IF;
    IF v_ev.periodo_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.ficha_jugador_periodos p WHERE p.id = v_ev.periodo_id AND p.estado = 'cerrado') THEN
      RAISE EXCEPTION 'periodo_cerrado' USING ERRCODE = 'P0001';
    END IF;
    v_sport := v_ev.sport_key;
    v_pos   := v_ev.position_key;
  ELSE
    v_school  := nullif(p_payload->>'school_id', '')::uuid;
    v_team    := nullif(p_payload->>'team_id', '')::uuid;
    v_st      := p_payload->>'subject_type';
    v_sid     := nullif(p_payload->>'subject_id', '')::uuid;
    v_periodo := nullif(p_payload->>'periodo_id', '')::uuid;
    v_tipo    := p_payload->>'periodo_tipo';
    v_ini     := nullif(p_payload->>'periodo_inicio', '')::date;
    v_fin     := nullif(p_payload->>'periodo_fin', '')::date;
    v_temp    := nullif(p_payload->>'temporada', '')::integer;

    IF v_periodo IS NOT NULL THEN
      SELECT * INTO v_per FROM public.ficha_jugador_periodos WHERE id = v_periodo FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'periodo_no_encontrado' USING ERRCODE = 'P0002';
      END IF;
      IF v_per.school_id IS DISTINCT FROM v_school OR v_per.team_id IS DISTINCT FROM v_team THEN
        RAISE EXCEPTION 'periodo_de_otro_equipo' USING ERRCODE = '42501';
      END IF;
      IF v_per.estado = 'cerrado' THEN
        RAISE EXCEPTION 'periodo_cerrado' USING ERRCODE = 'P0001';
      END IF;
      v_tipo := v_per.tipo;
      v_ini  := v_per.inicio;
      v_fin  := v_per.fin;
      v_temp := COALESCE(v_temp, extract(year FROM v_per.inicio)::integer);
    END IF;

    IF v_team IS NULL OR v_sid IS NULL OR v_ini IS NULL OR v_fin IS NULL OR v_tipo IS NULL THEN
      RAISE EXCEPTION 'faltan_datos: team_id, subject_id y el periodo (periodo_id o periodo_tipo, periodo_inicio y periodo_fin) son obligatorios' USING ERRCODE = '22023';
    END IF;
    PERFORM public._ficha_jugador_alcance(v_school, v_team, v_st, v_sid, false);
    v_temp := COALESCE(v_temp, extract(year FROM v_ini)::integer);

    SELECT pf.sport_key, pf.position_key INTO v_sport, v_pos
      FROM public.ficha_jugador_perfiles pf
     WHERE pf.school_id = v_school AND pf.subject_type = v_st AND pf.subject_id = v_sid;
    v_sport := COALESCE(nullif(p_payload->>'sport_key', ''), v_sport);
    v_pos   := COALESCE(nullif(p_payload->>'position_key', ''), v_pos);
    IF v_sport IS NULL OR v_pos IS NULL THEN
      RAISE EXCEPTION 'posicion_requerida' USING ERRCODE = '22023';
    END IF;
    IF NOT public._ficha_jugador_posicion_existe(v_school, v_sport, v_pos) THEN
      RAISE EXCEPTION 'posicion_desconocida: %', v_pos USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.ficha_jugador_evaluaciones
      (school_id, team_id, subject_type, subject_id, periodo_tipo, periodo_inicio, periodo_fin,
       periodo_id, temporada, sport_key, position_key, created_by, updated_by)
    VALUES (v_school, v_team, v_st, v_sid, v_tipo, v_ini, v_fin,
            v_periodo, v_temp, v_sport, v_pos, v_uid, v_uid)
    ON CONFLICT (school_id, subject_type, subject_id, periodo_tipo, periodo_inicio,
                 (COALESCE(periodo_id, '00000000-0000-0000-0000-000000000000'::uuid)))
         WHERE status <> 'anulada'
    DO NOTHING
    RETURNING * INTO v_ev;

    IF NOT FOUND THEN
      SELECT e.id INTO v_existe FROM public.ficha_jugador_evaluaciones e
       WHERE e.school_id = v_school AND e.subject_type = v_st AND e.subject_id = v_sid
         AND e.periodo_tipo = v_tipo AND e.periodo_inicio = v_ini
         AND COALESCE(e.periodo_id, v_cero) = COALESCE(v_periodo, v_cero)
         AND e.status <> 'anulada';
      RAISE EXCEPTION 'version_conflict' USING ERRCODE = 'P0001',
        DETAIL = json_build_object('id', v_existe, 'motivo', 'periodo_ya_existe')::text;
    END IF;
    v_id := v_ev.id;
  END IF;

  -- Validación de puntajes contra la plantilla efectiva del periodo.
  SELECT count(*) INTO v_n_plant
    FROM public._ficha_jugador_plantilla_periodo(v_ev.school_id, v_sport, v_pos, v_ev.periodo_id);
  IF v_n_plant = 0 THEN
    RAISE EXCEPTION 'plantilla_vacia' USING ERRCODE = '22023';
  END IF;
  IF v_n_plant > 8 THEN
    RAISE EXCEPTION 'plantilla_con_mas_de_8' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(v_punt) > 8 THEN
    RAISE EXCEPTION 'maximo_8_atributos' USING ERRCODE = '22023';
  END IF;

  SELECT x->>'attr_key' INTO v_malo
    FROM jsonb_array_elements(v_punt) x
   WHERE jsonb_typeof(x) <> 'object'
      OR NOT EXISTS (SELECT 1 FROM public._ficha_jugador_plantilla_periodo(v_ev.school_id, v_sport, v_pos, v_ev.periodo_id) a
                      WHERE a.attr_key = x->>'attr_key')
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'atributo_desconocido: %', coalesce(v_malo, '?') USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) <> count(DISTINCT x->>'attr_key') FROM jsonb_array_elements(v_punt) x) THEN
    RAISE EXCEPTION 'atributo_repetido' USING ERRCODE = '22023';
  END IF;
  SELECT x->>'attr_key' INTO v_malo
    FROM jsonb_array_elements(v_punt) x
   WHERE x->'puntaje' IS NOT NULL AND jsonb_typeof(x->'puntaje') <> 'null'
     AND (jsonb_typeof(x->'puntaje') <> 'number'
          OR (x->>'puntaje')::numeric <> trunc((x->>'puntaje')::numeric)
          OR (x->>'puntaje')::numeric NOT BETWEEN 0 AND 100)
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'puntaje_fuera_de_rango: %', v_malo USING ERRCODE = '22023';
  END IF;

  IF char_length(coalesce(p_payload->>'fortalezas', '')) > 600
     OR char_length(coalesce(p_payload->>'a_mejorar', '')) > 600
     OR char_length(coalesce(p_payload->>'objetivos', '')) > 600 THEN
    RAISE EXCEPTION 'texto_demasiado_largo' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ficha_jugador_evaluaciones
     SET fortalezas = CASE WHEN p_payload ? 'fortalezas' THEN nullif(btrim(p_payload->>'fortalezas'), '') ELSE fortalezas END,
         a_mejorar  = CASE WHEN p_payload ? 'a_mejorar'  THEN nullif(btrim(p_payload->>'a_mejorar'), '')  ELSE a_mejorar END,
         objetivos  = CASE WHEN p_payload ? 'objetivos'  THEN nullif(btrim(p_payload->>'objetivos'), '')  ELSE objetivos END,
         version    = CASE WHEN v_version IS NULL THEN version ELSE version + 1 END,
         updated_by = v_uid,
         updated_at = now()
   WHERE id = v_id
  RETURNING * INTO v_ev;

  IF v_version IS NULL OR p_payload ? 'puntajes' THEN
    DELETE FROM public.ficha_jugador_evaluacion_puntajes WHERE evaluacion_id = v_id;
    INSERT INTO public.ficha_jugador_evaluacion_puntajes (evaluacion_id, attr_key, nombre, peso, orden, tipo, puntaje, no_evaluado)
    SELECT v_id, a.attr_key, a.nombre, a.peso, a.orden, a.tipo, s.puntaje, s.puntaje IS NULL
      FROM public._ficha_jugador_plantilla_periodo(v_ev.school_id, v_sport, v_pos, v_ev.periodo_id) a
      LEFT JOIN LATERAL (
        SELECT CASE WHEN jsonb_typeof(x->'puntaje') = 'number' THEN (x->>'puntaje')::smallint END AS puntaje
          FROM jsonb_array_elements(v_punt) x
         WHERE x->>'attr_key' = a.attr_key
         LIMIT 1) s ON true;
  END IF;

  RETURN jsonb_build_object('id', v_ev.id, 'version', v_ev.version, 'status', v_ev.status,
                            'sport_key', v_ev.sport_key, 'position_key', v_ev.position_key,
                            'periodo_id', v_ev.periodo_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_guardar_evaluacion(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_guardar_evaluacion(jsonb) TO authenticated;

-- =============================================================================
-- 8. ajustar_plantilla: tipo, guía por nivel y atributos comunes
--    (REEMPLAZA la de 20261126162436). p_position_key = 'comun' guarda los atributos
--    compartidos por todas las posiciones del deporte (máx. 3 fijos).
--    Para una posición: activos + fijos del deporte ≤ 8.
--    Cada atributo acepta: attr_key, nombre, descripcion, peso, orden, activo,
--    tipo, fijo_en_todas (solo comun), guia_por_nivel {inicial,en_proceso,logrado,destacado}.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.ficha_jugador_ajustar_plantilla(
  p_school_id uuid, p_sport_key text, p_position_key text, p_atributos jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_n      integer;
  v_comun  boolean := (p_position_key = 'comun');
  v_fijos  integer;
  v_malo   text;
BEGIN
  PERFORM public._ficha_jugador_alcance(p_school_id, NULL, NULL, NULL, true);
  IF NOT v_comun AND NOT public._ficha_jugador_posicion_existe(p_school_id, p_sport_key, p_position_key) THEN
    RAISE EXCEPTION 'posicion_desconocida: %', p_position_key USING ERRCODE = '22023';
  END IF;
  IF v_comun AND p_sport_key !~ '^[a-z][a-z0-9_]{1,30}$' THEN
    RAISE EXCEPTION 'deporte_invalido' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.ficha_jugador_atributos
   WHERE school_id = p_school_id AND sport_key = p_sport_key AND position_key = p_position_key;

  IF p_atributos IS NULL OR jsonb_typeof(p_atributos) = 'null'
     OR (jsonb_typeof(p_atributos) = 'array' AND jsonb_array_length(p_atributos) = 0) THEN
    RETURN 0;
  END IF;
  IF jsonb_typeof(p_atributos) <> 'array' OR jsonb_array_length(p_atributos) > 16 THEN
    RAISE EXCEPTION 'atributos_invalidos' USING ERRCODE = '22023';
  END IF;

  -- La guía por nivel: objeto con las 4 bandas y textos de hasta 140 caracteres.
  SELECT x->>'attr_key' INTO v_malo
    FROM jsonb_array_elements(p_atributos) x
   WHERE x->'guia_por_nivel' IS NOT NULL AND jsonb_typeof(x->'guia_por_nivel') <> 'null'
     AND (jsonb_typeof(x->'guia_por_nivel') <> 'object'
          OR EXISTS (SELECT 1 FROM jsonb_each(x->'guia_por_nivel') g
                      WHERE jsonb_typeof(g.value) <> 'string' OR char_length(g.value #>> '{}') > 140))
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'guia_invalida: %', coalesce(v_malo, '?') USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.ficha_jugador_atributos
    (school_id, sport_key, position_key, attr_key, nombre, descripcion, peso, orden, activo,
     tipo, fijo_en_todas, guia_por_nivel)
  SELECT p_school_id, p_sport_key, p_position_key,
         x->>'attr_key', btrim(x->>'nombre'), nullif(btrim(x->>'descripcion'), ''),
         COALESCE((x->>'peso')::numeric, 1),
         COALESCE((x->>'orden')::smallint, (o - 1)::smallint),
         COALESCE((x->>'activo')::boolean, true),
         COALESCE(nullif(x->>'tipo', ''), 'otro'),
         v_comun AND COALESCE((x->>'fijo_en_todas')::boolean, false),
         CASE WHEN jsonb_typeof(x->'guia_por_nivel') = 'object' THEN x->'guia_por_nivel' END
    FROM jsonb_array_elements(p_atributos) WITH ORDINALITY AS t(x, o);

  SELECT count(*) INTO v_n FROM public.ficha_jugador_atributos
   WHERE school_id = p_school_id AND sport_key = p_sport_key AND position_key = p_position_key AND activo;

  IF v_comun THEN
    SELECT count(*) INTO v_fijos FROM public.ficha_jugador_atributos
     WHERE school_id = p_school_id AND sport_key = p_sport_key AND position_key = 'comun'
       AND activo AND fijo_en_todas;
    IF v_fijos > 3 THEN
      RAISE EXCEPTION 'maximo_3_atributos_fijos (hay %)', v_fijos USING ERRCODE = '22023';
    END IF;
    RETURN v_n;
  END IF;

  -- Posición: activos propios + fijos del deporte (los del club, o los de SportMaps si el club no ajustó).
  SELECT count(*) INTO v_fijos FROM public.ficha_jugador_atributos a
   WHERE a.sport_key = p_sport_key AND a.position_key = 'comun' AND a.activo AND a.fijo_en_todas
     AND CASE WHEN EXISTS (SELECT 1 FROM public.ficha_jugador_atributos c
                            WHERE c.school_id = p_school_id AND c.sport_key = p_sport_key AND c.position_key = 'comun')
              THEN a.school_id = p_school_id
              ELSE a.school_id IS NULL END;
  IF v_n = 0 OR v_n + v_fijos > 8 THEN
    RAISE EXCEPTION 'entre_1_y_8_atributos_activos (hay % propios + % fijos)', v_n, v_fijos USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ficha_jugador_atributos
                  WHERE school_id = p_school_id AND sport_key = p_sport_key AND position_key = p_position_key
                    AND activo AND peso > 0) THEN
    RAISE EXCEPTION 'al_menos_un_atributo_con_peso' USING ERRCODE = '22023';
  END IF;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_jugador_ajustar_plantilla(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_jugador_ajustar_plantilla(uuid, text, text, jsonb) TO authenticated;

COMMIT;

-- Validación de los CHECK fuera de la transacción del DDL (no bloquea lecturas ni
-- escrituras). Las columnas nuevas están en su valor por defecto y la tabla de
-- evaluaciones está vacía: pasa al instante.
ALTER TABLE public.ficha_jugador_atributos   VALIDATE CONSTRAINT ficha_jugador_atributos_tipo_check;
ALTER TABLE public.ficha_jugador_atributos   VALIDATE CONSTRAINT ficha_jugador_atributos_fijo_comun_check;
ALTER TABLE public.ficha_jugador_atributos   VALIDATE CONSTRAINT ficha_jugador_atributos_guia_check;
ALTER TABLE public.ficha_jugador_evaluaciones VALIDATE CONSTRAINT ficha_jugador_evaluaciones_periodo_tipo_u2_check;

NOTIFY pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────────────
-- Verificación (correr aparte, solo lectura)
-- ─────────────────────────────────────────────────────────────────────────────
-- select to_regclass('public.ficha_jugador_periodos'), to_regclass('public.ficha_jugador_periodo_extra');
-- select cmd, policyname, roles, qual from pg_policies where tablename in ('ficha_jugador_periodos','ficha_jugador_periodo_extra');
-- select proname, proacl, proconfig from pg_proc where proname like 'ficha_jugador_%periodo%' or proname in ('ficha_jugador_generar_calendario','ficha_jugador_copiar_calendario','ficha_jugador_guardar_evaluacion','ficha_jugador_ajustar_plantilla');
-- select tipo, count(*) from public.ficha_jugador_atributos where school_id is null group by 1 order by 1;
-- select indexname from pg_indexes where tablename = 'ficha_jugador_evaluaciones';
-- set local role anon; select count(*) from public.ficha_jugador_periodos;  -- debe dar 42501
