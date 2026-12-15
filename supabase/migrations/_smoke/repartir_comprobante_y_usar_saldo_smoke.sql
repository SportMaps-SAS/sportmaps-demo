-- ============================================================
-- SMOKE TEST — repartir_comprobante / usar_saldo_a_favor
-- (migración 20261214152630). NO es una migración. Base de ENSAYO (NO producción);
-- termina en ROLLBACK. Requiere aplicadas (en el ensayo, dentro de la misma transacción):
-- 20261118124124, 20261204213021, 20261214152630.
--
--   psql "$SUPABASE_DB_URL_ENSAYO" -f supabase/migrations/_smoke/repartir_comprobante_y_usar_saldo_smoke.sql
--
-- Escuela «Academia Andes» del gemelo; dueños: dos perfiles de la escuela (dos familias).
-- Casos: reparto menor con sobrante (el real: 550.000 en 3 cobros); suma que excede; monto
-- mayor al pendiente; cobros de dos familias; sin permiso (coach y admin de otra escuela);
-- doble llamada; cobro ya cerrado; fila ya cerrada; usar_saldo con tope, sin saldo,
-- monto inválido, sin permiso; y que aprobar el cobro NO acredita el sobrante otra vez.
-- ============================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.como(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
END $$;

CREATE FUNCTION pg_temp.dd(n int) RETURNS date LANGUAGE sql AS $$ SELECT (date '2027-01-10' + n * interval '1 month')::date $$;

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT COALESCE(p_cond, false) THEN RAISE EXCEPTION 'ASSERT: %', p_msg; END IF; END $$;

DO $$
DECLARE
  s uuid := '00000000-0000-4000-b000-000000000001';
  v_admin uuid := '00000000-0000-4000-a000-000000000002';
  v_coach uuid := '00000000-0000-4000-a000-000000000003';
  v_otro  uuid := '00000000-0000-4000-a000-000000000007';
  v_u1 uuid := '00000000-0000-4000-a000-000000000004';
  v_u2 uuid := '00000000-0000-4000-a000-000000000006';
  v_int uuid; v_q uuid; v_f uuid; v_q2 uuid; v_f2 uuid; v_q3 uuid; v_f3 uuid;
  a uuid; b uuid; c uuid; d uuid; e uuid; x uuid; x1 uuid; x2 uuid; x3 uuid; x4 uuid;
  r jsonb; n int;
BEGIN
  INSERT INTO public.school_whatsapp_integrations (school_id, phone_number_id, status)
    VALUES (s, 'smoke-pn', 'pending') RETURNING id INTO v_int;
  INSERT INTO public.school_settings (school_id, saldo_a_favor_manual_otras_categorias) VALUES (s, true)
    ON CONFLICT (school_id) DO UPDATE SET saldo_a_favor_manual_otras_categorias = true;

  -- Cobros de la familia 1 (categoría «otro»: sin mensualidad, el automático no los toca).
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status, payment_category)
    VALUES (s, v_u1, 200000, 'SMOKE torneo', pg_temp.dd(2), 'pending', 'otro') RETURNING id INTO a;
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status, payment_category)
    VALUES (s, v_u1, 150000, 'SMOKE uniforme', pg_temp.dd(1), 'pending', 'otro') RETURNING id INTO b;
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status, payment_category)
    VALUES (s, v_u1, 120000, 'SMOKE inscripcion', pg_temp.dd(0), 'overdue', 'otro') RETURNING id INTO c;
  -- Familia 2.
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status, payment_category)
    VALUES (s, v_u2, 50000, 'SMOKE otra familia', pg_temp.dd(0), 'pending', 'otro') RETURNING id INTO d;
  -- Cobro ya pagado de la familia 1.
  INSERT INTO public.payments (school_id, user_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date, payment_category)
    VALUES (s, v_u1, 10000, 10000, 'SMOKE pagado', pg_temp.dd(3), 'paid', 'transfer', 'transfer', current_date, 'otro') RETURNING id INTO e;

  -- Cobros de pruebas posteriores: se crean ANTES del saldo (el automático consume saldo al crear un cobro).
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status, payment_category)
    VALUES (s, v_u1, 300000, 'SMOKE exacto', pg_temp.dd(4), 'pending', 'otro') RETURNING id INTO x1;
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status, payment_category)
    VALUES (s, v_u1, 200000, 'SMOKE usar saldo', pg_temp.dd(5), 'pending', 'otro') RETURNING id INTO x2;
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status, payment_category)
    VALUES (s, v_u1, 70000, 'SMOKE otro cobro', pg_temp.dd(6), 'pending', 'otro') RETURNING id INTO x3;
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status, payment_category)
    VALUES (s, v_u1, 90000, 'SMOKE usar parcial', pg_temp.dd(7), 'pending', 'otro') RETURNING id INTO x4;

  -- Tres filas por clasificar (comprobantes de 550.000, 300.000 y 100.000).
  INSERT INTO public.whatsapp_inbound_queue (school_id, wa_phone_number, wa_message_id, message_type, integration_id, status, storage_path, pregunta_ocr)
    VALUES (s, '573000000001', 'smoke-1', 'image', v_int, 'waiting_user', 'smoke/c1.jpg',
            jsonb_build_object('sha', repeat('a', 64), 'storagePath', 'smoke/c1.jpg', 'ocr', jsonb_build_object('amount', 550000, 'reference', 'SMK-REF-1')))
    RETURNING id INTO v_q;
  INSERT INTO public.wa_comprobantes_por_clasificar (school_id, queue_id, monto, referencia, storage_path, etiqueta)
    VALUES (s, v_q, 550000, 'SMK-REF-1', 'smoke/c1.jpg', 'por_identificar') RETURNING id INTO v_f;
  INSERT INTO public.whatsapp_inbound_queue (school_id, wa_phone_number, wa_message_id, message_type, integration_id, status, storage_path, pregunta_ocr)
    VALUES (s, '573000000001', 'smoke-2', 'image', v_int, 'waiting_user', 'smoke/c2.jpg',
            jsonb_build_object('sha', repeat('b', 64), 'storagePath', 'smoke/c2.jpg', 'ocr', jsonb_build_object('amount', 300000, 'reference', 'SMK-REF-2')))
    RETURNING id INTO v_q2;
  INSERT INTO public.wa_comprobantes_por_clasificar (school_id, queue_id, monto, referencia, storage_path, etiqueta)
    VALUES (s, v_q2, 300000, 'SMK-REF-2', 'smoke/c2.jpg', 'por_identificar') RETURNING id INTO v_f2;
  INSERT INTO public.whatsapp_inbound_queue (school_id, wa_phone_number, wa_message_id, message_type, integration_id, status, storage_path, pregunta_ocr)
    VALUES (s, '573000000001', 'smoke-3', 'image', v_int, 'waiting_user', NULL, NULL)
    RETURNING id INTO v_q3;
  INSERT INTO public.wa_comprobantes_por_clasificar (school_id, queue_id, monto, storage_path, etiqueta)
    VALUES (s, v_q3, 100000, NULL, 'por_identificar') RETURNING id INTO v_f3;

  -- ===== Validaciones que NO escriben nada =====
  PERFORM pg_temp.como(v_coach);
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 1000)));
  PERFORM pg_temp.ok(r->>'codigo' = 'sin_permiso', 'coach: '|| r::text);
  PERFORM pg_temp.como(v_otro);
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 1000)));
  PERFORM pg_temp.ok(r->>'codigo' = 'sin_permiso', 'admin de otra escuela: '|| r::text);
  r := public.usar_saldo_a_favor(s, a, 1000);
  PERFORM pg_temp.ok(r->>'codigo' = 'sin_permiso', 'usar_saldo admin de otra escuela: '|| r::text);
  PERFORM set_config('request.jwt.claims', '', true);
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 1000)));
  PERFORM pg_temp.ok(r->>'codigo' = 'sin_permiso', 'sin sesión: '|| r::text);

  PERFORM pg_temp.como(v_admin);
  -- monto inválido: cero, negativo, repetido, vacío, > pendiente.
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 0)));
  PERFORM pg_temp.ok(r->>'codigo' = 'monto_invalido', 'monto 0: '|| r::text);
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', -5)));
  PERFORM pg_temp.ok(r->>'codigo' = 'monto_invalido', 'monto negativo: '|| r::text);
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 5), jsonb_build_object('payment_id', a, 'monto', 5)));
  PERFORM pg_temp.ok(r->>'codigo' = 'monto_invalido', 'cobro repetido: '|| r::text);
  r := public.repartir_comprobante(s, v_f, '[]'::jsonb);
  PERFORM pg_temp.ok(r->>'codigo' = 'monto_invalido', 'vacío: '|| r::text);
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', 'no-es-uuid', 'monto', 5)));
  PERFORM pg_temp.ok(r->>'codigo' = 'monto_invalido', 'uuid malo: '|| r::text);
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 200001)));
  PERFORM pg_temp.ok(r->>'codigo' = 'monto_invalido', 'monto > pendiente: '|| r::text);
  -- suma que excede el comprobante (200.000 + 150.000 + 120.000 = 470.000 ≤ 550.000 ok; 300.001 sobre el de 300.000 no).
  r := public.repartir_comprobante(s, v_f2, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 200000), jsonb_build_object('payment_id', b, 'monto', 100001)));
  PERFORM pg_temp.ok(r->>'codigo' = 'suma_excede', 'suma excede: '|| r::text);
  -- dos familias.
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 1000), jsonb_build_object('payment_id', d, 'monto', 1000)));
  PERFORM pg_temp.ok(r->>'codigo' = 'varios_duenos', 'dos familias: '|| r::text);
  -- cobro cerrado.
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 1000), jsonb_build_object('payment_id', e, 'monto', 1000)));
  PERFORM pg_temp.ok(r->>'codigo' = 'cobro_no_abierto', 'cobro pagado: '|| r::text);
  -- cobro de otro id inexistente.
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', gen_random_uuid(), 'monto', 1000)));
  PERFORM pg_temp.ok(r->>'codigo' = 'cobro_no_encontrado', 'cobro inexistente: '|| r::text);
  -- fila sin archivo.
  r := public.repartir_comprobante(s, v_f3, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 1000)));
  PERFORM pg_temp.ok(r->>'codigo' = 'sin_archivo', 'sin archivo: '|| r::text);
  -- fila inexistente / de otra escuela.
  r := public.repartir_comprobante(s, gen_random_uuid(), jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 1000)));
  PERFORM pg_temp.ok(r->>'codigo' = 'no_encontrada', 'fila inexistente: '|| r::text);
  -- nada se escribió.
  SELECT count(*) INTO n FROM public.payments WHERE id IN (a, b, c, d) AND status <> ALL (ARRAY['pending','overdue']);
  PERFORM pg_temp.ok(n = 0, 'las validaciones dejaron cobros tocados');
  PERFORM pg_temp.ok((SELECT estado FROM public.wa_comprobantes_por_clasificar WHERE id = v_f) = 'por_clasificar', 'fila 1 tocada');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.wa_comprobante_repartos), 'repartos escritos por validaciones');

  -- ===== El caso real: 550.000 en 3 cobros (200.000 + 150.000 + 120.000 = 470.000), sobrante 80.000 =====
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(
         jsonb_build_object('payment_id', a, 'monto', 200000),
         jsonb_build_object('payment_id', b, 'monto', 150000),
         jsonb_build_object('payment_id', c, 'monto', 120000)));
  RAISE NOTICE 'reparto real: %', r;
  PERFORM pg_temp.ok((r->>'ok')::boolean AND (r->>'sobrante')::numeric = 80000 AND jsonb_array_length(r->'aplicados') = 3, 'reparto real: '|| r::text);
  PERFORM pg_temp.ok((SELECT count(*) FROM public.payments WHERE id IN (a,b,c) AND status = 'awaiting_approval' AND receipt_url = 'smoke/c1.jpg' AND receipt_storage_bucket = 'payment-receipts') = 3, 'los 3 cobros deben quedar en revisión con el archivo');
  PERFORM pg_temp.ok((SELECT payment_channel FROM public.payments WHERE id = a) IS NOT NULL, 'canal');
  -- Solo el principal (vence primero = c) lleva la huella.
  PERFORM pg_temp.ok((SELECT count(*) FROM public.payments WHERE id IN (a,b,c) AND receipt_image_sha256 = repeat('a', 64)) = 1
                     AND (SELECT receipt_image_sha256 FROM public.payments WHERE id = c) = repeat('a', 64)
                     AND (SELECT ocr_reference FROM public.payments WHERE id = c) = 'SMK-REF-1'
                     AND (SELECT ocr_amount FROM public.payments WHERE id = c) = 120000, 'huella solo en el principal');
  PERFORM pg_temp.ok((SELECT sum(monto) FROM public.wa_comprobante_repartos WHERE comprobante_id = v_f) = 470000
                     AND (SELECT count(*) FROM public.wa_comprobante_repartos WHERE comprobante_id = v_f AND created_by = v_admin) = 3, 'repartos registrados');
  PERFORM pg_temp.ok((SELECT estado FROM public.wa_comprobantes_por_clasificar WHERE id = v_f) = 'aplicado'
                     AND (SELECT resolucion FROM public.wa_comprobantes_por_clasificar WHERE id = v_f) = 'repartido_en_varios_cobros'
                     AND (SELECT resuelto_por FROM public.wa_comprobantes_por_clasificar WHERE id = v_f) = v_admin, 'fila cerrada');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.payment_adjustments WHERE school_id = s AND kind = 'saldo_a_favor' AND amount = 80000
                        AND reason_text = 'Sobrante de comprobante repartido' AND payment_id IN (a,b,c)) = 1
                     AND public._saldo_a_favor_disponible(s, 'p:' || v_u1::text) = 80000, 'sobrante 80.000 como saldo a favor del dueño');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.payment_audit_logs WHERE payment_id IN (a,b,c) AND changed_by = v_admin AND notes LIKE 'Comprobante %repartido%') = 3, 'auditoría de los 3');

  -- Doble clic: la segunda llamada no toca nada.
  r := public.repartir_comprobante(s, v_f, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 200000)));
  PERFORM pg_temp.ok(r->>'codigo' = 'cola_cerrada', 'doble llamada: '|| r::text);
  PERFORM pg_temp.ok((SELECT count(*) FROM public.payment_adjustments WHERE school_id = s AND kind = 'saldo_a_favor' AND payment_id IN (a,b,c)) = 1
                     AND (SELECT count(*) FROM public.wa_comprobante_repartos WHERE comprobante_id = v_f) = 3, 'la doble llamada duplicó algo');

  -- Aprobar el cobro principal NO acredita el sobrante otra vez.
  UPDATE public.payments SET status = 'paid', amount_paid = amount, payment_date = current_date, approved_by = v_admin, approved_at = now() WHERE id = c;
  PERFORM pg_temp.ok(public._saldo_a_favor_disponible(s, 'p:' || v_u1::text) = 80000,
                     'al aprobar, el saldo cambió: ' || public._saldo_a_favor_disponible(s, 'p:' || v_u1::text));

  -- Un cobro que ya guarda comprobante (a) no entra a otro reparto.
  r := public.repartir_comprobante(s, v_f2, jsonb_build_array(jsonb_build_object('payment_id', a, 'monto', 100)));
  PERFORM pg_temp.ok(r->>'codigo' IN ('cobro_no_abierto', 'pago_cambio'), 'cobro ya con comprobante: '|| r::text);

  -- Reparto exacto, un solo cobro, sin sobrante (fila 2: 300.000 → cobro nuevo de 300.000).
  r := public.repartir_comprobante(s, v_q2, jsonb_build_array(jsonb_build_object('payment_id', x1, 'monto', 300000)));  -- con el queue_id de la cola
  PERFORM pg_temp.ok((r->>'ok')::boolean AND (r->>'sobrante')::numeric = 0, 'exacto sin sobrante: '|| r::text);
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.payment_adjustments WHERE payment_id = x1 AND kind = 'saldo_a_favor'), 'sin sobrante no hay crédito');

  -- ===== usar_saldo_a_favor =====
  -- Saldo disponible de la familia 1 = 80.000. Cobro nuevo de 200.000.
  r := public.usar_saldo_a_favor(s, x2, 0);
  PERFORM pg_temp.ok(r->>'codigo' = 'monto_invalido', 'usar 0: '|| r::text);
  -- Tope: pide 500.000, solo hay 80.000.
  r := public.usar_saldo_a_favor(s, x2, 500000);
  RAISE NOTICE 'usar con tope: %', r;
  PERFORM pg_temp.ok((r->>'ok')::boolean AND (r->>'usado')::numeric = 80000 AND (r->>'disponible_restante')::numeric = 0, 'usar con tope: '|| r::text);
  PERFORM pg_temp.ok((SELECT amount FROM public.payments WHERE id = x2) = 120000
                     AND EXISTS (SELECT 1 FROM public.payment_adjustments WHERE payment_id = x2 AND kind = 'descuento' AND origin = 'saldo_a_favor' AND amount = 80000 AND created_by = v_admin), 'cobro bajó 80.000 con su ajuste');
  -- Sin saldo.
  r := public.usar_saldo_a_favor(s, x2, NULL);
  PERFORM pg_temp.ok(r->>'codigo' = 'sin_saldo', 'sin saldo: '|| r::text);
  -- Familia 2 no tiene saldo; cobro de la familia 2 no usa el de la 1.
  r := public.usar_saldo_a_favor(s, d, NULL);
  PERFORM pg_temp.ok(r->>'codigo' = 'sin_saldo', 'otra familia sin saldo: '|| r::text);
  -- Cobro cerrado.
  r := public.usar_saldo_a_favor(s, e, NULL);
  PERFORM pg_temp.ok(r->>'codigo' = 'cobro_no_abierto', 'cobro pagado: '|| r::text);
  -- Monto menor al saldo: nuevo sobrante vía reparto de la fila 3 (con archivo) para tener saldo 30.000.
  UPDATE public.wa_comprobantes_por_clasificar SET storage_path = 'smoke/c3.jpg' WHERE id = v_f3;
  r := public.repartir_comprobante(s, v_f3, jsonb_build_array(jsonb_build_object('payment_id', x3, 'monto', 70000)));
  PERFORM pg_temp.ok((r->>'ok')::boolean AND (r->>'sobrante')::numeric = 30000, 'reparto 100.000 en 70.000: '|| r::text);
  r := public.usar_saldo_a_favor(s, x4, 10000);
  PERFORM pg_temp.ok((r->>'ok')::boolean AND (r->>'usado')::numeric = 10000 AND (r->>'disponible_restante')::numeric = 20000, 'usar 10.000 de 30.000: '|| r::text);
  -- Coach sin permiso.
  PERFORM pg_temp.como(v_coach);
  r := public.usar_saldo_a_favor(s, x4, 1000);
  PERFORM pg_temp.ok(r->>'codigo' = 'sin_permiso', 'usar_saldo coach: '|| r::text);

  RAISE NOTICE 'SMOKE OK';
END $$;

ROLLBACK;
