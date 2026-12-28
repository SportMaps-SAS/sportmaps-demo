-- =============================================================================
-- 20261204212944_bateria_aspirantes_desde_convocatoria.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-05   Versión anterior: 20261204201118
-- Objetivo: que los aspirantes de una jornada de convocatoria no se tengan que
--   registrar uno por uno en la cancha.
--     a) bateria_traer_inscritos(jornada): trae a bateria_aspirantes a los
--        inscritos que llegaron por el bot a la convocatoria de la jornada
--        (school_signup_leads con source_detail.convocatoria, contrato de
--        _inscripcion_convocatoria_json, mig. 20261126141501).
--     b) bateria_registrar_aspirantes_lote(jornada, filas): la lista de la escuela
--        (Excel leído en el navegador), hasta 500 filas en una transacción.
--   Las dos son idempotentes: correrlas dos veces no duplica a nadie.
--
-- Decisiones (documentadas también en los COMMENT):
--   · lead_id (nuevo) en bateria_aspirantes, FK a school_signup_leads ON DELETE
--     SET NULL y UNIQUE (jornada_id, lead_id) parcial: el lead es la llave más
--     firme para «traer otra vez» (el teléfono puede no ser un número: el bot
--     guarda «wau-…» cuando WhatsApp no da el celular).
--   · Duplicado = misma jornada y: mismo lead_id; o mismo documento; o mismo
--     celular (últimos 10 dígitos) CON nombre compatible (igual, mismo primer
--     nombre o uno contenido en el otro: dos hermanos con el celular del acudiente
--     son dos aspirantes); o mismo nombre normalizado con el mismo año de
--     nacimiento (o sin año en alguno de los dos).
--     Si ya estaba: se COMPLETA lo que le falta (sexo, celular, documento,
--     posición, fecha, lead_id) sin pisar nada; si ya fue admitido y convertido,
--     no se toca.
--   · Fecha parcial: el bot casi siempre da solo el AÑO. fecha_nacimiento es date y
--     el baremo usa la edad en años (age()) y la categoría usa el año: se guarda
--     el 1 de julio de ese año y fecha_nacimiento_aprox = true. La categoría queda
--     exacta y la edad con error de ±1 año como máximo (nunca «falta_datos», que
--     dejaría al aspirante sin nivel). Una fecha exacta posterior (la lista de la
--     escuela) reemplaza la aproximada.
--   · Posición: el bot la guarda en school_signup_leads.respuestas->>'posicion'
--     como el TEXTO de la opción («Armador(a)», «Líbero», «Aún no tengo
--     posición»). Se traduce a position_key contra ficha_jugador_posiciones del
--     deporte (clave, nombre del club o sigla); lo que no corresponde queda null.
--   · Gate: _bateria_alcance(…, 'captura') = staff de ESA escuela + bateria_enabled;
--     jornada abierta y de tipo convocatoria. Lock por jornada (advisory) para
--     que dos personas trayendo a la vez no dupliquen.
-- =============================================================================
-- Recordatorios (CLAUDE.md):
--   · Inmutable: una vez commiteada no se edita ni se borra. Un fix va en una
--     migración NUEVA con timestamp posterior.
--   · Toda CREATE FUNCTION lleva SET search_path = pg_catalog, public, pg_temp.
--   · Las funciones nuevas nacen SIN EXECUTE (salvo dueño y service_role):
--     REVOKE ALL ON FUNCTION … FROM PUBLIC, anon;
--     GRANT EXECUTE ON FUNCTION … TO authenticated;   -- o la pantalla da 42501/403
--     anon solo con flujo público demostrado. SECURITY DEFINER no exime al caller.
--   · Helper que solo llama otra función SECURITY DEFINER: REVOKE ALL … FROM
--     PUBLIC, anon, authenticated y sin GRANT.
--   · RPC que recibe id de escuela/usuario: validar alcance del caller sobre ESE id.
--   · Estados/enums en tablas nuevas: text + CHECK, no CREATE TYPE.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. Columnas nuevas
-- =============================================================================
ALTER TABLE public.bateria_aspirantes
  ADD COLUMN IF NOT EXISTS lead_id uuid REFERENCES public.school_signup_leads(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fecha_nacimiento_aprox boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS bateria_aspirantes_jornada_lead_uq
  ON public.bateria_aspirantes (jornada_id, lead_id) WHERE lead_id IS NOT NULL;

COMMENT ON COLUMN public.bateria_aspirantes.lead_id IS
  'Inscripción del bot (school_signup_leads) de la que salió el aspirante (bateria_traer_inscritos). Única por jornada. (20261204212944)';
COMMENT ON COLUMN public.bateria_aspirantes.fecha_nacimiento_aprox IS
  'true = solo se conocía el AÑO: fecha_nacimiento es el 1 de julio de ese año (categoría exacta, edad ±1). Una fecha exacta la reemplaza. (20261204212944)';

-- =============================================================================
-- 2. Helpers internos (sin EXECUTE para nadie: los llama el dueño desde las RPC)
-- =============================================================================

-- Celular en dígitos (7–20) o NULL. Con letras («wau-CO.-…») no es un número.
CREATE OR REPLACE FUNCTION public._bateria_norm_tel(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
           WHEN p IS NULL OR p ~ '[A-Za-z]' THEN NULL
           WHEN char_length(regexp_replace(p, '[^0-9]', '', 'g')) BETWEEN 7 AND 20
             THEN regexp_replace(p, '[^0-9]', '', 'g')
         END;
$$;
REVOKE ALL ON FUNCTION public._bateria_norm_tel(text) FROM PUBLIC, anon, authenticated;

-- Documento sin puntos, guiones ni espacios, en mayúsculas (o NULL).
CREATE OR REPLACE FUNCTION public._bateria_norm_doc(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT nullif(upper(regexp_replace(coalesce(p, ''), '[^0-9A-Za-z]', '', 'g')), '');
$$;
REVOKE ALL ON FUNCTION public._bateria_norm_doc(text) FROM PUBLIC, anon, authenticated;

-- Texto de la opción del bot («Armador(a)», «Líbero») → position_key del deporte, o NULL.
-- Gana la posición del club sobre la plantilla SportMaps.
CREATE OR REPLACE FUNCTION public._bateria_posicion_de_texto(p_school uuid, p_sport text, p_texto text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH t AS (
    SELECT btrim(public._bateria_norm_nombre(regexp_replace(coalesce(p_texto, ''), '\([^)]*\)', '', 'g'))) AS x
  )
  SELECT p.position_key
    FROM public.ficha_jugador_posiciones p, t
   WHERE t.x <> ''
     AND p.sport_key = p_sport AND p.activo
     AND (p.school_id IS NULL OR p.school_id = p_school)
     AND (p.position_key = replace(t.x, ' ', '_')
          OR public._bateria_norm_nombre(p.nombre) = t.x
          OR public._bateria_norm_nombre(p.sigla) = t.x)
   ORDER BY (p.school_id IS NOT NULL) DESC
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._bateria_posicion_de_texto(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 'YYYY-MM-DD' válido entre 1930-01-01 y hoy → date; si no, NULL.
CREATE OR REPLACE FUNCTION public._bateria_fecha_segura(p text)
RETURNS date
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v date;
BEGIN
  IF p IS NULL OR p !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RETURN NULL;
  END IF;
  BEGIN
    v := p::date;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  IF v < DATE '1930-01-01' OR v > (now() AT TIME ZONE 'America/Bogota')::date THEN
    RETURN NULL;
  END IF;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public._bateria_fecha_segura(text) FROM PUBLIC, anon, authenticated;

-- Crea el aspirante o, si ya estaba (reglas de duplicado del encabezado), le completa
-- lo que falta sin pisar nada. Devuelve 'creado' | 'ya_estaba'. Datos ya validados.
CREATE OR REPLACE FUNCTION public._bateria_aspirante_alta(
  p_jornada public.bateria_jornadas, p_nombre text, p_nac date, p_nac_aprox boolean,
  p_sexo text, p_tel text, p_doc text, p_pos text, p_lead uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  a       public.bateria_aspirantes;
  v_norm  text := public._bateria_norm_nombre(p_nombre);
  v_tel10 text := CASE WHEN p_tel IS NOT NULL THEN right(p_tel, 10) END;
  v_doc   text := public._bateria_norm_doc(p_doc);
  v_anio  int  := CASE WHEN p_nac IS NOT NULL THEN extract(year FROM p_nac)::int END;
  v_aprox boolean := p_nac IS NOT NULL AND coalesce(p_nac_aprox, false);
BEGIN
  SELECT x.* INTO a
    FROM public.bateria_aspirantes x,
         LATERAL (SELECT public._bateria_norm_nombre(x.nombre) AS n) xn
   WHERE x.jornada_id = p_jornada.id
     AND (   (p_lead IS NOT NULL AND x.lead_id = p_lead)
          OR (v_doc IS NOT NULL AND public._bateria_norm_doc(x.documento) = v_doc)
          OR (v_tel10 IS NOT NULL
              AND right(regexp_replace(coalesce(x.telefono, ''), '[^0-9]', '', 'g'), 10) = v_tel10
              AND (xn.n = v_norm
                   OR split_part(xn.n, ' ', 1) = split_part(v_norm, ' ', 1)
                   OR position(xn.n IN v_norm) > 0
                   OR position(v_norm IN xn.n) > 0))
          OR (xn.n = v_norm
              AND (v_anio IS NULL OR x.fecha_nacimiento IS NULL
                   OR extract(year FROM x.fecha_nacimiento)::int = v_anio)))
   ORDER BY (p_lead IS NOT NULL AND x.lead_id = p_lead) DESC, x.created_at
   LIMIT 1
   FOR UPDATE OF x;

  IF FOUND THEN
    IF a.convertido_a IS NULL THEN
      UPDATE public.bateria_aspirantes u SET
        lead_id = COALESCE(u.lead_id,
                           CASE WHEN p_lead IS NOT NULL AND NOT EXISTS (
                                  SELECT 1 FROM public.bateria_aspirantes y
                                   WHERE y.jornada_id = p_jornada.id AND y.lead_id = p_lead)
                                THEN p_lead END),
        fecha_nacimiento = CASE
                             WHEN u.fecha_nacimiento IS NULL THEN p_nac
                             WHEN u.fecha_nacimiento_aprox AND p_nac IS NOT NULL AND NOT v_aprox THEN p_nac
                             ELSE u.fecha_nacimiento END,
        fecha_nacimiento_aprox = CASE
                             WHEN u.fecha_nacimiento IS NULL THEN v_aprox
                             WHEN u.fecha_nacimiento_aprox AND p_nac IS NOT NULL AND NOT v_aprox THEN false
                             ELSE u.fecha_nacimiento_aprox END,
        sexo         = COALESCE(u.sexo, p_sexo),
        telefono     = COALESCE(u.telefono, p_tel),
        documento    = COALESCE(u.documento, nullif(btrim(p_doc), '')),
        posicion_key = COALESCE(u.posicion_key, p_pos),
        updated_at   = now()
       WHERE u.id = a.id;
    END IF;
    RETURN 'ya_estaba';
  END IF;

  INSERT INTO public.bateria_aspirantes
    (school_id, jornada_id, nombre, fecha_nacimiento, fecha_nacimiento_aprox, sexo, telefono,
     documento, posicion_key, lead_id, created_by)
  VALUES
    (p_jornada.school_id, p_jornada.id, btrim(p_nombre), p_nac, v_aprox, p_sexo, p_tel,
     nullif(btrim(p_doc), ''), p_pos, p_lead, auth.uid());
  RETURN 'creado';
END;
$$;
REVOKE ALL ON FUNCTION public._bateria_aspirante_alta(public.bateria_jornadas, text, date, boolean, text, text, text, text, uuid)
  FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 3. Traer los inscritos del bot
-- =============================================================================
CREATE OR REPLACE FUNCTION public.bateria_traer_inscritos(p_jornada_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  j        public.bateria_jornadas;
  v_sport  text;
  v_titulo text;
  l        public.school_signup_leads;
  f        jsonb;
  v_oferta uuid;
  v_nom    text;
  v_anio   int;
  v_nac    date;
  v_aprox  boolean;
  v_hoy    date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_res    text;
  v_creados int := 0;
  v_ya      int := 0;
  v_sin     int := 0;
  v_total   int := 0;
  v_desc    int := 0;
BEGIN
  SELECT * INTO j FROM public.bateria_jornadas WHERE id = p_jornada_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'jornada_no_existe' USING ERRCODE = '22023';
  END IF;
  -- Gate ADENTRO (lo reconoce I7): staff de ESA escuela + bateria_enabled.
  PERFORM public._bateria_alcance(j.school_id, NULL, NULL, NULL, 'captura');
  IF j.estado <> 'abierta' THEN
    RAISE EXCEPTION 'jornada_cerrada' USING ERRCODE = '22023';
  END IF;
  IF j.tipo <> 'convocatoria' THEN
    RAISE EXCEPTION 'jornada_no_es_convocatoria' USING ERRCODE = '22023';
  END IF;
  -- Dos personas trayendo/subiendo a la vez no duplican: una espera a la otra.
  PERFORM pg_advisory_xact_lock(hashtextextended('bateria_aspirantes:' || j.id::text, 0));
  IF j.bot_oferta_id IS NULL THEN
    RAISE EXCEPTION 'jornada_sin_convocatoria_del_bot' USING ERRCODE = '22023';
  END IF;
  SELECT o.titulo INTO v_titulo FROM public.bot_ofertas o WHERE o.id = j.bot_oferta_id AND o.school_id = j.school_id;
  v_sport := (SELECT d.sport_key FROM public.bateria_definiciones d WHERE d.id = j.bateria_id);

  FOR l IN
    SELECT x.* FROM public.school_signup_leads x
     WHERE x.school_id = j.school_id
       AND x.source_detail->>'quiere' = 'convocatoria'
     ORDER BY x.created_at, x.id
  LOOP
    f := public._inscripcion_convocatoria_json(l);
    v_oferta := nullif(f->>'oferta_id', '')::uuid;
    -- Esta convocatoria: por oferta_id; los leads viejos o cargados a mano sin id, por título.
    CONTINUE WHEN NOT (
      v_oferta IS NOT DISTINCT FROM j.bot_oferta_id
      OR (v_oferta IS NULL AND v_titulo IS NOT NULL
          AND public._bateria_norm_nombre(f->>'convocatoria') = public._bateria_norm_nombre(v_titulo)));
    IF f->>'estado_inscripcion' = 'descartada' THEN
      v_desc := v_desc + 1;
      CONTINUE;
    END IF;
    v_total := v_total + 1;

    v_nom := left(btrim(coalesce(f->>'deportista', '')), 140);
    IF char_length(v_nom) < 2 THEN
      v_sin := v_sin + 1;
      CONTINUE;
    END IF;

    -- Fecha exacta si el bot la tiene; si solo el año, 1 de julio (aprox).
    v_nac := NULL;
    v_aprox := false;
    IF l.birth_date IS NOT NULL AND l.birth_date BETWEEN DATE '1930-01-01' AND v_hoy THEN
      v_nac := l.birth_date;
    ELSE
      v_anio := nullif(f->>'anio_nacimiento', '')::int;
      IF v_anio BETWEEN 1930 AND extract(year FROM v_hoy)::int THEN
        v_nac := make_date(v_anio, 7, 1);
        v_aprox := true;
      END IF;
    END IF;

    v_res := public._bateria_aspirante_alta(
      j, v_nom, v_nac, v_aprox,
      public._bateria_norm_sexo(f->>'genero'),
      public._bateria_norm_tel(f->>'telefono'),
      NULL,
      public._bateria_posicion_de_texto(j.school_id, v_sport, l.respuestas->>'posicion'),
      l.id);
    IF v_res = 'creado' THEN v_creados := v_creados + 1; ELSE v_ya := v_ya + 1; END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'creados', v_creados, 'ya_estaban', v_ya, 'sin_datos', v_sin, 'total', v_total,
    'descartadas', v_desc);
END;
$$;
COMMENT ON FUNCTION public.bateria_traer_inscritos(uuid) IS
  'Trae a bateria_aspirantes los inscritos del bot a la convocatoria de la jornada (bot_oferta_id; leads sin oferta_id, por título). Excluye descartadas. Idempotente (lead_id / documento / celular+nombre / nombre+año). Año suelto = 1 de julio con fecha_nacimiento_aprox. Posición desde respuestas.posicion. Staff de la escuela, jornada abierta de convocatoria. Devuelve {creados, ya_estaban, sin_datos, total, descartadas}. (20261204212944)';
REVOKE ALL ON FUNCTION public.bateria_traer_inscritos(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bateria_traer_inscritos(uuid) TO authenticated;

-- =============================================================================
-- 4. Subir la lista de la escuela (máx. 500 filas)
-- =============================================================================
-- p_filas: [{fila?, nombre, fecha_nacimiento? 'YYYY-MM-DD', anio?, sexo?, telefono?,
--            documento?, posicion_key?}]. Las filas con error NO se crean y vuelven en
-- errores[{fila, motivo}]; las buenas se crean en la misma transacción.
CREATE OR REPLACE FUNCTION public.bateria_registrar_aspirantes_lote(p_jornada_id uuid, p_filas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  j        public.bateria_jornadas;
  v_sport  text;
  r        record;
  e        jsonb;
  v_fila   int;
  v_mot    text[];
  v_nom    text;
  v_sexo   text;
  v_nac    date;
  v_aprox  boolean;
  v_anio   text;
  v_tel    text;
  v_doc    text;
  v_pos    text;
  v_hoy    date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_res    text;
  v_creados int := 0;
  v_ya      int := 0;
  v_errores jsonb := '[]'::jsonb;
BEGIN
  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' THEN
    RAISE EXCEPTION 'filas_invalidas' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_filas) > 500 THEN
    RAISE EXCEPTION 'maximo_500_filas' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO j FROM public.bateria_jornadas WHERE id = p_jornada_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'jornada_no_existe' USING ERRCODE = '22023';
  END IF;
  -- Gate ADENTRO (lo reconoce I7): staff de ESA escuela + bateria_enabled.
  PERFORM public._bateria_alcance(j.school_id, NULL, NULL, NULL, 'captura');
  IF j.estado <> 'abierta' THEN
    RAISE EXCEPTION 'jornada_cerrada' USING ERRCODE = '22023';
  END IF;
  IF j.tipo <> 'convocatoria' THEN
    RAISE EXCEPTION 'jornada_no_es_convocatoria' USING ERRCODE = '22023';
  END IF;
  -- Dos personas trayendo/subiendo a la vez no duplican: una espera a la otra.
  PERFORM pg_advisory_xact_lock(hashtextextended('bateria_aspirantes:' || j.id::text, 0));
  v_sport := (SELECT d.sport_key FROM public.bateria_definiciones d WHERE d.id = j.bateria_id);

  FOR r IN SELECT t.elem, t.ord FROM jsonb_array_elements(p_filas) WITH ORDINALITY AS t(elem, ord) LOOP
    e := r.elem;
    v_fila := CASE WHEN jsonb_typeof(e) = 'object' AND e->>'fila' ~ '^\d{1,6}$' THEN (e->>'fila')::int ELSE r.ord::int END;
    IF jsonb_typeof(e) <> 'object' THEN
      v_errores := v_errores || jsonb_build_object('fila', v_fila, 'motivo', 'Fila sin datos');
      CONTINUE;
    END IF;
    v_mot := ARRAY[]::text[];

    v_nom := btrim(coalesce(e->>'nombre', ''));
    IF char_length(v_nom) < 2 THEN
      v_mot := array_append(v_mot, 'Falta el nombre');
    ELSIF char_length(v_nom) > 140 THEN
      v_mot := array_append(v_mot, 'El nombre pasa de 140 letras');
    END IF;

    v_sexo := NULL;
    IF nullif(btrim(coalesce(e->>'sexo', '')), '') IS NOT NULL THEN
      v_sexo := public._bateria_norm_sexo(e->>'sexo');
      IF v_sexo IS NULL THEN
        v_mot := array_append(v_mot, 'Sexo no reconocido (usa M o F)');
      END IF;
    END IF;

    v_nac := NULL;
    v_aprox := false;
    IF nullif(btrim(coalesce(e->>'fecha_nacimiento', '')), '') IS NOT NULL THEN
      v_nac := public._bateria_fecha_segura(btrim(e->>'fecha_nacimiento'));
      IF v_nac IS NULL THEN
        v_mot := array_append(v_mot, 'Fecha de nacimiento inválida');
      END IF;
    ELSE
      v_anio := nullif(btrim(coalesce(e->>'anio', '')), '');
      IF v_anio IS NOT NULL THEN
        IF v_anio ~ '^\d{4}$' AND v_anio::int BETWEEN 1930 AND extract(year FROM v_hoy)::int THEN
          v_nac := make_date(v_anio::int, 7, 1);
          v_aprox := true;
        ELSE
          v_mot := array_append(v_mot, 'Año de nacimiento inválido');
        END IF;
      END IF;
    END IF;

    v_tel := NULL;
    IF nullif(btrim(coalesce(e->>'telefono', '')), '') IS NOT NULL THEN
      v_tel := public._bateria_norm_tel(e->>'telefono');
      IF v_tel IS NULL THEN
        v_mot := array_append(v_mot, 'Teléfono inválido');
      END IF;
    END IF;

    v_doc := nullif(btrim(coalesce(e->>'documento', '')), '');
    IF v_doc IS NOT NULL AND char_length(v_doc) > 30 THEN
      v_mot := array_append(v_mot, 'El documento pasa de 30 caracteres');
    END IF;

    v_pos := nullif(btrim(coalesce(e->>'posicion_key', '')), '');
    IF v_pos IS NOT NULL AND NOT public._ficha_jugador_posicion_existe(j.school_id, v_sport, v_pos) THEN
      v_mot := array_append(v_mot, ('Posición desconocida: ' || left(v_pos, 40)));
    END IF;

    IF cardinality(v_mot) > 0 THEN
      v_errores := v_errores || jsonb_build_object('fila', v_fila, 'motivo', array_to_string(v_mot, '; '));
      CONTINUE;
    END IF;

    v_res := public._bateria_aspirante_alta(j, v_nom, v_nac, v_aprox, v_sexo, v_tel, v_doc, v_pos, NULL);
    IF v_res = 'creado' THEN v_creados := v_creados + 1; ELSE v_ya := v_ya + 1; END IF;
  END LOOP;

  RETURN jsonb_build_object('creados', v_creados, 'ya_estaban', v_ya, 'errores', v_errores);
END;
$$;
COMMENT ON FUNCTION public.bateria_registrar_aspirantes_lote(uuid, jsonb) IS
  'Lista de aspirantes de la escuela (Excel leído en el navegador), máx. 500 filas, una transacción. Valida cada fila (nombre, sexo M/F, fecha o año, celular, documento, posicion_key del deporte); las malas vuelven en errores[{fila, motivo}] y no se crean. Misma deduplicación que bateria_traer_inscritos. Staff de la escuela, jornada abierta de convocatoria. (20261204212944)';
REVOKE ALL ON FUNCTION public.bateria_registrar_aspirantes_lote(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bateria_registrar_aspirantes_lote(uuid, jsonb) TO authenticated;

COMMIT;
