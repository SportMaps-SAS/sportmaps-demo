-- =============================================================================
-- 20261229125223_numeros_de_dorsal_por_pool.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-29   Versión anterior: 20261229122337
-- Objetivo: que familias y entrenadores ESCOJAN el número de dorsal dentro de la
-- app, sin que dos deportistas del mismo pool repitan número.
-- Spec: docs/specs/numeros-de-dorsal.md
--
-- Modelo:
--  · jersey_number_pools       — conjunto de grupos que comparten numeración
--                                (Monster: U15 Masc + U17 Masc = un pool).
--  · jersey_number_pool_teams  — qué grupos pertenecen a cada pool (1 pool por grupo).
--  · jersey_numbers            — número ocupado. athlete_id NULL = «reservado por la
--                                escuela» (viene del Excel, sin dueño conocido).
--  · jersey_number_log         — historial de cambios (solo lo escriben las RPC).
--
-- Garantía real contra duplicados: UNIQUE (pool_id, number). Las RPC además toman
-- FOR UPDATE sobre la fila del pool para dar un error claro y serializar.
--
-- Escritura SOLO por RPC SECURITY DEFINER. Las familias NO leen jersey_numbers
-- (traería de quién es cada número): usan jersey_available(), que devuelve
-- ocupado/libre sin nombres. La columna `dorsal` de children / school_members /
-- unregistered_athletes se sincroniza desde la RPC; el resto de pantallas
-- (alineación, partido en vivo, planillas) siguen leyéndola como siempre.
-- =============================================================================

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Tablas
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.jersey_number_pools (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  name        text        NOT NULL CHECK (length(btrim(name)) > 0),
  season      text        NOT NULL DEFAULT '',
  min_number  smallint    NOT NULL DEFAULT 0,
  max_number  smallint    NOT NULL DEFAULT 99,
  locked      boolean     NOT NULL DEFAULT false,
  created_by  uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT jersey_pools_range_ck CHECK (min_number >= 0 AND max_number <= 999 AND min_number <= max_number),
  CONSTRAINT jersey_pools_uq UNIQUE (school_id, name, season)
);
COMMENT ON TABLE public.jersey_number_pools IS
  'Conjunto de grupos que comparten numeración de dorsal. Solo lo escribe admin_set_jersey_pool / admin_lock_jersey_pool.';

CREATE TABLE IF NOT EXISTS public.jersey_number_pool_teams (
  pool_id    uuid NOT NULL REFERENCES public.jersey_number_pools(id) ON DELETE CASCADE,
  team_id    uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  school_id  uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  PRIMARY KEY (pool_id, team_id),
  CONSTRAINT jersey_pool_teams_team_uq UNIQUE (team_id)   -- un grupo, un pool
);
CREATE INDEX IF NOT EXISTS idx_jersey_pool_teams_school ON public.jersey_number_pool_teams (school_id);

CREATE TABLE IF NOT EXISTS public.jersey_numbers (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  pool_id       uuid        NOT NULL REFERENCES public.jersey_number_pools(id) ON DELETE CASCADE,
  school_id     uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  number        smallint    NOT NULL CHECK (number >= 0 AND number <= 999),
  athlete_kind  text        CHECK (athlete_kind IN ('child', 'member', 'unregistered')),
  athlete_id    uuid,
  claimed_by    uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  claimed_role  text        CHECK (claimed_role IN ('admin', 'coach', 'family', 'self', 'import')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT jersey_numbers_pool_number_uq UNIQUE (pool_id, number),
  CONSTRAINT jersey_numbers_owner_ck CHECK ((athlete_kind IS NULL) = (athlete_id IS NULL))
);
-- un deportista, un número por pool
CREATE UNIQUE INDEX IF NOT EXISTS jersey_numbers_one_per_athlete
  ON public.jersey_numbers (pool_id, athlete_kind, athlete_id)
  WHERE athlete_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_jersey_numbers_school  ON public.jersey_numbers (school_id);
CREATE INDEX IF NOT EXISTS idx_jersey_numbers_athlete ON public.jersey_numbers (athlete_kind, athlete_id);
COMMENT ON TABLE public.jersey_numbers IS
  'Números de dorsal ocupados por pool. athlete_id NULL = reservado por la escuela (importado). Solo lo escriben las RPC.';

CREATE TABLE IF NOT EXISTS public.jersey_number_log (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pool_id       uuid        NOT NULL REFERENCES public.jersey_number_pools(id) ON DELETE CASCADE,
  school_id     uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  number        smallint    NOT NULL,
  athlete_kind  text,
  athlete_id    uuid,
  action        text        NOT NULL CHECK (action IN ('claim', 'release', 'clear', 'import', 'assign_reserved')),
  actor_id      uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jersey_log_pool ON public.jersey_number_log (pool_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jersey_log_school ON public.jersey_number_log (school_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. RLS: lectura; la escritura NO tiene policy (solo RPC SECURITY DEFINER)
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.jersey_number_pools      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jersey_number_pool_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jersey_numbers           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jersey_number_log        ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.jersey_number_pools, public.jersey_number_pool_teams,
                    public.jersey_numbers, public.jersey_number_log
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.jersey_number_pools, public.jersey_number_pool_teams,
                      public.jersey_numbers, public.jersey_number_log
  TO authenticated;
GRANT ALL ON TABLE public.jersey_number_pools, public.jersey_number_pool_teams,
                   public.jersey_numbers, public.jersey_number_log
  TO service_role;

-- Pools y grupos: los ve cualquier miembro activo (no traen datos de personas).
DROP POLICY IF EXISTS jersey_pools_select ON public.jersey_number_pools;
CREATE POLICY jersey_pools_select ON public.jersey_number_pools
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_school_ids())::uuid[]));

DROP POLICY IF EXISTS jersey_pool_teams_select ON public.jersey_number_pool_teams;
CREATE POLICY jersey_pool_teams_select ON public.jersey_number_pool_teams
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_school_ids())::uuid[]));

-- Quién tiene cada número: solo quien trabaja en la escuela (padres y atletas
-- usan jersey_available(), que no dice de quién es).
DROP POLICY IF EXISTS jersey_numbers_select_staff ON public.jersey_numbers;
CREATE POLICY jersey_numbers_select_staff ON public.jersey_numbers
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

-- Historial: solo administración.
DROP POLICY IF EXISTS jersey_log_select_admin ON public.jersey_number_log;
CREATE POLICY jersey_log_select_admin ON public.jersey_number_log
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[]));

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Helpers internos (los llaman las RPC; nadie más)
-- ─────────────────────────────────────────────────────────────────────────────

-- Rol del caller frente a ESE deportista y ESE grupo: admin | coach | family | self | NULL.
CREATE OR REPLACE FUNCTION public._jersey_actor(
  p_school_id  uuid,
  p_team_id    uuid,
  p_kind       text,
  p_athlete_id uuid
) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  IF public.is_platform_admin() OR p_school_id = ANY (public.user_admin_school_ids()) THEN
    RETURN 'admin';
  END IF;

  -- Entrenador ASIGNADO a este grupo (team_coaches o teams.coach_id → school_staff.id).
  IF p_team_id IS NOT NULL AND EXISTS (
    SELECT 1
      FROM public.school_staff ss
     WHERE ss.school_id = p_school_id
       AND ss.coach_auth_id = v_uid
       AND (
         EXISTS (SELECT 1 FROM public.team_coaches tc
                  WHERE tc.team_id = p_team_id AND tc.coach_id = ss.id)
         OR EXISTS (SELECT 1 FROM public.teams t
                     WHERE t.id = p_team_id AND t.coach_id = ss.id)
       )
  ) THEN
    RETURN 'coach';
  END IF;

  IF p_kind = 'child' AND EXISTS (
    SELECT 1 FROM public.children c
     WHERE c.id = p_athlete_id AND c.parent_id = v_uid AND c.school_id = p_school_id
  ) THEN
    RETURN 'family';
  END IF;

  IF p_kind = 'member' AND EXISTS (
    SELECT 1 FROM public.school_members sm
     WHERE sm.id = p_athlete_id AND sm.profile_id = v_uid AND sm.school_id = p_school_id
  ) THEN
    RETURN 'self';
  END IF;

  IF p_kind = 'unregistered' AND EXISTS (
    SELECT 1 FROM public.unregistered_athletes u
     WHERE u.id = p_athlete_id AND u.linked_profile_id = v_uid AND u.school_id = p_school_id
  ) THEN
    RETURN 'self';
  END IF;

  RETURN NULL;
END;
$fn$;

-- ¿El deportista es de esa escuela y juega en ese grupo?
CREATE OR REPLACE FUNCTION public._jersey_athlete_in_team(
  p_school_id  uuid,
  p_team_id    uuid,
  p_kind       text,
  p_athlete_id uuid
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
BEGIN
  IF p_kind = 'child' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.children c
       WHERE c.id = p_athlete_id AND c.school_id = p_school_id
         AND (
           c.team_id = p_team_id
           OR EXISTS (SELECT 1 FROM public.enrollments e
                       WHERE e.child_id = c.id AND e.team_id = p_team_id AND e.status = 'active')
         )
    );
  ELSIF p_kind = 'member' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.school_members sm
       WHERE sm.id = p_athlete_id AND sm.school_id = p_school_id
         AND EXISTS (SELECT 1 FROM public.enrollments e
                      WHERE e.user_id = sm.profile_id AND e.school_id = p_school_id
                        AND e.team_id = p_team_id AND e.status = 'active')
    );
  ELSIF p_kind = 'unregistered' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.unregistered_athletes u
       WHERE u.id = p_athlete_id AND u.school_id = p_school_id
         AND EXISTS (SELECT 1 FROM public.enrollments e
                      WHERE e.unregistered_athlete_id = u.id AND e.team_id = p_team_id
                        AND e.status = 'active')
    );
  END IF;
  RETURN false;
END;
$fn$;

-- Copia el número a la columna `dorsal` que ya leen las demás pantallas.
CREATE OR REPLACE FUNCTION public._jersey_sync_dorsal(
  p_kind       text,
  p_athlete_id uuid,
  p_value      text        -- NULL = limpiar
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
BEGIN
  IF p_kind = 'child' THEN
    UPDATE public.children SET dorsal = p_value WHERE id = p_athlete_id;
  ELSIF p_kind = 'member' THEN
    UPDATE public.school_members SET dorsal = p_value WHERE id = p_athlete_id;
  ELSIF p_kind = 'unregistered' THEN
    UPDATE public.unregistered_athletes SET dorsal = p_value WHERE id = p_athlete_id;
  END IF;
END;
$fn$;

REVOKE ALL ON FUNCTION public._jersey_actor(uuid, uuid, text, uuid)            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._jersey_athlete_in_team(uuid, uuid, text, uuid)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._jersey_sync_dorsal(text, uuid, text)            FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. RPC de familia / entrenador / deportista
-- ─────────────────────────────────────────────────────────────────────────────

-- Cuadrícula de números del pool de un grupo. NO dice de quién es cada número.
CREATE OR REPLACE FUNCTION public.jersey_available(
  p_team_id      uuid,
  p_athlete_kind text DEFAULT NULL,
  p_athlete_id   uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_school uuid;
  v_pool   public.jersey_number_pools%ROWTYPE;
  v_mine   smallint;
  v_nums   jsonb;
BEGIN
  SELECT t.school_id INTO v_school FROM public.teams t WHERE t.id = p_team_id;
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'Grupo no encontrado' USING ERRCODE = 'P0002';
  END IF;

  IF NOT (public.is_platform_admin() OR v_school = ANY (public.user_school_ids())) THEN
    RAISE EXCEPTION 'Sin permisos sobre esta escuela' USING ERRCODE = '42501';
  END IF;

  SELECT p.* INTO v_pool
    FROM public.jersey_number_pools p
    JOIN public.jersey_number_pool_teams pt ON pt.pool_id = p.id
   WHERE pt.team_id = p_team_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('has_pool', false);
  END IF;

  IF p_athlete_id IS NOT NULL THEN
    SELECT jn.number INTO v_mine
      FROM public.jersey_numbers jn
     WHERE jn.pool_id = v_pool.id
       AND jn.athlete_kind = p_athlete_kind AND jn.athlete_id = p_athlete_id;
  END IF;

  SELECT jsonb_agg(
           jsonb_build_object(
             'n',        g.n,
             'taken',    (jn.id IS NOT NULL),
             'mine',     (v_mine IS NOT NULL AND g.n = v_mine),
             'reserved', (jn.id IS NOT NULL AND jn.athlete_id IS NULL)
           ) ORDER BY g.n)
    INTO v_nums
    FROM generate_series(v_pool.min_number::integer, v_pool.max_number::integer) AS g(n)
    LEFT JOIN public.jersey_numbers jn
           ON jn.pool_id = v_pool.id AND jn.number = g.n;

  RETURN jsonb_build_object(
    'has_pool', true,
    'pool_id',  v_pool.id,
    'name',     v_pool.name,
    'min',      v_pool.min_number,
    'max',      v_pool.max_number,
    'locked',   v_pool.locked,
    'mine',     v_mine,
    'numbers',  COALESCE(v_nums, '[]'::jsonb)
  );
END;
$fn$;

-- Reserva (o cambia) el número de un deportista.
CREATE OR REPLACE FUNCTION public.claim_jersey_number(
  p_team_id      uuid,
  p_athlete_kind text,
  p_athlete_id   uuid,
  p_number       integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_uid      uuid := auth.uid();
  v_school   uuid;
  v_role     text;
  v_pool     public.jersey_number_pools%ROWTYPE;
  v_row      public.jersey_numbers%ROWTYPE;
  v_prev     smallint;
BEGIN
  IF p_athlete_kind IS NULL OR p_athlete_kind NOT IN ('child', 'member', 'unregistered')
     OR p_athlete_id IS NULL OR p_number IS NULL THEN
    RAISE EXCEPTION 'Faltan datos para reservar el dorsal' USING ERRCODE = '22023';
  END IF;

  SELECT t.school_id INTO v_school FROM public.teams t WHERE t.id = p_team_id;
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'Grupo no encontrado' USING ERRCODE = 'P0002';
  END IF;

  v_role := public._jersey_actor(v_school, p_team_id, p_athlete_kind, p_athlete_id);
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Sin permisos para escoger el dorsal de este deportista' USING ERRCODE = '42501';
  END IF;

  IF NOT public._jersey_athlete_in_team(v_school, p_team_id, p_athlete_kind, p_athlete_id) THEN
    RAISE EXCEPTION 'El deportista no pertenece a este grupo' USING ERRCODE = '22023';
  END IF;

  -- Serializa por pool: dos reservas simultáneas hacen fila.
  SELECT p.* INTO v_pool
    FROM public.jersey_number_pools p
    JOIN public.jersey_number_pool_teams pt ON pt.pool_id = p.id
   WHERE pt.team_id = p_team_id
   FOR UPDATE OF p;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este grupo no tiene numeración de dorsales configurada' USING ERRCODE = 'P0002';
  END IF;

  IF v_pool.locked AND v_role <> 'admin' THEN
    RAISE EXCEPTION 'POOL_BLOQUEADO: la escuela cerró la elección de dorsales' USING ERRCODE = '42501';
  END IF;

  IF p_number < v_pool.min_number OR p_number > v_pool.max_number THEN
    RAISE EXCEPTION 'El dorsal debe estar entre % y %', v_pool.min_number, v_pool.max_number
      USING ERRCODE = '22023';
  END IF;

  SELECT jn.number INTO v_prev
    FROM public.jersey_numbers jn
   WHERE jn.pool_id = v_pool.id AND jn.athlete_kind = p_athlete_kind AND jn.athlete_id = p_athlete_id;

  IF v_prev = p_number THEN
    RETURN jsonb_build_object('ok', true, 'number', p_number, 'previous', v_prev, 'changed', false);
  END IF;

  SELECT jn.* INTO v_row
    FROM public.jersey_numbers jn
   WHERE jn.pool_id = v_pool.id AND jn.number = p_number
   FOR UPDATE;

  IF FOUND THEN
    IF v_row.athlete_id IS NULL THEN
      -- Reservado por la escuela: solo administración lo asigna.
      IF v_role <> 'admin' THEN
        RAISE EXCEPTION 'DORSAL_RESERVADO: este número lo reservó la escuela; pídele que te lo asigne'
          USING ERRCODE = '23505';
      END IF;
      -- libera el número anterior del deportista, si tenía uno, y toma el reservado
      IF v_prev IS NOT NULL THEN
        DELETE FROM public.jersey_numbers
         WHERE pool_id = v_pool.id AND athlete_kind = p_athlete_kind AND athlete_id = p_athlete_id;
      END IF;
      UPDATE public.jersey_numbers
         SET athlete_kind = p_athlete_kind, athlete_id = p_athlete_id,
             claimed_by = v_uid, claimed_role = v_role, updated_at = now()
       WHERE id = v_row.id;
      INSERT INTO public.jersey_number_log (pool_id, school_id, number, athlete_kind, athlete_id, action, actor_id, actor_role)
      VALUES (v_pool.id, v_school, p_number, p_athlete_kind, p_athlete_id, 'assign_reserved', v_uid, v_role);
      PERFORM public._jersey_sync_dorsal(p_athlete_kind, p_athlete_id, p_number::text);
      RETURN jsonb_build_object('ok', true, 'number', p_number, 'previous', v_prev, 'changed', true);
    END IF;

    RAISE EXCEPTION 'DORSAL_TOMADO: el número % ya lo tiene otro deportista de este grupo', p_number
      USING ERRCODE = '23505';
  END IF;

  IF v_prev IS NOT NULL THEN
    DELETE FROM public.jersey_numbers
     WHERE pool_id = v_pool.id AND athlete_kind = p_athlete_kind AND athlete_id = p_athlete_id;
    INSERT INTO public.jersey_number_log (pool_id, school_id, number, athlete_kind, athlete_id, action, actor_id, actor_role)
    VALUES (v_pool.id, v_school, v_prev, p_athlete_kind, p_athlete_id, 'release', v_uid, v_role);
  END IF;

  BEGIN
    INSERT INTO public.jersey_numbers (pool_id, school_id, number, athlete_kind, athlete_id, claimed_by, claimed_role)
    VALUES (v_pool.id, v_school, p_number, p_athlete_kind, p_athlete_id, v_uid, v_role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'DORSAL_TOMADO: el número % ya lo tiene otro deportista de este grupo', p_number
      USING ERRCODE = '23505';
  END;

  INSERT INTO public.jersey_number_log (pool_id, school_id, number, athlete_kind, athlete_id, action, actor_id, actor_role)
  VALUES (v_pool.id, v_school, p_number, p_athlete_kind, p_athlete_id, 'claim', v_uid, v_role);

  PERFORM public._jersey_sync_dorsal(p_athlete_kind, p_athlete_id, p_number::text);

  RETURN jsonb_build_object('ok', true, 'number', p_number, 'previous', v_prev, 'changed', true);
END;
$fn$;

-- Libera el número de un deportista.
CREATE OR REPLACE FUNCTION public.release_jersey_number(
  p_team_id      uuid,
  p_athlete_kind text,
  p_athlete_id   uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_uid    uuid := auth.uid();
  v_school uuid;
  v_role   text;
  v_pool   public.jersey_number_pools%ROWTYPE;
  v_num    smallint;
BEGIN
  IF p_athlete_kind IS NULL OR p_athlete_kind NOT IN ('child', 'member', 'unregistered')
     OR p_athlete_id IS NULL THEN
    RAISE EXCEPTION 'Faltan datos para liberar el dorsal' USING ERRCODE = '22023';
  END IF;

  SELECT t.school_id INTO v_school FROM public.teams t WHERE t.id = p_team_id;
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'Grupo no encontrado' USING ERRCODE = 'P0002';
  END IF;

  v_role := public._jersey_actor(v_school, p_team_id, p_athlete_kind, p_athlete_id);
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Sin permisos sobre este deportista' USING ERRCODE = '42501';
  END IF;

  SELECT p.* INTO v_pool
    FROM public.jersey_number_pools p
    JOIN public.jersey_number_pool_teams pt ON pt.pool_id = p.id
   WHERE pt.team_id = p_team_id
   FOR UPDATE OF p;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'released', false);
  END IF;

  IF v_pool.locked AND v_role <> 'admin' THEN
    RAISE EXCEPTION 'POOL_BLOQUEADO: la escuela cerró la elección de dorsales' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.jersey_numbers
   WHERE pool_id = v_pool.id AND athlete_kind = p_athlete_kind AND athlete_id = p_athlete_id
  RETURNING number INTO v_num;

  IF v_num IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'released', false);
  END IF;

  INSERT INTO public.jersey_number_log (pool_id, school_id, number, athlete_kind, athlete_id, action, actor_id, actor_role)
  VALUES (v_pool.id, v_school, v_num, p_athlete_kind, p_athlete_id, 'release', v_uid, v_role);

  PERFORM public._jersey_sync_dorsal(p_athlete_kind, p_athlete_id, NULL);

  RETURN jsonb_build_object('ok', true, 'released', true, 'number', v_num);
END;
$fn$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. RPC de administración de la escuela
-- ─────────────────────────────────────────────────────────────────────────────

-- Crea o actualiza un pool y fija qué grupos lo componen. Un grupo que ya estaba
-- en otro pool se MUEVE a este.
CREATE OR REPLACE FUNCTION public.admin_set_jersey_pool(
  p_school_id uuid,
  p_name      text,
  p_season    text,
  p_team_ids  uuid[],
  p_min       integer DEFAULT 0,
  p_max       integer DEFAULT 99
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_uid  uuid := auth.uid();
  v_pool uuid;
  v_bad  integer;
BEGIN
  IF p_school_id IS NULL OR NOT (public.is_platform_admin() OR p_school_id = ANY (public.user_admin_school_ids())) THEN
    RAISE EXCEPTION 'Sin permisos de administración en esta escuela' USING ERRCODE = '42501';
  END IF;
  IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN
    RAISE EXCEPTION 'El pool necesita un nombre' USING ERRCODE = '22023';
  END IF;
  IF p_min IS NULL OR p_max IS NULL OR p_min < 0 OR p_max > 999 OR p_min > p_max THEN
    RAISE EXCEPTION 'Rango de dorsales inválido' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_bad
    FROM unnest(COALESCE(p_team_ids, ARRAY[]::uuid[])) AS x(id)
   WHERE NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = x.id AND t.school_id = p_school_id);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Hay grupos que no son de esta escuela' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.jersey_number_pools (school_id, name, season, min_number, max_number, created_by)
  VALUES (p_school_id, btrim(p_name), COALESCE(p_season, ''), p_min, p_max, v_uid)
  ON CONFLICT (school_id, name, season)
  DO UPDATE SET min_number = EXCLUDED.min_number, max_number = EXCLUDED.max_number, updated_at = now()
  RETURNING id INTO v_pool;

  -- serializa con las reservas de este pool
  PERFORM 1 FROM public.jersey_number_pools WHERE id = v_pool FOR UPDATE;

  -- no se puede achicar el rango dejando números fuera
  IF EXISTS (SELECT 1 FROM public.jersey_numbers jn
              WHERE jn.pool_id = v_pool AND (jn.number < p_min OR jn.number > p_max)) THEN
    RAISE EXCEPTION 'Hay números ocupados fuera del nuevo rango; libéralos primero' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.jersey_number_pool_teams
   WHERE pool_id = v_pool AND NOT (team_id = ANY (COALESCE(p_team_ids, ARRAY[]::uuid[])));

  -- mover grupos que estaban en otro pool
  DELETE FROM public.jersey_number_pool_teams
   WHERE team_id = ANY (COALESCE(p_team_ids, ARRAY[]::uuid[])) AND pool_id <> v_pool;

  INSERT INTO public.jersey_number_pool_teams (pool_id, team_id, school_id)
  SELECT v_pool, x.id, p_school_id FROM unnest(COALESCE(p_team_ids, ARRAY[]::uuid[])) AS x(id)
  ON CONFLICT (pool_id, team_id) DO NOTHING;

  RETURN v_pool;
END;
$fn$;

-- Cierra / abre la elección de dorsales de un pool.
CREATE OR REPLACE FUNCTION public.admin_lock_jersey_pool(
  p_pool_id uuid,
  p_locked  boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_school uuid;
BEGIN
  SELECT p.school_id INTO v_school FROM public.jersey_number_pools p WHERE p.id = p_pool_id;
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'Pool no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (public.is_platform_admin() OR v_school = ANY (public.user_admin_school_ids())) THEN
    RAISE EXCEPTION 'Sin permisos de administración en esta escuela' USING ERRCODE = '42501';
  END IF;
  UPDATE public.jersey_number_pools
     SET locked = COALESCE(p_locked, false), updated_at = now()
   WHERE id = p_pool_id;
END;
$fn$;

-- Libera un número (ocupado o reservado) y limpia el dorsal de su dueño.
CREATE OR REPLACE FUNCTION public.admin_clear_jersey(
  p_pool_id uuid,
  p_number  integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_uid    uuid := auth.uid();
  v_school uuid;
  v_row    public.jersey_numbers%ROWTYPE;
BEGIN
  SELECT p.school_id INTO v_school FROM public.jersey_number_pools p WHERE p.id = p_pool_id FOR UPDATE;
  IF v_school IS NULL THEN
    RAISE EXCEPTION 'Pool no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (public.is_platform_admin() OR v_school = ANY (public.user_admin_school_ids())) THEN
    RAISE EXCEPTION 'Sin permisos de administración en esta escuela' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.jersey_numbers
   WHERE pool_id = p_pool_id AND number = p_number
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'cleared', false);
  END IF;

  INSERT INTO public.jersey_number_log (pool_id, school_id, number, athlete_kind, athlete_id, action, actor_id, actor_role)
  VALUES (p_pool_id, v_school, v_row.number, v_row.athlete_kind, v_row.athlete_id, 'clear', v_uid, 'admin');

  IF v_row.athlete_id IS NOT NULL THEN
    PERFORM public._jersey_sync_dorsal(v_row.athlete_kind, v_row.athlete_id, NULL);
  END IF;

  RETURN jsonb_build_object('ok', true, 'cleared', true, 'number', v_row.number);
END;
$fn$;

-- Importa números «ya escogidos» (Excel) como RESERVADOS sin dueño.
-- Devuelve cuántos quedaron nuevos; los que ya estaban ocupados se respetan.
CREATE OR REPLACE FUNCTION public.import_jersey_taken(
  p_pool_id uuid,
  p_numbers integer[]
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_uid    uuid := auth.uid();
  v_pool   public.jersey_number_pools%ROWTYPE;
  v_new    integer;
BEGIN
  SELECT p.* INTO v_pool FROM public.jersey_number_pools p WHERE p.id = p_pool_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pool no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (public.is_platform_admin() OR v_pool.school_id = ANY (public.user_admin_school_ids())) THEN
    RAISE EXCEPTION 'Sin permisos de administración en esta escuela' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(COALESCE(p_numbers, ARRAY[]::integer[])) AS x(n)
              WHERE x.n IS NULL OR x.n < v_pool.min_number OR x.n > v_pool.max_number) THEN
    RAISE EXCEPTION 'Hay números fuera del rango % a % del pool', v_pool.min_number, v_pool.max_number
      USING ERRCODE = '22023';
  END IF;

  WITH ins AS (
    INSERT INTO public.jersey_numbers (pool_id, school_id, number, claimed_by, claimed_role)
    SELECT DISTINCT p_pool_id, v_pool.school_id, x.n::smallint, v_uid, 'import'
      FROM unnest(COALESCE(p_numbers, ARRAY[]::integer[])) AS x(n)
    ON CONFLICT (pool_id, number) DO NOTHING
    RETURNING number
  ), lg AS (
    INSERT INTO public.jersey_number_log (pool_id, school_id, number, action, actor_id, actor_role)
    SELECT p_pool_id, v_pool.school_id, number, 'import', v_uid, 'admin' FROM ins
    RETURNING 1
  )
  SELECT count(*) INTO v_new FROM ins;

  RETURN v_new;
END;
$fn$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Permisos de las RPC: las llama el frontend con sesión; anon no.
-- ─────────────────────────────────────────────────────────────────────────────

REVOKE ALL ON FUNCTION public.jersey_available(uuid, text, uuid)                          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_jersey_number(uuid, text, uuid, integer)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.release_jersey_number(uuid, text, uuid)                     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_jersey_pool(uuid, text, text, uuid[], integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_lock_jersey_pool(uuid, boolean)                       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_clear_jersey(uuid, integer)                           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.import_jersey_taken(uuid, integer[])                        FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.jersey_available(uuid, text, uuid)                          TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_jersey_number(uuid, text, uuid, integer)              TO authenticated;
GRANT EXECUTE ON FUNCTION public.release_jersey_number(uuid, text, uuid)                     TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_jersey_pool(uuid, text, text, uuid[], integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_lock_jersey_pool(uuid, boolean)                       TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_clear_jersey(uuid, integer)                           TO authenticated;
GRANT EXECUTE ON FUNCTION public.import_jersey_taken(uuid, integer[])                        TO authenticated;

COMMIT;
