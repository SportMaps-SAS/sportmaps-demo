-- =============================================================================
-- 20261218115758_bloqueo_por_mora_saas.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-18   Versión anterior: 20261217154018
-- Objetivo: bloquear a las escuelas que no pagan su suscripción SaaS.
--   Spec: docs/specs/bloqueo-por-mora-saas.md
--
-- Regla (decidida 2026-12-18): factura del periodo vence el día 5; 15 días de
-- gracia (hasta el 20); el 21 a las 00:00 hora Colombia queda bloqueada.
-- SIN excepciones: se ignoran blocking_exempt y account_type. Al marcar la
-- factura pagada se desbloquea sola (es un cálculo, no un estado guardado).
--
-- POR QUÉ NO SE TOCA school_is_operational():
--   Esa función la usan policies de RLS y guards de RPC y vale IGUAL para todos
--   los usuarios de la escuela. La mora distingue por ROL (staff bloqueado,
--   familias normales). Si la mora entrara ahí, RLS bloquearía también a padres
--   y atletas, incluido el pago de sus cuotas. Por eso la mora es una rama
--   aparte, que consume el BFF (por rol) y el frontend.
--   CONSECUENCIA: esta migración NO cierra el acceso directo del navegador a
--   Supabase por RLS (un staff con curl al REST de Supabase seguiría leyendo).
--   El muro es BFF + frontend. Endurecerlo por RLS es una fase aparte.
--
-- Qué crea:
--   · school_subscriptions.billing_grace_days (default 15; prórroga por escuela)
--   · índice parcial sobre facturas pendientes/vencidas
--   · school_billing_overdue(school)        interno: factura vencida más antigua
--   · school_billing_role_level(school,user) interno: admin|staff|family|platform
--   · school_billing_is_blocked(school)      service_role: ¿bloqueada? (jobs)
--   · school_billing_gate(school,user)       service_role: open|blocked_admin|blocked_staff
--   · school_billing_block_state(school)     authenticated: estado para el muro/banner
--   · admin_set_billing_grace_days / admin_list_billing_mora   super admin
-- =============================================================================

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Gracia por escuela
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.school_subscriptions
    ADD COLUMN IF NOT EXISTS billing_grace_days integer NOT NULL DEFAULT 15;

ALTER TABLE public.school_subscriptions
    DROP CONSTRAINT IF EXISTS school_subscriptions_billing_grace_days_check;
ALTER TABLE public.school_subscriptions
    ADD CONSTRAINT school_subscriptions_billing_grace_days_check
    CHECK (billing_grace_days BETWEEN 0 AND 90);

COMMENT ON COLUMN public.school_subscriptions.billing_grace_days IS
    'Días de gracia después del vencimiento de la factura SaaS antes del bloqueo por mora. '
    'Default 15 (vence el 5, bloquea el 21). Es una prórroga, NO una exención.';

-- El middleware del BFF consulta esto por escuela (con cache de 60 s).
CREATE INDEX IF NOT EXISTS idx_school_sub_invoices_mora
    ON public.school_subscription_invoices (school_id, due_date)
    WHERE status IN ('pending', 'overdue');

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Factura vencida más antigua de una escuela (interno)
--
-- Fecha de corte en hora Colombia, no UTC: si no, el bloqueo caería a las 7 p. m.
-- del día 20. Vencida = due_date < hoy. Bloqueada = due_date + gracia < hoy,
-- es decir, vence el 5 + 15 → el 20 todavía abre; el 21 bloquea.
-- Solo cuenta si la escuela tiene facturación SaaS activa y monto > 0.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.school_billing_overdue(p_school_id uuid)
RETURNS TABLE (
    invoice_id     uuid,
    invoice_number text,
    amount_cents   integer,
    due_date       date,
    days_overdue   integer,
    grace_days     integer,
    block_date     date,
    is_blocked     boolean,
    today_co       date
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    WITH hoy AS (
        SELECT (now() AT TIME ZONE 'America/Bogota')::date AS d
    )
    SELECT inv.id,
           inv.invoice_number,
           inv.amount_cents,
           inv.due_date,
           (hoy.d - inv.due_date)::integer,
           sub.billing_grace_days,
           (inv.due_date + sub.billing_grace_days + 1),
           ((inv.due_date + sub.billing_grace_days) < hoy.d),
           hoy.d
      FROM hoy
      CROSS JOIN public.school_subscriptions sub
      JOIN public.school_subscription_invoices inv ON inv.school_id = sub.school_id
     WHERE sub.school_id = p_school_id
       AND sub.saas_billing_enabled = true
       AND inv.status IN ('pending', 'overdue')
       AND inv.amount_cents > 0
       AND inv.due_date < hoy.d
     ORDER BY inv.due_date ASC
     LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.school_billing_overdue(uuid) FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Rol del usuario frente a la escuela (interno)
--    platform = admin de plataforma (puede desbloquear: nunca se le bloquea)
--    admin    = owner/admin de la escuela
--    staff    = cualquier otro rol que NO sea padre/atleta (coach, contador, CM…)
--    family   = padre/atleta, o sin relación con la escuela
--    Multirol: el staff gana sobre la familia.
--    Mismas vías que user_admin_school_ids() / user_staff_school_ids(), pero con
--    el usuario como parámetro: el BFF usa service_role y ahí auth.uid() es NULL.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.school_billing_role_level(p_school_id uuid, p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF p_user_id IS NULL THEN
        RETURN 'family';
    END IF;

    -- Staff de plataforma = fila ACTIVA en platform_admins, NUNCA profiles.role:
    -- esa columna la puede escribir el propio usuario (ver authMiddleware.ts).
    IF EXISTS (
        SELECT 1 FROM public.platform_admins pa
         WHERE pa.profile_id = p_user_id AND pa.is_active = true
    ) THEN
        RETURN 'platform';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.school_members sm
         WHERE sm.profile_id = p_user_id
           AND sm.school_id = p_school_id
           AND sm.status = 'active'
           AND sm.role::text IN ('owner', 'admin', 'school_admin', 'super_admin')
    ) OR EXISTS (
        SELECT 1 FROM public.schools s
         WHERE s.id = p_school_id AND s.owner_id = p_user_id
    ) THEN
        RETURN 'admin';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.school_members sm
         WHERE sm.profile_id = p_user_id
           AND sm.school_id = p_school_id
           AND sm.status = 'active'
           AND sm.role::text NOT IN ('parent', 'athlete')
    ) OR EXISTS (
        SELECT 1 FROM public.school_staff ss
         WHERE ss.school_id = p_school_id
           AND ss.status = 'active'
           AND ss.coach_auth_id = p_user_id
    ) OR EXISTS (
        SELECT 1 FROM public.school_staff ss
          JOIN auth.users au ON LOWER(au.email) = LOWER(ss.email)
         WHERE au.id = p_user_id
           AND ss.school_id = p_school_id
           AND ss.coach_auth_id IS NULL
           AND ss.status = 'active'
    ) THEN
        RETURN 'staff';
    END IF;

    RETURN 'family';
END;
$$;

REVOKE ALL ON FUNCTION public.school_billing_role_level(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Para el BFF (service_role)
-- ─────────────────────────────────────────────────────────────────────────────

-- 4a. ¿Escuela bloqueada por mora? Sin usuario: para jobs y automatizaciones que
--     INICIA la escuela (bot, cobros automáticos, campañas). Webhooks entrantes
--     no deben consultarla: siguen pasando para no perder pagos ya entregados.
CREATE OR REPLACE FUNCTION public.school_billing_is_blocked(p_school_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT COALESCE(
        (SELECT o.is_blocked FROM public.school_billing_overdue(p_school_id) o),
        false
    );
$$;

REVOKE ALL ON FUNCTION public.school_billing_is_blocked(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.school_billing_is_blocked(uuid) TO service_role;

-- 4b. Gate por rol para el middleware: 'open' | 'blocked_admin' | 'blocked_staff'.
--     Familias, plataforma y gente sin relación con la escuela: siempre 'open'.
CREATE OR REPLACE FUNCTION public.school_billing_gate(p_school_id uuid, p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_level text;
BEGIN
    IF NOT public.school_billing_is_blocked(p_school_id) THEN
        RETURN 'open';
    END IF;

    v_level := public.school_billing_role_level(p_school_id, p_user_id);

    RETURN CASE v_level
        WHEN 'admin' THEN 'blocked_admin'
        WHEN 'staff' THEN 'blocked_staff'
        ELSE 'open'
    END;
END;
$$;

REVOKE ALL ON FUNCTION public.school_billing_gate(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.school_billing_gate(uuid, uuid) TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Para el frontend (authenticated): estado del muro/banner de ESTA sesión
--    Alcance: solo informa sobre la relación del propio caller con esa escuela.
--    · familia / plataforma / sin relación → {"state":"none"}
--    · staff  → solo si ya está bloqueada: {"state":"blocked","level":"staff"} (sin montos)
--    · admin  → "warning" en la gracia y "blocked" desde el día 21, con los datos
--               de la factura para poder pagar.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.school_billing_block_state(p_school_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_level text;
    o       record;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN jsonb_build_object('state', 'none');
    END IF;

    v_level := public.school_billing_role_level(p_school_id, auth.uid());
    IF v_level NOT IN ('admin', 'staff') THEN
        RETURN jsonb_build_object('state', 'none');
    END IF;

    SELECT * INTO o FROM public.school_billing_overdue(p_school_id);
    IF NOT FOUND THEN
        RETURN jsonb_build_object('state', 'none');
    END IF;

    IF v_level = 'staff' THEN
        IF o.is_blocked THEN
            RETURN jsonb_build_object('state', 'blocked', 'level', 'staff');
        END IF;
        RETURN jsonb_build_object('state', 'none');
    END IF;

    RETURN jsonb_build_object(
        'state',          CASE WHEN o.is_blocked THEN 'blocked' ELSE 'warning' END,
        'level',          'admin',
        'invoice_id',     o.invoice_id,
        'invoice_number', o.invoice_number,
        'amount_cents',   o.amount_cents,
        'due_date',       o.due_date,
        'days_overdue',   o.days_overdue,
        'block_date',     o.block_date,
        'days_left',      GREATEST(o.block_date - o.today_co, 0)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.school_billing_block_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_billing_block_state(uuid) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Super admin: prórroga y lista de mora
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_set_billing_grace_days(p_school_id uuid, p_days integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF NOT public.is_super_admin() THEN
        RAISE EXCEPTION 'Solo super admin' USING ERRCODE = '42501';
    END IF;
    IF p_days IS NULL OR p_days < 0 OR p_days > 90 THEN
        RAISE EXCEPTION 'Los días de gracia van de 0 a 90' USING ERRCODE = '22023';
    END IF;

    UPDATE public.school_subscriptions
       SET billing_grace_days = p_days
     WHERE school_id = p_school_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'La escuela no tiene suscripción' USING ERRCODE = 'P0002';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_billing_grace_days(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_billing_grace_days(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_billing_mora()
RETURNS TABLE (
    o_school_id       uuid,
    o_school_name     text,
    o_plan_code       text,
    o_invoice_number  text,
    o_amount_cents    integer,
    o_due_date        date,
    o_days_overdue    integer,
    o_grace_days      integer,
    o_block_date      date,
    o_state           text,
    o_blocking_exempt boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF NOT public.is_super_admin() THEN
        RAISE EXCEPTION 'Solo super admin' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT s.id,
           s.name::text,
           sub.plan_code::text,
           o.invoice_number,
           o.amount_cents,
           o.due_date,
           o.days_overdue,
           o.grace_days,
           o.block_date,
           CASE WHEN o.is_blocked THEN 'blocked' ELSE 'warning' END,
           COALESCE(sub.blocking_exempt, false)
      FROM public.school_subscriptions sub
      JOIN public.schools s ON s.id = sub.school_id
      CROSS JOIN LATERAL public.school_billing_overdue(sub.school_id) o
     WHERE sub.saas_billing_enabled = true
     ORDER BY o.due_date ASC, s.name ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_billing_mora() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_billing_mora() TO authenticated;

COMMIT;
