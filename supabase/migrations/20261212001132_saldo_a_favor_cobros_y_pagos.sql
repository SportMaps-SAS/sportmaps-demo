-- Saldo a favor desde «Cobros y pagos» (un atleta): registrar «recibido > cobrado».
-- Spec: docs/specs/saldo-a-favor-desde-cobros-y-pagos.md (aprobado 2026-12-12, F1).
--
--  1. _saldo_a_favor_acreditar_grupo: función INTERNA (solo el dueño). Misma lógica de
--     reparto que register_manual_payments_familia (partes iguales por dueño del saldo,
--     pesos enteros, residuo a la «ancla», un ajuste kind='saldo_a_favor' por dueño con
--     grupo_registro, y consumo automático en mensualidades). La RPC familiar viva NO se toca.
--  2. crear_lote_con_excedente: envoltura ATÓMICA de create_charge_batch (que NO se modifica).
--     Una sola llamada plpgsql = una sola transacción: no puede quedar «pagado sin saldo».
--     Fija el GUC sportmaps.sin_saldo_a_favor mientras el lote paga, para que el trigger de
--     comprobantes no acredite el mismo sobrante otra vez (D-SF4 a: declara la escuela).
--
-- create_charge_batch sigue rechazando SOBREPAGO: el excedente se acredita FUERA del lote.
-- Solo service_role (igual que create_charge_batch: el BFF llama con p_actor).

-- 1. Interna ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._saldo_a_favor_acreditar_grupo(
  p_school_id   uuid,
  p_payment_ids uuid[],
  p_exc         numeric,
  p_ancla_dueno text,
  p_actor       uuid,
  p_grupo       uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_duenos  text[];
  v_n       integer;
  v_base    numeric;
  v_resto   numeric;
  v_parte   numeric;
  v_dueno   text;
  v_pay     record;
  v_seq     integer;
  v_cons    numeric := 0;
  v_reparto jsonb := '[]'::jsonb;
  v_motivo  text := 'Pagó de más al registrar el pago: saldo a favor';
BEGIN
  IF p_exc IS NULL OR p_exc <= 0 THEN
    RETURN jsonb_build_object('excedente', 0, 'reparto', '[]'::jsonb, 'consumido', 0);
  END IF;

  -- Cobros del grupo, bloqueados en orden estable.
  PERFORM 1 FROM public.payments
   WHERE id = ANY (p_payment_ids) AND school_id = p_school_id
   ORDER BY id
   FOR UPDATE;

  SELECT array_agg(DISTINCT public._saldo_a_favor_dueno(child_id, unregistered_athlete_id, user_id, parent_id)
                   ORDER BY public._saldo_a_favor_dueno(child_id, unregistered_athlete_id, user_id, parent_id))
    INTO v_duenos
    FROM public.payments
   WHERE id = ANY (p_payment_ids) AND school_id = p_school_id AND status = 'paid';
  v_n := COALESCE(cardinality(v_duenos), 0);
  IF v_n = 0 OR EXISTS (SELECT 1 FROM unnest(v_duenos) d WHERE d IS NULL) THEN
    RAISE EXCEPTION 'SIN_DUENO: los cobros pagados no tienen a quién acreditar el saldo' USING ERRCODE = 'P0001';
  END IF;
  IF p_ancla_dueno IS NULL OR NOT (p_ancla_dueno = ANY (v_duenos)) THEN
    p_ancla_dueno := v_duenos[1];
  END IF;

  v_base  := floor(p_exc / v_n);
  v_resto := p_exc - v_base * v_n;

  FOREACH v_dueno IN ARRAY v_duenos LOOP
    v_parte := v_base + CASE WHEN v_dueno = p_ancla_dueno THEN v_resto ELSE 0 END;
    CONTINUE WHEN v_parte <= 0;

    -- Primer cobro pagado de ese dueño dentro del grupo.
    -- (amount_paid es nullable: se normaliza; se prefiere un cobro que sí recibió plata en el lote y que
    --  aún no tenga ajuste de saldo, porque uq_padj_saldo_a_favor_por_pago es único por cobro.)
    SELECT p.id, p.amount, COALESCE(p.amount_paid, p.amount - COALESCE(p.early_payment_discount_applied, 0), 0) AS amount_paid,
           p.child_id, p.unregistered_athlete_id, p.user_id, p.parent_id
      INTO v_pay
      FROM public.payments p
     WHERE p.id = ANY (p_payment_ids) AND p.school_id = p_school_id AND p.status = 'paid'
       AND public._saldo_a_favor_dueno(p.child_id, p.unregistered_athlete_id, p.user_id, p.parent_id) = v_dueno
       AND NOT EXISTS (SELECT 1 FROM public.payment_adjustments s WHERE s.payment_id = p.id AND s.kind = 'saldo_a_favor')
     ORDER BY (COALESCE(p.amount_paid, 0) > 0) DESC, p.due_date, p.created_at, p.id
     LIMIT 1;
    IF v_pay.id IS NULL THEN
      RAISE EXCEPTION 'SIN_COBRO_ELEGIBLE: no hay un cobro pagado sin saldo previo donde acreditar el excedente' USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(max(a.sequence), 0) + 1 INTO v_seq
      FROM public.payment_adjustments a WHERE a.payment_id = v_pay.id;

    UPDATE public.payments
       SET amount_paid = v_pay.amount_paid + v_parte,
           updated_at  = now()
     WHERE id = v_pay.id;

    INSERT INTO public.payment_adjustments (
        school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
        basis, pct, amount, scope, context, reason_code, reason_text,
        amount_before, amount_after, amount_paid_at, created_by, grupo_registro)
    VALUES (
        p_school_id, v_pay.id, NULL, 'saldo_a_favor', 'saldo_a_favor', 'pago', v_seq,
        'valor', NULL, v_parte, 'linea', 'al_pagar', 'saldo_a_favor',
        left(v_motivo, 300),
        v_pay.amount, v_pay.amount, v_pay.amount_paid + v_parte, p_actor, p_grupo);

    v_reparto := v_reparto || jsonb_build_object('dueno', v_dueno, 'payment_id', v_pay.id, 'monto', v_parte);

    v_cons := v_cons + public._saldo_a_favor_consumir(p_school_id, v_dueno, p_actor);
  END LOOP;

  RETURN jsonb_build_object('excedente', p_exc, 'reparto', v_reparto, 'consumido', v_cons);
END;
$$;

REVOKE ALL ON FUNCTION public._saldo_a_favor_acreditar_grupo(uuid, uuid[], numeric, text, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- 2. Envoltura atómica --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crear_lote_con_excedente(
  p_school_id        uuid,
  p_actor            uuid,
  p_client_request_id uuid,
  p_mode             text,
  p_target           jsonb,
  p_athletes         jsonb,
  p_lines            jsonb,
  p_overrides        jsonb,
  p_notify           boolean,
  p_preview_hash     text,
  p_pending          jsonb DEFAULT '[]'::jsonb,
  p_global_discount  jsonb DEFAULT NULL::jsonb,
  p_payment          jsonb DEFAULT NULL::jsonb,
  p_new_athlete      jsonb DEFAULT NULL::jsonb,
  p_monto_recibido   numeric DEFAULT NULL::numeric,
  p_ancla_child      uuid DEFAULT NULL::uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_res     jsonb;
  v_paid    numeric;
  v_exc     numeric;
  v_ids     uuid[];
  v_grupo   uuid;
  v_ancla   text;
  v_acredit jsonb;
BEGIN
  -- El alcance se ata a la escuela y al actor (igual que create_charge_batch).
  IF p_school_id IS NULL OR p_actor IS NULL THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: school_id y actor obligatorios' USING ERRCODE = 'P0001';
  END IF;
  IF public._actor_rol_finanzas(p_school_id, p_actor) IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: el usuario no administra esta escuela (owner, admin o school_admin)' USING ERRCODE = '42501';
  END IF;

  -- Sin monto recibido: exactamente lo de hoy.
  IF p_monto_recibido IS NULL THEN
    RETURN public.create_charge_batch(
      p_school_id, p_actor, p_client_request_id, p_mode, p_target, p_athletes, p_lines, p_overrides,
      p_notify, p_preview_hash, p_pending, p_global_discount, p_payment, p_new_athlete);
  END IF;

  IF p_monto_recibido = 'NaN'::numeric OR p_monto_recibido <= 0 THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: monto recibido inválido' USING ERRCODE = 'P0001';
  END IF;
  IF p_mode IS DISTINCT FROM 'single' OR p_payment IS NULL THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS: el monto recibido solo aplica al pago de un atleta' USING ERRCODE = 'P0001';
  END IF;

  -- Un solo camino por pago: el trigger de comprobantes no acredita este sobrante otra vez.
  PERFORM set_config('sportmaps.sin_saldo_a_favor', 'on', true);

  v_res := public.create_charge_batch(
    p_school_id, p_actor, p_client_request_id, p_mode, p_target, p_athletes, p_lines, p_overrides,
    p_notify, p_preview_hash, p_pending, p_global_discount, p_payment, p_new_athlete);

  PERFORM set_config('sportmaps.sin_saldo_a_favor', '', true);

  -- Reintento (mismo client_request_id): el lote ya existía; no se acredita nada de nuevo.
  IF COALESCE((v_res->>'duplicated')::boolean, false) THEN
    RETURN v_res || jsonb_build_object('excedente', 0);
  END IF;

  v_paid := COALESCE((v_res->>'paid_total')::numeric, 0);
  IF p_monto_recibido < v_paid THEN
    -- Revierte TODO el lote (la excepción deshace la transacción).
    RAISE EXCEPTION 'RECIBIDO_MENOR: lo recibido es menor que lo que cubren estos cobros; registra cada cobro con su abono'
      USING ERRCODE = 'P0001';
  END IF;
  v_exc := round(p_monto_recibido - v_paid);
  IF v_exc = 0 THEN
    RETURN v_res || jsonb_build_object('excedente', 0);
  END IF;

  SELECT COALESCE(array_agg(x::uuid), ARRAY[]::uuid[]) INTO v_ids
    FROM jsonb_array_elements_text(COALESCE(v_res->'paid_ids', '[]'::jsonb)) x;
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'SIN_COBROS_PAGADOS: no hay cobro pagado al que acreditar el sobrante' USING ERRCODE = 'P0001';
  END IF;

  v_grupo := md5('exc:' || p_client_request_id::text)::uuid;
  -- Cinturón: si por algún camino ya hay ajustes de este grupo, no se duplica.
  IF EXISTS (SELECT 1 FROM public.payment_adjustments
              WHERE grupo_registro = v_grupo AND kind = 'saldo_a_favor') THEN
    RETURN v_res || jsonb_build_object('excedente', 0, 'ya_registrado', true);
  END IF;

  v_ancla := CASE WHEN p_ancla_child IS NULL THEN NULL ELSE 'c:' || p_ancla_child::text END;
  v_acredit := public._saldo_a_favor_acreditar_grupo(p_school_id, v_ids, v_exc, v_ancla, p_actor, v_grupo);

  RETURN v_res || jsonb_build_object(
    'excedente', v_exc,
    'grupo_registro', v_grupo,
    'reparto', v_acredit->'reparto',
    'consumido', v_acredit->'consumido');
END;
$$;

REVOKE ALL ON FUNCTION public.crear_lote_con_excedente(
  uuid, uuid, uuid, text, jsonb, jsonb, jsonb, jsonb, boolean, text, jsonb, jsonb, jsonb, jsonb, numeric, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crear_lote_con_excedente(
  uuid, uuid, uuid, text, jsonb, jsonb, jsonb, jsonb, boolean, text, jsonb, jsonb, jsonb, jsonb, numeric, uuid)
  TO service_role;
