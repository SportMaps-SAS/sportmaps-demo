-- =============================================================================
-- 20261204201118_corregir_metodo_pago.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-05   Versión anterior: 20261204140713
-- Objetivo: «Corregir método de pago». Un pago YA registrado (status 'paid')
--   puede haberse marcado en EFECTIVO siendo TRANSFERENCIA (o al revés). Hoy no
--   hay forma de arreglarlo desde la app: los pagos 'paid' son definitivos
--   (fn_guard_payments_client bloquea cualquier UPDATE de cliente sobre ellos).
--
-- Qué hace: RPC `corregir_metodo_pago(p_payment_id, p_nuevo_metodo, p_motivo)`.
--   · SECURITY DEFINER + search_path fijo. Alcance ADENTRO, atado a la escuela
--     DEL PAGO: administra esa escuela (user_admin_school_ids()) o es super admin.
--   · Motivo obligatorio (3 a 200 caracteres). Solo 'paid'. Solo efectivo <->
--     transferencia ('cash' / 'transfer'), y actualiza payment_method Y
--     payment_channel juntos (así los escriben register_manual_payments y el
--     modal de «Registrar pago»). _libro_excluido excluye el canal 'cash' del
--     libro de comprobantes: por eso el canal tiene que acompañar al método.
--   · BLOQUEA (con mensaje en español):
--       - pago de pasarela (provider_transaction_id / wompi_*) o con otro
--         método/canal (saldo a favor, online…): no es efectivo ni transferencia;
--       - factura electrónica vigente del pago (draft/queued/sent/accepted): se
--         corrige con nota crédito, no tocando el pago;
--       - pago dentro de una sesión de caja (cash_session_id), cerrada o abierta:
--         el cuadre de caja ya lo contó con ese método;
--       - mes cerrado (monthly_closes scope 'cobros', status 'cerrado') del
--         periodo del cobro: reabrir el mes primero;
--       - transfer -> cash con comprobante adjunto (el archivo contradice el
--         efectivo y el libro de comprobantes ya lo acreditó).
--   · NO toca montos, saldo a favor, fechas ni estado.
--   · Auditoría: fila en payment_audit_logs (old/new_status = 'paid', actor =
--     quien corrige, nota con método anterior, nuevo y motivo). Además
--     trg_audit_payments deja el UPDATE en audit_logs.
--
-- La guarda del trigger NO se debilita ni se toca: fn_guard_payments_client
-- retorna de inmediato cuando current_user NOT IN ('authenticated','anon'); esta
-- función es SECURITY DEFINER del dueño (postgres), así que su UPDATE no pasa
-- por la guarda del cliente, y ningún camino del navegador gana nada. Los demás
-- triggers de payments (libro, extend_enrollment, descuentos, fee_to_expense…)
-- solo reaccionan a cambios de status/montos/receipt_url: este UPDATE no los
-- dispara. El UPDATE se limita a payment_method, payment_channel y updated_at.
--
-- Riesgo / radio: bajo. Función nueva, sin cambios sobre datos existentes ni
--   sobre ningún objeto existente. Solo la invoca un admin de la escuela del pago.
-- Cómo probar: supabase/migrations/_smoke/corregir_metodo_pago_smoke.sql
--   (BEGIN … ROLLBACK).
-- Rollback: DROP FUNCTION public.corregir_metodo_pago(uuid, text, text);
--   (los pagos ya corregidos conservan el método nuevo; la nota queda en
--   payment_audit_logs).
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.corregir_metodo_pago(
    p_payment_id   uuid,
    p_nuevo_metodo text,
    p_motivo       text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_uid      uuid := auth.uid();
    v_p        public.payments%ROWTYPE;
    v_motivo   text := btrim(COALESCE(p_motivo, ''));
    v_actual   text;
    v_factura  text;
    v_anio     int;
    v_mes      int;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'no_autenticado: inicia sesión para corregir el método de pago' USING ERRCODE = '42501';
    END IF;
    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'pago_obligatorio' USING ERRCODE = '22023';
    END IF;
    IF p_nuevo_metodo IS NULL OR p_nuevo_metodo NOT IN ('cash', 'transfer') THEN
        RAISE EXCEPTION 'metodo_invalido: solo se puede cambiar entre efectivo y transferencia' USING ERRCODE = '22023';
    END IF;
    IF char_length(v_motivo) < 3 OR char_length(v_motivo) > 200 THEN
        RAISE EXCEPTION 'motivo_invalido: escribe el motivo (de 3 a 200 caracteres)' USING ERRCODE = '22023';
    END IF;

    -- Se toma el pago bloqueado: dos correcciones a la vez no se pisan.
    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pago_no_encontrado' USING ERRCODE = 'P0002';
    END IF;

    -- Alcance: la escuela DEL PAGO (no «admin de alguna escuela»). El mismo
    -- mensaje para «no existe» y «no es tuyo» evitaría enumerar ids, pero aquí
    -- el id ya salió de una pantalla del admin; se prefiere el error claro.
    IF v_p.school_id IS NULL
       OR NOT (v_p.school_id = ANY (public.user_admin_school_ids()) OR public.is_super_admin()) THEN
        RAISE EXCEPTION 'sin_permiso: solo la administración de la escuela puede corregir el método de pago'
            USING ERRCODE = '42501';
    END IF;
    IF NOT public.school_is_operational(v_p.school_id) THEN
        RAISE EXCEPTION 'escuela_no_operativa: la cuenta de la escuela está bloqueada para esta operación'
            USING ERRCODE = '42501';
    END IF;

    IF v_p.status IS DISTINCT FROM 'paid' THEN
        RAISE EXCEPTION 'pago_no_pagado: solo se corrige el método de un pago ya registrado como pagado'
            USING ERRCODE = 'P0001';
    END IF;

    -- Método actual: el canal manda (es lo que lee _libro_excluido); si el canal
    -- es el genérico 'manual', vale el método. Cualquier otro valor (online,
    -- saldo_a_favor, pse, card…) no se corrige aquí.
    v_actual := CASE
        WHEN v_p.payment_channel IN ('cash', 'transfer') THEN v_p.payment_channel
        WHEN COALESCE(v_p.payment_channel, 'manual') = 'manual'
             AND v_p.payment_method IN ('cash', 'transfer') THEN v_p.payment_method
    END;
    IF v_actual IS NULL
       OR v_p.provider_transaction_id IS NOT NULL
       OR v_p.wompi_transaction_id IS NOT NULL
       OR v_p.wompi_id IS NOT NULL THEN
        RAISE EXCEPTION 'metodo_no_corregible: este pago no se registró como efectivo ni transferencia (pasarela, saldo a favor u otro medio)'
            USING ERRCODE = 'P0001';
    END IF;
    IF v_actual = p_nuevo_metodo THEN
        RAISE EXCEPTION 'sin_cambio: el pago ya figura como %', CASE v_actual WHEN 'cash' THEN 'efectivo' ELSE 'transferencia' END
            USING ERRCODE = 'P0001';
    END IF;

    -- Factura electrónica vigente del pago: se corrige con nota crédito.
    SELECT COALESCE(NULLIF(btrim(COALESCE(i.prefix, '') || COALESCE(i.number::text, '')), ''), i.status)
      INTO v_factura
      FROM public.electronic_invoices i
     WHERE i.payment_id = v_p.id
       AND i.document_type = 'invoice'
       AND i.status IN ('draft', 'queued', 'sent', 'accepted')
     ORDER BY i.created_at DESC
     LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'factura_emitida: el pago ya tiene factura electrónica (%). Se corrige con una nota crédito en Contabilidad → Facturación electrónica', v_factura
            USING ERRCODE = 'P0001';
    END IF;

    -- Sesión de caja: el cuadre ya contó el pago con su método.
    IF v_p.cash_session_id IS NOT NULL THEN
        RAISE EXCEPTION 'caja_cerrada: el pago pertenece a una sesión de caja; el cuadre de caja ya lo contó con el método actual'
            USING ERRCODE = 'P0001';
    END IF;

    -- Mes cerrado: periodo del cobro (el cierre congela por periodo de cobro);
    -- sin periodo, el mes de la fecha de pago. Cierre de toda la escuela
    -- (branch_id NULL) o de la sede del pago.
    v_anio := COALESCE(v_p.period_year::int,  extract(year  FROM v_p.payment_date)::int);
    v_mes  := COALESCE(v_p.period_month::int, extract(month FROM v_p.payment_date)::int);
    IF v_anio IS NOT NULL AND v_mes IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.monthly_closes mc
         WHERE mc.school_id    = v_p.school_id
           AND mc.scope        = 'cobros'
           AND mc.status       = 'cerrado'
           AND mc.period_year  = v_anio
           AND mc.period_month = v_mes
           AND (mc.branch_id IS NULL OR mc.branch_id IS NOT DISTINCT FROM v_p.branch_id)
    ) THEN
        RAISE EXCEPTION 'mes_cerrado: el mes % del % está cerrado; reábrelo en Cierre de mes antes de corregir el método', v_mes, v_anio
            USING ERRCODE = 'P0001';
    END IF;

    -- Un comprobante adjunto contradice «efectivo» (y el libro ya lo acreditó).
    IF p_nuevo_metodo = 'cash' AND v_p.receipt_url IS NOT NULL THEN
        RAISE EXCEPTION 'tiene_comprobante: el pago tiene un comprobante adjunto, no puede pasar a efectivo'
            USING ERRCODE = 'P0001';
    END IF;

    -- Solo método y canal (juntos). Nada de montos, saldo a favor ni fechas.
    UPDATE public.payments
       SET payment_method  = p_nuevo_metodo,
           payment_channel = p_nuevo_metodo,
           updated_at      = now()
     WHERE id = v_p.id;

    INSERT INTO public.payment_audit_logs (payment_id, school_id, old_status, new_status, changed_by, notes)
    VALUES (
        v_p.id, v_p.school_id, v_p.status, v_p.status, v_uid,
        left(format('Método de pago corregido: %s → %s · motivo: %s',
                    CASE v_actual WHEN 'cash' THEN 'efectivo' ELSE 'transferencia' END,
                    CASE p_nuevo_metodo WHEN 'cash' THEN 'efectivo' ELSE 'transferencia' END,
                    v_motivo), 1000)
    );

    RETURN jsonb_build_object(
        'payment_id',      v_p.id,
        'metodo_anterior', v_actual,
        'metodo_nuevo',    p_nuevo_metodo
    );
END;
$$;

REVOKE ALL ON FUNCTION public.corregir_metodo_pago(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.corregir_metodo_pago(uuid, text, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.corregir_metodo_pago(uuid, text, text) IS
  'Corrige el método de un pago ya pagado entre efectivo y transferencia (payment_method + payment_channel). Solo administración de la escuela del pago; motivo 3-200; bloquea factura electrónica vigente, sesión de caja, mes cerrado, pasarela y transfer→cash con comprobante. No toca montos ni fechas. Audita en payment_audit_logs.';

COMMIT;
