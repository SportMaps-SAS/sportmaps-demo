-- =============================================================================
-- 20261205071237_bateria_traer_inscritos_por_sede.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-05   Versión anterior: 20261204225735
-- Objetivo: que «Traer inscritos» (bateria_traer_inscritos, mig. 20261204212944)
--   reconozca las inscripciones del FORMATO VIEJO del bot: antes del 2026-12-02 el
--   bot guardaba en source_detail.convocatoria solo {sede, anio, genero, estado} —
--   sin oferta_id ni titulo— y _inscripcion_convocatoria_json devuelve como
--   «convocatoria» la categoría (suggested_category, p. ej. «Mayores Femenino
--   (Norte)»). Ni el oferta_id ni el título casan y la inscripción nunca llegaba a
--   la jornada (Monster 2026-12-05: 4 inscritas pasadas a mano).
--
-- Regla nueva (solo cuando el lead no trae oferta_id NI casa por título):
--   · Casa por SEDE (bot_ofertas.sede de la oferta de la jornada vs. la sede del
--     lead, normalizadas) si NINGUNA otra convocatoria no-borrador de la escuela
--     tiene esa sede, y si la «convocatoria» del lead no es el título de otra oferta.
--   · Si la sede la comparten dos+ convocatorias (Monster: Sede Norte = Superliga y
--     grupos de formación) NO se adivina: se cuenta en sede_ambigua para que la
--     pantalla lo diga, y se pasan a mano.
--   Todo lo demás (gate, idempotencia, fechas, posición) queda igual.
-- =============================================================================
-- Recordatorios (CLAUDE.md):
--   · Inmutable: una vez commiteada no se edita ni se borra.
--   · Toda CREATE FUNCTION lleva SET search_path = pg_catalog, public, pg_temp.
--   · REVOKE ALL … FROM PUBLIC, anon, authenticated + GRANT EXECUTE … TO authenticated.
--   · RPC que recibe id: el gate va ADENTRO (_bateria_alcance sobre la escuela de ESA jornada).
-- =============================================================================

BEGIN;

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
  v_sede   text;
  v_sede_unica boolean;
  v_es_esta boolean;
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
  v_ambig   int := 0;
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
  SELECT o.titulo, nullif(public._bateria_norm_nombre(o.sede), '')
    INTO v_titulo, v_sede
    FROM public.bot_ofertas o WHERE o.id = j.bot_oferta_id AND o.school_id = j.school_id;
  -- La sede solo identifica la convocatoria si ninguna otra de la escuela (no borrador)
  -- comparte esa sede: si hay dos, no se adivina.
  v_sede_unica := v_sede IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.bot_ofertas o2
     WHERE o2.school_id = j.school_id AND o2.tipo = 'convocatoria' AND o2.estado <> 'borrador'
       AND o2.id <> j.bot_oferta_id
       AND public._bateria_norm_nombre(o2.sede) = v_sede);
  v_sport := (SELECT d.sport_key FROM public.bateria_definiciones d WHERE d.id = j.bateria_id);

  FOR l IN
    SELECT x.* FROM public.school_signup_leads x
     WHERE x.school_id = j.school_id
       AND x.source_detail->>'quiere' = 'convocatoria'
     ORDER BY x.created_at, x.id
  LOOP
    f := public._inscripcion_convocatoria_json(l);
    v_oferta := nullif(f->>'oferta_id', '')::uuid;
    -- Esta convocatoria: por oferta_id; los leads sin id, por título; y los del formato
    -- viejo del bot (solo guardaban la sede y la categoría), por sede si es inequívoca y
    -- el título no es el de OTRA convocatoria de la escuela.
    IF v_oferta IS NOT NULL THEN
      v_es_esta := v_oferta = j.bot_oferta_id;
    ELSIF v_titulo IS NOT NULL
          AND public._bateria_norm_nombre(f->>'convocatoria') = public._bateria_norm_nombre(v_titulo) THEN
      v_es_esta := true;
    ELSIF v_sede IS NOT NULL
          AND public._bateria_norm_nombre(f->>'sede') = v_sede
          AND NOT EXISTS (
            SELECT 1 FROM public.bot_ofertas o3
             WHERE o3.school_id = j.school_id AND o3.tipo = 'convocatoria'
               AND public._bateria_norm_nombre(o3.titulo) = public._bateria_norm_nombre(f->>'convocatoria')) THEN
      IF NOT v_sede_unica THEN
        -- Solo cuenta si todavía no está en la jornada (pasada a mano): esas no son pendientes.
        IF f->>'estado_inscripcion' <> 'descartada'
           AND NOT EXISTS (SELECT 1 FROM public.bateria_aspirantes x WHERE x.jornada_id = j.id AND x.lead_id = l.id) THEN
          v_ambig := v_ambig + 1;
        END IF;
        CONTINUE;
      END IF;
      v_es_esta := true;
    ELSE
      v_es_esta := false;
    END IF;
    CONTINUE WHEN NOT v_es_esta;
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
    'descartadas', v_desc, 'sede_ambigua', v_ambig);
END;
$$;
COMMENT ON FUNCTION public.bateria_traer_inscritos(uuid) IS
  'Trae a bateria_aspirantes los inscritos del bot a la convocatoria de la jornada (bot_oferta_id; leads sin oferta_id, por título; formato viejo con solo la sede, por sede si ninguna otra convocatoria activa la comparte — si la comparte, no se adivina y se cuenta en sede_ambigua). Excluye descartadas. Idempotente (lead_id / documento / celular+nombre / nombre+año). Año suelto = 1 de julio con fecha_nacimiento_aprox. Posición desde respuestas.posicion. Staff de la escuela, jornada abierta de convocatoria. Devuelve {creados, ya_estaban, sin_datos, total, descartadas, sede_ambigua}. (20261205071237; antes 20261204212944)';
REVOKE ALL ON FUNCTION public.bateria_traer_inscritos(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bateria_traer_inscritos(uuid) TO authenticated;

COMMIT;
