-- =============================================================================
-- 20261218120552_mcp_endurecimiento.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-18   Versión anterior: 20261218115758
-- Objetivo: cierre de la auditoría del conector MCP (docs/plan-cierre-auditoria-mcp-2026-12-17.md, Fase 3).
--   1. mcp_clients.disabled_at: interruptor por cliente (H-11).
--   2. Índice único: una sola conexión vigente por persona, escuela y cliente (H-12).
--   3. Conteos de inscritos y asistencia en SQL, sin el tope de 1.000 filas (H-03, H-07, H-14).
--   4. mcp_limpieza(): borra tokens vencidos y clientes que nunca tuvieron conexión (H-12).
--   No toca RLS ni policies. Las tres funciones son solo para service_role (el BFF), sin SECURITY DEFINER.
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

-- 1. Interruptor por cliente (spec §8.2, punto 3). Se acciona por SQL; no lleva pantalla.
ALTER TABLE public.mcp_clients ADD COLUMN IF NOT EXISTS disabled_at timestamptz;

-- 2. Una sola conexión vigente por persona, escuela y cliente (hoy hay 0 duplicadas).
CREATE UNIQUE INDEX IF NOT EXISTS mcp_grants_vigente_uidx
    ON public.mcp_grants (profile_id, school_id, client_id) WHERE revoked_at IS NULL;

-- 3. Conteos en SQL: sin el tope de 1.000 filas y sin traer registros al BFF.
CREATE OR REPLACE FUNCTION public.mcp_inscritos_por_grupo(p_school_id uuid)
RETURNS TABLE (team_id uuid, activos integer)
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT e.team_id, count(*)::integer
    FROM public.enrollments e
    WHERE e.school_id = p_school_id
      AND e.status = 'active'
      AND (SELECT auth.role()) = 'service_role'
    GROUP BY e.team_id
$$;

CREATE OR REPLACE FUNCTION public.mcp_asistencia_por_grupo(
    p_school_id uuid, p_desde date, p_hasta date, p_team_id uuid DEFAULT NULL)
RETURNS TABLE (team_id uuid, presentes integer, tarde integer, faltas integer, excusas integer, personas integer)
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT a.team_id,
           (count(*) FILTER (WHERE a.status = 'present'))::integer,
           (count(*) FILTER (WHERE a.status = 'late'))::integer,
           (count(*) FILTER (WHERE a.status = 'absent'))::integer,
           (count(*) FILTER (WHERE a.status = 'excused'))::integer,
           (count(DISTINCT COALESCE(a.child_id, a.user_id, a.unregistered_athlete_id)))::integer
    FROM public.attendance_records a
    WHERE a.school_id = p_school_id
      AND a.attendance_date BETWEEN p_desde AND p_hasta
      AND (p_team_id IS NULL OR a.team_id = p_team_id)
      AND (SELECT auth.role()) = 'service_role'
    GROUP BY a.team_id
$$;

-- 4. Limpieza diaria: tokens vencidos hace más de 24 h y clientes de más de 7 días que nunca tuvieron conexión.
CREATE OR REPLACE FUNCTION public.mcp_limpieza()
RETURNS TABLE (tokens_borrados integer, clientes_borrados integer)
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_tokens integer := 0;
    v_clientes integer := 0;
BEGIN
    IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'mcp_limpieza: solo service_role' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.mcp_tokens t WHERE t.expires_at < now() - interval '24 hours';
    GET DIAGNOSTICS v_tokens = ROW_COUNT;
    DELETE FROM public.mcp_clients c
     WHERE c.created_at < now() - interval '7 days'
       AND NOT EXISTS (SELECT 1 FROM public.mcp_grants g WHERE g.client_id = c.client_id);
    GET DIAGNOSTICS v_clientes = ROW_COUNT;
    RETURN QUERY SELECT v_tokens, v_clientes;
END
$$;

-- 5. Solo el BFF. Sin SECURITY DEFINER: corren con service_role, que ya salta RLS.
REVOKE ALL ON FUNCTION public.mcp_inscritos_por_grupo(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mcp_asistencia_por_grupo(uuid, date, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mcp_limpieza() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_inscritos_por_grupo(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.mcp_asistencia_por_grupo(uuid, date, date, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.mcp_limpieza() TO service_role;

COMMIT;
