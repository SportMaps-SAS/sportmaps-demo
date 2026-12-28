-- =============================================================================
-- 20261204140713_bateria_guardar_definicion_estado_y_activo.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-04   Versión anterior: 20261204133341
-- Objetivo: dos arreglos a bateria_guardar_definicion (hallados al construir la F5):
--   1) Si el payload no trae «estado», la RPC lo tomaba como 'borrador' y una edición
--      cualquiera DESACTIVABA la batería activa. Ahora sin «estado» se conserva el actual
--      (una batería nueva sigue naciendo en 'borrador').
--   2) Apagar o volver a encender una prueba (activo) no contaba como cambio: con
--      resultados, eso tiene que subir la versión igual que agregar o quitar una prueba.
--   El resto de la función queda igual a 20261204133341 (copiada de ahí).
-- Radio: una función. Firma, permisos y alcance (solo admin de ESA escuela) sin cambio.
-- Rollback: CREATE OR REPLACE con la definición de 20261204133341.
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';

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
  -- Sin «estado» en el payload se CONSERVA el actual (antes se volvía 'borrador').
  v_estado    text := nullif(p_payload->>'estado', '');
BEGIN
  PERFORM public._bateria_alcance(p_school_id, NULL, NULL, NULL, 'admin');
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'payload_invalido' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_payload->'pruebas') <> 'array' OR jsonb_array_length(p_payload->'pruebas') NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'pruebas_requeridas: entre 1 y 40' USING ERRCODE = '22023';
  END IF;
  IF v_estado IS NOT NULL AND v_estado <> ALL (ARRAY['borrador','activa','archivada']) THEN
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
         OR v_previa.grupo IS DISTINCT FROM v_p->>'grupo'
         OR v_previa.activo IS DISTINCT FROM COALESCE((v_p->>'activo')::boolean, true) THEN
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

NOTIFY pgrst, 'reload schema';

COMMIT;
