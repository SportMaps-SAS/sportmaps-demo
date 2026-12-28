-- ============================================================
-- SMOKE TEST — aplicar_saldo_a_favor / saldo_a_favor_disponible
-- (migración 20261204213021). NO es una migración. Requiere la migración
-- aplicada en una base de ENSAYO (NO producción: aunque termina en ROLLBACK,
-- toma bloqueos sobre payments).
--
--   psql "$SUPABASE_DB_URL_ENSAYO" -f supabase/migrations/_smoke/saldo_a_favor_aplicar_manual_smoke.sql
--
-- Usa la escuela de demo (Club Campestre Demo) y un admin real de ella. El
-- «dueño» del saldo es un perfil que no tenga cobros (tipo 'p:'), así no se
-- mezcla con datos existentes. Casos: mensualidad rechazada; aplicar monto
-- explícito; tope por mora (NUNCA cubre el recargo); monto > tope; sin saldo;
-- cobro cubierto entero queda 'paid' en $0; interruptor apagado; pronto pago;
-- pasarela en vuelo; sin permiso (staff y admin de otra escuela); lectura
-- saldo_a_favor_disponible; y que el saldo disponible del libro baja lo aplicado.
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
  v_admin uuid; v_staff uuid; v_otro uuid; v_dueno_u uuid; v_dueno text;
  v_mens uuid; v_o1 uuid; v_o2 uuid; v_a uuid; v_b uuid; v_c uuid; v_d uuid; v_pp uuid; v_gw uuid;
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
  SELECT pr.id INTO v_dueno_u FROM public.profiles pr
   WHERE NOT EXISTS (SELECT 1 FROM public.payments x WHERE x.user_id = pr.id OR x.parent_id = pr.id)
   LIMIT 1;
  IF v_admin IS NULL OR v_dueno_u IS NULL THEN RAISE EXCEPTION 'ASSERT: faltan datos base (admin o perfil sin cobros)'; END IF;
  v_dueno := 'p:' || v_dueno_u::text;

  -- Interruptor encendido para la escuela de ensayo (dato de prueba, se revierte).
  INSERT INTO public.school_settings (school_id, saldo_a_favor_manual_otras_categorias) VALUES (s, true)
    ON CONFLICT (school_id) DO UPDATE SET saldo_a_favor_manual_otras_categorias = true;

  -- Mensualidad pendiente ANTES de que exista saldo (si no, el automático la comería).
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status)
    VALUES (s, v_dueno_u, 40000, 'Mensualidad SMOKE', current_date, 'pending') RETURNING id INTO v_mens;

  -- Saldo 1: pago de 50.000 con 80.000 recibidos = 30.000 a favor.
  INSERT INTO public.payments (school_id, user_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date)
    VALUES (s, v_dueno_u, 50000, 50000, 'SMOKE origen 1', current_date, 'paid', 'transfer', 'transfer', current_date) RETURNING id INTO v_o1;
  r := public._saldo_a_favor_registrar(v_o1, 80000, v_admin, 'smoke');
  IF (r->>'excedente')::numeric <> 30000 THEN RAISE EXCEPTION 'ASSERT: excedente 1: %', r; END IF;
  -- Ese saldo lo consumió el automático en la mensualidad (30.000 de 40.000): se espera
  -- saldo 0 aquí. Para probar lo manual se genera saldo DESPUÉS, con un segundo origen.
  IF public._saldo_a_favor_disponible(s, v_dueno) <> 0 THEN RAISE EXCEPTION 'ASSERT: el automático debía consumir el saldo 1'; END IF;

  -- Cobros no-mensualidad (ahora el trigger de creación ya no los toca).
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status)
    VALUES (s, v_dueno_u, 100000, 'SMOKE copa', current_date, 'pending') RETURNING id INTO v_a;
  INSERT INTO public.payments (school_id, user_id, amount, list_amount, discount_amount, late_fee_amount, concept, due_date, status)
    VALUES (s, v_dueno_u, 30000, 20000, 0, 10000, 'SMOKE torneo con mora', current_date - 5, 'overdue') RETURNING id INTO v_b;
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status)
    VALUES (s, v_dueno_u, 5000, 'SMOKE clase extra', current_date, 'pending') RETURNING id INTO v_c;

  -- Saldo 2: 50.000 a favor (origen de 20.000 con 70.000 recibidos).
  INSERT INTO public.payments (school_id, user_id, amount, amount_paid, concept, due_date, status, payment_method, payment_channel, payment_date)
    VALUES (s, v_dueno_u, 20000, 20000, 'SMOKE origen 2', current_date, 'paid', 'transfer', 'transfer', current_date) RETURNING id INTO v_o2;
  r := public._saldo_a_favor_registrar(v_o2, 70000, v_admin, 'smoke');
  IF (r->>'excedente')::numeric <> 50000 THEN RAISE EXCEPTION 'ASSERT: excedente 2: %', r; END IF;
  -- (la mensualidad aún debe 10.000: el automático se la come primero)
  IF public._saldo_a_favor_disponible(s, v_dueno) <> 40000 THEN
    RAISE EXCEPTION 'ASSERT: saldo tras automático = %', public._saldo_a_favor_disponible(s, v_dueno);
  END IF;
  -- El automático NO tocó los cobros no-mensualidad.
  IF (SELECT amount FROM public.payments WHERE id = v_a) <> 100000 THEN RAISE EXCEPTION 'ASSERT: el automático tocó la copa'; END IF;

  PERFORM pg_temp.como(v_admin);

  -- 1) Lectura.
  r := public.saldo_a_favor_disponible(v_a);
  IF NOT (r->>'habilitado')::boolean OR (r->>'saldo_disponible')::numeric <> 40000 OR (r->>'tope_aplicable')::numeric <> 40000 OR r->>'motivo' IS NOT NULL THEN
    RAISE EXCEPTION 'ASSERT: lectura copa: %', r;
  END IF;
  r := public.saldo_a_favor_disponible(v_b);
  IF (r->>'tope_aplicable')::numeric <> 20000 THEN RAISE EXCEPTION 'ASSERT: tope con mora debe ser 20000: %', r; END IF;
  r := public.saldo_a_favor_disponible(v_mens);
  IF r->>'motivo' <> 'es_mensualidad' OR (r->>'tope_aplicable')::numeric <> 0 THEN RAISE EXCEPTION 'ASSERT: lectura mensualidad: %', r; END IF;

  -- 2) Mensualidad: error claro.
  PERFORM pg_temp.espera_error(format('SELECT public.aplicar_saldo_a_favor(%L)', v_mens), 'es_mensualidad');

  -- 3) Monto explícito: 12.000 a la copa.
  r := public.aplicar_saldo_a_favor(v_a, 12000);
  SELECT * INTO p FROM public.payments WHERE id = v_a;
  IF p.amount <> 88000 OR p.discount_amount <> 12000 OR p.list_amount <> 100000 OR p.status <> 'pending' THEN RAISE EXCEPTION 'ASSERT: copa tras 12.000: % % % %', p.amount, p.discount_amount, p.list_amount, p.status; END IF;
  IF (r->>'monto_aplicado')::numeric <> 12000 OR (r->>'saldo_restante')::numeric <> 28000 OR r->>'estado_nuevo' <> 'pending' THEN RAISE EXCEPTION 'ASSERT: respuesta 3: %', r; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payment_adjustments WHERE payment_id = v_a AND kind = 'descuento' AND origin = 'saldo_a_favor' AND amount = 12000 AND created_by = v_admin) THEN
    RAISE EXCEPTION 'ASSERT: sin asiento en el libro';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payment_audit_logs WHERE payment_id = v_a AND changed_by = v_admin AND notes LIKE 'Saldo a favor aplicado manualmente%') THEN
    RAISE EXCEPTION 'ASSERT: sin auditoría';
  END IF;

  -- 4) Mora: tope 20.000 (lista), saldo 28.000. 21.000 se rechaza; NULL aplica 20.000; la mora queda.
  PERFORM pg_temp.espera_error(format('SELECT public.aplicar_saldo_a_favor(%L, 21000)', v_b), 'monto_excede_tope');
  PERFORM pg_temp.espera_error(format('SELECT public.aplicar_saldo_a_favor(%L, 0)', v_b), 'monto_invalido');
  r := public.aplicar_saldo_a_favor(v_b, NULL);
  SELECT * INTO p FROM public.payments WHERE id = v_b;
  IF p.amount <> 10000 OR p.late_fee_amount <> 10000 OR p.status <> 'overdue' OR (r->>'saldo_restante')::numeric <> 8000 THEN
    RAISE EXCEPTION 'ASSERT: torneo con mora: % % % %', p.amount, p.late_fee_amount, p.status, r;
  END IF;
  PERFORM pg_temp.espera_error(format('SELECT public.aplicar_saldo_a_favor(%L)', v_b), 'nada_por_cubrir');

  -- 5) Cobro cubierto entero: 5.000 con saldo 8.000 -> 'paid' en $0, canal saldo_a_favor.
  r := public.aplicar_saldo_a_favor(v_c);
  SELECT * INTO p FROM public.payments WHERE id = v_c;
  IF p.status <> 'paid' OR p.amount <> 0 OR p.discount_amount <> 5000 OR p.payment_channel <> 'saldo_a_favor' OR r->>'estado_nuevo' <> 'paid' OR (r->>'saldo_restante')::numeric <> 3000 THEN
    RAISE EXCEPTION 'ASSERT: cobro cubierto entero: % % % % %', p.status, p.amount, p.discount_amount, p.payment_channel, r;
  END IF;
  IF public._saldo_a_favor_disponible(s, v_dueno) <> 3000 THEN RAISE EXCEPTION 'ASSERT: el libro no baja lo aplicado'; END IF;

  -- 6) Pronto pago y pasarela en vuelo (cobros nuevos, saldo 3.000).
  PERFORM pg_temp.como(v_admin);
  INSERT INTO public.payments (school_id, user_id, amount, early_payment_discount_applied, concept, due_date, status)
    VALUES (s, v_dueno_u, 9000, 1000, 'SMOKE pronto pago', current_date, 'pending') RETURNING id INTO v_pp;
  PERFORM pg_temp.espera_error(format('SELECT public.aplicar_saldo_a_favor(%L)', v_pp), 'pronto_pago');
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status)
    VALUES (s, v_dueno_u, 9000, 'SMOKE pasarela', current_date, 'pending') RETURNING id INTO v_gw;
  -- Enlace vigente: solo si la tabla lo admite con estas columnas mínimas; si no, se omite.
  BEGIN
    INSERT INTO public.payment_links (payment_id, school_id, status, expires_at)
      VALUES (v_gw, s, 'pending', now() + interval '1 day');
    PERFORM pg_temp.espera_error(format('SELECT public.aplicar_saldo_a_favor(%L)', v_gw), 'pasarela_en_curso');
  EXCEPTION WHEN not_null_violation OR foreign_key_violation OR check_violation OR undefined_column THEN
    RAISE NOTICE 'SKIP pasarela_en_curso: payment_links exige más columnas (%).', SQLERRM;
  END;

  -- 7) Interruptor apagado.
  UPDATE public.school_settings SET saldo_a_favor_manual_otras_categorias = false WHERE school_id = s;
  INSERT INTO public.payments (school_id, user_id, amount, concept, due_date, status)
    VALUES (s, v_dueno_u, 7000, 'SMOKE apagado', current_date, 'pending') RETURNING id INTO v_d;
  PERFORM pg_temp.espera_error(format('SELECT public.aplicar_saldo_a_favor(%L)', v_d), 'no_habilitado');
  r := public.saldo_a_favor_disponible(v_d);
  IF (r->>'habilitado')::boolean OR r->>'motivo' <> 'no_habilitado' THEN RAISE EXCEPTION 'ASSERT: lectura apagado: %', r; END IF;
  UPDATE public.school_settings SET saldo_a_favor_manual_otras_categorias = true WHERE school_id = s;

  -- 8) Sin permiso: staff que no administra y admin de OTRA escuela (ni lectura ni aplicar).
  IF v_staff IS NOT NULL THEN
    PERFORM pg_temp.como(v_staff);
    PERFORM pg_temp.espera_error(format('SELECT public.aplicar_saldo_a_favor(%L)', v_d), 'sin_permiso');
  END IF;
  IF v_otro IS NOT NULL THEN
    PERFORM pg_temp.como(v_otro);
    PERFORM pg_temp.espera_error(format('SELECT public.aplicar_saldo_a_favor(%L)', v_d), 'sin_permiso');
    PERFORM pg_temp.espera_error(format('SELECT public.saldo_a_favor_disponible(%L)', v_d), 'sin_acceso');
  END IF;

  RAISE NOTICE 'OK: aplicar_saldo_a_favor smoke completo';
END $$;

ROLLBACK;
