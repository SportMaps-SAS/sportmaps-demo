-- =============================================================================
-- 20261204133341_bateria_f2c_f5_f6.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-04   Versión anterior: 20261204114102
-- Ensayada en PRODUCCIÓN dentro de una transacción que siempre aborta (Docker del
-- gemelo caído): 34/34 casos (familia solo con resultado cerrado, crear/editar con
-- versión, habilitar, documentos solo staff, caché deny-all, 0 invariantes).
-- =============================================================================
-- Objetivo: Batería de pruebas · F2c + F5 + F6 (spec docs/specs/bateria-de-pruebas.md §8.3, §10 F5/F6, §9b).
--   F2c) La familia lee la DEFINICIÓN (batería, pruebas, baremo) y las JORNADAS de una
--        batería SOLO si su hijo (o ella, adulto) tiene ahí un resultado CERRADO y la
--        batería es visible_familia. Así el informe muestra los nombres reales de las
--        pruebas y el progreso entre jornadas (hoy usa un catálogo de respaldo y no ve
--        el progreso). Policies PERMISIVAS NUEVAS solo de SELECT (se suman con OR a las
--        del staff, que no cambian). Helper SECURITY DEFINER sin recursión.
--   F5)  bateria_guardar_definicion(): crear / editar una batería y sus pruebas en UNA
--        transacción (admin). Si la batería ya tiene resultados y cambian las pruebas,
--        sube version. Nunca borra una prueba con mediciones: la apaga (activo=false).
--        bateria_habilitar(): el admin de ESA escuela enciende o apaga el módulo
--        (incluido en todos los planes, D11).
--   F6)  Archivos subidos para la IA (§9b.4): bucket PRIVADO bateria-documentos (sin
--        policies en storage.objects: solo el BFF con service_role sube y lee) y la tabla
--        bateria_documentos (metadatos; RLS: el staff de la escuela lee; nadie escribe
--        directo). Caché de respuestas de la IA: bateria_ia_cache (deny-all, solo BFF).
--        El cupo de IA es el de la pizarra (tactical_ai_reserve / settle, D14): sin DDL.
--
-- RLS: helpers de POLICY con GRANT EXECUTE a authenticated; RPCs con alcance ADENTRO;
--   anon sin nada. Nada usa user_school_ids() para escribir (I2).
-- RADIO: 4 policies SELECT nuevas sobre tablas de la batería (staff sin cambios); 2
--   tablas nuevas vacías; 1 bucket nuevo vacío. Nada toca cobros ni datos de otros
--   módulos.
-- ROLLBACK: DROP POLICY *_familia_select; DROP FUNCTION bateria_familia_ve_bateria,
--   bateria_guardar_definicion, bateria_habilitar; DROP TABLE bateria_documentos,
--   bateria_ia_cache; DELETE FROM storage.buckets WHERE id = 'bateria-documentos'
--   (solo si está vacío).

BEGIN;
SET LOCAL lock_timeout = '3s';

-- =============================================================================
-- F2c. La familia lee la definición y las jornadas de SU batería
-- =============================================================================
CREATE OR REPLACE FUNCTION public.bateria_familia_ve_bateria(p_bateria_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.bateria_resultados r
      JOIN public.bateria_jornadas j ON j.id = r.jornada_id
      JOIN public.bateria_definiciones d ON d.id = j.bateria_id
     WHERE j.bateria_id = p_bateria_id
       AND d.visible_familia
       AND r.estado = 'cerrado'
       AND r.subject_type <> 'aspirante'
       AND public.ficha_jugador_familia_ve(r.school_id, r.subject_type, r.subject_id));
$$;
REVOKE ALL ON FUNCTION public.bateria_familia_ve_bateria(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_familia_ve_bateria(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS bateria_definiciones_familia_select ON public.bateria_definiciones;
CREATE POLICY bateria_definiciones_familia_select ON public.bateria_definiciones
  FOR SELECT TO authenticated
  USING (public.bateria_familia_ve_bateria(id));

DROP POLICY IF EXISTS bateria_pruebas_familia_select ON public.bateria_pruebas;
CREATE POLICY bateria_pruebas_familia_select ON public.bateria_pruebas
  FOR SELECT TO authenticated
  USING (public.bateria_familia_ve_bateria(bateria_id));

DROP POLICY IF EXISTS bateria_baremos_familia_select ON public.bateria_baremos;
CREATE POLICY bateria_baremos_familia_select ON public.bateria_baremos
  FOR SELECT TO authenticated
  USING (public.bateria_familia_ve_bateria(bateria_id));

DROP POLICY IF EXISTS bateria_jornadas_familia_select ON public.bateria_jornadas;
CREATE POLICY bateria_jornadas_familia_select ON public.bateria_jornadas
  FOR SELECT TO authenticated
  USING (public.bateria_familia_ve_bateria(bateria_id));

-- =============================================================================
-- F5. Crear / editar una batería y sus pruebas (una transacción)
-- =============================================================================
-- jsonb → text[] tolerante: null, ausente o no-arreglo → NULL («la hacen todos»).
CREATE OR REPLACE FUNCTION public._bateria_jarr(p jsonb)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN jsonb_typeof(p) = 'array'
              THEN (SELECT array_agg(x) FROM jsonb_array_elements_text(p) x)
         END;
$$;
REVOKE ALL ON FUNCTION public._bateria_jarr(jsonb) FROM PUBLIC, anon, authenticated;

-- p_payload: { id?, nombre, sport_key, estado?, corte_alto?, corte_bajo?, formula_fisico?,
--   visible_familia?, pruebas: [{ clave, nombre, grupo, calculo, campos, reglas?, total?,
--   unidad, aplica_a?, por_posicion?, instructivo?, montaje_url?, orden?, activo? }] }
-- Devuelve { id, version, version_subio }.
CREATE OR REPLACE FUNCTION public.bateria_guardar_definicion(p_school_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_id        uuid := nullif(p_payload->>'id', '')::uuid;
  d           public.bateria_definiciones;
  v_p         jsonb;
  v_claves    text[] := '{}';
  v_cambio    boolean := false;
  v_con_datos boolean := false;
  v_previa    public.bateria_pruebas;
  v_estado    text := COALESCE(nullif(p_payload->>'estado', ''), 'borrador');
BEGIN
  PERFORM public._bateria_alcance(p_school_id, NULL, NULL, NULL, 'admin');
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'payload_invalido' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_payload->'pruebas') <> 'array' OR jsonb_array_length(p_payload->'pruebas') NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'pruebas_requeridas: entre 1 y 40' USING ERRCODE = '22023';
  END IF;
  IF v_estado <> ALL (ARRAY['borrador','activa','archivada']) THEN
    RAISE EXCEPTION 'estado_invalido' USING ERRCODE = '22023';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.bateria_definiciones
      (school_id, nombre, sport_key, estado, corte_alto, corte_bajo, formula_fisico, visible_familia, created_by, updated_by)
    VALUES
      (p_school_id, btrim(p_payload->>'nombre'), p_payload->>'sport_key', 'borrador',
       COALESCE((p_payload->>'corte_alto')::numeric, 0.75), COALESCE((p_payload->>'corte_bajo')::numeric, 0.50),
       COALESCE(nullif(p_payload->>'formula_fisico', ''), 'con_nivel'),
       COALESCE((p_payload->>'visible_familia')::boolean, true), auth.uid(), auth.uid())
    RETURNING * INTO d;
  ELSE
    SELECT * INTO d FROM public.bateria_definiciones WHERE id = v_id AND school_id = p_school_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'bateria_no_existe' USING ERRCODE = '22023';
    END IF;
    UPDATE public.bateria_definiciones
       SET nombre          = COALESCE(nullif(btrim(p_payload->>'nombre'), ''), nombre),
           corte_alto      = COALESCE((p_payload->>'corte_alto')::numeric, corte_alto),
           corte_bajo      = COALESCE((p_payload->>'corte_bajo')::numeric, corte_bajo),
           formula_fisico  = COALESCE(nullif(p_payload->>'formula_fisico', ''), formula_fisico),
           visible_familia = COALESCE((p_payload->>'visible_familia')::boolean, visible_familia),
           updated_by      = auth.uid(),
           updated_at      = now()
     WHERE id = d.id
    RETURNING * INTO d;
    v_con_datos := EXISTS (SELECT 1 FROM public.bateria_resultados r
                             JOIN public.bateria_jornadas j ON j.id = r.jornada_id
                            WHERE j.bateria_id = d.id);
  END IF;

  FOR v_p IN SELECT * FROM jsonb_array_elements(p_payload->'pruebas') LOOP
    IF (v_p->>'clave') = ANY (v_claves) THEN
      RAISE EXCEPTION 'clave_repetida: %', v_p->>'clave' USING ERRCODE = '22023';
    END IF;
    v_claves := v_claves || (v_p->>'clave');
    SELECT * INTO v_previa FROM public.bateria_pruebas WHERE bateria_id = d.id AND clave = v_p->>'clave';
    IF FOUND THEN
      IF v_previa.calculo IS DISTINCT FROM v_p->>'calculo'
         OR v_previa.campos IS DISTINCT FROM COALESCE(v_p->'campos', '[]'::jsonb)
         OR v_previa.total IS DISTINCT FROM nullif(v_p->>'total', '')::numeric
         OR v_previa.aplica_a IS DISTINCT FROM public._bateria_jarr(v_p->'aplica_a')
         OR v_previa.grupo IS DISTINCT FROM v_p->>'grupo' THEN
        v_cambio := true;
      END IF;
      UPDATE public.bateria_pruebas
         SET nombre       = btrim(v_p->>'nombre'),
             grupo        = v_p->>'grupo',
             calculo      = v_p->>'calculo',
             campos       = v_p->'campos',
             reglas       = COALESCE(v_p->'reglas', '{}'::jsonb),
             total        = nullif(v_p->>'total', '')::numeric,
             unidad       = v_p->>'unidad',
             aplica_a     = public._bateria_jarr(v_p->'aplica_a'),
             por_posicion = COALESCE(v_p->'por_posicion', '{}'::jsonb),
             instructivo  = nullif(v_p->>'instructivo', ''),
             montaje_url  = nullif(v_p->>'montaje_url', ''),
             orden        = COALESCE((v_p->>'orden')::smallint, orden),
             activo       = COALESCE((v_p->>'activo')::boolean, true),
             updated_at   = now()
       WHERE id = v_previa.id;
    ELSE
      v_cambio := true;
      INSERT INTO public.bateria_pruebas
        (bateria_id, clave, nombre, grupo, calculo, campos, reglas, total, unidad, aplica_a, por_posicion,
         instructivo, montaje_url, orden, activo)
      VALUES
        (d.id, v_p->>'clave', btrim(v_p->>'nombre'), v_p->>'grupo', v_p->>'calculo', v_p->'campos',
         COALESCE(v_p->'reglas', '{}'::jsonb), nullif(v_p->>'total', '')::numeric, v_p->>'unidad',
         public._bateria_jarr(v_p->'aplica_a'),
         COALESCE(v_p->'por_posicion', '{}'::jsonb), nullif(v_p->>'instructivo', ''), nullif(v_p->>'montaje_url', ''),
         COALESCE((v_p->>'orden')::smallint, 0), COALESCE((v_p->>'activo')::boolean, true));
    END IF;
  END LOOP;

  -- Las que ya no vienen se APAGAN (nunca se borran: pueden tener mediciones).
  UPDATE public.bateria_pruebas SET activo = false, updated_at = now()
   WHERE bateria_id = d.id AND activo AND clave <> ALL (v_claves);
  IF FOUND THEN v_cambio := true; END IF;

  IF v_cambio AND v_con_datos THEN
    UPDATE public.bateria_definiciones SET version = version + 1 WHERE id = d.id RETURNING * INTO d;
  END IF;

  -- Activar: una sola activa por (escuela, deporte); la anterior se archiva.
  IF v_estado = 'activa' AND d.estado <> 'activa' THEN
    UPDATE public.bateria_definiciones SET estado = 'archivada', updated_at = now()
     WHERE school_id = p_school_id AND sport_key = d.sport_key AND estado = 'activa' AND id <> d.id;
    UPDATE public.bateria_definiciones SET estado = 'activa', updated_at = now() WHERE id = d.id RETURNING * INTO d;
  ELSIF v_estado <> d.estado THEN
    UPDATE public.bateria_definiciones SET estado = v_estado, updated_at = now() WHERE id = d.id RETURNING * INTO d;
  END IF;

  RETURN jsonb_build_object('id', d.id, 'version', d.version, 'estado', d.estado, 'version_subio', v_cambio AND v_con_datos);
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_guardar_definicion(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_guardar_definicion(uuid, jsonb) TO authenticated;

-- Encender / apagar el módulo en ESA escuela (admin). Incluido en todos los planes.
CREATE OR REPLACE FUNCTION public.bateria_habilitar(p_school_id uuid, p_valor boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF p_school_id IS NULL OR NOT (p_school_id = ANY (public.user_admin_school_ids())) THEN
    RAISE EXCEPTION 'solo_admin' USING ERRCODE = '42501';
  END IF;
  UPDATE public.school_settings SET bateria_enabled = COALESCE(p_valor, false) WHERE school_id = p_school_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'escuela_sin_ajustes' USING ERRCODE = '22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.bateria_habilitar(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bateria_habilitar(uuid, boolean) TO authenticated;

-- =============================================================================
-- F6. Archivos para la IA y caché
-- =============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('bateria-documentos', 'bateria-documentos', false, 20971520,
        ARRAY['application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              'image/jpeg','image/png','image/webp','image/heic'])
ON CONFLICT (id) DO NOTHING;
-- Sin policies en storage.objects para este bucket: ni authenticated ni anon pueden
-- leer ni escribir. Sube y lee SOLO el BFF (service_role), después de validar alcance.

CREATE TABLE IF NOT EXISTS public.bateria_documentos (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  bateria_id      uuid        REFERENCES public.bateria_definiciones(id) ON DELETE SET NULL,
  jornada_id      uuid        REFERENCES public.bateria_jornadas(id) ON DELETE SET NULL,
  tipo            text        NOT NULL CHECK (tipo = ANY (ARRAY['manual','baremo','planilla','foto','otro'])),
  storage_path    text        NOT NULL UNIQUE CHECK (char_length(storage_path) BETWEEN 5 AND 400),
  nombre          text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 200),
  mime            text        NOT NULL CHECK (char_length(mime) <= 120),
  bytes           integer     NOT NULL CHECK (bytes > 0 AND bytes <= 20971520),
  subido_por      uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  borrar_despues  timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bateria_documentos_school ON public.bateria_documentos (school_id, created_at DESC);
COMMENT ON TABLE public.bateria_documentos IS
  'Spec §9b.4: documentos subidos para que la IA los lea. Manuales y baremos: mientras la batería esté activa (borrar_despues NULL). Planillas y fotos con resultados: 90 días (borrar_despues = subida + 90 d; el BFF purga al subir). Escribe SOLO el BFF (service_role).';

CREATE TABLE IF NOT EXISTS public.bateria_ia_cache (
  school_id   uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  tipo        text        NOT NULL CHECK (tipo = ANY (ARRAY['configurar','leer_planilla','analizar_grupo','analizar_deportista'])),
  hash        text        NOT NULL CHECK (char_length(hash) BETWEEN 16 AND 128),
  respuesta   jsonb       NOT NULL,
  modelo      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, tipo, hash)
);
COMMENT ON TABLE public.bateria_ia_cache IS
  'Spec §9b.3: el mismo contenido no se analiza dos veces. Deny-all (RLS sin policies): solo el BFF.';

ALTER TABLE public.bateria_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bateria_ia_cache   ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bateria_documentos_select ON public.bateria_documentos;
CREATE POLICY bateria_documentos_select ON public.bateria_documentos
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]));

REVOKE ALL ON public.bateria_documentos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bateria_documentos TO authenticated;
GRANT ALL ON public.bateria_documentos TO service_role;
REVOKE ALL ON public.bateria_ia_cache FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.bateria_ia_cache TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
