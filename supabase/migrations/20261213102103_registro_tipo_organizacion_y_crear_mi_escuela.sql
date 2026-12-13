-- =============================================================================
-- 20261213102103_registro_tipo_organizacion_y_crear_mi_escuela.sql
-- Autor: judegor99   Fecha: 2026-12-01 (aplicada 2026-12-13, versión renumerada de 20261201154107)   Versión anterior: 20261201141749
-- Objetivo: registro de escuelas, lo que la etapa 1-2 del onboarding (20261123082624…
--   20261123112301) no cubrió:
--
--   A. Tipo de organización elegido en /register (escuela, club, academia, gimnasio).
--      El formulario lo envía como `school_type` en raw_user_meta_data. Hoy la escuela
--      nace siempre 'academy' (default de la columna). Mismo patrón que
--      fn_schools_sport_from_signup: trigger BEFORE INSERT en schools, SIN tocar
--      handle_new_user (es el alta de TODA cuenta). Solo cambia el default 'academy'
--      y solo a un tipo de la lista blanca: 'venue' y 'event_organizer' los fija
--      handle_new_user explícitamente según el rol y nunca se tocan aquí.
--
--   B. crear_mi_escuela(nombre, tipo, deporte) para /setup/school (registro con
--      Google: complete_role_selection no crea la academia). La pantalla hacía dos
--      INSERT sueltos desde el navegador (schools + school_members): sin transacción,
--      y dos clics creaban dos escuelas. La membresía owner, la sede principal y la
--      suscripción las crean los triggers de schools (on_school_created…), igual que
--      en el alta por correo.
--
-- Radio: A solo actúa en escuelas nuevas cuyo dueño trae `school_type` válido;
--   B es una RPC nueva (antes no existía). Ninguna fila existente cambia.
-- =============================================================================

BEGIN;

-- ── A. Tipo de organización del registro ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_schools_type_from_signup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_tipo text;
BEGIN
    -- Solo la escuela que llega con el default; un tipo explícito manda.
    IF NEW.owner_id IS NULL OR NEW.school_type IS DISTINCT FROM 'academy' THEN
        RETURN NEW;
    END IF;

    BEGIN
        SELECT lower(btrim(u.raw_user_meta_data ->> 'school_type'))
          INTO v_tipo
          FROM auth.users u
         WHERE u.id = NEW.owner_id;
    EXCEPTION WHEN others THEN
        v_tipo := NULL;  -- nunca aborta el alta: la escuela nace 'academy', como hoy
    END;

    IF v_tipo IN ('escuela', 'club', 'gimnasio') THEN
        NEW.school_type := v_tipo;
    END IF;

    RETURN NEW;
END;
$$;

-- Función de trigger: nadie la llama directo.
REVOKE ALL ON FUNCTION public.fn_schools_type_from_signup() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_schools_type_from_signup ON public.schools;
CREATE TRIGGER trg_schools_type_from_signup
    BEFORE INSERT ON public.schools
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_schools_type_from_signup();

-- ── B. crear_mi_escuela ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.crear_mi_escuela(p_nombre text, p_tipo text, p_deporte text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_rol     text;
  v_nombre  text := btrim(COALESCE(p_nombre, ''));
  v_tipo    text := lower(btrim(COALESCE(p_tipo, '')));
  v_deporte text := NULLIF(btrim(COALESCE(p_deporte, '')), '');
  v_id      uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Inicia sesión para registrar tu academia' USING ERRCODE = '42501';
  END IF;

  -- Dos clics seguidos no crean dos academias.
  PERFORM pg_advisory_xact_lock(hashtext('crear_mi_escuela:' || v_uid::text));

  -- El alcance es el propio caller: solo crea SU escuela, y solo si su cuenta es de escuela.
  SELECT role::text INTO v_rol FROM public.profiles WHERE id = v_uid;
  IF v_rol IS DISTINCT FROM 'school' THEN
    RAISE EXCEPTION 'Tu cuenta no es de escuela' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.schools WHERE owner_id = v_uid) THEN
    RAISE EXCEPTION 'Ya tienes una academia registrada' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(v_nombre) < 2 OR char_length(v_nombre) > 120 THEN
    RAISE EXCEPTION 'Escribe el nombre de tu academia' USING ERRCODE = '22023';
  END IF;
  IF v_tipo NOT IN ('escuela', 'club', 'academy', 'gimnasio') THEN
    RAISE EXCEPTION 'Elige el tipo de organización' USING ERRCODE = '22023';
  END IF;
  -- Mismo tope que fn_schools_sport_from_signup (20261123082624).
  IF v_deporte IS NOT NULL AND char_length(v_deporte) > 80 THEN
    RAISE EXCEPTION 'El nombre del deporte es muy largo' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.schools (name, owner_id, school_type, sports, onboarding_status, onboarding_step)
  VALUES (v_nombre, v_uid, v_tipo, CASE WHEN v_deporte IS NULL THEN NULL ELSE ARRAY[v_deporte] END, 'in_progress', 2)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.crear_mi_escuela(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crear_mi_escuela(text, text, text) TO authenticated;

COMMIT;
