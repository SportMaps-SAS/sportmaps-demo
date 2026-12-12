-- Adjuntar el soporte a un pago YA registrado (spec docs/specs/adjuntar-soporte-a-pago-registrado.md).
--
-- Caso: un pago registrado como transferencia SIN comprobante (p. ej. los de Manuela y Valeria
-- Alfonso, Dreamers, 5-nov, `paid`, receipt_url NULL) no tenía cómo recibir el archivo después.
-- Anular y volver a registrar pierde el rastro del descuento y mueve plata real.
--
-- Pregunta 1 del spec (cómo anota el libro un soporte posterior) — decisión, tras leer el cuerpo vivo
-- de fn_payments_libro_comprobantes:
--   · Un UPDATE que solo escribe receipt_url sobre un cobro `paid` deja v_delta = 0
--     (_libro_acreditado_fila depende de status/amount_paid, no del archivo): el trigger sale en
--     «IF v_delta = 0 THEN RETURN NULL». NO acredita nada y NO puede doble-acreditar…
--   · …pero tampoco anota el archivo en el libro, y sin esa fila el MISMO archivo podría pagar otro
--     cobro (neto = 0 para sus llaves). Por eso la RPC escribe ella misma UNA fila del libro
--     (motivo 'aprobacion', monto = lo que el cobro tiene pagado y el libro aún no respalda),
--     con candados por llave y los topes de reuso del propio libro. El libro es de solo INSERT
--     (trg_prl_inmutable): no hay UPDATE/DELETE sobre él.
--   · Si el cobro se anula después, el trigger (b) reversa esa fila y libera el archivo.
--
-- No cambia plata: ni amount, ni amount_paid, ni payment_date, ni método, ni estado, ni descuentos,
-- ni saldo a favor. Solo receipt_url (+ lectura del servidor) y una fila de libro/auditoría.

CREATE OR REPLACE FUNCTION public.adjuntar_soporte_a_pago(
    p_payment_id     uuid,
    p_receipt_url    text,
    p_receipt_sha256 text,
    p_receipt_fields jsonb,
    p_nota           text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_uid        uuid := (SELECT auth.uid());
    v_school     uuid;
    v_p          public.payments%ROWTYPE;
    v_url        text := NULLIF(btrim(COALESCE(p_receipt_url, '')), '');
    v_sha        text := NULLIF(lower(btrim(COALESCE(p_receipt_sha256, ''))), '');
    v_f          jsonb := CASE WHEN jsonb_typeof(p_receipt_fields) = 'object' THEN p_receipt_fields ELSE '{}'::jsonb END;
    v_nota       text := NULLIF(btrim(COALESCE(p_nota, '')), '');
    v_actual     text;
    v_valor      numeric;
    v_ref_raw    text;
    v_ref        text;
    v_ref_norm   text;
    v_fecha      date;
    v_k0         text[];
    v_k          text[];
    v_neto       numeric;
    v_otras      numeric;
    v_acreditado numeric;
    v_en_libro   numeric;
    v_falta      numeric;
    v_sha_libre  boolean;
    v_ref_libre  boolean;
    v_cerrado    boolean := false;
    v_anio       int;
    v_mes        int;
    v_verdict    text;
    v_ledger_id  bigint;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'no_autenticado: inicia sesión para adjuntar el soporte' USING ERRCODE = '42501';
    END IF;
    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'pago_obligatorio' USING ERRCODE = '22023';
    END IF;
    IF v_url IS NULL THEN
        RAISE EXCEPTION 'soporte_obligatorio: sube el archivo del soporte' USING ERRCODE = '22023';
    END IF;
    IF v_sha IS NULL OR v_sha !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'huella_invalida: el servidor no pudo leer el archivo' USING ERRCODE = '22023';
    END IF;
    IF v_nota IS NOT NULL AND char_length(v_nota) > 200 THEN
        RAISE EXCEPTION 'nota_invalida: la nota no puede pasar de 200 caracteres' USING ERRCODE = '22023';
    END IF;
    -- Ruta dentro de payment-receipts, en la carpeta de quien sube ({uid}/…): la misma regla de
    -- fn_guard_payments_client (D10). Sin URL absoluta, sin «..».
    IF v_url ~* '^[a-z][a-z0-9+.-]*:'
       OR starts_with(v_url, '/')
       OR strpos(v_url, '..') > 0
       OR NOT starts_with(v_url, v_uid::text || '/') THEN
        RAISE EXCEPTION 'soporte_ruta_invalida: el archivo tiene que ser uno que subiste tú al almacenamiento de comprobantes'
            USING ERRCODE = '22023';
    END IF;

    -- Alcance ANTES de bloquear nada: la escuela DEL PAGO (no «admin de alguna escuela»).
    SELECT school_id INTO v_school FROM public.payments WHERE id = p_payment_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pago_no_encontrado' USING ERRCODE = 'P0002';
    END IF;
    IF v_school IS NULL
       OR NOT (v_school = ANY (public.user_admin_school_ids()) OR public.is_super_admin()) THEN
        RAISE EXCEPTION 'sin_permiso: solo la administración de la escuela puede adjuntar el soporte'
            USING ERRCODE = '42501';
    END IF;
    IF NOT public.school_is_operational(v_school) THEN
        RAISE EXCEPTION 'escuela_no_operativa: la cuenta de la escuela está bloqueada para esta operación'
            USING ERRCODE = '42501';
    END IF;

    -- Lectura del servidor (el BFF la hizo sobre el archivo guardado). Solo informativa, salvo el valor,
    -- que fija el tope de reuso del archivo entre hermanas.
    IF v_f ? 'amount' AND (v_f ->> 'amount') ~ '^[0-9]+(\.[0-9]+)?$' THEN
        v_valor := NULLIF((v_f ->> 'amount')::numeric, 0);
    END IF;
    v_ref_raw  := NULLIF(btrim(COALESCE(v_f ->> 'reference', '')), '');
    v_ref_norm := NULLIF(btrim(COALESCE(v_f ->> 'reference_norm', '')), '');
    v_ref      := public._libro_ref(v_ref_raw, v_ref_norm);
    IF (v_f ->> 'date') ~ '^\d{4}-\d{2}-\d{2}$' THEN
        BEGIN
            v_fecha := (v_f ->> 'date')::date;
        EXCEPTION WHEN OTHERS THEN
            v_fecha := NULL;
        END;
    END IF;
    v_verdict := CASE WHEN (v_f ->> 'verdict') IN ('verde', 'amarillo', 'rojo') THEN v_f ->> 'verdict' END;

    -- Candados en el MISMO orden que mover_comprobante_a_cobros y el trigger del libro: primero las
    -- LLAVES del comprobante, después la fila (evita deadlock entre los dos caminos).
    v_k0 := public._libro_llaves_k0(v_school, v_sha, v_ref, v_url);
    PERFORM public._libro_candados_k(v_school, v_k0);
    v_k  := public._libro_grupo_cerrar(v_school, v_k0);

    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND OR v_p.school_id IS DISTINCT FROM v_school THEN
        RAISE EXCEPTION 'pago_no_encontrado' USING ERRCODE = 'P0002';
    END IF;

    IF v_p.status IS DISTINCT FROM 'paid' THEN
        RAISE EXCEPTION 'pago_no_pagado: solo se adjunta el soporte a un pago ya registrado como pagado'
            USING ERRCODE = 'P0001';
    END IF;
    IF v_p.receipt_url IS NOT NULL THEN
        RAISE EXCEPTION 'ya_tiene_soporte: este pago ya tiene un soporte adjunto; aquí no se reemplaza'
            USING ERRCODE = 'P0001';
    END IF;

    -- Método: transferencia, sin huella de pasarela. En efectivo, primero «Corregir método».
    v_actual := CASE
        WHEN v_p.payment_channel IN ('cash', 'transfer') THEN v_p.payment_channel
        WHEN COALESCE(v_p.payment_channel, 'manual') = 'manual'
             AND v_p.payment_method IN ('cash', 'transfer') THEN v_p.payment_method
    END;
    IF v_p.provider_transaction_id IS NOT NULL
       OR v_p.wompi_transaction_id IS NOT NULL
       OR v_p.wompi_id IS NOT NULL
       OR v_p.cash_session_id IS NOT NULL
       OR v_actual IS NULL THEN
        RAISE EXCEPTION 'metodo_no_adjuntable: este pago no se registró como transferencia (pasarela, caja, saldo a favor u otro medio)'
            USING ERRCODE = 'P0001';
    END IF;
    IF v_actual = 'cash' THEN
        RAISE EXCEPTION 'efectivo_corrige_primero: el pago figura en efectivo; usa «Corregir método» para pasarlo a transferencia y luego adjunta el soporte'
            USING ERRCODE = 'P0001';
    END IF;

    -- Lo que el cobro tiene pagado (misma cuenta que el libro) y lo que el libro ya respalda de ÉL.
    v_acreditado := public._libro_acreditado_fila(v_p);
    SELECT COALESCE(sum(l.monto), 0) INTO v_en_libro
      FROM public.payment_receipt_ledger l WHERE l.payment_id = v_p.id;
    v_falta := v_acreditado - v_en_libro;
    IF v_falta <= 0 THEN
        RAISE EXCEPTION 'libro_ya_respalda: el libro de comprobantes ya respalda lo pagado en este cobro; revísalo en Validación de Cobros antes de adjuntar'
            USING ERRCODE = 'P0001';
    END IF;

    -- Anti-duplicado y misma familia (con los candados ya tomados).
    v_neto := public._libro_neto_k(v_school, v_k);
    IF v_neto > 0 THEN
        v_otras := public._libro_neto_otras_familias_k(v_school, v_k, public._libro_llaves(v_p), false, false);
        IF v_otras > 0 THEN
            RAISE EXCEPTION 'comprobante_otra_familia: este soporte ya respaldó % a otra familia; si es de este cobro, muévelo desde el cobro donde quedó',
                public._formato_cop(v_otras) USING ERRCODE = 'P0001';
        END IF;
        -- Hermanas con un solo archivo: hasta cubrir el valor del archivo. Sin valor leído no hay tope
        -- que verificar → no se reutiliza (la escuela lo registra con su propio soporte).
        IF v_valor IS NULL THEN
            RAISE EXCEPTION 'soporte_ya_vinculado: este soporte ya respalda otro pago de la escuela y no se pudo leer su valor para repartirlo'
                USING ERRCODE = '23505';
        END IF;
        IF v_neto + v_falta > v_valor * 1.005 + 1 THEN
            RAISE EXCEPTION 'soporte_ya_vinculado: este soporte trae % y ya respalda % en otros pagos; no alcanza para los % de este',
                public._formato_cop(v_valor), public._formato_cop(v_neto), public._formato_cop(v_falta)
                USING ERRCODE = '23505';
        END IF;
    END IF;

    -- La huella única de payments (uq_payments_school_receipt_hash) permite UNA fila activa por archivo:
    -- si ya la tiene otra hermana, este cobro queda «cubierto» (sin huella propia) y las llaves viajan
    -- por el libro, igual que en el mover.
    v_sha_libre := NOT EXISTS (
        SELECT 1 FROM public.payments o
         WHERE o.school_id = v_school AND o.id <> v_p.id
           AND o.receipt_image_sha256 = v_sha
           AND o.status NOT IN ('rejected', 'cancelled', 'failed'));

    -- Mes cerrado: no bloquea (no cambia plata), pero queda dicho en la auditoría.
    v_anio := COALESCE(v_p.period_year::int,  extract(year  FROM v_p.payment_date)::int);
    v_mes  := COALESCE(v_p.period_month::int, extract(month FROM v_p.payment_date)::int);
    IF v_anio IS NOT NULL AND v_mes IS NOT NULL THEN
        v_cerrado := EXISTS (
            SELECT 1 FROM public.monthly_closes mc
             WHERE mc.school_id = v_p.school_id AND mc.scope = 'cobros' AND mc.status = 'cerrado'
               AND mc.period_year = v_anio AND mc.period_month = v_mes
               AND (mc.branch_id IS NULL OR mc.branch_id IS NOT DISTINCT FROM v_p.branch_id));
    END IF;

    -- La referencia leída solo se guarda si ninguna otra fila de la escuela ya la usa (índice único por escuela).
    v_ref_libre := v_ref_raw IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.payments o
         WHERE o.school_id = v_p.school_id AND o.id <> v_p.id AND o.ocr_reference = v_ref_raw);

    -- Solo el archivo y su lectura. Ningún campo de plata.
    UPDATE public.payments SET
        receipt_url                 = v_url,
        receipt_storage_bucket      = 'payment-receipts',
        receipt_submitted_at        = COALESCE(receipt_submitted_at, now()),
        receipt_image_sha256        = CASE WHEN v_sha_libre THEN v_sha END,
        receipt_image_sha256_source = CASE WHEN v_sha_libre THEN 'server_verified' END,
        ocr_amount                  = COALESCE(v_valor, ocr_amount),
        ocr_currency                = CASE WHEN v_valor IS NOT NULL THEN COALESCE(NULLIF(btrim(v_f ->> 'currency'), ''), 'COP') END,
        ocr_date                    = COALESCE(v_fecha, ocr_date),
        ocr_bank                    = NULLIF(left(btrim(COALESCE(v_f ->> 'bank', '')), 80), ''),
        ocr_reference               = CASE WHEN v_sha_libre AND v_ref_libre THEN v_ref_raw END,
        receipt_reference_norm      = CASE WHEN v_sha_libre AND v_ref_libre THEN v_ref_norm END,
        ocr_provider                = NULLIF(left(btrim(COALESCE(v_f ->> 'provider', '')), 40), ''),
        receipt_verdict             = v_verdict,
        receipt_verdict_at          = CASE WHEN v_verdict IS NOT NULL THEN now() END,
        notes = left(COALESCE(NULLIF(btrim(notes), '') || ' · ', '')
                     || format('[Soporte adjunto después · %s]', to_char(now() AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD')), 500),
        updated_at = now()
    WHERE id = v_p.id;

    -- El libro respalda lo ya pagado con ESTE archivo (para que no pueda pagar otro cobro). Una sola fila,
    -- por la diferencia que el libro aún no respalda; nunca más que lo pagado.
    INSERT INTO public.payment_receipt_ledger
        (school_id, payment_id, familia, receipt_image_sha256, referencia, receipt_url,
         valor_comprobante, monto, motivo, actor, nota)
    VALUES (v_school, v_p.id, public._libro_familia(v_p), v_sha, v_ref, v_url,
            v_valor, v_falta, 'aprobacion', v_uid,
            left('Soporte adjuntado después del pago (paid → paid)'
                 || COALESCE(' · ' || v_nota, ''), 500))
    RETURNING id INTO v_ledger_id;

    INSERT INTO public.payment_audit_logs (payment_id, school_id, old_status, new_status, changed_by, notes)
    VALUES (v_p.id, v_school, v_p.status, v_p.status, v_uid,
            left('Soporte adjuntado después del pago: ' || v_url
                 || COALESCE(' · ' || v_nota, '')
                 || CASE WHEN v_cerrado THEN ' · (mes cerrado: no cambia plata)' ELSE '' END, 1000));

    RETURN jsonb_build_object(
        'ok',          true,
        'payment_id',  v_p.id,
        'receipt_url', v_url,
        'ledger',      1,
        'ledger_id',   v_ledger_id,
        'monto_respaldado', v_falta,
        'huella_en_cobro',  v_sha_libre,
        'mes_cerrado', v_cerrado
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.adjuntar_soporte_a_pago(uuid, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjuntar_soporte_a_pago(uuid, text, text, jsonb, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.adjuntar_soporte_a_pago(uuid, text, text, jsonb, text) IS
    'Adjunta el soporte a un pago ya pagado por transferencia sin comprobante. No cambia plata; anota el archivo en el libro de comprobantes (una fila) y en payment_audit_logs. Solo la administración de la escuela del pago.';
