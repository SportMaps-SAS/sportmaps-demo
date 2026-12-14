-- =============================================================================
-- 20261214152630_repartir_comprobante_y_usar_saldo.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-14   Versión anterior: 20261214105320
-- Objetivo: dos RPCs nuevas, SIN tocar las existentes.
--
--   1. repartir_comprobante(p_school_id, p_queue_id, p_allocations)
--      Un comprobante «por clasificar» hoy solo se aplica si los cobros marcados SUMAN EXACTO
--      (POST /por-clasificar/:id/aplicar con payment_ids). Caso real: comprobante de $550.000 y
--      tres cobros que suman menos. Esta RPC reparte el comprobante en los cobros que la escuela
--      elija (cada monto ≤ lo pendiente de ese cobro, suma ≤ comprobante), deja cada cobro en
--      awaiting_approval con el archivo, y el SOBRANTE queda como saldo a favor del dueño.
--      p_queue_id = id de la fila de wa_comprobantes_por_clasificar (el :id de la ruta); también
--      se acepta el queue_id de whatsapp_inbound_queue de esa fila.
--   2. usar_saldo_a_favor(p_school_id, p_payment_id, p_monto)
--      Gasta saldo a favor del MISMO dueño del cobro sobre ese cobro abierto. Delega en
--      aplicar_saldo_a_favor (mismas reglas, candados y rastro: ajuste kind='descuento'
--      origin='saldo_a_favor'); aquí solo se agrega el alcance por escuela, el tope
--      min(disponible, pendiente sin mora, p_monto) y códigos estables.
--   3. Tabla pequeña wa_comprobante_repartos: cuánto del comprobante se puso en cada cobro
--      (quién y cuándo). Sin ella el monto repartido no tendría dónde vivir: el cobro solo
--      guarda el archivo.
--
-- Cómo queda cada cobro repartido (misma forma que wa_cubrir_cobros_con_comprobante / /aplicar):
--   · status = 'awaiting_approval', receipt_url + receipt_storage_bucket del comprobante;
--   · payment_method / payment_channel = 'transfer' SOLO si estaban NULL;
--   · el cobro PRINCIPAL (el de vencimiento más antiguo) lleva además la huella (sha, referencia)
--     para el antiduplicado (uq_payments_school_ocr_reference / receipt_hash), con ocr_amount =
--     lo repartido a ESE cobro (no el total del comprobante: el sobrante ya se acredita aquí y
--     el trigger de aprobación no debe acreditarlo otra vez);
--   · el veredicto (receipt_verdict) lo calcula solo el BFF: esta RPC no lo escribe.
--   La escuela sigue aprobando en Pagos como siempre: NADA se aprueba aquí.
--
-- Todo-o-nada: las validaciones corren antes de escribir; la fase de escritura va en un bloque
-- con EXCEPTION (subtransacción) para que un fallo tardío (referencia repetida…) no deje nada.
-- Idempotente ante doble clic: FOR UPDATE sobre la fila; la segunda llamada ve la fila cerrada
-- y responde cola_cerrada sin tocar nada.
-- Alcance: administración de ESA escuela (user_admin_school_ids), como aplicar_saldo_a_favor y
-- la propia tabla de comprobantes; no «admin de alguna escuela».
-- =============================================================================

BEGIN;

-- ─── 1. Repartos ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.wa_comprobante_repartos (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id      uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    comprobante_id uuid NOT NULL REFERENCES public.wa_comprobantes_por_clasificar(id) ON DELETE CASCADE,
    payment_id     uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
    monto          numeric(14, 2) NOT NULL,
    es_principal   boolean NOT NULL DEFAULT false,
    created_by     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT wa_comprobante_repartos_monto_positivo CHECK (monto > 0),
    CONSTRAINT uq_wa_comprobante_repartos UNIQUE (comprobante_id, payment_id)
);

COMMENT ON TABLE public.wa_comprobante_repartos IS
    'Cuánto de un comprobante «por clasificar» se puso en cada cobro (repartir_comprobante). Solo lectura para la administración; escribe la RPC.';

CREATE INDEX IF NOT EXISTS ix_wa_comprobante_repartos_payment ON public.wa_comprobante_repartos (payment_id);
CREATE INDEX IF NOT EXISTS ix_wa_comprobante_repartos_school ON public.wa_comprobante_repartos (school_id, created_at DESC);

ALTER TABLE public.wa_comprobante_repartos ENABLE ROW LEVEL SECURITY;

CREATE POLICY wa_comprobante_repartos_select_admin
    ON public.wa_comprobante_repartos
    FOR SELECT
    TO authenticated
    USING (school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[]));

REVOKE ALL ON TABLE public.wa_comprobante_repartos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.wa_comprobante_repartos TO authenticated;
GRANT ALL    ON TABLE public.wa_comprobante_repartos TO service_role;

-- ─── 2. repartir_comprobante ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.repartir_comprobante(
    p_school_id   uuid,
    p_queue_id    uuid,
    p_allocations jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_uid        uuid := (SELECT auth.uid());
    v_f          public.wa_comprobantes_por_clasificar%ROWTYPE;
    v_item       jsonb;
    v_ids        uuid[] := '{}';
    v_montos     numeric[] := '{}';
    v_id         uuid;
    v_m          numeric;
    v_n          integer;
    v_suma       numeric := 0;
    v_sobrante   numeric;
    v_cobros     public.payments[];
    v_c          public.payments;
    v_principal  public.payments;
    v_dueno      text;
    v_pend       numeric;
    v_po         jsonb;
    v_sha        text;
    v_path       text;
    v_ref        text;
    v_banco      text;
    v_i          integer;
    v_cred       uuid;
    v_seq        integer;
    v_grupo      uuid := gen_random_uuid();
    v_aplicados  jsonb := '[]'::jsonb;
    v_nota       text;
    v_rows       integer;
    v_nd         bigint;
    v_todos      boolean;
BEGIN
    -- 0) Sesión y alcance (atado a ESTA escuela).
    IF v_uid IS NULL OR p_school_id IS NULL
       OR NOT (p_school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[]) OR public.is_super_admin()) THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'sin_permiso');
    END IF;
    IF NOT public.school_is_operational(p_school_id) THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'sin_permiso');
    END IF;

    -- 1) Forma de las asignaciones (sin tocar nada todavía).
    IF p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array'
       OR jsonb_array_length(p_allocations) < 1 OR jsonb_array_length(p_allocations) > 8 THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'monto_invalido');
    END IF;
    BEGIN
        FOR v_item IN SELECT * FROM jsonb_array_elements(p_allocations) LOOP
            IF jsonb_typeof(v_item) <> 'object' THEN
                RETURN jsonb_build_object('ok', false, 'codigo', 'monto_invalido');
            END IF;
            v_id := (v_item->>'payment_id')::uuid;
            v_m  := (v_item->>'monto')::numeric;
            IF v_id IS NULL OR v_m IS NULL OR v_m <= 0 OR v_id = ANY (v_ids) THEN
                RETURN jsonb_build_object('ok', false, 'codigo', 'monto_invalido');
            END IF;
            v_ids    := v_ids || v_id;
            v_montos := v_montos || v_m;
            v_suma   := v_suma + v_m;
        END LOOP;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'monto_invalido');
    END;
    v_n := array_length(v_ids, 1);

    -- 2) La fila del comprobante, bloqueada (doble clic: el segundo espera y ve la fila cerrada).
    SELECT * INTO v_f FROM public.wa_comprobantes_por_clasificar
     WHERE school_id = p_school_id AND (id = p_queue_id OR queue_id = p_queue_id)
     ORDER BY (id = p_queue_id) DESC
     LIMIT 1
       FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'no_encontrada');
    END IF;
    IF v_f.estado <> 'por_clasificar' THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'cola_cerrada', 'estado', v_f.estado);
    END IF;

    -- 3) Archivo y huella: de la fila y de la lectura que la cola ya guardó.
    SELECT q.pregunta_ocr, q.storage_path INTO v_po, v_path
      FROM public.whatsapp_inbound_queue q
     WHERE q.id = v_f.queue_id AND q.school_id = p_school_id;
    v_path  := COALESCE(NULLIF(btrim(v_po->>'storagePath'), ''), NULLIF(btrim(v_f.storage_path), ''), NULLIF(btrim(v_path), ''));
    IF v_path IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'sin_archivo');
    END IF;
    v_sha   := NULLIF(btrim(v_po->>'sha'), '');
    v_ref   := NULLIF(btrim(COALESCE(v_f.referencia, v_po->'ocr'->>'reference')), '');
    v_banco := left(COALESCE(v_f.banco, v_po->'ocr'->>'bank'), 80);

    -- 4) Suma contra el comprobante (se permite menos; nunca más).
    IF v_suma > v_f.monto THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'suma_excede', 'suma', v_suma, 'monto', v_f.monto);
    END IF;
    v_sobrante := v_f.monto - v_suma;

    -- 5) Los cobros, bloqueados en orden de id (sin interbloqueos entre dos repartos cruzados).
    PERFORM 1 FROM public.payments WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;
    SELECT array_agg(p ORDER BY p.due_date NULLS LAST, p.created_at, p.id) INTO v_cobros
      FROM public.payments p WHERE p.id = ANY (v_ids) AND p.school_id = p_school_id;
    IF v_cobros IS NULL OR array_length(v_cobros, 1) <> v_n THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'cobro_no_encontrado');
    END IF;

    FOREACH v_c IN ARRAY v_cobros LOOP
        IF v_c.status NOT IN ('pending', 'overdue', 'partial') THEN
            RETURN jsonb_build_object('ok', false, 'codigo', 'cobro_no_abierto', 'payment_id', v_c.id, 'estado', v_c.status);
        END IF;
        -- Un cobro que ya guarda un comprobante lo perdería: va uno por uno, con su historial.
        IF v_c.receipt_url IS NOT NULL THEN
            RETURN jsonb_build_object('ok', false, 'codigo', 'pago_cambio', 'payment_id', v_c.id);
        END IF;
        v_pend := COALESCE(v_c.amount, 0) - COALESCE(v_c.amount_paid, 0) - GREATEST(COALESCE(v_c.early_payment_discount_applied, 0), 0);
        IF v_pend <= 0 THEN
            RETURN jsonb_build_object('ok', false, 'codigo', 'cobro_no_abierto', 'payment_id', v_c.id, 'estado', v_c.status);
        END IF;
        v_m := v_montos[array_position(v_ids, v_c.id)];
        IF v_m > v_pend THEN
            RETURN jsonb_build_object('ok', false, 'codigo', 'monto_invalido', 'payment_id', v_c.id, 'pendiente', v_pend);
        END IF;
    END LOOP;

    -- 6) Una sola persona/familia: el mismo dueño del saldo (deportista, no registrada o adulto).
    SELECT min(s.d), count(DISTINCT s.d), bool_and(s.d IS NOT NULL)
      INTO v_dueno, v_nd, v_todos
      FROM (SELECT public._saldo_a_favor_dueno(p.child_id, p.unregistered_athlete_id, p.user_id, p.parent_id) AS d
              FROM unnest(v_cobros) p) s;
    IF v_nd <> 1 OR NOT COALESCE(v_todos, false) THEN
        v_dueno := NULL;
    END IF;
    IF v_dueno IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'varios_duenos');
    END IF;

    v_principal := v_cobros[1];

    -- El cobro donde queda el crédito del sobrante: uno solo por cobro (uq_padj_saldo_a_favor_por_pago).
    IF v_sobrante > 0 THEN
        SELECT c.id INTO v_cred
          FROM unnest(v_cobros) c
         WHERE NOT EXISTS (SELECT 1 FROM public.payment_adjustments a WHERE a.payment_id = c.id AND a.kind = 'saldo_a_favor')
         ORDER BY (c.id = v_principal.id) DESC
         LIMIT 1;
        IF v_cred IS NULL THEN
            RETURN jsonb_build_object('ok', false, 'codigo', 'pago_cambio', 'detalle', 'ningun cobro puede recibir el sobrante');
        END IF;
    END IF;

    -- 7) Escritura todo-o-nada.
    BEGIN
        v_i := 0;
        FOREACH v_c IN ARRAY v_cobros LOOP
            v_i := v_i + 1;
            v_m := v_montos[array_position(v_ids, v_c.id)];
            v_nota := CASE WHEN v_c.id = v_principal.id
                           THEN format('Comprobante repartido en %s cobros: a este le tocan %s', v_n, v_m)
                           ELSE format('Cubierto por el comprobante del cobro %s (repartido en %s cobros): a este le tocan %s', v_principal.id, v_n, v_m) END;
            UPDATE public.payments
               SET status                 = 'awaiting_approval',
                   receipt_url            = v_path,
                   receipt_storage_bucket = 'payment-receipts',
                   payment_method         = COALESCE(payment_method, 'transfer'),
                   payment_channel        = COALESCE(payment_channel, 'transfer'),
                   receipt_image_sha256        = CASE WHEN v_c.id = v_principal.id THEN v_sha ELSE receipt_image_sha256 END,
                   receipt_image_sha256_source = CASE WHEN v_c.id = v_principal.id AND v_sha IS NOT NULL THEN 'server_verified' ELSE receipt_image_sha256_source END,
                   ocr_reference               = CASE WHEN v_c.id = v_principal.id THEN v_ref ELSE ocr_reference END,
                   ocr_bank                    = CASE WHEN v_c.id = v_principal.id THEN v_banco ELSE ocr_bank END,
                   ocr_amount                  = CASE WHEN v_c.id = v_principal.id THEN v_m ELSE ocr_amount END,
                   notes                  = left(CASE WHEN notes IS NULL OR btrim(notes) = '' THEN v_nota
                                                      ELSE notes || ' · ' || v_nota END, 2000),
                   updated_at             = now()
             WHERE id = v_c.id AND status IN ('pending', 'overdue', 'partial') AND receipt_url IS NULL;
            GET DIAGNOSTICS v_rows = ROW_COUNT;
            IF v_rows <> 1 THEN
                RAISE EXCEPTION 'pago_cambio' USING ERRCODE = 'P0001';
            END IF;

            INSERT INTO public.wa_comprobante_repartos (school_id, comprobante_id, payment_id, monto, es_principal, created_by)
            VALUES (p_school_id, v_f.id, v_c.id, v_m, v_c.id = v_principal.id, v_uid);

            INSERT INTO public.payment_audit_logs (payment_id, school_id, old_status, new_status, changed_by, notes)
            VALUES (v_c.id, p_school_id, v_c.status, 'awaiting_approval', v_uid,
                    left(format('Comprobante %s repartido en %s cobros: a este cobro %s (comprobante %s)',
                                v_f.id, v_n, v_m, v_f.monto), 1000));

            v_aplicados := v_aplicados || jsonb_build_object('payment_id', v_c.id, 'monto', v_m);
        END LOOP;

        -- Sobrante → saldo a favor del dueño (un crédito, en un cobro que no tenga ya uno).
        IF v_sobrante > 0 THEN
            SELECT * INTO v_c FROM public.payments WHERE id = v_cred;
            SELECT COALESCE(max(a.sequence), 0) + 1 INTO v_seq FROM public.payment_adjustments a WHERE a.payment_id = v_c.id;
            INSERT INTO public.payment_adjustments (
                school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
                basis, pct, amount, scope, context, reason_code, reason_text,
                amount_before, amount_after, amount_paid_at, created_by, grupo_registro)
            VALUES (
                p_school_id, v_c.id, NULL, 'saldo_a_favor', 'saldo_a_favor', 'pago', v_seq,
                'valor', NULL, v_sobrante, 'linea', 'al_pagar', 'saldo_a_favor',
                'Sobrante de comprobante repartido',
                v_c.amount, v_c.amount, COALESCE(v_c.amount_paid, 0), v_uid, v_grupo);
        END IF;

        -- Cierra la fila (la escuela ya decidió).
        UPDATE public.wa_comprobantes_por_clasificar
           SET estado = 'aplicado', payment_id = v_principal.id,
               resolucion = 'repartido_en_varios_cobros',
               nota = left(format('Repartido en %s cobros; sobrante %s', v_n, v_sobrante), 500),
               resuelto_por = v_uid, resuelto_at = now()
         WHERE id = v_f.id AND estado = 'por_clasificar';
    EXCEPTION
        WHEN unique_violation THEN
            -- Referencia o imagen ya usadas en otro cobro de la escuela (o ya hay un crédito en ese cobro).
            RETURN jsonb_build_object('ok', false, 'codigo', 'referencia_ya_usada');
        WHEN OTHERS THEN
            IF SQLERRM = 'pago_cambio' THEN
                RETURN jsonb_build_object('ok', false, 'codigo', 'pago_cambio');
            END IF;
            RAISE;
    END;

    RETURN jsonb_build_object('ok', true, 'aplicados', v_aplicados, 'sobrante', v_sobrante,
                              'payment_id_principal', v_principal.id);
END;
$$;

REVOKE ALL ON FUNCTION public.repartir_comprobante(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.repartir_comprobante(uuid, uuid, jsonb) TO authenticated, service_role;

COMMENT ON FUNCTION public.repartir_comprobante(uuid, uuid, jsonb) IS
    'Reparte un comprobante por clasificar entre cobros de la misma persona (suma ≤ comprobante); el sobrante queda como saldo a favor. {ok,aplicados,sobrante} | {ok:false,codigo}. Administración de la escuela.';

-- ─── 3. usar_saldo_a_favor ──────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.usar_saldo_a_favor(
    p_school_id  uuid,
    p_payment_id uuid,
    p_monto      numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_uid    uuid := (SELECT auth.uid());
    v_p      public.payments%ROWTYPE;
    v_dueno  text;
    v_ev     jsonb;
    v_motivo text;
    v_tope   numeric;
    v_x      numeric;
    v_res    jsonb;
    v_msg    text;
BEGIN
    IF v_uid IS NULL OR p_school_id IS NULL OR p_payment_id IS NULL
       OR NOT (p_school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[]) OR public.is_super_admin()) THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'sin_permiso');
    END IF;
    IF NOT public.school_is_operational(p_school_id) THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'sin_permiso');
    END IF;
    IF p_monto IS NOT NULL AND p_monto <= 0 THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'monto_invalido');
    END IF;

    -- El cobro es de ESTA escuela (mismo código para «no existe» y «ajeno»: no enumera ids).
    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id AND school_id = p_school_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'cobro_no_abierto');
    END IF;
    IF v_p.status NOT IN ('pending', 'overdue') THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'cobro_no_abierto', 'estado', v_p.status);
    END IF;

    v_dueno := public._saldo_a_favor_dueno(v_p.child_id, v_p.unregistered_athlete_id, v_p.user_id, v_p.parent_id);
    IF v_dueno IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'sin_saldo');
    END IF;

    -- Candados como aplicar_saldo_a_favor (origen del saldo, luego el cobro): dos usos a la vez del
    -- mismo dueño no gastan el mismo peso. aplicar_saldo_a_favor los repite sin problema (re-entrante).
    PERFORM 1
       FROM public.payments o
      WHERE o.id IN (SELECT a.payment_id FROM public.payment_adjustments a
                      WHERE a.school_id = p_school_id AND a.kind = 'saldo_a_favor')
        AND public._saldo_a_favor_dueno(o.child_id, o.unregistered_athlete_id, o.user_id, o.parent_id) = v_dueno
      ORDER BY o.id
        FOR UPDATE;
    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id AND school_id = p_school_id FOR UPDATE;
    IF NOT FOUND OR v_p.status NOT IN ('pending', 'overdue') THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'cobro_no_abierto');
    END IF;

    -- Tope = min(disponible, pendiente sin mora, p_monto): el que calcula la evaluación manual.
    v_ev     := public._saldo_a_favor_manual_evaluar(v_p);
    v_motivo := v_ev->>'motivo';
    IF v_motivo IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false,
            'codigo', CASE v_motivo WHEN 'sin_saldo' THEN 'sin_saldo'
                                    WHEN 'estado_no_aplicable' THEN 'cobro_no_abierto'
                                    WHEN 'nada_por_cubrir' THEN 'cobro_no_abierto'
                                    ELSE v_motivo END,
            'motivo', v_motivo);
    END IF;
    v_tope := COALESCE((v_ev->>'tope_aplicable')::numeric, 0);
    IF v_tope <= 0 THEN
        RETURN jsonb_build_object('ok', false, 'codigo', 'sin_saldo');
    END IF;
    v_x := LEAST(v_tope, COALESCE(p_monto, v_tope));

    BEGIN
        v_res := public.aplicar_saldo_a_favor(v_p.id, v_x);
    EXCEPTION WHEN OTHERS THEN
        -- aplicar_saldo_a_favor revalida con el cobro bloqueado: lo que falle vuelve como código estable.
        v_msg := split_part(SQLERRM, ':', 1);
        RETURN jsonb_build_object('ok', false,
            'codigo', CASE v_msg WHEN 'sin_saldo' THEN 'sin_saldo'
                                 WHEN 'estado_no_aplicable' THEN 'cobro_no_abierto'
                                 WHEN 'monto_excede_tope' THEN 'monto_invalido'
                                 WHEN 'monto_invalido' THEN 'monto_invalido'
                                 ELSE v_msg END,
            'detalle', left(SQLERRM, 300));
    END;

    RETURN jsonb_build_object('ok', true,
        'usado', (v_res->>'monto_aplicado')::numeric,
        'disponible_restante', (v_res->>'saldo_restante')::numeric,
        'estado_nuevo', v_res->>'estado_nuevo',
        'monto_pendiente', (v_res->>'monto_pendiente')::numeric);
END;
$$;

REVOKE ALL ON FUNCTION public.usar_saldo_a_favor(uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usar_saldo_a_favor(uuid, uuid, numeric) TO authenticated, service_role;

COMMENT ON FUNCTION public.usar_saldo_a_favor(uuid, uuid, numeric) IS
    'Gasta saldo a favor del MISMO dueño sobre un cobro abierto (tope min(disponible, pendiente sin mora, p_monto)); delega en aplicar_saldo_a_favor. {ok,usado,disponible_restante} | {ok:false,codigo}. Administración de la escuela.';

COMMIT;
