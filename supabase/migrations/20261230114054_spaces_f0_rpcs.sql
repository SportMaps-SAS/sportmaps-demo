-- =============================================================================
-- 20261230114054_spaces_f0_rpcs.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-30
-- Objetivo: Espacios F0 (3/3). RPCs de escritura. Cada una valida el alcance del
-- caller sobre el id recibido y deja rastro en space_audit_log. Sin dinero:
-- upsert_space_plan rechaza precio > 0.
-- Plan: docs/specs/spaces-f0-plan-migraciones.md
-- Reversa: migración nueva con DROP FUNCTION de estas RPCs.
-- =============================================================================

BEGIN;

-- Interno: exige sesión y que el caller administre el Espacio; devuelve la fila bloqueada.
CREATE FUNCTION public.space_require_admin(p_space_id uuid) RETURNS public.spaces
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.spaces;
BEGIN
  IF auth.uid() IS NULL OR p_space_id IS NULL THEN
    RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
  END IF;
  IF NOT (p_space_id = ANY (public.user_admin_space_ids()) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.spaces WHERE id = p_space_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'espacio_no_existe' USING ERRCODE = 'P0001'; END IF;
  RETURN v;
END $$;

CREATE FUNCTION public.space_log(p_space_id uuid, p_action text, p_detail jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.space_audit_log (space_id, actor_id, action, detail)
  VALUES (p_space_id, auth.uid(), p_action, COALESCE(p_detail, '{}'::jsonb));
$$;

CREATE FUNCTION public.create_space(p_school_id uuid, p_name text, p_slug text, p_description text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid; v_slug text := lower(btrim(p_slug));
BEGIN
  IF auth.uid() IS NULL OR p_school_id IS NULL
     OR NOT (p_school_id = ANY (public.user_admin_school_ids()) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
  END IF;
  IF public.has_entitlement(p_school_id, 'spaces') IS NOT TRUE THEN
    RAISE EXCEPTION 'modulo_no_activo' USING ERRCODE = 'P0001';
  END IF;
  IF public.school_is_operational(p_school_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'escuela_no_operativa' USING ERRCODE = 'P0001';
  END IF;
  IF v_slug IS NULL OR v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'slug_invalido' USING ERRCODE = 'P0001';
  END IF;
  IF v_slug IN ('admin','api','app','nuevo','new','crear','ayuda','soporte','sportmaps',
                'espacios','espacio','login','registro','explorar','settings') THEN
    RAISE EXCEPTION 'slug_reservado' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.spaces (owner_type, school_id, name, slug, description, created_by)
  VALUES ('school', p_school_id, btrim(p_name), v_slug, NULLIF(btrim(p_description), ''), auth.uid())
  RETURNING id INTO v_id;

  PERFORM public.space_log(v_id, 'space_created', jsonb_build_object('slug', v_slug));
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'slug_en_uso' USING ERRCODE = 'P0001';
END $$;

-- NULL = no cambiar.
CREATE FUNCTION public.update_space(
  p_space_id uuid, p_name text DEFAULT NULL, p_description text DEFAULT NULL,
  p_cover_url text DEFAULT NULL, p_visibility text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.spaces;
BEGIN
  v := public.space_require_admin(p_space_id);
  IF v.status = 'suspended' THEN RAISE EXCEPTION 'espacio_suspendido' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.spaces
     SET name        = COALESCE(btrim(p_name), name),
         description = COALESCE(p_description, description),
         cover_url   = COALESCE(p_cover_url, cover_url),
         visibility  = COALESCE(p_visibility, visibility)
   WHERE id = p_space_id;
  PERFORM public.space_log(p_space_id, 'space_updated', jsonb_strip_nulls(jsonb_build_object(
    'name', p_name, 'visibility', p_visibility)));
END $$;

CREATE FUNCTION public.set_space_status(p_space_id uuid, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.spaces;
BEGIN
  v := public.space_require_admin(p_space_id);
  IF v.status = 'suspended' THEN RAISE EXCEPTION 'espacio_suspendido' USING ERRCODE = 'P0001'; END IF;
  IF v.status = p_status THEN RETURN; END IF;
  IF NOT COALESCE(
       (v.status = 'draft'     AND p_status IN ('published','archived'))
    OR (v.status = 'published' AND p_status IN ('paused','archived'))
    OR (v.status = 'paused'    AND p_status IN ('published','archived'))
    OR (v.status = 'archived'  AND p_status = 'draft'), false) THEN
    RAISE EXCEPTION 'transicion_invalida' USING ERRCODE = 'P0001';
  END IF;
  IF p_status = 'published' AND v.school_id IS NOT NULL AND (
       public.has_entitlement(v.school_id, 'spaces') IS NOT TRUE
    OR public.school_is_operational(v.school_id) IS NOT TRUE) THEN
    RAISE EXCEPTION 'modulo_no_activo' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.spaces SET status = p_status WHERE id = p_space_id;
  PERFORM public.space_log(p_space_id, 'status_changed', jsonb_build_object('from', v.status, 'to', p_status));
END $$;

-- p_plan_id NULL = crear.
CREATE FUNCTION public.upsert_space_plan(
  p_space_id uuid, p_plan_id uuid, p_name text,
  p_price numeric DEFAULT 0, p_status text DEFAULT 'active')
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.spaces; v_id uuid;
BEGIN
  v := public.space_require_admin(p_space_id);
  IF v.status = 'suspended' THEN RAISE EXCEPTION 'espacio_suspendido' USING ERRCODE = 'P0001'; END IF;
  IF COALESCE(p_price, 0) <> 0 THEN
    RAISE EXCEPTION 'pago_no_habilitado' USING ERRCODE = 'P0001';
  END IF;
  IF p_plan_id IS NULL THEN
    INSERT INTO public.space_plans (space_id, name, status)
    VALUES (p_space_id, btrim(p_name), COALESCE(p_status, 'active'))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.space_plans
       SET name = COALESCE(btrim(p_name), name), status = COALESCE(p_status, status)
     WHERE id = p_plan_id AND space_id = p_space_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'plan_no_existe' USING ERRCODE = 'P0001'; END IF;
  END IF;
  PERFORM public.space_log(p_space_id, 'plan_saved', jsonb_build_object('plan_id', v_id, 'status', p_status));
  RETURN v_id;
END $$;

CREATE FUNCTION public.join_space(p_space_id uuid, p_plan_id uuid, p_child_id uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.spaces; v_uid uuid := auth.uid(); v_id uuid; v_prev text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501'; END IF;

  SELECT * INTO v FROM public.spaces WHERE id = p_space_id;
  -- Mismo error para "no existe", "no publicado" y "no es tu escuela": no revela nada.
  IF NOT FOUND OR v.status <> 'published' OR v.school_id IS NULL THEN
    RAISE EXCEPTION 'espacio_no_disponible' USING ERRCODE = 'P0001';
  END IF;

  IF p_child_id IS NULL THEN
    IF NOT (v.school_id = ANY (public.user_school_ids())) THEN
      RAISE EXCEPTION 'espacio_no_disponible' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NOT EXISTS (
      SELECT 1 FROM public.children c
       WHERE c.id = p_child_id AND c.parent_id = v_uid AND c.school_id = v.school_id
         AND c.is_active IS NOT FALSE) THEN
    RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
  END IF;

  IF public.has_entitlement(v.school_id, 'spaces') IS NOT TRUE THEN
    RAISE EXCEPTION 'espacio_no_disponible' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.space_plans p
                  WHERE p.id = p_plan_id AND p.space_id = p_space_id
                    AND p.status = 'active' AND p.price = 0) THEN
    RAISE EXCEPTION 'plan_no_disponible' USING ERRCODE = 'P0001';
  END IF;

  SELECT m.status INTO v_prev FROM public.space_members m
   WHERE m.space_id = p_space_id
     AND (m.member_child_id = p_child_id OR (p_child_id IS NULL AND m.member_profile_id = v_uid))
     FOR UPDATE;

  -- Puede volver quien salió por su cuenta; si lo sacó un admin, no.
  IF p_child_id IS NULL THEN
    INSERT INTO public.space_members AS m (space_id, plan_id, member_profile_id, buyer_id)
    VALUES (p_space_id, p_plan_id, v_uid, v_uid)
    ON CONFLICT (space_id, member_profile_id) WHERE member_profile_id IS NOT NULL
    DO UPDATE SET status = 'active', plan_id = EXCLUDED.plan_id, buyer_id = EXCLUDED.buyer_id,
                  revoked_at = NULL, revoked_by = NULL, revoked_reason = NULL
      WHERE m.status <> 'revoked' OR m.revoked_by = v_uid
    RETURNING m.id INTO v_id;
  ELSE
    INSERT INTO public.space_members AS m (space_id, plan_id, member_child_id, buyer_id)
    VALUES (p_space_id, p_plan_id, p_child_id, v_uid)
    ON CONFLICT (space_id, member_child_id) WHERE member_child_id IS NOT NULL
    DO UPDATE SET status = 'active', plan_id = EXCLUDED.plan_id, buyer_id = EXCLUDED.buyer_id,
                  revoked_at = NULL, revoked_by = NULL, revoked_reason = NULL
      WHERE m.status <> 'revoked' OR m.revoked_by = v_uid
    RETURNING m.id INTO v_id;
  END IF;

  IF v_id IS NULL THEN RAISE EXCEPTION 'acceso_revocado' USING ERRCODE = 'P0001'; END IF;
  IF v_prev IS DISTINCT FROM 'active' THEN
    PERFORM public.space_log(p_space_id, 'member_joined', jsonb_build_object('member_id', v_id));
  END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION public.leave_space(p_space_id uuid, p_child_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_uid uuid := auth.uid(); v_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501'; END IF;
  IF p_child_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.children c WHERE c.id = p_child_id AND c.parent_id = v_uid) THEN
    RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
  END IF;
  UPDATE public.space_members
     SET status = 'revoked', revoked_at = now(), revoked_by = v_uid, revoked_reason = 'salida_voluntaria'
   WHERE space_id = p_space_id AND status <> 'revoked'
     AND (member_child_id = p_child_id OR (p_child_id IS NULL AND member_profile_id = v_uid))
  RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    PERFORM public.space_log(p_space_id, 'member_left', jsonb_build_object('member_id', v_id));
  END IF;
END $$;

CREATE FUNCTION public.admin_revoke_space_member(p_member_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_space uuid;
BEGIN
  SELECT space_id INTO v_space FROM public.space_members WHERE id = p_member_id;
  -- Id inexistente y Espacio ajeno responden igual.
  PERFORM public.space_require_admin(v_space);
  UPDATE public.space_members
     SET status = 'revoked', revoked_at = now(), revoked_by = auth.uid(),
         revoked_reason = NULLIF(btrim(p_reason), '')
   WHERE id = p_member_id;
  PERFORM public.space_log(v_space, 'member_revoked', jsonb_build_object('member_id', p_member_id, 'reason', p_reason));
END $$;

-- Dar permisos no se delega: solo quien administra. El destinatario debe ser un
-- miembro activo de la escuela que NO sea acudiente ni alumno (ver lista de miembros).
CREATE FUNCTION public.set_space_staff(p_space_id uuid, p_profile_id uuid, p_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.spaces;
BEGIN
  v := public.space_require_admin(p_space_id);
  IF v.school_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.school_members m
        WHERE m.school_id = v.school_id AND m.profile_id = p_profile_id
          AND m.status = 'active' AND m.role NOT IN ('parent','athlete')) THEN
    RAISE EXCEPTION 'destinatario_no_valido' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.space_staff (space_id, profile_id, role, added_by)
  VALUES (p_space_id, p_profile_id, p_role, auth.uid())
  ON CONFLICT (space_id, profile_id) DO UPDATE SET role = EXCLUDED.role, added_by = EXCLUDED.added_by;
  PERFORM public.space_log(p_space_id, 'staff_set', jsonb_build_object('profile_id', p_profile_id, 'role', p_role));
END $$;

CREATE FUNCTION public.remove_space_staff(p_space_id uuid, p_profile_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.space_require_admin(p_space_id);
  DELETE FROM public.space_staff WHERE space_id = p_space_id AND profile_id = p_profile_id;
  IF FOUND THEN
    PERFORM public.space_log(p_space_id, 'staff_removed', jsonb_build_object('profile_id', p_profile_id));
  END IF;
END $$;

CREATE FUNCTION public.admin_suspend_space(p_space_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.is_super_admin() IS NOT TRUE THEN RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501'; END IF;
  UPDATE public.spaces
     SET status = 'suspended', suspended_reason = p_reason, suspended_by = auth.uid(), suspended_at = now()
   WHERE id = p_space_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'espacio_no_existe' USING ERRCODE = 'P0001'; END IF;
  PERFORM public.space_log(p_space_id, 'space_suspended', jsonb_build_object('reason', p_reason));
END $$;

-- Vuelve pausado: publicar de nuevo es decisión del dueño.
CREATE FUNCTION public.admin_restore_space(p_space_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.is_super_admin() IS NOT TRUE THEN RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501'; END IF;
  UPDATE public.spaces
     SET status = 'paused', suspended_reason = NULL, suspended_by = NULL, suspended_at = NULL
   WHERE id = p_space_id AND status = 'suspended';
  IF FOUND THEN PERFORM public.space_log(p_space_id, 'space_restored', '{}'::jsonb); END IF;
END $$;

-- ── Permisos ────────────────────────────────────────────────────────────────
-- Internas: solo las llaman las RPCs (dueño).
REVOKE ALL ON FUNCTION public.space_require_admin(uuid)      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.space_log(uuid, text, jsonb)   FROM PUBLIC, anon, authenticated;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.create_space(uuid, text, text, text)',
    'public.update_space(uuid, text, text, text, text)',
    'public.set_space_status(uuid, text)',
    'public.upsert_space_plan(uuid, uuid, text, numeric, text)',
    'public.join_space(uuid, uuid, uuid)',
    'public.leave_space(uuid, uuid)',
    'public.admin_revoke_space_member(uuid, text)',
    'public.set_space_staff(uuid, uuid, text)',
    'public.remove_space_staff(uuid, uuid)',
    'public.admin_suspend_space(uuid, text)',
    'public.admin_restore_space(uuid)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;

COMMIT;
