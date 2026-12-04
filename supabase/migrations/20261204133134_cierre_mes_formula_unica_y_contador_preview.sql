-- =============================================================================
-- 20261204133134_cierre_mes_formula_unica_y_contador_preview.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-04   Versión anterior: 20261204133110
-- Objetivo: preview_close_month (20260827221826) calculaba total_settled con
--   sum(amount) para 'paid' + sum(amount_paid) para 'partial'. Eso ignora la
--   regla única de ingreso (D-ING, finance_income_amount de 20261003202419:
--   paid = LEAST(amount, COALESCE(amount_paid, amount)); partial = LEAST(amount,
--   COALESCE(amount_paid, 0))), así que el snapshot congelado en monthly_closes
--   podía NO cuadrar con Gestión de Pagos / libro / EdR (un 'paid' con
--   amount_paid < amount, o con excedente, contaba distinto).
--
-- Qué hace:
--   1. preview_close_month: total_settled = sum(finance_income_amount(status,
--      amount, amount_paid)) sobre status IN ('paid','partial'). El FILTRO de
--      período se mantiene como estaba (period_year/period_month, sede con NULL):
--      NO se usa finance_income_summary porque ese agrupa por payment_date y el
--      cierre de cobros congela por período de cobro. Misma fórmula, mismo
--      criterio de período => total_open (expected - settled) queda coherente.
--      Mismas claves de salida, misma firma.
--   2. Permiso de PREVIEW: además de super admin / is_school_admin, entra quien
--      tenga finance_permission('school', id, 'read') => el rol 'accountant'
--      (y el owner por schools.owner_id) puede VER la vista previa. 'read' no
--      exige el addon accounting (a diferencia de write/close).
--   3. close_month NO se redefine: sigue exigiendo super admin / is_school_admin
--      (el contador NO cierra), y obtiene la fórmula nueva porque llama a
--      preview_close_month. Su cuerpo, firma y GRANT no cambian. Nota: close_month
--      llama a preview dentro del mismo caller, así que el gate nuevo no lo afecta.
--
-- DISCREPANCIA CON EL SPEC (decisión para la QA/Producto, ver informe): el
--   docs/specs/contabilidad-v2.md §3.8 marca `close` = ✅ para el contador y
--   finance_permission(...,'close') ya lo concede (20261003202416). Aquí se
--   aplicó la instrucción de la lead (contador PREVIEW sí, CERRAR no) por ser lo
--   conservador: esta RPC reescribe monthly_closes (scope 'cobros', recerrar
--   sobreescribe), y usar finance_permission('close') además agregaría la
--   exigencia del addon accounting que hoy este botón NO tiene (regresión para
--   escuelas sin addon). Si Producto confirma que el contador cierra, es una
--   migración aparte: cambiar el gate de close_month a
--   finance_permission('school', p_school_id, 'close') OR is_school_admin(...).
--
-- Riesgo / radio: bajo. Cambia los NÚMEROS de total_settled/total_open solo en
--   cobros 'paid' con amount_paid distinto de amount (o NULL, que cuenta amount
--   igual que antes). Los cierres YA guardados en monthly_closes no se tocan
--   (solo cambian al recerrar). El contador gana acceso de lectura a la vista
--   previa; nadie pierde acceso.
-- Cómo probar: en una escuela con un pago 'paid' con amount_paid < amount en el
--   mes, preview_close_month.total_settled debe igualar
--   finance_income_summary(...)/school_payment_kpis.revenue_total de ese mes y
--   sede. Con sesión de contador: preview OK, close_month => 'No autorizado'.
--   Con sesión de coach: preview => 'No autorizado'.
-- Rollback: migración nueva con CREATE OR REPLACE y el cuerpo de
--   20260827221826 (sum(amount) FILTER paid + sum(amount_paid) FILTER partial y
--   el gate is_super_admin/is_school_admin).
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.preview_close_month(
    p_school_id uuid,
    p_year      int,
    p_month     int,
    p_branch_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_caller uuid := auth.uid();
    v_result jsonb;
BEGIN
    IF v_caller IS NOT NULL
       AND NOT (public.is_super_admin()
                OR public.is_school_admin(p_school_id)
                OR public.finance_permission('school', p_school_id, 'read')) THEN
        RAISE EXCEPTION 'No autorizado para ver el cierre de esta escuela.';
    END IF;

    IF p_year IS NULL OR p_month IS NULL OR p_month < 1 OR p_month > 12 THEN
        RAISE EXCEPTION 'Periodo inválido.';
    END IF;

    SELECT jsonb_build_object(
        'school_id',       p_school_id,
        'branch_id',       p_branch_id,
        'period_year',     p_year,
        'period_month',    p_month,
        'count_expected',  count(*) FILTER (WHERE status NOT IN ('cancelled','rejected')),
        'total_expected',  COALESCE(sum(amount) FILTER (WHERE status NOT IN ('cancelled','rejected')), 0),
        'count_settled',   count(*) FILTER (WHERE status IN ('paid','partial')),
        -- Fórmula única de ingreso (D-ING): la misma de libro, KPIs y EdR.
        'total_settled',   COALESCE(sum(public.finance_income_amount(status, amount, amount_paid))
                                    FILTER (WHERE status IN ('paid','partial')), 0),
        'total_late_fees', COALESCE(sum(late_fee_amount) FILTER (WHERE status NOT IN ('cancelled','rejected')), 0)
    )
    INTO v_result
    FROM public.payments
    WHERE school_id = p_school_id
      AND period_year = p_year AND period_month = p_month
      AND (p_branch_id IS NULL OR branch_id IS NULL OR branch_id = p_branch_id);

    -- count_open/total_open son residuales: expected - settled. A propósito
    -- más simples que la cartera "real" de get_payment_aging_report.
    RETURN v_result || jsonb_build_object(
        'count_open', (v_result->>'count_expected')::int - (v_result->>'count_settled')::int,
        'total_open', (v_result->>'total_expected')::numeric - (v_result->>'total_settled')::numeric
    );
END;
$$;

COMMENT ON FUNCTION public.preview_close_month(uuid, int, int, uuid) IS
    'F1 Cierre de Mes: totales agregados que congelaría close_month, sin escribir nada. total_settled usa finance_income_amount (fórmula única D-ING). Lo puede ver el admin de la escuela, el super admin y quien tenga finance_permission(read) (contador). total_open/count_open son residuales (expected-settled). 20261204133134.';

-- Mismos GRANT que 20260827221826 (close_month no se toca).
REVOKE ALL ON FUNCTION public.preview_close_month(uuid, int, int, uuid) FROM PUBLIC, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.preview_close_month(uuid, int, int, uuid) TO authenticated;

COMMIT;
