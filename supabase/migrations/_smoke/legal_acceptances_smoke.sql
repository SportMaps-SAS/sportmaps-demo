-- ============================================================
-- SMOKE TEST — legal_acceptances (migración 20261218110210). NO es una migración.
-- Correr con psql DESPUÉS de aplicar la migración (la aplica una sola sesión):
--   psql "$DATABASE_URL" -f supabase/migrations/_smoke/legal_acceptances_smoke.sql
-- En el gemelo local:
--   docker exec -i supabase_db_sportmaps-qa-twin psql -U postgres -d postgres \
--     < supabase/migrations/_smoke/legal_acceptances_smoke.sql
--
-- Todo en una transacción con ROLLBACK final: no persiste nada. Toma dos perfiles
-- cualquiera de la base; no necesita parámetros. Al final imprime una fila por prueba
-- y el conteo de fallos (debe ser 0).
-- Cubre plan docs/specs/legal-acceptances-plan.md §9, ítems 1-5, más el borrado de
-- escuela (SET NULL del FK frente al trigger append-only) y la forma de policy y GRANTs.
-- NO cubre el borrado de usuario (CASCADE): arrastra demasiadas tablas como para
-- ensayarlo aquí; ver decisión D1 del plan.
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE _r (n serial, t text, ok boolean, detalle text);
GRANT ALL ON _r TO PUBLIC;
GRANT USAGE ON SEQUENCE _r_n_seq TO PUBLIC;

CREATE TEMP TABLE _p (a uuid, b uuid, s uuid);
INSERT INTO _p (a, b)
  SELECT (array_agg(id ORDER BY id))[1], (array_agg(id ORDER BY id))[2] FROM (SELECT id FROM public.profiles ORDER BY id LIMIT 2) x;
GRANT SELECT ON _p TO PUBLIC;
DO $$ BEGIN
  IF (SELECT a IS NULL OR b IS NULL FROM _p) THEN RAISE EXCEPTION 'hacen falta al menos 2 perfiles'; END IF;
END $$;

-- Datos de partida (como dueño): A tiene terms+privacy 3.0, B tiene terms 3.0.
INSERT INTO public.legal_acceptances (user_id, document, version, channel)
  SELECT a, 'terms', '3.0', 'signup' FROM _p
  UNION ALL SELECT a, 'privacy', '3.0', 'signup' FROM _p
  UNION ALL SELECT b, 'terms', '3.0', 'signup' FROM _p;

-- ───────── T1. anon no lee (42501) ─────────
SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM count(*) FROM public.legal_acceptances;
  INSERT INTO _r (t, ok, detalle) VALUES ('T1 anon NO lee', false, 'anon pudo leer la tabla');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO _r (t, ok, detalle) VALUES ('T1 anon NO lee', true, SQLERRM);
END $$;
RESET ROLE;

-- ───────── T2. authenticated ve SOLO lo suyo ─────────
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT a FROM _p), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE v_n int; v_ajenas int;
BEGIN
  SELECT count(*) INTO v_n FROM public.legal_acceptances;
  SELECT count(*) INTO v_ajenas FROM public.legal_acceptances WHERE user_id <> (SELECT a FROM _p);
  INSERT INTO _r (t, ok, detalle) VALUES ('T2 A ve 2 filas (las suyas)', v_n = 2, 'filas=' || v_n);
  INSERT INTO _r (t, ok, detalle) VALUES ('T2 A ve 0 filas de otros', v_ajenas = 0, 'ajenas=' || v_ajenas);
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT b FROM _p), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM public.legal_acceptances;
  INSERT INTO _r (t, ok, detalle) VALUES ('T2 B ve 1 fila (la suya), 0 de A', v_n = 1, 'filas=' || v_n);
END $$;

-- ───────── T3. authenticated NO escribe (INSERT/UPDATE/DELETE → 42501) ─────────
DO $$ BEGIN
  INSERT INTO public.legal_acceptances (user_id, document, version, channel) SELECT b, 'privacy', '3.0', 'signup' FROM _p;
  INSERT INTO _r (t, ok, detalle) VALUES ('T3 authenticated NO inserta', false, 'insertó');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO _r (t, ok, detalle) VALUES ('T3 authenticated NO inserta', true, SQLERRM);
END $$;
DO $$ BEGIN
  UPDATE public.legal_acceptances SET channel = 'support';
  INSERT INTO _r (t, ok, detalle) VALUES ('T3 authenticated NO actualiza', false, 'actualizó');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO _r (t, ok, detalle) VALUES ('T3 authenticated NO actualiza', true, SQLERRM);
END $$;
DO $$ BEGIN
  DELETE FROM public.legal_acceptances;
  INSERT INTO _r (t, ok, detalle) VALUES ('T3 authenticated NO borra', false, 'borró');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO _r (t, ok, detalle) VALUES ('T3 authenticated NO borra', true, SQLERRM);
END $$;
RESET ROLE;

-- ───────── T4. service_role: inserta; ON CONFLICT DO NOTHING no duplica; UPDATE falla por el trigger ─────────
SET LOCAL ROLE service_role;
DO $$ DECLARE v_antes int; v_despues int;
BEGIN
  SELECT count(*) INTO v_antes FROM public.legal_acceptances;
  INSERT INTO public.legal_acceptances (user_id, document, version, channel)
    SELECT b, 'privacy', '3.0', 'signup' FROM _p;
  INSERT INTO _r (t, ok, detalle) VALUES ('T4 service_role inserta', (SELECT count(*) FROM public.legal_acceptances) = v_antes + 1, 'ok');
  INSERT INTO public.legal_acceptances (user_id, document, version, channel)
    SELECT b, 'privacy', '3.0', 'reaccept_login' FROM _p
    ON CONFLICT (user_id, document, version) DO NOTHING;
  SELECT count(*) INTO v_despues FROM public.legal_acceptances;
  INSERT INTO _r (t, ok, detalle) VALUES ('T4 ON CONFLICT DO NOTHING no duplica', v_despues = v_antes + 1, 'antes=' || v_antes || ' después=' || v_despues);
  INSERT INTO _r (t, ok, detalle) VALUES ('T4 la primera aceptación se conserva (canal signup)',
    (SELECT channel FROM public.legal_acceptances WHERE user_id = (SELECT b FROM _p) AND document = 'privacy') = 'signup', '');
END $$;
DO $$ BEGIN
  INSERT INTO public.legal_acceptances (user_id, document, version, channel) SELECT b, 'privacy', '3.0', 'signup' FROM _p;
  INSERT INTO _r (t, ok, detalle) VALUES ('T4 duplicado sin ON CONFLICT da unique_violation', false, 'no falló');
EXCEPTION WHEN unique_violation THEN
  INSERT INTO _r (t, ok, detalle) VALUES ('T4 duplicado sin ON CONFLICT da unique_violation', true, SQLERRM);
END $$;
DO $$ BEGIN
  UPDATE public.legal_acceptances SET channel = 'support' WHERE document = 'terms';
  INSERT INTO _r (t, ok, detalle) VALUES ('T4 UPDATE bloqueado por el trigger', false, 'actualizó');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO _r (t, ok, detalle) VALUES ('T4 UPDATE bloqueado por el trigger', SQLERRM ILIKE '%append-only%', SQLERRM);
END $$;
RESET ROLE;

-- ───────── T5. CHECKs (todos deben fallar con check_violation) ─────────
DO $$
DECLARE c record; uid uuid := (SELECT a FROM _p);
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('document desconocido',       'x',     '9.1', 'signup', '{}'::jsonb, NULL::text),
      ('version sin punto',          'terms', '3',   'signup', '{}'::jsonb, NULL),
      ('version con texto',          'terms', '3.x', 'signup', '{}'::jsonb, NULL),
      ('channel desconocido',        'terms', '9.2', 'x',      '{}'::jsonb, NULL),
      ('meta no es objeto',          'terms', '9.3', 'signup', '[1]'::jsonb, NULL),
      ('meta demasiado grande',      'terms', '9.4', 'signup', jsonb_build_object('k', repeat(md5(random()::text), 200)), NULL),
      ('user_agent de 401 caracteres','terms','9.5', 'signup', '{}'::jsonb, repeat('x', 401))
    ) AS v(nombre, doc, ver, canal, meta, ua)
  LOOP
    BEGIN
      INSERT INTO public.legal_acceptances (user_id, document, version, channel, meta, user_agent)
        VALUES (uid, c.doc, c.ver, c.canal, c.meta, c.ua);
      INSERT INTO _r (t, ok, detalle) VALUES ('T5 CHECK: ' || c.nombre, false, 'entró');
    EXCEPTION WHEN check_violation THEN
      INSERT INTO _r (t, ok, detalle) VALUES ('T5 CHECK: ' || c.nombre, true, 'rechazado');
    END;
  END LOOP;
  -- y un user_agent de exactamente 400 SÍ entra
  BEGIN
    INSERT INTO public.legal_acceptances (user_id, document, version, channel, user_agent) VALUES (uid, 'terms', '9.6', 'signup', repeat('x', 400));
    INSERT INTO _r (t, ok, detalle) VALUES ('T5 CHECK: user_agent de 400 sí entra', true, '');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _r (t, ok, detalle) VALUES ('T5 CHECK: user_agent de 400 sí entra', false, SQLERRM);
  END;
END $$;

-- ───────── T6. Borrar una escuela con aceptaciones NO se bloquea (SET NULL del FK) ─────────
INSERT INTO public.schools (name) VALUES ('__smoke_legal_acceptances__');
UPDATE _p SET s = (SELECT id FROM public.schools WHERE name = '__smoke_legal_acceptances__');
INSERT INTO public.legal_acceptances (user_id, document, version, channel, school_id)
  SELECT a, 'terms', '8.0', 'invitation', s FROM _p;
DO $$ BEGIN
  DELETE FROM public.schools WHERE id = (SELECT s FROM _p);
  INSERT INTO _r (t, ok, detalle) VALUES ('T6 borrar escuela con aceptaciones funciona', true, '');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO _r (t, ok, detalle) VALUES ('T6 borrar escuela con aceptaciones funciona', false, SQLERRM);
END $$;
INSERT INTO _r (t, ok, detalle)
  SELECT 'T6 la fila sobrevive con school_id NULL y lo demás intacto',
         (school_id IS NULL AND channel = 'invitation' AND document = 'terms' AND version = '8.0'), ''
  FROM public.legal_acceptances WHERE user_id = (SELECT a FROM _p) AND version = '8.0';
-- La excepción del trigger es ESTRECHA: otros UPDATE siguen bloqueados.
DO $$ BEGIN
  UPDATE public.legal_acceptances SET school_id = (SELECT id FROM public.schools LIMIT 1) WHERE version = '8.0';
  INSERT INTO _r (t, ok, detalle) VALUES ('T6 NULL -> valor sigue bloqueado', false, 'actualizó');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO _r (t, ok, detalle) VALUES ('T6 NULL -> valor sigue bloqueado', true, '');
END $$;
INSERT INTO public.schools (name) VALUES ('__smoke_legal_acceptances_2__');
INSERT INTO public.legal_acceptances (user_id, document, version, channel, school_id)
  SELECT a, 'terms', '8.1', 'invitation', (SELECT id FROM public.schools WHERE name = '__smoke_legal_acceptances_2__') FROM _p;
DO $$ BEGIN
  UPDATE public.legal_acceptances SET school_id = NULL, channel = 'support' WHERE version = '8.1';
  INSERT INTO _r (t, ok, detalle) VALUES ('T6 SET NULL + cambiar otra columna sigue bloqueado', false, 'actualizó');
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO _r (t, ok, detalle) VALUES ('T6 SET NULL + cambiar otra columna sigue bloqueado', true, '');
END $$;

-- ───────── T7. Forma de la policy y de los GRANTs ─────────
INSERT INTO _r (t, ok, detalle)
  SELECT 'T7 UNA sola policy, SELECT, solo authenticated, auth.uid() envuelto',
         count(*) = 1 AND bool_and(cmd = 'SELECT' AND roles = '{authenticated}' AND qual ILIKE '%SELECT auth.uid()%'),
         string_agg(policyname || ' ' || cmd || ' ' || roles::text, '; ')
  FROM pg_policies WHERE schemaname = 'public' AND tablename = 'legal_acceptances';
INSERT INTO _r (t, ok, detalle)
  SELECT 'T7 anon sin ningún privilegio sobre la tabla',
         NOT (has_table_privilege('anon', 'public.legal_acceptances', 'SELECT')
              OR has_table_privilege('anon', 'public.legal_acceptances', 'INSERT')
              OR has_table_privilege('anon', 'public.legal_acceptances', 'UPDATE')
              OR has_table_privilege('anon', 'public.legal_acceptances', 'DELETE')), '';
INSERT INTO _r (t, ok, detalle)
  SELECT 'T7 authenticated solo SELECT',
         has_table_privilege('authenticated', 'public.legal_acceptances', 'SELECT')
         AND NOT has_table_privilege('authenticated', 'public.legal_acceptances', 'INSERT')
         AND NOT has_table_privilege('authenticated', 'public.legal_acceptances', 'UPDATE')
         AND NOT has_table_privilege('authenticated', 'public.legal_acceptances', 'DELETE')
         AND NOT has_table_privilege('authenticated', 'public.legal_acceptances', 'TRUNCATE'), '';
INSERT INTO _r (t, ok, detalle)
  SELECT 'T7 la función del trigger NO es ejecutable por anon ni authenticated',
         NOT has_function_privilege('anon', 'public.legal_acceptances_no_update()', 'EXECUTE')
         AND NOT has_function_privilege('authenticated', 'public.legal_acceptances_no_update()', 'EXECUTE'), '';
INSERT INTO _r (t, ok, detalle)
  SELECT 'T7 la función del trigger fija search_path (I4)',
         coalesce(proconfig::text ILIKE '%search_path%', false), coalesce(proconfig::text, 'sin proconfig')
  FROM pg_proc WHERE proname = 'legal_acceptances_no_update' AND pronamespace = 'public'::regnamespace;
INSERT INTO _r (t, ok, detalle)
  SELECT 'T7 RLS activada', relrowsecurity, '' FROM pg_class WHERE oid = 'public.legal_acceptances'::regclass;

-- ───────── Resultado ─────────
SELECT n, CASE WHEN ok THEN 'OK   ' ELSE 'FALLA' END AS res, t, left(coalesce(detalle, ''), 90) AS detalle FROM _r ORDER BY n;
SELECT count(*) AS pruebas, count(*) FILTER (WHERE NOT ok) AS fallos FROM _r;

ROLLBACK;
