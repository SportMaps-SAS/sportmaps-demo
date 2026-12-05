-- =============================================================================
-- 20261204213021_saldo_a_favor_aplicar_manual.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-05   Versión anterior: 20261204201118
-- Objetivo: aplicar el saldo a favor a MANO a cobros de cualquier categoría
--   (copas, torneos, vacacionales, cobros únicos, clase extra…), por decisión
--   explícita de la administración, SOLO en las escuelas con el interruptor
--   encendido (pedido de Dreamers Gymnastics, 2026-12-04).
--
-- Qué NO cambia: el consumo AUTOMÁTICO (_saldo_a_favor_consumir, migración
--   20261204092944) sigue siendo solo de mensualidades para todas las escuelas.
--   Esta migración no toca esa función ni el libro existente.
--
-- Qué hace:
--   1. school_settings.saldo_a_favor_manual_otras_categorias boolean NOT NULL
--      DEFAULT false (interruptor por escuela).
--   2. DATO DE CONFIGURACIÓN: se enciende SOLO para Dreamers Gymnastics
--      (school_id 57ba9352-2c11-4b5b-aa5b-e5ec6f526cbe), con school_id explícito.
--      Las demás escuelas quedan en false.
--   3. _saldo_a_favor_manual_evaluar(payments) — interna, solo service_role:
--      única fuente de las reglas (la comparten la lectura y la aplicación).
--   4. saldo_a_favor_disponible(p_payment_id) — lectura para la pantalla:
--      {habilitado, saldo_disponible, tope_aplicable, motivo, es_mensualidad, dueno}.
--      Alcance: finance_read_school_ids() de la escuela DEL cobro.
--   5. aplicar_saldo_a_favor(p_payment_id, p_monto DEFAULT NULL) — aplica.
--      Alcance ADENTRO, atado a la escuela del cobro: user_admin_school_ids() o
--      super admin (mismo modelo que corregir_metodo_pago).
--
-- Reglas de aplicar_saldo_a_favor (mismas contables que el consumo automático):
--   · interruptor encendido en ESA escuela; cobro pending u overdue;
--   · NO mensualidad (esas se descuentan solas; error claro);
--   · sin abonos (amount_paid = 0), sin pronto pago aplicado, sin enlace de
--     pasarela vigente, sin cuota en revisión;
--   · dueño c:/u:/p: (_saldo_a_favor_dueno), mismos FOR UPDATE que el consumo
--     (orígenes del saldo y luego el cobro, en ese orden: sin deadlock);
--   · tope = min(saldo disponible del dueño, amount − late_fee_amount):
--     NUNCA cubre la mora. p_monto NULL = el tope; p_monto > tope = error;
--   · escribe lo mismo que el consumo: amount −= x, discount_amount += x,
--     list_amount, fila 'descuento' origin 'saldo_a_favor' en payment_adjustments
--     (así _saldo_a_favor_disponible y los reversos lo cuentan solos) y, si
--     cubre todo, el cobro queda 'paid' en $0 con canal 'saldo_a_favor';
--   · auditoría en payment_audit_logs (quién, cuánto, por qué).
--   · Cobros 'partial' (con abonos): NO se soportan aquí (el consumo automático
--     tampoco los toca): error claro. Se pide aparte si hace falta.
--
-- Riesgo / radio: bajo. Columna con default false (sin efecto en nadie salvo
--   Dreamers), funciones nuevas, ningún objeto existente modificado. Un cobro
--   en un mes ya cerrado no se bloquea (igual que el consumo automático).
-- Cómo probar: supabase/migrations/_smoke/saldo_a_favor_aplicar_manual_smoke.sql
--   (BEGIN … ROLLBACK, solo base de ensayo).
-- Rollback: DROP FUNCTION public.aplicar_saldo_a_favor(uuid, numeric);
--   DROP FUNCTION public.saldo_a_favor_disponible(uuid);
--   DROP FUNCTION public._saldo_a_favor_manual_evaluar(public.payments);
--   ALTER TABLE public.school_settings DROP COLUMN saldo_a_favor_manual_otras_categorias;
--   (lo ya aplicado conserva su ajuste en el libro y se revierte por el flujo normal).
-- =============================================================================

BEGIN;

-- ── 1. Interruptor por escuela ──────────────────────────────────────────────
ALTER TABLE public.school_settings
    ADD COLUMN IF NOT EXISTS saldo_a_favor_manual_otras_categorias boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.school_settings.saldo_a_favor_manual_otras_categorias IS
  'Si es true, la administración puede aplicar a mano el saldo a favor a cobros que no son mensualidad (aplicar_saldo_a_favor). El automático sigue siendo solo de mensualidades.';

-- ── 2. DATO DE CONFIGURACIÓN: solo Dreamers Gymnastics ──────────────────────
-- No es lógica: es la decisión del club (2026-12-04). Con school_id explícito;
-- si la fila de settings no existe se crea (resto de columnas con su default).
INSERT INTO public.school_settings (school_id, saldo_a_favor_manual_otras_categorias)
SELECT s.id, true
  FROM public.schools s
 WHERE s.id = '57ba9352-2c11-4b5b-aa5b-e5ec6f526cbe'
ON CONFLICT (school_id) DO UPDATE
   SET saldo_a_favor_manual_otras_categorias = true;

-- ── 3. Reglas en un solo lugar (interna) ────────────────────────────────────
-- Devuelve {habilitado, es_mensualidad, dueno, saldo_disponible, tope_aplicable, motivo}.
-- motivo NULL = se puede aplicar. No bloquea filas: quien aplica ya las tiene bloqueadas.
CREATE OR REPLACE FUNCTION public._saldo_a_favor_manual_evaluar(p public.payments)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_hab    boolean;
    v_mens   boolean;
    v_dueno  text;
    v_saldo  numeric := 0;
    v_tope   numeric := 0;
    v_motivo text;
BEGIN
    SELECT COALESCE(ss.saldo_a_favor_manual_otras_categorias, false) INTO v_hab
      FROM public.school_settings ss WHERE ss.school_id = p.school_id;
    v_hab := COALESCE(v_hab, false);

    v_mens  := (p.payment_category = 'mensualidad'
                OR (p.payment_category IS NULL AND p.concept ILIKE 'Mensualidad%'));
    v_dueno := public._saldo_a_favor_dueno(p.child_id, p.unregistered_athlete_id, p.user_id, p.parent_id);

    IF v_dueno IS NOT NULL THEN
        v_saldo := GREATEST(public._saldo_a_favor_disponible(p.school_id, v_dueno), 0);
    END IF;
    -- Lo que queda del valor de lista: NUNCA la mora.
    v_tope := LEAST(v_saldo, COALESCE(p.amount, 0) - COALESCE(p.late_fee_amount, 0));

    v_motivo := CASE
        WHEN NOT v_hab                                         THEN 'no_habilitado'
        WHEN v_mens                                            THEN 'es_mensualidad'
        WHEN p.status = 'partial'                              THEN 'cobro_parcial'
        WHEN p.status NOT IN ('pending', 'overdue')            THEN 'estado_no_aplicable'
        WHEN v_dueno IS NULL                                   THEN 'sin_dueno'
        WHEN COALESCE(p.amount_paid, 0) <> 0                   THEN 'con_abonos'
        WHEN COALESCE(p.early_payment_discount_applied, 0) <> 0 THEN 'pronto_pago'
        WHEN EXISTS (SELECT 1 FROM public.payment_links l
                      WHERE l.payment_id = p.id AND l.status = 'pending' AND l.expires_at > now())
                                                               THEN 'pasarela_en_curso'
        WHEN EXISTS (SELECT 1 FROM public.payment_installments i
                      WHERE i.payment_id = p.id AND i.status = 'pending_review')
                                                               THEN 'cuota_en_revision'
        WHEN v_saldo <= 0                                      THEN 'sin_saldo'
        WHEN v_tope <= 0                                       THEN 'nada_por_cubrir'
    END;

    RETURN jsonb_build_object(
        'habilitado',       v_hab,
        'es_mensualidad',   v_mens,
        'dueno',            v_dueno,
        'saldo_disponible', v_saldo,
        'tope_aplicable',   CASE WHEN v_motivo IS NULL THEN v_tope ELSE 0 END,
        'motivo',           v_motivo
    );
END;
$function$;

REVOKE ALL ON FUNCTION public._saldo_a_favor_manual_evaluar(public.payments) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._saldo_a_favor_manual_evaluar(public.payments) TO service_role;

-- ── 4. Lectura para la pantalla ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.saldo_a_favor_disponible(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_p public.payments%ROWTYPE;
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'no_autenticado: inicia sesión' USING ERRCODE = '42501';
    END IF;
    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'pago_obligatorio' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id;
    -- Mismo error para «no existe» y «no es de tu escuela»: no enumera ids.
    IF NOT FOUND OR v_p.school_id IS NULL
       OR NOT (v_p.school_id = ANY ((SELECT public.finance_read_school_ids())::uuid[])) THEN
        RAISE EXCEPTION 'sin_acceso: no tienes acceso a este cobro' USING ERRCODE = '42501';
    END IF;

    RETURN public._saldo_a_favor_manual_evaluar(v_p);
END;
$function$;

REVOKE ALL ON FUNCTION public.saldo_a_favor_disponible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.saldo_a_favor_disponible(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.saldo_a_favor_disponible(uuid) IS
  'Lectura: {habilitado, es_mensualidad, dueno, saldo_disponible, tope_aplicable, motivo} para aplicar a mano el saldo a favor a este cobro. motivo NULL = se puede. Alcance: finanzas (lectura) de la escuela del cobro.';

-- ── 5. Aplicar ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.aplicar_saldo_a_favor(
    p_payment_id uuid,
    p_monto      numeric DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_uid    uuid := (SELECT auth.uid());
    v_p      public.payments%ROWTYPE;
    v_ev     jsonb;
    v_dueno  text;
    v_motivo text;
    v_tope   numeric;
    v_x      numeric;
    v_list   numeric;
    v_disc   numeric;
    v_late   numeric;
    v_new    numeric;
    v_seq    integer;
    v_estado text;
    v_resto  numeric;
    v_today  date := (now() AT TIME ZONE 'America/Bogota')::date;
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

    -- 1) Lectura sin bloqueo solo para conocer escuela y dueño.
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

    v_dueno := public._saldo_a_favor_dueno(v_p.child_id, v_p.unregistered_athlete_id, v_p.user_id, v_p.parent_id);

    -- 2) Mismos candados y MISMO ORDEN que _saldo_a_favor_consumir: primero los
    --    pagos de ORIGEN del saldo del dueño, luego el cobro. Dos aplicaciones
    --    (o una aplicación y un consumo automático) del mismo dueño no gastan el
    --    mismo peso.
    IF v_dueno IS NOT NULL THEN
        PERFORM 1
           FROM public.payments o
          WHERE o.id IN (SELECT a.payment_id FROM public.payment_adjustments a
                          WHERE a.school_id = v_p.school_id AND a.kind = 'saldo_a_favor')
            AND public._saldo_a_favor_dueno(o.child_id, o.unregistered_athlete_id, o.user_id, o.parent_id) = v_dueno
          ORDER BY o.id
            FOR UPDATE;
    END IF;

    -- 3) El cobro, bloqueado y releído (pudo cambiar mientras se esperaba).
    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pago_no_encontrado' USING ERRCODE = 'P0002';
    END IF;

    v_ev     := public._saldo_a_favor_manual_evaluar(v_p);
    v_motivo := v_ev->>'motivo';
    v_tope   := COALESCE((v_ev->>'tope_aplicable')::numeric, 0);

    IF v_motivo IS NOT NULL THEN
        RAISE EXCEPTION '%', CASE v_motivo
            WHEN 'no_habilitado'       THEN 'no_habilitado: esta escuela no tiene activa la aplicación manual del saldo a favor a otras categorías'
            WHEN 'es_mensualidad'      THEN 'es_mensualidad: las mensualidades descuentan el saldo a favor solas; no se aplica a mano'
            WHEN 'cobro_parcial'       THEN 'cobro_parcial: el cobro ya tiene abonos; el saldo a favor no se aplica a cobros con abonos'
            WHEN 'estado_no_aplicable' THEN 'estado_no_aplicable: solo se aplica a cobros pendientes o vencidos'
            WHEN 'sin_dueno'           THEN 'sin_dueno: el cobro no tiene deportista o responsable al que atribuir el saldo'
            WHEN 'con_abonos'          THEN 'con_abonos: el cobro ya tiene pagos registrados'
            WHEN 'pronto_pago'         THEN 'pronto_pago: el cobro tiene descuento por pronto pago; el saldo a favor no se combina con él'
            WHEN 'pasarela_en_curso'   THEN 'pasarela_en_curso: hay un enlace de pago vigente para este cobro; espera a que venza o se pague'
            WHEN 'cuota_en_revision'   THEN 'cuota_en_revision: hay un comprobante en revisión para este cobro'
            WHEN 'sin_saldo'           THEN 'sin_saldo: el dueño de este cobro no tiene saldo a favor disponible'
            WHEN 'nada_por_cubrir'     THEN 'nada_por_cubrir: lo único pendiente es la mora y el saldo a favor nunca la cubre'
            ELSE v_motivo END
            USING ERRCODE = 'P0001';
    END IF;

    v_x := COALESCE(p_monto, v_tope);
    IF v_x > v_tope THEN
        RAISE EXCEPTION 'monto_excede_tope: el máximo que se puede aplicar a este cobro es % (saldo disponible % y la mora no se cubre)',
            v_tope, v_ev->>'saldo_disponible'
            USING ERRCODE = 'P0001';
    END IF;

    v_late := COALESCE(v_p.late_fee_amount, 0);
    v_disc := COALESCE(v_p.discount_amount, 0);
    v_list := COALESCE(v_p.list_amount, v_p.amount + v_disc - v_late);
    v_new  := v_p.amount - v_x;
    IF v_new < 0 THEN
        RAISE EXCEPTION 'monto_excede_tope: el monto supera lo pendiente del cobro' USING ERRCODE = 'P0001';
    END IF;

    IF v_new = 0 THEN
        -- Cubierto entero: pagado en $0 con el descuento (payments_amount_positive
        -- lo admite con discount_amount > 0), igual que el consumo automático.
        UPDATE public.payments
           SET amount          = 0,
               list_amount     = v_list,
               discount_amount = v_disc + v_x,
               status          = 'paid',
               amount_paid     = 0,
               payment_method  = 'other',
               payment_channel = 'saldo_a_favor',
               payment_date    = v_today,
               approved_by     = v_uid,
               approved_at     = now(),
               updated_at      = now()
         WHERE id = v_p.id;
        v_estado := 'paid';
    ELSE
        UPDATE public.payments
           SET amount          = v_new,
               list_amount     = v_list,
               discount_amount = v_disc + v_x,
               updated_at      = now()
         WHERE id = v_p.id;
        v_estado := v_p.status;
    END IF;

    SELECT COALESCE(max(a.sequence), 0) + 1 INTO v_seq
      FROM public.payment_adjustments a WHERE a.payment_id = v_p.id;

    INSERT INTO public.payment_adjustments (
        school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
        basis, pct, amount, scope, context, reason_code, reason_text,
        amount_before, amount_after, amount_paid_at, created_by)
    VALUES (
        v_p.school_id, v_p.id, NULL, 'descuento', 'saldo_a_favor', 'monto', v_seq,
        'valor', NULL, v_x, 'linea', 'sobre_pendiente', 'saldo_a_favor',
        'Saldo a favor aplicado por la administración',
        v_p.amount, v_new, 0, v_uid);

    INSERT INTO public.payment_audit_logs (payment_id, school_id, old_status, new_status, changed_by, notes)
    VALUES (
        v_p.id, v_p.school_id, v_p.status, v_estado, v_uid,
        left(format('Saldo a favor aplicado manualmente: %s (pendiente %s → %s)', v_x, v_p.amount, v_new), 1000)
    );

    v_resto := public._saldo_a_favor_disponible(v_p.school_id, v_dueno);

    RETURN jsonb_build_object(
        'payment_id',       v_p.id,
        'monto_aplicado',   v_x,
        'saldo_restante',   GREATEST(v_resto, 0),
        'estado_nuevo',     v_estado,
        'monto_pendiente',  v_new
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.aplicar_saldo_a_favor(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aplicar_saldo_a_favor(uuid, numeric) TO authenticated, service_role;

COMMENT ON FUNCTION public.aplicar_saldo_a_favor(uuid, numeric) IS
  'Aplica a mano el saldo a favor del dueño a un cobro pending/overdue que NO es mensualidad, solo en escuelas con school_settings.saldo_a_favor_manual_otras_categorias. Tope = min(saldo, amount − mora); p_monto NULL = el tope. Mismo asiento contable que el consumo automático (descuento origin saldo_a_favor). Solo administración de la escuela del cobro. Audita en payment_audit_logs.';

COMMIT;
