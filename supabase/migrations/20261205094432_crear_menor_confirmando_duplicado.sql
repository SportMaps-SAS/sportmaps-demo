-- =============================================================================
-- 20261205094432_crear_menor_confirmando_duplicado.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-05   Versión anterior: 20261204225735
-- Objetivo: poder registrar varios hermanos (mellizos, trillizos, documento
--   provisional repetido…) cuando el administrador CONFIRMA que son personas
--   distintas. Hoy el alta de menor (BFF students-create-one) acepta
--   allow_duplicate=true pero el trigger bloquear_atleta_duplicado SIGUE
--   rechazando el INSERT en children (solo el modal «Cobros y pagos», por RPC,
--   activa la válvula app.permitir_atleta_duplicado). Resultado: callejón sin
--   salida desde la app.
--
-- Qué hace: RPC crear_menor_confirmando_duplicado(p_school_id, p_menor, p_actor,
--   p_motivo). En UNA transacción: activa la válvula SOLO para este INSERT, crea
--   el menor y la apaga de nuevo. Deja fila en audit_logs (quién, a qué nombre
--   chocó). No hay otro camino que active la válvula: la regla del trigger NO se
--   relaja para nadie más.
--
-- Alcance: solo service_role (el BFF). El BFF valida ANTES que el llamante es
--   staff de ESA escuela (misma comprobación de toda la ruta de alta); la función
--   exige además que la escuela exista y esté operativa y que p_actor sea owner,
--   admin o school_admin de ella (user_admin_school_ids no aplica fuera de sesión,
--   por eso se consulta school_members directamente). Un entrenador da el alta,
--   pero no puede forzar un duplicado. Sin EXECUTE para anon ni
--   authenticated: un cliente no puede forzar un duplicado por su cuenta.
--
-- Solo columnas de la lista blanca (nada de mass-assignment): full_name, doc_type,
--   doc_number, date_of_birth, gender, grade, dorsal, medical_info, branch_id,
--   team_id, monthly_fee, parent_name_temp, parent_email_temp, parent_phone_temp.
--
-- Riesgo / radio: bajo. Función nueva, sin tocar el trigger ni ningún objeto
--   existente.
-- Cómo probar: supabase/migrations/_smoke/crear_menor_confirmando_duplicado_smoke.sql
-- Rollback: DROP FUNCTION public.crear_menor_confirmando_duplicado(uuid, jsonb, uuid, text);
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.crear_menor_confirmando_duplicado(
    p_school_id uuid,
    p_menor     jsonb,
    p_actor     uuid,
    p_motivo    text DEFAULT NULL
)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v      public.children%ROWTYPE;
    v_id   uuid;
    v_prev text;
BEGIN
    IF p_school_id IS NULL OR p_menor IS NULL OR jsonb_typeof(p_menor) <> 'object' THEN
        RAISE EXCEPTION 'datos_invalidos: falta la escuela o los datos del menor' USING ERRCODE = '22023';
    END IF;
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'actor_obligatorio: quien confirma el duplicado debe quedar registrado' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.schools WHERE id = p_school_id) THEN
        RAISE EXCEPTION 'escuela_no_encontrada' USING ERRCODE = 'P0002';
    END IF;
    IF NOT public.school_is_operational(p_school_id) THEN
        RAISE EXCEPTION 'escuela_no_operativa: la cuenta de la escuela está bloqueada para esta operación' USING ERRCODE = '42501';
    END IF;
    -- El actor ADMINISTRA esa escuela (confirmar un duplicado es decisión de administración;
    -- un entrenador puede dar el alta, pero no forzar el duplicado).
    IF NOT EXISTS (
        SELECT 1 FROM public.school_members m
         WHERE m.school_id = p_school_id AND m.profile_id = p_actor AND m.status = 'active'
           AND m.role IN ('owner', 'admin', 'school_admin')
    ) AND NOT EXISTS (
        SELECT 1 FROM public.schools s WHERE s.id = p_school_id AND s.owner_id = p_actor
    ) THEN
        RAISE EXCEPTION 'sin_permiso: solo el equipo de la escuela puede confirmar un duplicado' USING ERRCODE = '42501';
    END IF;

    -- Solo la lista blanca: el resto del jsonb se ignora.
    v := jsonb_populate_record(null::public.children, p_menor - ARRAY[
            'id','school_id','parent_id','is_active','is_demo','created_at','updated_at']);
    IF v.full_name IS NULL OR btrim(v.full_name) = '' THEN
        RAISE EXCEPTION 'datos_invalidos: el nombre del menor es obligatorio' USING ERRCODE = '22023';
    END IF;

    -- Válvula SOLO para este INSERT; se restituye el valor previo al terminar.
    v_prev := current_setting('app.permitir_atleta_duplicado', true);
    PERFORM set_config('app.permitir_atleta_duplicado', 'on', true);

    INSERT INTO public.children (
        full_name, doc_type, doc_number, date_of_birth, gender, grade, dorsal, medical_info,
        school_id, branch_id, team_id, monthly_fee,
        parent_name_temp, parent_email_temp, parent_phone_temp, is_active, is_demo)
    VALUES (
        btrim(v.full_name), v.doc_type, v.doc_number, v.date_of_birth, v.gender, v.grade, v.dorsal,
        COALESCE(v.medical_info, '{"has_allergies":false}'),
        p_school_id, v.branch_id, v.team_id, v.monthly_fee,
        v.parent_name_temp, v.parent_email_temp, v.parent_phone_temp, true, false)
    RETURNING id INTO v_id;

    PERFORM set_config('app.permitir_atleta_duplicado', COALESCE(v_prev, 'off'), true);

    INSERT INTO public.audit_logs (school_id, profile_id, table_name, record_id, action, old_data, new_data)
    VALUES (p_school_id, p_actor, 'children', v_id::text, 'ALTA_DUPLICADO_CONFIRMADO', NULL,
            jsonb_build_object('full_name', btrim(v.full_name), 'doc_number', v.doc_number,
                               'date_of_birth', v.date_of_birth,
                               'motivo', left(COALESCE(NULLIF(btrim(p_motivo), ''), 'confirmado por el equipo de la escuela'), 300)));

    RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.crear_menor_confirmando_duplicado(uuid, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crear_menor_confirmando_duplicado(uuid, jsonb, uuid, text) TO service_role;

COMMENT ON FUNCTION public.crear_menor_confirmando_duplicado(uuid, jsonb, uuid, text) IS
  'Crea un menor saltando el guard de duplicados SOLO para ese INSERT, cuando el equipo de la escuela confirma que son personas distintas (mellizos, hermanos con datos repetidos). Solo service_role (BFF); valida que p_actor sea del equipo de la escuela; audita en audit_logs.';

COMMIT;
