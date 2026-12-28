-- =============================================================================
-- 20261123190220_registro_escuela_tipo_deporte_asistente.sql
-- Autor: judegor99   Fecha: 2026-11-24   Versión anterior: 20261123083815
-- Objetivo: arreglos del registro de escuelas antes del manual (plan en
--   docs/manuales/_src/registro-escuela/PLAN-FASE0.md, aprobado 2026-11-23):
--   A2. schools.onboarding_status admite 'deferred' («Terminar después»: el asistente
--       queda pendiente y el panel muestra «Te falta»).
--   A1/A3. handle_new_user guarda el tipo (lista blanca) y el deporte que la escuela
--       eligió en /register. Copia ENTERA del cuerpo vivo (= 20261112114054, md5
--       ffac91c3…); solo cambia el INSERT de la escuela del rol 'school'.
--   A4/A5/A6. get_onboarding_status(): sede con dirección y ciudad; entrenador
--       contratado o invitado; cualquier método de cobro. Copia ENTERA del cuerpo vivo
--       (= 20260811110226, md5 f3234aec…). El overload (uuid) no se toca.
--   A3/A7. RPC crear_mi_escuela(nombre, tipo, deporte) para «Registra tu Academia»
--       (registro con Google): reemplaza el INSERT + UPSERT que hacía el navegador.
-- =============================================================================
-- Recordatorios (CLAUDE.md):
--   · Inmutable: una vez commiteada no se edita ni se borra. Un fix va en una
--     migración NUEVA con timestamp posterior.
--   · Toda CREATE FUNCTION lleva SET search_path = pg_catalog, public, pg_temp.
--   · Las funciones nuevas nacen SIN EXECUTE (salvo dueño y service_role):
--     REVOKE ALL ON FUNCTION … FROM PUBLIC, anon;
--     GRANT EXECUTE ON FUNCTION … TO authenticated;   -- o la pantalla da 42501/403
--     anon solo con flujo público demostrado. SECURITY DEFINER no exime al caller.
--   · Helper usado en una POLICY (USING / WITH CHECK): SÍ GRANT EXECUTE a
--     authenticated (y a anon si la policy alcanza a anon en una tabla que lee);
--     la policy corre con el rol de quien consulta: sin GRANT, 42501 en toda la tabla.
--   · Helper que solo llama otra función SECURITY DEFINER: REVOKE ALL … FROM
--     PUBLIC, anon, authenticated y sin GRANT.
--   · RPC que recibe id de escuela/usuario: validar alcance del caller sobre ESE id.
--   · Estados/enums en tablas nuevas: text + CHECK, no CREATE TYPE.
--   · Policies de RLS: nunca SELECT sobre la misma tabla en el USING.
-- =============================================================================

BEGIN;

-- ── A2. Estado «deferred» del asistente ──────────────────────────────────────
ALTER TABLE public.schools DROP CONSTRAINT IF EXISTS schools_onboarding_status_check;
ALTER TABLE public.schools ADD CONSTRAINT schools_onboarding_status_check
  CHECK (onboarding_status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'deferred'::text, 'completed'::text]));

-- ── A1/A3. handle_new_user: tipo y deporte de la escuela ─────────────────────
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  meta_role       text;
  normalized_role text;
  legacy_role     text;
  valid_role_id   uuid;
  new_school_id   uuid;
  school_name_val text;
  v_school_type   text;   -- 2026-11-23: tipo elegido al registrarse (lista blanca)
  v_sport_name    text;   -- 2026-11-23: deporte principal elegido al registrarse
  v_needs_role    boolean;
  v_dob           date;
  v_invitado      boolean := false;
BEGIN
  meta_role       := LOWER(TRIM(new.raw_user_meta_data->>'role'));
  school_name_val := new.raw_user_meta_data->>'school_name';

  v_needs_role := (meta_role IS NULL OR meta_role = '');

  BEGIN
    v_dob := NULLIF(new.raw_user_meta_data->>'date_of_birth', '')::date;
  EXCEPTION WHEN others THEN
    v_dob := NULL;
  END;

  -- Rol: SOLO de la lista blanca. El metadata lo escribe el cliente.
  legacy_role := public.normalize_signup_role(meta_role);

  IF legacy_role IS NULL AND NOT v_needs_role THEN
    -- Pidió un rol que no se autoasigna. ¿Lo respalda una invitación pendiente
    -- a SU correo con ESE rol? (los links de invitación llevan &role=<rol>).
    BEGIN
      SELECT EXISTS (
        SELECT 1 FROM public.invitations i
         WHERE i.status = 'pending'
           AND i.email IS NOT NULL
           AND LOWER(TRIM(i.email)) = LOWER(TRIM(new.email))
           AND LOWER(TRIM(i.role_to_assign)) = meta_role
      ) INTO v_invitado;
    EXCEPTION WHEN others THEN
      v_invitado := false;
    END;

    IF v_invitado THEN
      -- accept_invitation_pro le pone el rol real; mientras tanto, el menor
      -- privilegio y sin pasar por /onboarding/role.
      legacy_role  := 'athlete';
      v_needs_role := false;
    ELSIF meta_role IN ('school_admin', 'admin') THEN
      -- Alta de escuela con el nombre del catálogo (así se registraron 7
      -- dueños en feb–mar 2026). Mismo resultado que el cuerpo anterior.
      legacy_role := 'school';
    ELSE
      -- super_admin, reporter, accountant, external_vendor, basura…
      legacy_role  := 'athlete';
      v_needs_role := true;
    END IF;
  END IF;

  IF legacy_role IS NULL OR legacy_role = '' THEN
    legacy_role := 'athlete';   -- sin rol (OAuth): v_needs_role ya es true
  END IF;

  normalized_role := CASE legacy_role WHEN 'school' THEN 'school_admin' ELSE legacy_role END;
  SELECT id INTO valid_role_id FROM public.roles WHERE LOWER(name) = normalized_role LIMIT 1;

  INSERT INTO public.profiles (
    id, full_name, role, role_id, email,
    avatar_url, phone, date_of_birth, invitation_code, needs_role_selection
  )
  VALUES (
    new.id,
    COALESCE(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', 'Nuevo Usuario'),
    legacy_role::public.user_role,
    valid_role_id,
    new.email,
    COALESCE(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture'),
    new.raw_user_meta_data->>'phone',
    v_dob,
    new.raw_user_meta_data->>'invitation_code',
    v_needs_role
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name        = EXCLUDED.full_name,
    phone            = COALESCE(EXCLUDED.phone, profiles.phone),
    date_of_birth    = COALESCE(EXCLUDED.date_of_birth, profiles.date_of_birth),
    role             = EXCLUDED.role,
    role_id          = EXCLUDED.role_id,
    invitation_code  = COALESCE(EXCLUDED.invitation_code, profiles.invitation_code),
    updated_at       = now();

  -- Auto-creación de escuela AISLADA. NO se crea la sede aquí: el trigger
  -- on_school_created (handle_new_school) crea Sede Principal + settings +
  -- membresía owner. Insertarla aquí también duplicaba la "Sede Principal".
  -- Con invitación pendiente legacy_role es 'athlete': no se crea escuela
  -- fantasma con el nombre de la escuela que invita.
  IF legacy_role = 'school' AND school_name_val IS NOT NULL AND school_name_val <> '' THEN
    -- Tipo y deporte que la escuela eligió en /register (2026-11-23). El tipo solo de la
    -- lista blanca del formulario (otro valor → el DEFAULT de la columna); el deporte
    -- se limpia y se acota. Antes ambos se perdían: la escuela nacía 'academy' y sin deporte.
    v_school_type := LOWER(BTRIM(COALESCE(new.raw_user_meta_data->>'school_type', '')));
    IF v_school_type NOT IN ('escuela', 'club', 'academy', 'gimnasio') THEN
      v_school_type := NULL;
    END IF;
    v_sport_name := NULLIF(LEFT(BTRIM(COALESCE(new.raw_user_meta_data->>'sport_name', '')), 60), '');
    BEGIN
      INSERT INTO public.schools (name, owner_id, school_type, sports, onboarding_status, onboarding_step)
      VALUES (school_name_val, new.id, COALESCE(v_school_type, 'academy'),
              CASE WHEN v_sport_name IS NULL THEN NULL ELSE ARRAY[v_sport_name] END,
              'in_progress', 2)
      ON CONFLICT DO NOTHING;
    EXCEPTION WHEN others THEN
      NULL;  -- el perfil school ya quedó; la escuela se crea luego en onboarding
    END;
  END IF;

  -- Dueño de espacios (SportMaps Canchas): escuela school_type 'venue'. El tipo lo fija ESTE
  -- trigger según el rol de la lista blanca; el school_type del metadata del cliente se
  -- IGNORA (nadie sale 'venue' sin haber elegido el rol, y ningún otro rol sale 'venue').
  IF legacy_role = 'facility_manager' AND school_name_val IS NOT NULL AND school_name_val <> '' THEN
    BEGIN
      INSERT INTO public.schools (name, owner_id, school_type, onboarding_status, onboarding_step)
      VALUES (school_name_val, new.id, 'venue', 'in_progress', 2)
      ON CONFLICT DO NOTHING;
    EXCEPTION WHEN others THEN
      -- No rompe el alta (el perfil ya quedó), pero deja rastro para diagnosticar.
      RAISE WARNING 'handle_new_user venue %: %', new.id, SQLERRM;
    END;
  END IF;

  -- Organizador de torneos: su organización es una fila de schools con school_type
  -- 'event_organizer' (spec organizador-torneos-modulo-aparte §3). El tipo lo fija ESTE
  -- trigger según el rol de la lista blanca; el school_type del metadata se IGNORA.
  -- Sin nombre no se crea: el organizador la crea después en su onboarding
  -- (create_organizer_org). Un fallo no rompe el alta: el perfil ya quedó.
  IF legacy_role = 'organizer' AND school_name_val IS NOT NULL AND school_name_val <> '' THEN
    BEGIN
      PERFORM public._create_organizer_org(new.id, school_name_val, NULL);
    EXCEPTION WHEN others THEN
      RAISE WARNING 'handle_new_user organizer %: %', new.id, SQLERRM;
    END;
  END IF;

  RETURN new;

EXCEPTION WHEN others THEN
  BEGIN
    INSERT INTO public.profiles (id, full_name, role, role_id, email, needs_role_selection)
    VALUES (
      new.id,
      COALESCE(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', 'Nuevo Usuario'),
      -- legacy_role solo puede ser un valor de la lista blanca, 'school' o 'athlete'.
      COALESCE(NULLIF(legacy_role, ''), 'athlete')::public.user_role,
      valid_role_id,
      new.email,
      COALESCE(v_needs_role, true)
    )
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION WHEN others THEN
    BEGIN
      INSERT INTO public.profiles (id, full_name, role, email, needs_role_selection)
      VALUES (
        new.id,
        COALESCE(new.raw_user_meta_data->>'full_name', 'Nuevo Usuario'),
        'athlete'::public.user_role,
        new.email,
        true
      )
      ON CONFLICT (id) DO NOTHING;
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END;
  RETURN new;
END;
$function$;

-- ── A4/A5/A6. get_onboarding_status() ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_onboarding_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role public.user_role;
  v_school_id uuid;
  v_email_verified boolean;
  v_result jsonb;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = v_user_id;

  v_email_verified := (auth.jwt() ->> 'email_confirmed_at') IS NOT NULL;

  SELECT school_id INTO v_school_id
    FROM public.school_members
   WHERE profile_id = v_user_id
     AND status = 'active'
    ORDER BY joined_at DESC
    LIMIT 1;

  SELECT jsonb_build_object(
    'role', v_role,
    'school_id', v_school_id,
    'email_verified', v_email_verified,

    'onboarding_status', (
        SELECT onboarding_status FROM public.schools
         WHERE id = v_school_id OR owner_id = v_user_id
         ORDER BY created_at DESC LIMIT 1
    ),

    'business_model', (
        SELECT business_model FROM public.schools
         WHERE id = v_school_id OR owner_id = v_user_id
         ORDER BY created_at DESC LIMIT 1
    ),

    'profile_complete', (
        SELECT (
            full_name IS NOT NULL AND full_name != 'Usuario' AND
            phone IS NOT NULL AND
            date_of_birth IS NOT NULL AND
            (role != 'athlete' OR (bio IS NOT NULL OR (sports_interests IS NOT NULL AND array_length(sports_interests, 1) > 0)))
        )
        FROM public.profiles
        WHERE id = v_user_id
    ),
    'has_avatar', (SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id = v_user_id AND avatar_url IS NOT NULL)),

    'has_pending_invitation', (SELECT EXISTS(SELECT 1 FROM public.school_members WHERE profile_id = v_user_id AND status = 'pending')),
    'has_accepted_invite',    (SELECT EXISTS(SELECT 1 FROM public.school_members WHERE profile_id = v_user_id AND status = 'active')),

    'has_children',          (SELECT EXISTS(SELECT 1 FROM public.children WHERE parent_id = v_user_id)),
    'has_medical_records',   (SELECT EXISTS(SELECT 1 FROM public.children c WHERE c.parent_id = v_user_id AND c.medical_info IS NOT NULL)),
    'has_enrollment', (
        SELECT EXISTS(
            SELECT 1 FROM public.enrollments e
            WHERE e.child_id IN (SELECT id FROM public.children WHERE parent_id = v_user_id)
              AND e.status = 'active'
        ) OR EXISTS(
            SELECT 1 FROM public.enrollments e
            WHERE e.user_id = v_user_id AND e.status = 'active'
        )
    ),

    'has_school',                (SELECT EXISTS(SELECT 1 FROM public.schools WHERE owner_id = v_user_id)),
    -- 2026-11-23: la sede cuenta como confirmada solo con dirección y ciudad. La
    -- "Sede Principal" que crea handle_new_school nace vacía y marcaba el paso solo.
    'has_branches', (
        SELECT EXISTS(
            SELECT 1 FROM public.school_branches b JOIN public.schools s ON b.school_id = s.id
             WHERE (s.owner_id = v_user_id OR s.id = v_school_id)
               AND b.is_main IS TRUE
               AND COALESCE(BTRIM(b.address), '') <> ''
               AND COALESCE(BTRIM(b.city), '') <> ''
        )
    ),
    'has_teams', (
        SELECT EXISTS(
            SELECT 1 FROM public.teams
             WHERE school_id = v_school_id
                OR (v_school_id IS NULL AND school_id IN (SELECT id FROM public.schools WHERE owner_id = v_user_id))
        )
    ),
    -- Corregido: se verifica offering_plans en lugar de la tabla obsoleta subscription_plans
    'has_plans', (
        SELECT EXISTS(
            SELECT 1
              FROM public.offering_plans op
             WHERE op.is_active = true
               AND (op.school_id = v_school_id
                    OR (v_school_id IS NULL AND op.school_id IN (SELECT id FROM public.schools WHERE owner_id = v_user_id)))
        )
    ),
    -- 2026-11-23: también cuenta el entrenador contratado (school_staff) o invitado
    -- (invitación pendiente con rol coach): el asistente invita, no crea membresía.
    'has_staff', (
        SELECT EXISTS(SELECT 1 FROM public.school_members WHERE school_id = v_school_id AND role IN ('coach', 'admin'))
            OR EXISTS(SELECT 1 FROM public.school_staff WHERE school_id = v_school_id AND status = 'active')
            OR EXISTS(SELECT 1 FROM public.invitations
                       WHERE school_id = v_school_id AND status = 'pending' AND LOWER(role_to_assign) = 'coach')
    ),
    'has_professional_profile', (SELECT EXISTS(SELECT 1 FROM public.coach_profiles WHERE id = v_user_id AND profile_completed = true)),

    'has_students', (
        SELECT EXISTS(
            SELECT 1 FROM public.children
            WHERE school_id = v_school_id
            OR (v_school_id IS NULL AND school_id IN (SELECT id FROM public.schools WHERE owner_id = v_user_id))
        )
    ),
    -- 2026-11-23: cualquier método de cobro cuenta (el asistente acepta Nequi, Bre-B o
    -- banco). Antes solo banco + cuenta, y Nequi/Bre-B dejaban el paso sin marcar.
    'payment_setup_completed', (
        SELECT EXISTS(
            SELECT 1 FROM public.school_settings
            WHERE school_id = v_school_id
              AND (   (bank_name IS NOT NULL AND bank_account_number IS NOT NULL)
                   OR COALESCE(BTRIM(nequi_number), '') <> ''
                   OR COALESCE(BTRIM(daviplata_number), '') <> ''
                   OR COALESCE(BTRIM(breb_key), '') <> ''
                   OR COALESCE(BTRIM(breb_number), '') <> ''
                   OR (jsonb_typeof(payment_accounts) = 'array' AND jsonb_array_length(payment_accounts) > 0))
        )
    ),

    'has_sports_interest', (
        SELECT (
            (bio IS NOT NULL AND length(bio) > 10) OR
            (sports_interests IS NOT NULL AND array_length(sports_interests, 1) > 0)
        )
        FROM public.profiles
        WHERE id = v_user_id
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_onboarding_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_onboarding_status() TO authenticated;

-- ── A3/A7. crear_mi_escuela ──────────────────────────────────────────────────
-- La llama «Registra tu Academia» (/setup/school), adonde llega quien eligió el rol
-- Escuela tras entrar con Google. Valida ADENTRO que el caller sea rol 'school' y que
-- aún no sea dueño de ninguna escuela: crea SU escuela, nunca la de otro. Los
-- triggers de schools crean sede, ajustes, membresía owner y la suscripción de prueba
-- en la misma transacción.
CREATE OR REPLACE FUNCTION public.crear_mi_escuela(p_nombre text, p_tipo text, p_deporte text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_rol     text;
  v_nombre  text := BTRIM(COALESCE(p_nombre, ''));
  v_tipo    text := LOWER(BTRIM(COALESCE(p_tipo, '')));
  v_deporte text := NULLIF(BTRIM(COALESCE(p_deporte, '')), '');
  v_id      uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Inicia sesión para registrar tu academia' USING ERRCODE = '42501';
  END IF;

  -- Dos clics seguidos no crean dos academias.
  PERFORM pg_advisory_xact_lock(hashtext('crear_mi_escuela:' || v_uid::text));

  SELECT role::text INTO v_rol FROM public.profiles WHERE id = v_uid;
  IF v_rol IS DISTINCT FROM 'school' THEN
    RAISE EXCEPTION 'Tu cuenta no es de escuela' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.schools WHERE owner_id = v_uid) THEN
    RAISE EXCEPTION 'Ya tienes una academia registrada' USING ERRCODE = 'P0001';
  END IF;
  IF length(v_nombre) < 2 OR length(v_nombre) > 120 THEN
    RAISE EXCEPTION 'Escribe el nombre de tu academia' USING ERRCODE = '22023';
  END IF;
  IF v_tipo NOT IN ('escuela', 'club', 'academy', 'gimnasio') THEN
    RAISE EXCEPTION 'Elige el tipo de organización' USING ERRCODE = '22023';
  END IF;
  IF v_deporte IS NOT NULL AND length(v_deporte) > 60 THEN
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
