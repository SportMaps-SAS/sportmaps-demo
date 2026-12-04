-- =============================================================================
-- 20261204133110_addon_gate_alcance_del_caller.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-04   Versión anterior: 20261204124558
-- Objetivo: school_has_addon(p_school_id, p_key) (creada en 20261003202416:90-101)
--   es SECURITY DEFINER y NO valida el alcance del caller: cualquier usuario
--   autenticado puede preguntar "¿la escuela X tiene el addon Y?" para CUALQUIER
--   escuela (UUID) y enterarse de qué contrata. Regla del repo: toda RPC que
--   recibe un id de escuela valida el alcance del caller ADENTRO y lo ata a ese id.
--
-- Qué hace: mismo contrato (boolean, misma firma) pero devuelve FALSE si el
--   caller no pertenece a esa escuela. "Pertenece" = cualquiera de:
--     · auth.uid() IS NULL  → service_role / conexión directa (BFF, jobs, tests).
--       `anon` no llega aquí: no tiene EXECUTE (ver GRANTs, que no se tocan).
--     · is_super_admin()
--     · p_school_id = ANY(user_school_ids())          (cualquier miembro activo)
--     · p_school_id = ANY(finance_read_school_ids())  (owner/admin/contador, incluye
--       schools.owner_id aunque no tenga fila en school_members)
--   Devuelve false (no excepción) para no romper a quien la use dentro de una
--   expresión; un "no autorizado" y un "no tiene el addon" son indistinguibles
--   desde fuera, que es justo el punto.
--
-- Llamadores verificados (Grep en supabase/migrations, bff/src, frontend/src):
--   · finance_permission() (20261003202416:154) — única llamada real. Solo llega
--     a school_has_addon tras pasar _finance_actor_role() <> NULL, o sea, el
--     caller ya es owner/admin/contador de esa escuela (está en
--     finance_read_school_ids) o super admin (cortocircuito previo). Sin cambio
--     de comportamiento.
--   · Solo mencionada en listas de excepciones I7 (20261005131059,
--     20261119125245). Ningún .ts/.tsx la llama (types.ts la declara, nada más).
--   NO se quita EXECUTE a authenticated (la usa finance_permission, que a su vez
--   la usan policies y RPC); NO se tocan los GRANT.
--
-- Riesgo / radio: bajo. Único cambio visible: un usuario que consulte el addon
--   de una escuela ajena recibe false. Si algún flujo no listado llamara con
--   una escuela donde el caller no es miembro, ahora vería false (más
--   restrictivo): ante la duda, ver el rollback.
-- Cómo probar (gemelo o sesión simulada):
--   select set_config('request.jwt.claims', json_build_object('sub','<uuid miembro>')::text, true);
--   set local role authenticated;
--   select public.school_has_addon('<su escuela con addon>', 'accounting');   -- true
--   select public.school_has_addon('<escuela AJENA con addon>', 'accounting'); -- false
--   y como service_role / sin JWT: true para cualquiera con el addon.
-- Rollback: migración NUEVA que haga CREATE OR REPLACE con el cuerpo original
--   (SELECT EXISTS (SELECT 1 FROM public.school_addons WHERE school_id = p_school_id
--    AND addon_key = p_key AND enabled)) — ver 20261003202416:90-101.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.school_has_addon(p_school_id uuid, p_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT COALESCE(
    (auth.uid() IS NULL
      OR public.is_super_admin()
      OR p_school_id = ANY ((SELECT public.user_school_ids())::uuid[])
      OR p_school_id = ANY ((SELECT public.finance_read_school_ids())::uuid[]))
    AND EXISTS (
      SELECT 1 FROM public.school_addons sa
       WHERE sa.school_id = p_school_id AND sa.addon_key = p_key AND sa.enabled
    ),
    false);
$function$;

-- GRANTs: idénticos a 20261003202416:198-201 (se repiten por idempotencia y
-- para que anon/PUBLIC no recuperen EXECUTE si los default privileges lo dieran).
REVOKE ALL ON FUNCTION public.school_has_addon(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_has_addon(uuid, text) TO authenticated, service_role;

COMMIT;
