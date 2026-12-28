-- =============================================================================
-- 20261204133223_egresos_fecha_pago_y_coherencia_insert.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-04   Versión anterior: 20261204133211
-- Objetivo: dos huecos de integridad en egresos (Contabilidad v2 · M4,
--   20261003202424:65-75):
--
--   A. pay_supplier_bill (cuerpo vivo = 20261005133939:269-348) acepta
--      p_paid_date NULL (el INSERT en expenses fallaría tarde o, peor, guardaría
--      basura según el DEFAULT) y fechas FUTURAS (un pago "hecho" mañana adelanta
--      caja y cuela el gasto en un período aún no vivido). Ahora: fecha obligatoria
--      y no posterior a HOY en America/Bogota. Se rechaza con RAISE EXCEPTION y
--      mensaje en español (el frontend muestra error.message; el resto de errores
--      de esta RPC son jsonb {ok:false,error:<código>}, que la UI muestra crudo,
--      de ahí el cambio a excepción con texto claro). ERRCODE 22023. El orden de
--      los chequeos se mantiene: la fecha se valida DESPUÉS de permiso y escuela
--      operativa, para no dar pistas a un caller sin acceso.
--
--   B. Policies de INSERT directo (PostgREST):
--      · expenses_insert_manual: hoy solo exige can_manage_finances(owner) y
--        kind='manual'. Un admin podía insertar con cualquier supplier_id /
--        category_id (de OTRA entidad), con source_payment_id (hace pasar el
--        gasto por "comisión de pasarela" => void_expense lo vuelve inanulable y
--        ocupa el índice único uq_expenses_source_payment de un pago ajeno), con
--        void_reason/voided_at/voided_by (gasto "anulado" falso) o con bill_id
--        (cuelga un gasto manual de una factura). Ahora el WITH CHECK exige:
--          - kind='manual', status <> 'void';
--          - source_payment_id, bill_id, void_reason, voided_at, voided_by NULL;
--          - supplier_id NULL o de un suppliers del MISMO dueño (owner_type+owner_id);
--          - category_id NULL, de sistema (owner_id NULL) o del MISMO dueño.
--        Coherencia owner_type/owner_id <-> school_id/branch_id: YA la impone el
--        CHECK de tabla expenses_school_coherence_chk (20260706000001:44-53:
--        school => school_id = owner_id; otro dueño => school_id y branch_id NULL);
--        no se duplica aquí.
--      · supplier_bills_insert: hoy exige can_manage_finances, amount_paid = 0 y
--        status = 'open'. Se agrega: supplier_id (NOT NULL) de un proveedor del
--        MISMO dueño; category_id NULL, de sistema o del mismo dueño;
--        void_reason/voided_at/voided_by NULL.
--      Payload real del frontend revisado (no se rompe):
--        AccountingPage.tsx:450 inserta {owner_type:'school', owner_id, school_id
--        = owner_id, branch_id, category_id (del selector: sistema o de la
--        escuela), kind:'manual', status:'paid', concept, amount, expense_date,
--        paid_date, payment_method, reference, notes, created_by} => cumple todo.
--        AccountingSuppliersPage.tsx:434 inserta {owner_type, owner_id,
--        supplier_id (de la lista del mismo dueño), category_id|null, invoice_no,
--        amount, issue_date, due_date, created_by} => cumple todo.
--      El BFF y los triggers/RPC DEFINER (fn_school_fee_to_expense, pay_supplier_bill,
--      post_payroll_run) escriben con service_role/owner y no pasan por estas policies.
--
-- Riesgo / radio: bajo-medio. Las subconsultas EXISTS sobre suppliers y
--   expense_categories corren con la RLS del caller: un admin las lee (policies
--   *_finance_read y exp_cat_read), así que no deberían ocultar filas legítimas;
--   si alguna entidad tuviera un proveedor/categoría que su dueño no puede leer,
--   su INSERT pasaría a fallar con 42501 (más restrictivo: lo buscado). No se
--   tocan filas existentes ni CHECKs. La RPC solo cambia para fechas nulas/futuras.
-- Cómo probar: como admin de escuela, insertar un gasto manual normal (OK);
--   con category_id de otra escuela (42501); con source_payment_id (42501); con
--   void_reason (42501). pay_supplier_bill(..., p_paid_date => NULL) y con
--   current_date+1 => excepción 22023 con texto claro; con hoy => OK.
-- Rollback: migración NUEVA que restaure las policies de 20261003202424:65-75
--   (WITH CHECK solo can_manage_finances + kind='manual' / amount_paid=0 AND
--   status='open') y el cuerpo de pay_supplier_bill de 20261005133939:269-348.
-- =============================================================================

BEGIN;

-- ─── A. pay_supplier_bill: fecha obligatoria y no futura ─────────────────────
CREATE OR REPLACE FUNCTION public.pay_supplier_bill(p_bill_id uuid, p_amount numeric, p_paid_date date, p_payment_method pay_method DEFAULT 'transfer'::pay_method, p_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_bill      public.supplier_bills;
    v_supplier  text;
    v_saldo     numeric;
    v_expense   uuid;
    v_new_paid  numeric;
    v_new_status public.bill_status;
BEGIN
    SELECT * INTO v_bill FROM public.supplier_bills WHERE id = p_bill_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'bill_not_found');
    END IF;
    -- DEFINER: este es EL control de acceso (la RLS ya no filtra).
    IF NOT public.can_manage_finances(v_bill.owner_type, v_bill.owner_id) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    -- Paridad con el trial_block RESTRICTIVE de expenses que el DEFINER salta.
    IF v_bill.owner_type = 'school' AND auth.uid() IS NOT NULL
       AND public.school_is_operational(v_bill.owner_id) IS NOT TRUE THEN
        RETURN jsonb_build_object('ok', false, 'error', 'school_not_operational');
    END IF;
    -- 20261005133939: una factura anulada no se paga.
    IF v_bill.status = 'void' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'bill_void');
    END IF;
    -- 20261204133223: fecha de pago obligatoria y no futura (hoy en Bogotá).
    IF p_paid_date IS NULL THEN
        RAISE EXCEPTION 'Indica la fecha en que se hizo el pago.'
            USING ERRCODE = '22023', HINT = 'PAID_DATE_REQUIRED';
    END IF;
    IF p_paid_date > (now() AT TIME ZONE 'America/Bogota')::date THEN
        RAISE EXCEPTION 'La fecha de pago no puede ser posterior a hoy. Registra el pago cuando ya se haya hecho.'
            USING ERRCODE = '22023', HINT = 'PAID_DATE_IN_FUTURE';
    END IF;

    v_saldo := v_bill.amount - v_bill.amount_paid;
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
    END IF;
    IF p_amount > v_saldo THEN
        RETURN jsonb_build_object('ok', false, 'error', 'amount_exceeds_balance', 'saldo', v_saldo);
    END IF;

    SELECT name INTO v_supplier FROM public.suppliers WHERE id = v_bill.supplier_id;

    -- 1. Egreso enlazado (entra al libro de caja).
    INSERT INTO public.expenses (
        owner_type, owner_id,
        school_id, branch_id,
        category_id, kind, status,
        concept, amount, expense_date, paid_date,
        payment_method, reference,
        created_by, supplier_id, bill_id
    ) VALUES (
        v_bill.owner_type, v_bill.owner_id,
        CASE WHEN v_bill.owner_type = 'school' THEN v_bill.owner_id ELSE NULL END,
        NULL,
        v_bill.category_id, 'supplier_bill', 'paid',
        'Pago proveedor: ' || COALESCE(v_supplier, 'proveedor')
            || COALESCE(' · ' || v_bill.invoice_no, ''),
        p_amount, p_paid_date, p_paid_date,
        p_payment_method, p_reference,
        auth.uid(), v_bill.supplier_id, v_bill.id
    )
    RETURNING id INTO v_expense;

    -- 2. Actualizar saldo y estado de la factura.
    v_new_paid   := v_bill.amount_paid + p_amount;
    v_new_status := CASE WHEN v_new_paid >= v_bill.amount THEN 'paid'::public.bill_status
                         ELSE 'partially_paid'::public.bill_status END;
    UPDATE public.supplier_bills
       SET amount_paid = v_new_paid,
           status      = v_new_status,
           updated_at  = now()
     WHERE id = p_bill_id;

    RETURN jsonb_build_object('ok', true, 'expense_id', v_expense,
                              'amount_paid', v_new_paid, 'status', v_new_status);
END;
$function$;

REVOKE ALL ON FUNCTION public.pay_supplier_bill(uuid, numeric, date, pay_method, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pay_supplier_bill(uuid, numeric, date, pay_method, text) TO authenticated, service_role;

-- ─── B. INSERT directo con coherencia ────────────────────────────────────────
DROP POLICY IF EXISTS expenses_insert_manual ON public.expenses;
CREATE POLICY expenses_insert_manual ON public.expenses
  FOR INSERT TO authenticated
  WITH CHECK (
    public.can_manage_finances(owner_type, owner_id)
    AND kind = 'manual'
    AND status <> 'void'
    AND source_payment_id IS NULL
    AND bill_id IS NULL
    AND void_reason IS NULL AND voided_at IS NULL AND voided_by IS NULL
    AND (supplier_id IS NULL OR EXISTS (
          SELECT 1 FROM public.suppliers s
           WHERE s.id = expenses.supplier_id
             AND s.owner_type = expenses.owner_type AND s.owner_id = expenses.owner_id))
    AND (category_id IS NULL OR EXISTS (
          SELECT 1 FROM public.expense_categories c
           WHERE c.id = expenses.category_id
             AND (c.owner_id IS NULL
                  OR (c.owner_type = expenses.owner_type AND c.owner_id = expenses.owner_id))))
  );

DROP POLICY IF EXISTS supplier_bills_insert ON public.supplier_bills;
CREATE POLICY supplier_bills_insert ON public.supplier_bills
  FOR INSERT TO authenticated
  WITH CHECK (
    public.can_manage_finances(owner_type, owner_id)
    AND amount_paid = 0 AND status = 'open'
    AND void_reason IS NULL AND voided_at IS NULL AND voided_by IS NULL
    AND EXISTS (
          SELECT 1 FROM public.suppliers s
           WHERE s.id = supplier_bills.supplier_id
             AND s.owner_type = supplier_bills.owner_type AND s.owner_id = supplier_bills.owner_id)
    AND (category_id IS NULL OR EXISTS (
          SELECT 1 FROM public.expense_categories c
           WHERE c.id = supplier_bills.category_id
             AND (c.owner_id IS NULL
                  OR (c.owner_type = supplier_bills.owner_type AND c.owner_id = supplier_bills.owner_id))))
  );

COMMIT;
