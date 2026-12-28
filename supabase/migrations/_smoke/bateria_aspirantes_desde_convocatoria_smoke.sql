-- ============================================================
-- SMOKE TEST — bateria_aspirantes_desde_convocatoria (migración 20261204212944).
-- NO es una migración. Requiere la migración aplicada en la base de ensayo.
--
--   psql "$SUPABASE_DB_URL" -f supabase/migrations/_smoke/bateria_aspirantes_desde_convocatoria_smoke.sql
--
-- Todo pasa dentro de UNA transacción con una ESCUELA FICTICIA y termina con
-- RAISE EXCEPTION 'ENSAYO_REVERTIDO': si llega a ese error, todos los casos pasaron
-- y no queda nada escrito. Cualquier otro error = un caso falló (se ve en el texto).
-- Usa tres perfiles existentes (dueño, entrenador, alguien de afuera) solo como
-- identidades: no se les cambia nada fuera de la escuela ficticia.
--
-- Casos:
--   traer_inscritos: sin sesión / de afuera (42501); flag apagado; jornada sin
--   bot_oferta_id; jornada no convocatoria; trae solo los de ESA oferta (y el viejo
--   sin oferta_id por título), excluye descartada y la de otra oferta; sexo desde
--   genero; año suelto → 1 de julio + aprox; posición «Armador(a)» → armador y
--   «Aún no tengo posición» → null; celular «wau-…» → null; sin nombre → sin_datos;
--   segunda corrida idempotente; el entrenador (staff) también puede.
--   lote: >500 filas; no array; validación por fila (nombre, sexo, fecha, año,
--   posición, teléfono); dedupe contra lo traído (mismo celular + mismo nombre) y
--   dentro del mismo lote; hermanos con el mismo celular = dos aspirantes; fecha
--   exacta reemplaza la aproximada; jornada cerrada.
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.espera_error(p_sql text, p_code text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF position(p_code IN SQLERRM) = 0 THEN
      RAISE EXCEPTION 'ASSERT: se esperaba % y llegó: %', p_code, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'ASSERT: se esperaba el error % y la llamada pasó', p_code;
END $$;

CREATE FUNCTION pg_temp.como(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
END $$;

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ASSERT: %', p_msg;
  END IF;
END $$;

DO $$
DECLARE
  v_owner uuid; v_coach uuid; v_otro uuid;
  s uuid;
  v_def uuid; v_oferta uuid; v_oferta2 uuid;
  v_j uuid; v_j_sin uuid; v_j_trim uuid;
  r jsonb;
  a public.bateria_aspirantes;
  v_filas jsonb;
BEGIN
  -- Identidades: tres perfiles distintos cualquiera.
  SELECT id INTO v_owner FROM public.profiles ORDER BY created_at LIMIT 1;
  SELECT id INTO v_coach FROM public.profiles WHERE id <> v_owner ORDER BY created_at LIMIT 1;
  SELECT id INTO v_otro  FROM public.profiles WHERE id NOT IN (v_owner, v_coach)
     AND coalesce(role::text, '') NOT IN ('admin', 'super_admin') ORDER BY created_at LIMIT 1;
  PERFORM pg_temp.ok(v_otro IS NOT NULL, 'hacen falta 3 perfiles en la base');

  -- Escuela ficticia (INSERT como dueño de la sesión psql: sin RLS).
  INSERT INTO public.schools (name, owner_id) VALUES ('SMOKE Batería Aspirantes', v_owner) RETURNING id INTO s;
  INSERT INTO public.school_settings (school_id, bateria_enabled) VALUES (s, true)
    ON CONFLICT (school_id) DO UPDATE SET bateria_enabled = true;
  INSERT INTO public.school_members (school_id, profile_id, role, status) VALUES (s, v_coach, 'coach', 'active');

  INSERT INTO public.bateria_definiciones (school_id, nombre, sport_key, estado)
    VALUES (s, 'SMOKE batería', 'voleibol', 'activa') RETURNING id INTO v_def;
  INSERT INTO public.bot_ofertas (school_id, tipo, titulo, estado)
    VALUES (s, 'convocatoria', 'SMOKE Convocatoria Norte', 'activa') RETURNING id INTO v_oferta;
  INSERT INTO public.bot_ofertas (school_id, tipo, titulo, estado)
    VALUES (s, 'convocatoria', 'SMOKE Convocatoria Sur', 'activa') RETURNING id INTO v_oferta2;

  INSERT INTO public.bateria_jornadas (school_id, bateria_id, version, tipo, nombre, temporada, fecha_inicio, bot_oferta_id)
    VALUES (s, v_def, 1, 'convocatoria', 'SMOKE convocatoria norte', 2026, current_date, v_oferta) RETURNING id INTO v_j;
  INSERT INTO public.bateria_jornadas (school_id, bateria_id, version, tipo, nombre, temporada, fecha_inicio)
    VALUES (s, v_def, 1, 'convocatoria', 'SMOKE convocatoria sin bot', 2026, current_date) RETURNING id INTO v_j_sin;
  INSERT INTO public.bateria_jornadas (school_id, bateria_id, version, tipo, nombre, temporada, fecha_inicio)
    VALUES (s, v_def, 1, 'trimestre', 'SMOKE trimestre', 2026, current_date) RETURNING id INTO v_j_trim;

  -- Inscritos del bot.
  INSERT INTO public.school_signup_leads (school_id, source_slug, full_name, phone, how_heard, status, respuestas, source_detail) VALUES
    -- 1) año suelto, femenino, Armador(a)
    (s, 'smoke', 'Mariana Gómez Rojas', '3001112233', 'whatsapp', 'new', '{"posicion":"Armador(a)"}',
     jsonb_build_object('quiere','convocatoria','convocatoria', jsonb_build_object('oferta_id', v_oferta, 'titulo','SMOKE Convocatoria Norte','anio',2011,'genero','femenino','estado','pendiente'))),
    -- 2) celular de WhatsApp sin número, sin posición
    (s, 'smoke', 'Juan Pablo Ruiz', 'wau-CO.-b-c-a-a-b', 'whatsapp', 'new', '{"posicion":"Aún no tengo posición"}',
     jsonb_build_object('quiere','convocatoria','convocatoria', jsonb_build_object('oferta_id', v_oferta, 'anio',2010,'genero','masculino','estado','confirmada'))),
    -- 3) descartada: no entra
    (s, 'smoke', 'Pedro Descartado', '3009990000', 'whatsapp', 'new', NULL,
     jsonb_build_object('quiere','convocatoria','convocatoria', jsonb_build_object('oferta_id', v_oferta, 'estado','descartada'))),
    -- 4) otra oferta: no entra
    (s, 'smoke', 'Laura Sur', '3008887777', 'whatsapp', 'new', NULL,
     jsonb_build_object('quiere','convocatoria','convocatoria', jsonb_build_object('oferta_id', v_oferta2, 'estado','pendiente'))),
    -- 5) lead viejo sin oferta_id, por título; fecha exacta en birth_date
    (s, 'smoke', 'Sofía Antigua', '3007776666', 'whatsapp', 'new', '{"posicion":"Líbero"}',
     jsonb_build_object('quiere','convocatoria','convocatoria', jsonb_build_object('titulo','smoke convocatoria NORTE','estado','pagada'))),
    -- 6) sin nombre útil
    (s, 'smoke', 'X', '3006665555', 'whatsapp', 'new', NULL,
     jsonb_build_object('quiere','convocatoria','convocatoria', jsonb_build_object('oferta_id', v_oferta, 'estado','pendiente')));
  UPDATE public.school_signup_leads SET birth_date = DATE '2012-03-14' WHERE school_id = s AND full_name = 'Sofía Antigua';

  -- ── Gates ──────────────────────────────────────────────────────────────────
  PERFORM pg_temp.como(NULL);
  PERFORM pg_temp.espera_error(format('select public.bateria_traer_inscritos(%L)', v_j), 'auth_required');
  PERFORM pg_temp.como(v_otro);
  PERFORM pg_temp.espera_error(format('select public.bateria_traer_inscritos(%L)', v_j), 'sin_permiso');
  PERFORM pg_temp.espera_error(format('select public.bateria_registrar_aspirantes_lote(%L, ''[{"nombre":"X Y"}]'')', v_j), 'sin_permiso');
  PERFORM pg_temp.como(v_owner);
  PERFORM pg_temp.espera_error(format('select public.bateria_traer_inscritos(%L)', v_j_sin), 'jornada_sin_convocatoria_del_bot');
  PERFORM pg_temp.espera_error(format('select public.bateria_traer_inscritos(%L)', v_j_trim), 'jornada_no_es_convocatoria');
  PERFORM pg_temp.espera_error(format('select public.bateria_traer_inscritos(%L)', gen_random_uuid()), 'jornada_no_existe');
  UPDATE public.school_settings SET bateria_enabled = false WHERE school_id = s;
  PERFORM pg_temp.espera_error(format('select public.bateria_traer_inscritos(%L)', v_j), 'bateria_no_habilitada');
  UPDATE public.school_settings SET bateria_enabled = true WHERE school_id = s;

  -- ── Traer ──────────────────────────────────────────────────────────────────
  r := public.bateria_traer_inscritos(v_j);
  PERFORM pg_temp.ok(r = jsonb_build_object('creados',3,'ya_estaban',0,'sin_datos',1,'total',4,'descartadas',1),
                     'primera corrida: ' || r::text);

  SELECT * INTO a FROM public.bateria_aspirantes WHERE jornada_id = v_j AND nombre = 'Mariana Gómez Rojas';
  PERFORM pg_temp.ok(a.sexo = 'F' AND a.fecha_nacimiento = DATE '2011-07-01' AND a.fecha_nacimiento_aprox
                     AND a.posicion_key = 'armador' AND a.telefono = '3001112233' AND a.lead_id IS NOT NULL,
                     'Mariana mal traída: ' || row_to_json(a)::text);
  SELECT * INTO a FROM public.bateria_aspirantes WHERE jornada_id = v_j AND nombre = 'Juan Pablo Ruiz';
  PERFORM pg_temp.ok(a.sexo = 'M' AND a.telefono IS NULL AND a.posicion_key IS NULL, 'Juan Pablo mal traído: ' || row_to_json(a)::text);
  SELECT * INTO a FROM public.bateria_aspirantes WHERE jornada_id = v_j AND nombre = 'Sofía Antigua';
  PERFORM pg_temp.ok(a.fecha_nacimiento = DATE '2012-03-14' AND NOT a.fecha_nacimiento_aprox AND a.posicion_key = 'libero',
                     'Sofía (por título, fecha exacta) mal traída: ' || row_to_json(a)::text);
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.bateria_aspirantes WHERE jornada_id = v_j AND nombre IN ('Pedro Descartado','Laura Sur')),
                     'entró una descartada o de otra oferta');

  -- Idempotente, y el entrenador también puede.
  PERFORM pg_temp.como(v_coach);
  r := public.bateria_traer_inscritos(v_j);
  PERFORM pg_temp.ok((r->>'creados')::int = 0 AND (r->>'ya_estaban')::int = 3, 'segunda corrida duplicó: ' || r::text);
  PERFORM pg_temp.ok((SELECT count(*) FROM public.bateria_aspirantes WHERE jornada_id = v_j) = 3, 'quedaron más de 3 aspirantes');

  -- ── Lote ───────────────────────────────────────────────────────────────────
  PERFORM pg_temp.espera_error(format('select public.bateria_registrar_aspirantes_lote(%L, ''{}'')', v_j), 'filas_invalidas');
  SELECT jsonb_agg(jsonb_build_object('nombre', 'N ' || g)) INTO v_filas FROM generate_series(1, 501) g;
  PERFORM pg_temp.espera_error(format('select public.bateria_registrar_aspirantes_lote(%L, %L::jsonb)', v_j, v_filas), 'maximo_500_filas');

  r := public.bateria_registrar_aspirantes_lote(v_j, jsonb_build_array(
    -- ya estaba (mismo celular, mismo nombre): completa la fecha exacta y el documento
    jsonb_build_object('fila', 2, 'nombre', 'Mariana Gomez Rojas', 'fecha_nacimiento', '2011-05-20', 'telefono', '+57 300 111 2233', 'documento', '1.000.111'),
    -- nueva, hermana con el mismo celular de Mariana: es OTRA persona
    jsonb_build_object('fila', 3, 'nombre', 'Valentina Gómez Rojas', 'anio', 2014, 'sexo', 'f', 'telefono', '3001112233', 'posicion_key', 'punta'),
    -- nueva y repetida dentro del mismo lote
    jsonb_build_object('fila', 4, 'nombre', 'Andrés Lote', 'sexo', 'M', 'documento', '555'),
    jsonb_build_object('fila', 5, 'nombre', 'Andres  Lote', 'documento', '5-5-5'),
    -- errores
    jsonb_build_object('fila', 6, 'nombre', 'A'),
    jsonb_build_object('fila', 7, 'nombre', 'Sexo Raro', 'sexo', 'x'),
    jsonb_build_object('fila', 8, 'nombre', 'Fecha Mala', 'fecha_nacimiento', '2011-02-30'),
    jsonb_build_object('fila', 9, 'nombre', 'Año Malo', 'anio', '1800'),
    jsonb_build_object('fila', 10, 'nombre', 'Pos Mala', 'posicion_key', 'delantero'),
    jsonb_build_object('fila', 11, 'nombre', 'Tel Malo', 'telefono', '12'),
    '"no es objeto"'::jsonb));  -- sin «fila»: toma su posición (11)
  PERFORM pg_temp.ok((r->>'creados')::int = 2 AND (r->>'ya_estaban')::int = 2 AND jsonb_array_length(r->'errores') = 7,
                     'lote: ' || r::text);
  PERFORM pg_temp.ok((SELECT jsonb_agg((x->>'fila')::int ORDER BY (x->>'fila')::int) FROM jsonb_array_elements(r->'errores') x)
                     = '[6,7,8,9,10,11,11]'::jsonb, 'filas con error: ' || (r->'errores')::text);

  SELECT * INTO a FROM public.bateria_aspirantes WHERE jornada_id = v_j AND nombre = 'Mariana Gómez Rojas';
  PERFORM pg_temp.ok(a.fecha_nacimiento = DATE '2011-05-20' AND NOT a.fecha_nacimiento_aprox AND a.documento = '1.000.111',
                     'la fecha exacta no reemplazó la aproximada: ' || row_to_json(a)::text);
  SELECT * INTO a FROM public.bateria_aspirantes WHERE jornada_id = v_j AND nombre = 'Valentina Gómez Rojas';
  PERFORM pg_temp.ok(a.fecha_nacimiento = DATE '2014-07-01' AND a.fecha_nacimiento_aprox AND a.sexo = 'F' AND a.posicion_key = 'punta',
                     'Valentina mal creada: ' || coalesce(row_to_json(a)::text, 'no existe'));
  PERFORM pg_temp.ok((SELECT count(*) FROM public.bateria_aspirantes WHERE jornada_id = v_j) = 5, 'total de aspirantes distinto de 5');

  -- Jornada cerrada.
  UPDATE public.bateria_jornadas SET estado = 'cerrada' WHERE id = v_j;
  PERFORM pg_temp.espera_error(format('select public.bateria_traer_inscritos(%L)', v_j), 'jornada_cerrada');
  PERFORM pg_temp.espera_error(format('select public.bateria_registrar_aspirantes_lote(%L, ''[{"nombre":"X Y"}]'')', v_j), 'jornada_cerrada');

  -- Permisos: nada para anon.
  PERFORM pg_temp.ok(NOT has_function_privilege('anon', 'public.bateria_traer_inscritos(uuid)', 'EXECUTE'), 'anon puede traer');
  PERFORM pg_temp.ok(NOT has_function_privilege('anon', 'public.bateria_registrar_aspirantes_lote(uuid, jsonb)', 'EXECUTE'), 'anon puede subir lote');
  PERFORM pg_temp.ok(has_function_privilege('authenticated', 'public.bateria_traer_inscritos(uuid)', 'EXECUTE'), 'authenticated sin EXECUTE (traer)');
  PERFORM pg_temp.ok(has_function_privilege('authenticated', 'public.bateria_registrar_aspirantes_lote(uuid, jsonb)', 'EXECUTE'), 'authenticated sin EXECUTE (lote)');
  PERFORM pg_temp.ok(NOT has_function_privilege('authenticated', 'public._bateria_aspirante_alta(public.bateria_jornadas, text, date, boolean, text, text, text, text, uuid)', 'EXECUTE'),
                     'authenticated puede llamar el helper interno');

  RAISE EXCEPTION 'ENSAYO_REVERTIDO';
END $$;

ROLLBACK;
