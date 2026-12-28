-- ============================================================
-- SMOKE TEST — corregir_metodo_pago (migración 20261204201118).
-- NO es una migración. Requiere la migración aplicada en la base de ensayo.
--
--   psql "$SUPABASE_DB_URL" -f supabase/migrations/_smoke/corregir_metodo_pago_smoke.sql
--
-- Termina en ROLLBACK. Crea sus propios cobros en la escuela de demo
-- (Club Campestre Demo) y usa un admin real de esa escuela, un miembro que NO
-- administra (si existe) y un admin de OTRA escuela (si existe).
-- Casos: efectivo->transferencia OK (método Y canal, monto/fecha intactos, fila de
-- auditoría); transferencia->efectivo OK sin comprobante; mismo método; motivo
-- corto/largo; método inválido; no pagado; con comprobante a efectivo; pasarela;
-- factura vigente; mes cerrado; caja; sin permiso (staff y admin de otra escuela);
-- y que el trigger SIGUE bloqueando el UPDATE directo del cliente.
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.espera_error(p_sql text, p_code text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF position(p_code IN SQLERRM) = 0 THEN
      RAISE EXCEPTION 'ASSERT: se esperaba % y llegó: %', p_code, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'ASSERT: se esperaba el error % y la llamada pasó', p_code;
END $$;

CREATE FUNCTION pg_temp.como(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
END $$;

DO $$
DECLARE
  s uuid := '25a123f0-6d57-48a4-9800-7b1531d61cd2';
  v_admin uuid; v_staff uuid; v_otro uuid;
  v_cash uuid; v_trf uuid; v_pend uuid; v_rec uuid; v_gw uuid; v_fac uuid; v_mes uuid; v_caja uuid;
  r jsonb; p public.payments;
BEGIN
  SELECT profile_id INTO v_admin FROM public.school_members
   WHERE school_id = s AND status = 'active' AND role IN ('owner','admin','school_admin') LIMIT 1;
  SELECT profile_id INTO v_staff FROM public.school_members
   WHERE school_id = s AND status = 'active' AND role NOT IN ('owner','admin','school_admin','super_admin')
     AND profile_id <> COALESCE(v_admin, gen_random_uuid())
     AND profile_id NOT IN (SELECT owner_id FROM public.schools WHERE id = s AND owner_id IS NOT NULL) LIMIT 1;
  SELECT profile_id INTO v_otro FROM public.school_members
   WHERE school_id <> s AND status = 'active' AND role IN ('owner','admin','school_admin')
     AND profile_id NOT IN (SELECT profile_id FROM public.school_members WHERE school_id = s AND status = 'active') LIMIT 1;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'ASSERT: la escuela demo no tiene admin'; END IF;

  -- Cobros de prueba (INSERT como dueño: la guarda del cliente no aplica).
  INSERT INTO public.payments (school_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date)
    VALUES (s, 50000, 50000, 'SMOKE efectivo', current_date, 'paid', 'cash', 'cash', current_date) RETURNING id INTO v_cash;
  INSERT INTO public.payments (school_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date)
    VALUES (s, 60000, 60000, 'SMOKE transferencia', current_date, 'paid', 'transfer', 'transfer', current_date) RETURNING id INTO v_trf;
  INSERT INTO public.payments (school_id, amount, concept, due_date, status)
    VALUES (s, 70000, 'SMOKE pendiente', current_date, 'pending') RETURNING id INTO v_pend;
  INSERT INTO public.payments (school_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date, receipt_url)
    VALUES (s, 80000, 80000, 'SMOKE con comprobante', current_date, 'paid', 'transfer', 'transfer', current_date, 'smoke/x.png') RETURNING id INTO v_rec;
  INSERT INTO public.payments (school_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date, provider_transaction_id)
    VALUES (s, 90000, 90000, 'SMOKE pasarela', current_date, 'paid', 'card', 'online', current_date, 'smoke-tx') RETURNING id INTO v_gw;
  INSERT INTO public.payments (school_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date)
    VALUES (s, 11000, 11000, 'SMOKE factura', current_date, 'paid', 'cash', 'cash', current_date) RETURNING id INTO v_fac;
  INSERT INTO public.electronic_invoices (owner_type, owner_id, provider, reference_code, payment_id, document_type, status)
    VALUES ('school', s, 'smoke', 'SMOKE-' || v_fac, v_fac, 'invoice', 'accepted');
  INSERT INTO public.payments (school_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date, period_year, period_month)
    VALUES (s, 12000, 12000, 'SMOKE mes cerrado', current_date, 'paid', 'cash', 'cash', current_date, 2019, 3) RETURNING id INTO v_mes;
  INSERT INTO public.monthly_closes (school_id, period_year, period_month, scope, status, closed_by, closed_at)
    VALUES (s, 2019, 3, 'cobros', 'cerrado', v_admin, now());
  INSERT INTO public.cash_sessions (school_id, opened_by, status) VALUES (s, v_admin, 'closed');
  INSERT INTO public.payments (school_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date, cash_session_id)
    VALUES (s, 13000, 13000, 'SMOKE caja', current_date, 'paid', 'cash', 'cash', current_date,
            (SELECT id FROM public.cash_sessions WHERE school_id = s ORDER BY created_at DESC LIMIT 1)) RETURNING id INTO v_caja;

  PERFORM pg_temp.como(v_admin);

  -- 1) Efectivo -> transferencia OK: método Y canal, nada más cambia.
  r := public.corregir_metodo_pago(v_cash, 'transfer', 'Era una transferencia, no efectivo');
  SELECT * INTO p FROM public.payments WHERE id = v_cash;
  IF p.payment_method <> 'transfer' OR p.payment_channel <> 'transfer' THEN RAISE EXCEPTION 'ASSERT: método/canal no cambiaron'; END IF;
  IF p.amount <> 50000 OR p.amount_paid <> 50000 OR p.status <> 'paid' OR p.payment_date <> current_date THEN RAISE EXCEPTION 'ASSERT: tocó monto/estado/fecha'; END IF;
  IF r->>'metodo_anterior' <> 'cash' OR r->>'metodo_nuevo' <> 'transfer' THEN RAISE EXCEPTION 'ASSERT: respuesta'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payment_audit_logs WHERE payment_id = v_cash AND changed_by = v_admin
                  AND notes LIKE 'Método de pago corregido: efectivo → transferencia · motivo: Era una transferencia%') THEN
    RAISE EXCEPTION 'ASSERT: sin fila de auditoría';
  END IF;

  -- 2) Transferencia sin comprobante -> efectivo OK.
  PERFORM public.corregir_metodo_pago(v_trf, 'cash', 'Pagó en la recepción');
  IF (SELECT payment_channel FROM public.payments WHERE id = v_trf) <> 'cash' THEN RAISE EXCEPTION 'ASSERT: canal cash'; END IF;

  -- 3) Errores de validación.
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_cash, 'transfer', 'otra vez'), 'sin_cambio');
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_cash, 'cash', 'ab'), 'motivo_invalido');
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_cash, 'cash', repeat('x', 201)), 'motivo_invalido');
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_cash, 'card', 'motivo ok'), 'metodo_invalido');
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_pend, 'cash', 'motivo ok'), 'pago_no_pagado');
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_rec, 'cash', 'motivo ok'), 'tiene_comprobante');
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_gw, 'cash', 'motivo ok'), 'metodo_no_corregible');
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_fac, 'transfer', 'motivo ok'), 'factura_emitida');
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_mes, 'transfer', 'motivo ok'), 'mes_cerrado');
  PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_caja, 'transfer', 'motivo ok'), 'caja_cerrada');

  -- 4) Sin permiso: staff que no administra y admin de OTRA escuela.
  IF v_staff IS NOT NULL THEN
    PERFORM pg_temp.como(v_staff);
    PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_trf, 'transfer', 'motivo ok'), 'sin_permiso');
  END IF;
  IF v_otro IS NOT NULL THEN
    PERFORM pg_temp.como(v_otro);
    PERFORM pg_temp.espera_error(format('SELECT public.corregir_metodo_pago(%L, %L, %L)', v_trf, 'transfer', 'motivo ok'), 'sin_permiso');
  END IF;

  RAISE NOTICE 'OK corregir_metodo_pago (staff=%, otro=%)', v_staff IS NOT NULL, v_otro IS NOT NULL;
END $$;

-- 5) La guarda NO se debilitó: el UPDATE directo de un cliente sobre un pago 'paid' sigue bloqueado.
DO $$
DECLARE
  s uuid := '25a123f0-6d57-48a4-9800-7b1531d61cd2';
  v_admin uuid; v_id uuid;
BEGIN
  SELECT profile_id INTO v_admin FROM public.school_members
   WHERE school_id = s AND status = 'active' AND role IN ('owner','admin','school_admin') LIMIT 1;
  SELECT id INTO v_id FROM public.payments WHERE concept = 'SMOKE transferencia' AND school_id = s;
  PERFORM pg_temp.como(v_admin);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.payments SET payment_method = 'transfer', payment_channel = 'transfer' WHERE id = v_id;
    RESET ROLE;
    RAISE EXCEPTION 'ASSERT: el UPDATE directo de un cliente sobre un pago pagado NO debió pasar';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    IF position('PAYMENT_FIELD_LOCKED' IN SQLERRM) = 0 AND position('ASSERT' IN SQLERRM) > 0 THEN RAISE; END IF;
  END;
  RAISE NOTICE 'OK guarda intacta';
END $$;

ROLLBACK;
