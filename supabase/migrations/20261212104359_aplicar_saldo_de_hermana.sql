-- =============================================================================
-- 20261212104359_aplicar_saldo_de_hermana.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-12   Versión anterior: 20261212001326
-- Objetivo: aplicar el saldo a favor de UNA HERMANA al cobro de otra (D-SF1 a: el saldo
--   sigue siendo por deportista). aplicar_saldo_a_favor solo gasta el saldo de la dueña
--   del propio cobro; esta RPC nueva, sin tocar aquella, mueve el saldo entre hermanas
--   con rastro en payment_adjustments y payment_audit_logs.
-- Spec: docs/specs/saldo-a-favor-desde-cobros-y-pagos.md (F3).
--
-- Cómo cuadra el libro (todo en una transacción):
--   1. DÉBITO a la hermana: un ajuste kind='descuento', origin='saldo_a_favor' sobre el
--      cobro donde ella tiene su crédito (el más reciente). Lo cuenta _saldo_a_favor_disponible
--      como consumo de ELLA. No cambia el valor de ese cobro (amount_before = amount_after).
--   2. CRÉDITO a la destinataria: un ajuste kind='saldo_a_favor' sobre el cobro destino.
--   3. Se llama a aplicar_saldo_a_favor(cobro, monto): descuenta ese crédito del cobro
--      (mismas reglas: habilitación de la escuela, no mensualidad, sin abonos, sin pronto
--      pago, sin pasarela, tope = lo pendiente sin la mora). Si falla, TODO se revierte.
--   Neto para la destinataria: cero; el cobro baja por el monto; la hermana pierde ese saldo.
--
-- Límites a propósito:
--   · Un cobro destino recibe saldo de hermana UNA vez (el índice único uq_padj_saldo_a_favor_por_pago
--     permite un solo crédito por cobro): sirve también de candado contra el doble clic.
--   · Solo deportistas (dueños 'c:<child_id>') de la MISMA familia (_sibling_family: mismo
--     acudiente o vínculo de hermanos, con inscripción activa en la escuela).
--   · Si luego se anula el cobro destino, el trigger revierte sus ajustes pero el débito de la
--     hermana queda: la devolución del saldo es un paso manual (igual que un consumo normal).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.aplicar_saldo_a_favor_de_hermana(
    p_payment_id    uuid,
    p_dueno_origen  text,
    p_monto         numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_uid          uuid := (SELECT auth.uid());
    v_p            public.payments%ROWTYPE;
    v_o            public.payments%ROWTYPE;
    v_dueno_dest   text;
    v_child_origen uuid;
    v_nombre       text;
    v_saldo_origen numeric;
    v_pend         numeric;
    v_x            numeric;
    v_origen_pay   uuid;
    v_seq          integer;
    v_grupo        uuid := gen_random_uuid();
    v_res          jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'no_autenticado: inicia sesión para aplicar el saldo a favor' USING ERRCODE = '42501';
    END IF;
    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'pago_obligatorio' USING ERRCODE = '22023';
    END IF;
    IF p_monto IS NOT NULL AND p_monto <= 0 THEN
        RAISE EXCEPTION 'monto_invalido: el monto debe ser mayor que cero' USING ERRCODE = '22023';
    END IF;
    IF p_dueno_origen IS NULL OR p_dueno_origen !~ '^c:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
        RAISE EXCEPTION 'origen_invalido: el saldo se toma de una deportista' USING ERRCODE = '22023';
    END IF;
    v_child_origen := substr(p_dueno_origen, 3)::uuid;

    -- 1) Lectura sin bloqueo solo para conocer escuela y destinataria.
    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pago_no_encontrado' USING ERRCODE = 'P0002';
    END IF;

    -- Alcance atado a la escuela DEL cobro (no «admin de alguna escuela»).
    IF v_p.school_id IS NULL
       OR NOT (v_p.school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[]) OR public.is_super_admin()) THEN
        RAISE EXCEPTION 'sin_permiso: solo la administración de la escuela puede aplicar el saldo a favor'
            USING ERRCODE = '42501';
    END IF;
    IF NOT public.school_is_operational(v_p.school_id) THEN
        RAISE EXCEPTION 'escuela_no_operativa: la cuenta de la escuela está bloqueada para esta operación'
            USING ERRCODE = '42501';
    END IF;

    IF v_p.child_id IS NULL THEN
        RAISE EXCEPTION 'sin_deportista: el cobro no es de una deportista; no hay hermanas' USING ERRCODE = 'P0001';
    END IF;
    v_dueno_dest := 'c:' || v_p.child_id::text;
    IF v_dueno_dest = p_dueno_origen THEN
        RAISE EXCEPTION 'misma_deportista: usa «Aplicar saldo a favor» normal para su propio saldo' USING ERRCODE = 'P0001';
    END IF;

    -- La dueña del saldo debe ser hermana de la destinataria, en ESTA escuela.
    IF NOT EXISTS (SELECT 1 FROM public._sibling_family(v_p.school_id, ARRAY[v_p.child_id]) f
                    WHERE f.child_id = v_child_origen) THEN
        RAISE EXCEPTION 'no_es_hermana: esa deportista no es hermana de la del cobro en esta escuela' USING ERRCODE = 'P0001';
    END IF;

    -- 2) Candados: los cobros de ORIGEN del saldo de las dos (orden por id, una sola sentencia),
    --    luego el cobro destino. Mismo patrón que aplicar_saldo_a_favor: sin interbloqueos entre
    --    dos aplicaciones cruzadas ni contra un consumo automático.
    PERFORM 1
       FROM public.payments o
      WHERE o.id IN (SELECT a.payment_id FROM public.payment_adjustments a
                      WHERE a.school_id = v_p.school_id AND a.kind = 'saldo_a_favor')
        AND public._saldo_a_favor_dueno(o.child_id, o.unregistered_athlete_id, o.user_id, o.parent_id)
            = ANY (ARRAY[v_dueno_dest, p_dueno_origen])
      ORDER BY o.id
        FOR UPDATE;

    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pago_no_encontrado' USING ERRCODE = 'P0002';
    END IF;

    -- Un solo crédito por cobro: también frena el doble clic / reintento.
    IF EXISTS (SELECT 1 FROM public.payment_adjustments a
                WHERE a.payment_id = v_p.id AND a.kind = 'saldo_a_favor') THEN
        RAISE EXCEPTION 'ya_recibio_saldo_de_hermana: este cobro ya recibió un saldo; revisa su historial antes de repetir'
            USING ERRCODE = 'P0001';
    END IF;

    -- 3) Saldo de la hermana y tope (nunca la mora; mismas reglas finas las revalida aplicar_saldo_a_favor).
    v_saldo_origen := GREATEST(public._saldo_a_favor_disponible(v_p.school_id, p_dueno_origen), 0);
    IF v_saldo_origen <= 0 THEN
        RAISE EXCEPTION 'sin_saldo: esa hermana no tiene saldo a favor disponible' USING ERRCODE = 'P0001';
    END IF;
    v_pend := COALESCE(v_p.amount, 0) - COALESCE(v_p.late_fee_amount, 0);
    IF v_pend <= 0 THEN
        RAISE EXCEPTION 'nada_por_cubrir: lo único pendiente es la mora y el saldo a favor nunca la cubre' USING ERRCODE = 'P0001';
    END IF;
    v_x := COALESCE(p_monto, LEAST(v_saldo_origen, v_pend));
    IF v_x > LEAST(v_saldo_origen, v_pend) THEN
        RAISE EXCEPTION 'monto_excede_tope: el máximo que se puede aplicar es % (saldo de la hermana % y lo pendiente del cobro %)',
            LEAST(v_saldo_origen, v_pend), v_saldo_origen, v_pend
            USING ERRCODE = 'P0001';
    END IF;

    -- 4) Cobro de la hermana que lleva su crédito más reciente (ahí queda el débito).
    SELECT a.payment_id INTO v_origen_pay
      FROM public.payment_adjustments a
      JOIN public.payments o ON o.id = a.payment_id
     WHERE a.school_id = v_p.school_id AND a.kind = 'saldo_a_favor' AND a.origin = 'saldo_a_favor'
       AND NOT EXISTS (SELECT 1 FROM public.payment_adjustments r WHERE r.reverts_id = a.id)
       AND public._saldo_a_favor_dueno(o.child_id, o.unregistered_athlete_id, o.user_id, o.parent_id) = p_dueno_origen
     ORDER BY a.created_at DESC, a.id
     LIMIT 1;
    IF v_origen_pay IS NULL THEN
        RAISE EXCEPTION 'sin_saldo: no encuentro de dónde salió el saldo de esa hermana' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_o FROM public.payments WHERE id = v_origen_pay;

    SELECT c.full_name INTO v_nombre FROM public.children c WHERE c.id = v_child_origen;

    -- 5) Débito a la hermana.
    SELECT COALESCE(max(a.sequence), 0) + 1 INTO v_seq FROM public.payment_adjustments a WHERE a.payment_id = v_o.id;
    INSERT INTO public.payment_adjustments (
        school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
        basis, pct, amount, scope, context, reason_code, reason_text,
        amount_before, amount_after, amount_paid_at, created_by, grupo_registro)
    VALUES (
        v_o.school_id, v_o.id, NULL, 'descuento', 'saldo_a_favor', 'pago', v_seq,
        'valor', NULL, v_x, 'linea', 'sobre_pendiente', 'saldo_a_favor',
        'Saldo pasado a una hermana por la administración',
        v_o.amount, v_o.amount, COALESCE(v_o.amount_paid, 0), v_uid, v_grupo);

    -- 6) Crédito a la destinataria (sobre el cobro destino).
    SELECT COALESCE(max(a.sequence), 0) + 1 INTO v_seq FROM public.payment_adjustments a WHERE a.payment_id = v_p.id;
    INSERT INTO public.payment_adjustments (
        school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
        basis, pct, amount, scope, context, reason_code, reason_text,
        amount_before, amount_after, amount_paid_at, created_by, grupo_registro)
    VALUES (
        v_p.school_id, v_p.id, NULL, 'saldo_a_favor', 'saldo_a_favor', 'pago', v_seq,
        'valor', NULL, v_x, 'linea', 'al_pagar', 'saldo_a_favor',
        'Saldo recibido de una hermana',
        v_p.amount, v_p.amount, 0, v_uid, v_grupo);

    -- 7) Aplicación al cobro con las reglas de siempre. Si no procede, todo se revierte.
    v_res := public.aplicar_saldo_a_favor(v_p.id, v_x);

    -- 8) Rastro en la bitácora de los dos cobros (quién, de cuál hermana, a qué cobro).
    INSERT INTO public.payment_audit_logs (payment_id, school_id, old_status, new_status, changed_by, notes)
    VALUES (v_o.id, v_o.school_id, v_o.status, v_o.status, v_uid,
            left(format('Saldo a favor pasado a una hermana: %s al cobro %s', v_x, v_p.id), 1000));
    INSERT INTO public.payment_audit_logs (payment_id, school_id, old_status, new_status, changed_by, notes)
    VALUES (v_p.id, v_p.school_id, v_p.status, COALESCE(v_res->>'estado_nuevo', v_p.status), v_uid,
            left(format('Saldo a favor de la hermana %s aplicado a este cobro: %s', COALESCE(v_nombre, p_dueno_origen), v_x), 1000));

    RETURN v_res || jsonb_build_object(
        'desde',                  p_dueno_origen,
        'hermana',                v_nombre,
        'saldo_restante_hermana', GREATEST(public._saldo_a_favor_disponible(v_p.school_id, p_dueno_origen), 0),
        'grupo_registro',         v_grupo
    );
END;
$$;

REVOKE ALL ON FUNCTION public.aplicar_saldo_a_favor_de_hermana(uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aplicar_saldo_a_favor_de_hermana(uuid, text, numeric) TO authenticated, service_role;
