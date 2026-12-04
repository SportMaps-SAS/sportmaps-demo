-- El saldo a favor solo se aplica a cobros de MENSUALIDAD (decisión del club, 2026-12-04).
-- Antes _saldo_a_favor_consumir lo aplicaba al primer cobro pendiente de la familia, fuera de la categoría que fuera.
-- No toca lo ya aplicado: las correcciones de datos van aparte, con revisión.

CREATE OR REPLACE FUNCTION public._saldo_a_favor_consumir(p_school_id uuid, p_dueno text, p_actor uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_saldo   numeric;
    v_total   numeric := 0;
    r         public.payments;
    v_list    numeric;
    v_disc    numeric;
    v_late    numeric;
    v_x       numeric;
    v_new     numeric;
    v_seq     integer;
    v_today   date := (now() AT TIME ZONE 'America/Bogota')::date;
BEGIN
    IF p_school_id IS NULL OR p_dueno IS NULL THEN
        RETURN 0;
    END IF;

    PERFORM 1
       FROM public.payments p
      WHERE p.id IN (SELECT a.payment_id FROM public.payment_adjustments a
                      WHERE a.school_id = p_school_id AND a.kind = 'saldo_a_favor')
        AND public._saldo_a_favor_dueno(p.child_id, p.unregistered_athlete_id, p.user_id, p.parent_id) = p_dueno
      ORDER BY p.id
        FOR UPDATE;

    v_saldo := public._saldo_a_favor_disponible(p_school_id, p_dueno);
    IF v_saldo <= 0 THEN
        RETURN 0;
    END IF;

    FOR r IN
        SELECT p.*
          FROM public.payments p
         WHERE p.school_id = p_school_id
           AND p.status IN ('pending', 'overdue')
           AND COALESCE(p.amount_paid, 0) = 0
      -- (2026-12-04) El saldo a favor es SOLO para mensualidades: ni copas, ni torneos, ni vacacionales, ni clases sueltas.
      -- Caeli Zamudio: 85.000 - 19.000 de saldo = 66.000 en la Copa. Decisión del club.
      AND (p.payment_category = 'mensualidad' OR (p.payment_category IS NULL AND p.concept ILIKE 'Mensualidad%'))
           AND COALESCE(p.early_payment_discount_applied, 0) = 0
           AND public._saldo_a_favor_dueno(p.child_id, p.unregistered_athlete_id, p.user_id, p.parent_id) = p_dueno
           -- Pasarela en vuelo: el enlace firmó un monto (misma regla que _apply_payment_adjustment).
           AND NOT EXISTS (SELECT 1 FROM public.payment_links l
                            WHERE l.payment_id = p.id AND l.status = 'pending' AND l.expires_at > now())
           AND NOT EXISTS (SELECT 1 FROM public.payment_installments i
                            WHERE i.payment_id = p.id AND i.status = 'pending_review')
         ORDER BY p.due_date NULLS LAST, p.created_at, p.id
           FOR UPDATE
    LOOP
        EXIT WHEN v_saldo <= 0;
        v_late := COALESCE(r.late_fee_amount, 0);
        v_disc := COALESCE(r.discount_amount, 0);
        v_list := COALESCE(r.list_amount, r.amount + v_disc - v_late);
        -- Nunca el recargo por mora: solo lo que queda del valor de lista.
        v_x := LEAST(v_saldo, v_list - v_disc);
        CONTINUE WHEN v_x IS NULL OR v_x <= 0;
        v_new := r.amount - v_x;
        CONTINUE WHEN v_new < 0;

        IF v_new = 0 THEN
            -- Cubierto entero por el saldo: pagado en $0 con el descuento
            -- (payments_amount_positive lo admite con discount_amount > 0).
            UPDATE public.payments
               SET amount          = 0,
                   list_amount     = v_list,
                   discount_amount = v_disc + v_x,
                   status          = 'paid',
                   amount_paid     = 0,
                   payment_method  = 'other',
                   payment_channel = 'saldo_a_favor',
                   payment_date    = v_today,
                   approved_by     = p_actor,
                   approved_at     = now(),
                   updated_at      = now()
             WHERE id = r.id;
        ELSE
            UPDATE public.payments
               SET amount          = v_new,
                   list_amount     = v_list,
                   discount_amount = v_disc + v_x,
                   updated_at      = now()
             WHERE id = r.id;
        END IF;

        SELECT COALESCE(max(a.sequence), 0) + 1 INTO v_seq
          FROM public.payment_adjustments a WHERE a.payment_id = r.id;

        INSERT INTO public.payment_adjustments (
            school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
            basis, pct, amount, scope, context, reason_code, reason_text,
            amount_before, amount_after, amount_paid_at, created_by)
        VALUES (
            r.school_id, r.id, NULL, 'descuento', 'saldo_a_favor', 'monto', v_seq,
            'valor', NULL, v_x, 'linea', 'sobre_pendiente', 'saldo_a_favor',
            'Saldo a favor de un pago anterior',
            r.amount, v_new, 0, p_actor);

        v_saldo := v_saldo - v_x;
        v_total := v_total + v_x;
    END LOOP;

    RETURN v_total;
END;
$function$
;
