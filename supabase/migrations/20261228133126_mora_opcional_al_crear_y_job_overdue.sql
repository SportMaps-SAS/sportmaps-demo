-- =============================================================================
-- 20261228133126_mora_opcional_al_crear_y_job_overdue.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-28
-- Objetivo: (1) que la escuela DECIDA si cobra la mora al crear una mensualidad
--   vencida desde «Cobros y pagos»; (2) que apply_late_fees no deje huérfanos los
--   cobros que ya están 'overdue' sin recargo.
--
-- CONTEXTO (Dreamers, 5 %, gracia 5 días). La escuela registra los cobros a mano
--   cuando ya están vencidos. Desde 20261119141319 la mora nace sumada, pero (a) no
--   había forma de no cobrarla en esa línea y (b) un cobro que quedó 'overdue' con
--   recargo 0 nunca volvía a ser candidato: apply_late_fees solo toma 'pending' y
--   'partial'. Dreamers tiene 3 cobros así ($245.000, $285.000, $489.000).
--
-- 1) LÍNEA NUEVA: ChargeLine.cobrar_mora (boolean, por defecto true).
--    · true/ausente → igual que hoy (la mora nace sumada si aplica).
--    · false → el cobro nace SIN recargo y se estampa late_fee_applied_at = now():
--      así apply_late_fees no lo cobra de noche a escondidas. Es la decisión de la
--      escuela, no un olvido.
--    · el planificador expone por línea 'late_potential' (lo que valdría la mora
--      aunque se desmarque) y 'mora_omitida', para que el modal muestre el renglón
--      «Recargo por mora» con su interruptor aunque esté apagado.
--
-- 2) JOB: apply_late_fees incluye status = 'overdue' en los candidatos. La segunda
--    condición del WHERE ya exige late_fee_enabled, late_fee_applied_at IS NULL, no
--    primer cobro (late_fee_skip_signup_month) y sin acuerdo al día; por eso un
--    overdue condonado, exento o ya recargado NO se toca.
--
-- Se parchea por texto con pg_get_functiondef y aserción de UNA coincidencia
-- (3 para las llamadas a _mora_al_crear); si la función viva difiere, ABORTA.
-- CREATE OR REPLACE conserva los GRANT de las tres funciones.
-- =============================================================================

BEGIN;

-- ── Parche 1: el planificador (preview y create comparten este cálculo) ───────
DO $patch1$
DECLARE
    v_oid  oid;
    v_def  text;
    v_new  text;
    v_call text := $c$public._mora_al_crear(p_school_id, v_is_mens, v_skip IS NULL, v_due, COALESCE(v_list, 0) - v_mil - v_sib, p_payment IS NOT NULL)$c$;
    v_n    int;
    v_pat  text := $re$('late_initial',\s*CASE[^\n]*\n)(\s*)'waived',\s*0,$re$;
BEGIN
    SELECT p.oid INTO v_oid
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = '_plan_charge_operation';
    IF v_oid IS NULL THEN
        RAISE EXCEPTION 'MORA_OPCIONAL: no existe _plan_charge_operation';
    END IF;
    v_def := pg_get_functiondef(v_oid);
    IF v_def LIKE '%late_potential%' THEN
        RAISE NOTICE 'parche 1 ya aplicado';
        RETURN;
    END IF;

    v_n := (length(v_def) - length(replace(v_def, v_call, ''))) / length(v_call);
    IF v_n <> 3 THEN
        RAISE EXCEPTION 'MORA_OPCIONAL: _plan_charge_operation viva difiere del repo (llamadas a _mora_al_crear: %, se esperaban 3)', v_n;
    END IF;

    -- a) las 3 llamadas respetan cobrar_mora = false
    v_new := replace(v_def, v_call,
        'CASE WHEN COALESCE((v_l->>''cobrar_mora'')::boolean, true) THEN ' || v_call || ' ELSE 0 END');

    -- b) claves nuevas junto a 'waived'
    IF regexp_count(v_new, $re2$'late_initial',[^\n]*\n\s*'waived',\s*0,$re2$) <> 1 THEN
        RAISE EXCEPTION 'MORA_OPCIONAL: ancla de late_initial/waived no encontrada una vez en _plan_charge_operation';
    END IF;
    v_new := regexp_replace(v_new,
        $re3$('late_initial',[^\n]*\n)(\s*)'waived',\s*0,$re3$,
        '\1\2''late_potential'', ' || v_call || E',\n'
        || '\2''mora_omitida'', (NOT COALESCE((v_l->>''cobrar_mora'')::boolean, true)) AND ' || v_call || E' > 0,\n'
        || '\2''waived'', 0,');

    EXECUTE v_new;
END
$patch1$;

-- ── Parche 2: el INSERT de create_charge_batch estampa late_fee_applied_at ────
DO $patch2$
DECLARE
    v_oid oid;
    v_def text;
    v_old text := $o$CASE WHEN COALESCE((x->>'late_initial')::numeric, 0) > 0 THEN now() END$o$;
    v_rep text := $r$CASE WHEN COALESCE((x->>'late_initial')::numeric, 0) > 0
                OR COALESCE((x->>'mora_omitida')::boolean, false) THEN now() END$r$;
    v_n   int;
BEGIN
    SELECT p.oid INTO v_oid
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'create_charge_batch';
    IF v_oid IS NULL THEN
        RAISE EXCEPTION 'MORA_OPCIONAL: no existe create_charge_batch';
    END IF;
    v_def := pg_get_functiondef(v_oid);
    IF v_def LIKE '%mora_omitida%' THEN
        RAISE NOTICE 'parche 2 ya aplicado';
        RETURN;
    END IF;
    v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'MORA_OPCIONAL: create_charge_batch viva difiere del repo (coincidencias: %, se esperaba 1)', v_n;
    END IF;
    EXECUTE replace(v_def, v_old, v_rep);
END
$patch2$;

-- ── Parche 3: apply_late_fees también revisa los 'overdue' sin recargo ────────
DO $patch3$
DECLARE
    v_oid oid;
    v_def text;
    v_old text := $o$WHERE p.status IN ('pending', 'partial')$o$;
    v_rep text := $r$WHERE p.status IN ('pending', 'partial', 'overdue')$r$;
    v_n   int;
BEGIN
    SELECT p.oid INTO v_oid
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'apply_late_fees';
    IF v_oid IS NULL THEN
        RAISE EXCEPTION 'MORA_OPCIONAL: no existe apply_late_fees';
    END IF;
    v_def := pg_get_functiondef(v_oid);
    IF v_def LIKE '%''pending'', ''partial'', ''overdue''%' THEN
        RAISE NOTICE 'parche 3 ya aplicado';
        RETURN;
    END IF;
    v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'MORA_OPCIONAL: apply_late_fees viva difiere del repo (coincidencias: %, se esperaba 1)', v_n;
    END IF;
    EXECUTE replace(v_def, v_old, v_rep);
END
$patch3$;

-- ── Parche 4: la mensualidad puede registrarse con vencimiento ya pasado ──────
-- _plan_charge_operation rechazaba CUALQUIER due_date < hoy ('vencimiento vacío o
-- anterior a hoy'), igual que el modal. Por eso la mora que "nace al crear"
-- (20261119141319) nunca llegaba a dispararse: exige vencimiento + gracia < hoy.
-- Se permite SOLO en mensualidad y hasta 366 días atrás; los cobros únicos siguen
-- exigiendo fecha de hoy en adelante.
DO $patch4$
DECLARE
    v_oid oid;
    v_def text;
    v_old text := $o$IF v_due IS NULL OR v_due < v_today THEN$o$;
    v_rep text := $r$IF v_due IS NULL OR (v_due < v_today AND (v_cat <> 'mensualidad' OR v_due < v_today - 366)) THEN$r$;
    v_n   int;
BEGIN
    SELECT p.oid INTO v_oid
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = '_plan_charge_operation';
    v_def := pg_get_functiondef(v_oid);
    IF v_def LIKE '%v_today - 366%' THEN
        RAISE NOTICE 'parche 4 ya aplicado';
        RETURN;
    END IF;
    v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'MORA_OPCIONAL: ancla del vencimiento no encontrada una vez en _plan_charge_operation (%)', v_n;
    END IF;
    EXECUTE replace(v_def, v_old, v_rep);
END
$patch4$;

COMMIT;
