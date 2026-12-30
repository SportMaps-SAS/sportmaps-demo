-- =============================================================================
-- 20261230171043_scouting_f1_enlaces_perfiles_y_rpcs.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-30   Versión anterior: 20261230114802
-- Spec: docs/specs/scouting-ficha-compartida.md (§2 principios, §5 modelo de datos).
--
-- Objetivo: la ficha de scouting compartida con autorización del acudiente.
--   · El acudiente (o el deportista mayor de 18) crea un enlace con vencimiento que sirve una
--     COPIA CONGELADA (snapshot) de lo que vio en la vista previa. Es revocable y deja registro
--     de quién lo abrió.
--   · El entrenador redacta un perfil de scouting; la administración, el contacto del club.
--   · Flag por club, APAGADO por defecto, y edad mínima configurable (12 por defecto).
--
-- Decisión de seguridad central: crear el enlace NO lo puede hacer el navegador. El snapshot lo arma
-- el BFF con datos del club; si la familia pudiera llamar la función de creación directamente,
-- podría fabricar un snapshot con el nombre del club. Por eso `scouting_crear_enlace` y
-- `scouting_estado_para_compartir` solo las ejecuta service_role (el BFF) y reciben el actor
-- explícito, que se valida ADENTRO (acudiente del niño, o el mismo adulto). El BFF obtiene ese id
-- del JWT ya verificado.
--
-- Alcance: nada existente cambia. 5 tablas nuevas + 2 columnas en school_settings (ambas con default
-- que deja todo apagado) + 5 funciones. Radio medido: 0 filas afectadas; con el flag apagado en
-- todas las escuelas, ninguna pantalla ni ruta hace nada.
--
-- NO se aplica por este archivo a la base compartida sin autorización: la aplica UNA sola sesión.
-- ROLLBACK (si no se ha usado): DROP de las 5 funciones, las 5 tablas (aperturas, enlaces,
-- autorizaciones, contactos, perfiles) y las 2 columnas de school_settings.
-- =============================================================================

BEGIN;

-- 1. Flag por club y edad mínima ----------------------------------------------------------
ALTER TABLE public.school_settings
  ADD COLUMN IF NOT EXISTS scouting_enabled     boolean  NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS scouting_edad_minima smallint NOT NULL DEFAULT 12
    CHECK (scouting_edad_minima BETWEEN 10 AND 18);

-- 2. Perfil de scouting (lo que redacta el club por deportista) -------------------------------
CREATE TABLE public.scouting_perfiles (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  subject_type        text        NOT NULL CHECK (subject_type IN ('child','profile')),
  subject_id          uuid        NOT NULL,
  posicion_secundaria text        CHECK (posicion_secundaria IS NULL OR char_length(posicion_secundaria) <= 40),
  aporta              text        CHECK (aporta              IS NULL OR char_length(aporta)              <= 600),
  mirar               text        CHECK (mirar               IS NULL OR char_length(mirar)               <= 600),
  disponibilidad      text        CHECK (disponibilidad      IS NULL OR char_length(disponibilidad)      <= 200),
  situacion           text        CHECK (situacion           IS NULL OR char_length(situacion)           <= 300),
  updated_by          uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, subject_type, subject_id)
);
CREATE INDEX idx_scouting_perfiles_updated_by ON public.scouting_perfiles (updated_by) WHERE updated_by IS NOT NULL;

-- 3. Contacto de scouting del club (nunca el del menor ni el de la familia) -------------------
CREATE TABLE public.scouting_contactos (
  school_id   uuid        PRIMARY KEY REFERENCES public.schools(id) ON DELETE CASCADE,
  nombre      text        NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 80),
  cargo       text        CHECK (cargo    IS NULL OR char_length(cargo)    <= 60),
  correo      text        CHECK (correo   IS NULL OR (char_length(correo) <= 120 AND position('@' IN correo) > 1)),
  telefono    text        CHECK (telefono IS NULL OR char_length(telefono) <= 30),
  updated_by  uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_scouting_contactos_updated_by ON public.scouting_contactos (updated_by) WHERE updated_by IS NOT NULL;

-- 4. Autorización del acudiente (inmutable, versionada: patrón de body_metric_consents) -------
CREATE TABLE public.scouting_autorizaciones (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  subject_type   text        NOT NULL CHECK (subject_type IN ('child','profile')),
  subject_id     uuid        NOT NULL,
  grantor_id     uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  policy_version text        NOT NULL CHECK (char_length(policy_version) BETWEEN 1 AND 20),
  texto_sha256   text        NOT NULL CHECK (texto_sha256 ~ '^[0-9a-f]{64}$'),
  granted_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_scouting_autorizaciones_grantor ON public.scouting_autorizaciones (grantor_id);
CREATE INDEX idx_scouting_autorizaciones_subject ON public.scouting_autorizaciones (school_id, subject_id);

-- 5. Enlaces: lo compartido = una copia congelada, con vencimiento y revocable ------------------
CREATE TABLE public.scouting_enlaces (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid        NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  subject_type     text        NOT NULL CHECK (subject_type IN ('child','profile')),
  subject_id       uuid        NOT NULL,
  autorizacion_id  uuid        NOT NULL REFERENCES public.scouting_autorizaciones(id),
  evaluacion_id    uuid        NOT NULL REFERENCES public.ficha_jugador_evaluaciones(id),
  creado_por       uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- Solo la huella (sha256 en hex) del token: el token se muestra UNA vez y no se guarda.
  token_hash       text        NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  secciones        text[]      NOT NULL CHECK (cardinality(secciones) > 0
                                 AND secciones <@ ARRAY['progreso','posicion','fisico','video','contacto']),
  etiqueta         text        CHECK (etiqueta IS NULL OR char_length(etiqueta) <= 80),
  snapshot         jsonb       NOT NULL CHECK (jsonb_typeof(snapshot) = 'object' AND pg_column_size(snapshot) <= 200000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  expira_en        timestamptz NOT NULL,
  revocado_en      timestamptz,
  revocado_por     uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT scouting_enlaces_vigencia_check CHECK (expira_en > created_at AND expira_en <= created_at + interval '90 days')
);
CREATE INDEX idx_scouting_enlaces_creado_por ON public.scouting_enlaces (creado_por);
CREATE INDEX idx_scouting_enlaces_autorizacion ON public.scouting_enlaces (autorizacion_id);
CREATE INDEX idx_scouting_enlaces_evaluacion ON public.scouting_enlaces (evaluacion_id);
CREATE INDEX idx_scouting_enlaces_activos ON public.scouting_enlaces (school_id, subject_id) WHERE revocado_en IS NULL;

-- 6. Quién abrió (solo lo escribe el BFF con service_role) ----------------------------------------
CREATE TABLE public.scouting_aperturas (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  enlace_id         uuid        NOT NULL REFERENCES public.scouting_enlaces(id) ON DELETE CASCADE,
  visto_en          timestamptz NOT NULL DEFAULT now(),
  accion            text        NOT NULL CHECK (accion IN ('abrio','pdf','video')),
  visitante_nombre  text        CHECK (visitante_nombre IS NULL OR char_length(visitante_nombre) <= 120),
  visitante_org     text        CHECK (visitante_org    IS NULL OR char_length(visitante_org)    <= 120),
  visitante_correo  text        CHECK (visitante_correo IS NULL OR char_length(visitante_correo) <= 160),
  acepto_condiciones boolean    NOT NULL DEFAULT false,
  -- IP y agente SIEMPRE con hash y sal; nunca en claro.
  ip_hash           text        CHECK (ip_hash IS NULL OR char_length(ip_hash) <= 64),
  ua_hash           text        CHECK (ua_hash IS NULL OR char_length(ua_hash) <= 64)
);
CREATE INDEX idx_scouting_aperturas_enlace ON public.scouting_aperturas (enlace_id, visto_en DESC);

-- 7. RLS: todo cerrado; lo único que se lee con sesión es lo propio ---------------------------------
ALTER TABLE public.scouting_perfiles        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scouting_contactos       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scouting_autorizaciones  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scouting_enlaces         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scouting_aperturas       ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.scouting_perfiles, public.scouting_contactos, public.scouting_autorizaciones,
              public.scouting_enlaces, public.scouting_aperturas FROM PUBLIC, anon, authenticated;
-- Perfil y contacto: SIN lectura directa. El BFF los lee con service_role (los recibe la familia dentro de
-- la vista previa) y se escriben por las RPC SECURITY DEFINER. Una policy abierta al personal dejaba a
-- cualquier entrenador leer la 'situacion' (carta de salida) de deportistas ajenos.
GRANT SELECT ON public.scouting_autorizaciones, public.scouting_enlaces, public.scouting_aperturas TO authenticated;

-- Autorizaciones, enlaces y aperturas: solo quien los creó.
CREATE POLICY scouting_autorizaciones_select ON public.scouting_autorizaciones
  FOR SELECT TO authenticated
  USING (grantor_id = (SELECT auth.uid()));

CREATE POLICY scouting_enlaces_select ON public.scouting_enlaces
  FOR SELECT TO authenticated
  USING (creado_por = (SELECT auth.uid()));

CREATE POLICY scouting_aperturas_select ON public.scouting_aperturas
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.scouting_enlaces e
                  WHERE e.id = scouting_aperturas.enlace_id AND e.creado_por = (SELECT auth.uid())));

-- 8. Funciones --------------------------------------------------------------------------------

-- ¿Es el actor el acudiente del niño, o el mismo adulto? (la regla de ficha_jugador_es_familia, con
-- actor explícito porque el BFF corre con service_role y auth.uid() ahí es nulo). Interna.
CREATE OR REPLACE FUNCTION public._scouting_es_titular(p_actor uuid, p_st text, p_sid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p_actor IS NOT NULL AND CASE p_st
           WHEN 'child'   THEN EXISTS (SELECT 1 FROM public.children c WHERE c.id = p_sid AND c.parent_id = p_actor)
           WHEN 'profile' THEN p_sid = p_actor
           ELSE false
         END;
$$;
REVOKE ALL ON FUNCTION public._scouting_es_titular(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- ¿Puede este actor compartir la ficha de este deportista? Devuelve {puede, motivo, evaluacion_id, edad_minima}.
-- Solo service_role (BFF). Cada «no» trae su motivo para mostrarlo tal cual.
CREATE OR REPLACE FUNCTION public.scouting_estado_para_compartir(p_actor uuid, p_school uuid, p_st text, p_sid uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_activo   boolean;
  v_minima   smallint;
  v_dob      date;
  v_edad     integer;
  v_eval     uuid;
  v_visible  boolean;
BEGIN
  IF p_actor IS NULL OR p_school IS NULL OR p_sid IS NULL OR p_st IS NULL OR p_st <> ALL (ARRAY['child','profile']) THEN
    RETURN jsonb_build_object('puede', false, 'motivo', 'parametros_invalidos');
  END IF;

  SELECT s.scouting_enabled, s.scouting_edad_minima INTO v_activo, v_minima
    FROM public.school_settings s WHERE s.school_id = p_school;
  IF NOT COALESCE(v_activo, false) THEN
    RETURN jsonb_build_object('puede', false, 'motivo', 'no_habilitado');
  END IF;
  v_minima := COALESCE(v_minima, 12);

  IF NOT public._scouting_es_titular(p_actor, p_st, p_sid) THEN
    RETURN jsonb_build_object('puede', false, 'motivo', 'no_es_titular');
  END IF;
  IF NOT public._ficha_jugador_sujeto_en_escuela(p_school, p_st, p_sid) THEN
    RETURN jsonb_build_object('puede', false, 'motivo', 'fuera_de_la_escuela');
  END IF;

  SELECT COALESCE((SELECT pf.visible_familia FROM public.ficha_jugador_perfiles pf
                    WHERE pf.school_id = p_school AND pf.subject_type = p_st AND pf.subject_id = p_sid), true)
    INTO v_visible;
  IF NOT v_visible THEN
    RETURN jsonb_build_object('puede', false, 'motivo', 'ficha_no_visible');
  END IF;

  v_dob := public._ficha_jugador_nacimiento(p_st, p_sid);
  IF v_dob IS NULL THEN
    RETURN jsonb_build_object('puede', false, 'motivo', 'sin_fecha_de_nacimiento');
  END IF;
  v_edad := date_part('year', age(current_date, v_dob))::integer;
  -- Un menor con cuenta propia NO comparte: lo hace su acudiente. Un adulto, él mismo.
  IF p_st = 'profile' AND v_edad < 18 THEN
    RETURN jsonb_build_object('puede', false, 'motivo', 'menor_con_cuenta_propia');
  END IF;
  IF v_edad < v_minima THEN
    RETURN jsonb_build_object('puede', false, 'motivo', 'edad_minima', 'edad_minima', v_minima);
  END IF;

  SELECT e.id INTO v_eval
    FROM public.ficha_jugador_evaluaciones e
   WHERE e.school_id = p_school AND e.subject_type = p_st AND e.subject_id = p_sid AND e.status = 'firmada'
   ORDER BY e.periodo_fin DESC, e.firmada_en DESC NULLS LAST
   LIMIT 1;
  IF v_eval IS NULL THEN
    RETURN jsonb_build_object('puede', false, 'motivo', 'sin_evaluacion_firmada');
  END IF;

  RETURN jsonb_build_object('puede', true, 'motivo', null, 'evaluacion_id', v_eval, 'edad_minima', v_minima);
END;
$$;
REVOKE ALL ON FUNCTION public.scouting_estado_para_compartir(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scouting_estado_para_compartir(uuid, uuid, text, uuid) TO service_role;

-- Crea la autorización y el enlace en UNA transacción. Solo service_role: el snapshot lo arma el BFF.
-- Revalida todo adentro (titular, flag, edad, evaluación firmada del propio deportista) y limita a
-- 5 enlaces vigentes por deportista.
CREATE OR REPLACE FUNCTION public.scouting_crear_enlace(
  p_actor uuid, p_school uuid, p_st text, p_sid uuid, p_evaluacion uuid,
  p_secciones text[], p_dias integer, p_etiqueta text,
  p_policy_version text, p_texto_sha256 text, p_token_hash text, p_snapshot jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_estado  jsonb;
  v_ok_eval boolean;
  v_activos integer;
  v_aut     uuid;
  v_enlace  uuid;
  v_expira  timestamptz;
BEGIN
  v_estado := public.scouting_estado_para_compartir(p_actor, p_school, p_st, p_sid);
  IF NOT COALESCE((v_estado ->> 'puede')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', v_estado ->> 'motivo');
  END IF;
  IF p_dias IS NULL OR p_dias <> ALL (ARRAY[7, 30, 90]) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'vigencia_invalida');
  END IF;
  IF p_secciones IS NULL OR cardinality(p_secciones) = 0
     OR NOT (p_secciones <@ ARRAY['progreso','posicion','fisico','video','contacto']) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'secciones_invalidas');
  END IF;
  IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'snapshot_invalido');
  END IF;

  -- La evaluación que se congela tiene que ser una FIRMADA de ESTE deportista en ESTA escuela.
  SELECT EXISTS (SELECT 1 FROM public.ficha_jugador_evaluaciones e
                  WHERE e.id = p_evaluacion AND e.school_id = p_school AND e.subject_type = p_st
                    AND e.subject_id = p_sid AND e.status = 'firmada') INTO v_ok_eval;
  IF NOT v_ok_eval THEN
    RETURN jsonb_build_object('ok', false, 'error', 'evaluacion_invalida');
  END IF;

  -- Serializa los enlaces del mismo deportista para que el tope de 5 no se salte con dos peticiones a la vez.
  PERFORM pg_advisory_xact_lock(hashtextextended('scouting:' || p_sid::text, 0));
  SELECT count(*) INTO v_activos FROM public.scouting_enlaces l
   WHERE l.school_id = p_school AND l.subject_type = p_st AND l.subject_id = p_sid
     AND l.revocado_en IS NULL AND l.expira_en > now();
  IF v_activos >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'demasiados_enlaces');
  END IF;

  INSERT INTO public.scouting_autorizaciones (school_id, subject_type, subject_id, grantor_id, policy_version, texto_sha256)
  VALUES (p_school, p_st, p_sid, p_actor, p_policy_version, p_texto_sha256)
  RETURNING id INTO v_aut;

  v_expira := now() + make_interval(days => p_dias);
  INSERT INTO public.scouting_enlaces (school_id, subject_type, subject_id, autorizacion_id, evaluacion_id, creado_por,
                                       token_hash, secciones, etiqueta, snapshot, expira_en)
  VALUES (p_school, p_st, p_sid, v_aut, p_evaluacion, p_actor,
          p_token_hash, p_secciones, nullif(btrim(p_etiqueta), ''), p_snapshot, v_expira)
  RETURNING id INTO v_enlace;

  RETURN jsonb_build_object('ok', true, 'id', v_enlace, 'expira_en', v_expira);
END;
$$;
REVOKE ALL ON FUNCTION public.scouting_crear_enlace(uuid, uuid, text, uuid, uuid, text[], integer, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scouting_crear_enlace(uuid, uuid, text, uuid, uuid, text[], integer, text, text, text, text, jsonb) TO service_role;

-- Perfil de scouting: administración, o el entrenador que ve a ese deportista.
CREATE OR REPLACE FUNCTION public.scouting_guardar_perfil(
  p_school uuid, p_st text, p_sid uuid,
  p_posicion_secundaria text, p_aporta text, p_mirar text, p_disponibilidad text, p_situacion text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;
  IF p_school IS NULL OR p_sid IS NULL OR p_st IS NULL OR p_st <> ALL (ARRAY['child','profile']) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'parametros_invalidos');
  END IF;
  IF NOT (p_school = ANY (public.user_admin_school_ids()) OR public.ficha_jugador_coach_ve(p_school, p_st, p_sid)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF NOT public._ficha_jugador_sujeto_en_escuela(p_school, p_st, p_sid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fuera_de_la_escuela');
  END IF;

  INSERT INTO public.scouting_perfiles (school_id, subject_type, subject_id, posicion_secundaria, aporta, mirar, disponibilidad, situacion, updated_by)
  VALUES (p_school, p_st, p_sid,
          nullif(btrim(p_posicion_secundaria), ''), nullif(btrim(p_aporta), ''), nullif(btrim(p_mirar), ''),
          nullif(btrim(p_disponibilidad), ''), nullif(btrim(p_situacion), ''), v_uid)
  ON CONFLICT (school_id, subject_type, subject_id) DO UPDATE
     SET posicion_secundaria = EXCLUDED.posicion_secundaria, aporta = EXCLUDED.aporta, mirar = EXCLUDED.mirar,
         disponibilidad = EXCLUDED.disponibilidad, situacion = EXCLUDED.situacion,
         updated_by = v_uid, updated_at = now();
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.scouting_guardar_perfil(uuid, text, uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scouting_guardar_perfil(uuid, text, uuid, text, text, text, text, text) TO authenticated;

-- Contacto de scouting del club: solo administración.
CREATE OR REPLACE FUNCTION public.scouting_guardar_contacto(
  p_school uuid, p_nombre text, p_cargo text, p_correo text, p_telefono text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_nombre text := nullif(btrim(p_nombre), '');
  v_correo text := nullif(btrim(p_correo), '');
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;
  IF p_school IS NULL OR NOT (p_school = ANY (public.user_admin_school_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_nombre IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nombre_requerido');
  END IF;
  IF v_correo IS NOT NULL AND position('@' IN v_correo) <= 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'correo_invalido');
  END IF;

  INSERT INTO public.scouting_contactos (school_id, nombre, cargo, correo, telefono, updated_by)
  VALUES (p_school, v_nombre, nullif(btrim(p_cargo), ''), v_correo, nullif(btrim(p_telefono), ''), v_uid)
  ON CONFLICT (school_id) DO UPDATE
     SET nombre = EXCLUDED.nombre, cargo = EXCLUDED.cargo, correo = EXCLUDED.correo,
         telefono = EXCLUDED.telefono, updated_by = v_uid, updated_at = now();
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.scouting_guardar_contacto(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scouting_guardar_contacto(uuid, text, text, text, text) TO authenticated;

-- Revocar: quien lo creó, o la administración del club (medida de emergencia; queda quién lo hizo).
CREATE OR REPLACE FUNCTION public.scouting_revocar_enlace(p_enlace uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_l   public.scouting_enlaces%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;
  SELECT * INTO v_l FROM public.scouting_enlaces WHERE id = p_enlace FOR UPDATE;
  IF NOT FOUND OR NOT (v_l.creado_por = v_uid OR v_l.school_id = ANY (public.user_admin_school_ids())) THEN
    -- Igual respuesta si no existe o no es tuyo: no se revela que existe.
    RETURN jsonb_build_object('ok', false, 'error', 'no_encontrado');
  END IF;
  IF v_l.revocado_en IS NULL THEN
    UPDATE public.scouting_enlaces SET revocado_en = now(), revocado_por = v_uid WHERE id = v_l.id;
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.scouting_revocar_enlace(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scouting_revocar_enlace(uuid) TO authenticated;

COMMIT;
