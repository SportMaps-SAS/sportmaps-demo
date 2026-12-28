-- =============================================================================
-- 20261211095228_descontar_horas_manual.sql
--
-- «Descontar horas» a mano (pedido de Dreamers, 2026-12-11): el admin de la
-- escuela le resta horas al banco de una deportista sin que la familia haga
-- nada (una clase que el torniquete no marcó, una visita que no quedó).
--
-- Se registra como una visita manual: status 'corrected', billed_minutes = N,
-- con quién la hizo y el motivo en correction_reason. Así aparece en el
-- reporte de la deportista y se puede devolver con «No descontar»
-- (waive_hour_bank_visit) sin tocar nada más.
--
-- La RPC es solo para el BFF (service_role): sin GRANT a authenticated. El
-- alcance del actor se valida ADENTRO con _actor_rol_finanzas, atado a la
-- escuela de la inscripción.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.descontar_horas_manual(
    p_enrollment_id uuid,
    p_minutes       integer,
    p_actor         uuid,
    p_reason        text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_school     uuid;
    v_status     text;
    v_period     uuid;
    v_visit      uuid;
    v_now        timestamptz := now();
    v_avail      integer;
    v_overage    text;
BEGIN
    IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 120 THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: escribe el motivo (entre 3 y 120 caracteres)' USING ERRCODE = 'P0001';
    END IF;
    IF p_minutes IS NULL OR p_minutes < 15 OR p_minutes > 720 THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: las horas a descontar van de 15 minutos a 12 horas' USING ERRCODE = 'P0001';
    END IF;

    SELECT e.school_id, e.status INTO v_school, v_status
      FROM public.enrollments e WHERE e.id = p_enrollment_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NO_ENCONTRADA: la inscripción no existe' USING ERRCODE = 'P0001';
    END IF;

    IF public._actor_rol_finanzas(v_school, p_actor) IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: el usuario no administra esta escuela' USING ERRCODE = '42501';
    END IF;

    IF v_status <> 'active' THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: la inscripción no está activa' USING ERRCODE = 'P0001';
    END IF;

    -- Período de hoy (Bogotá). NULL = la inscripción no tiene plan de horas.
    v_period := public.get_or_open_hour_bank_period(p_enrollment_id);
    IF v_period IS NULL THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: esta inscripción no tiene plan de horas' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.hour_bank_visits (
        school_id, enrollment_id, period_id, status,
        started_at, ended_at, billed_minutes, auto_closed,
        corrected_by, corrected_at, correction_reason
    ) VALUES (
        v_school, p_enrollment_id, v_period, 'corrected',
        v_now - make_interval(mins => p_minutes), v_now, p_minutes, false,
        p_actor, v_now, 'Descuento manual: ' || btrim(p_reason)
    )
    RETURNING id INTO v_visit;

    PERFORM public.move_hour_bank(v_period, 0, p_minutes);

    -- Si el período ya tenía un cargo de horas de más «sugerido», se recalcula.
    SELECT oc.status INTO v_overage FROM public.hour_bank_overage_charges oc WHERE oc.period_id = v_period;
    IF v_overage = 'suggested' THEN
        PERFORM public.recompute_hour_bank_overage(v_period);
    END IF;

    SELECT p.included_minutes - p.reserved_minutes - p.consumed_minutes INTO v_avail
      FROM public.hour_bank_periods p WHERE p.id = v_period;

    RETURN jsonb_build_object('deducted', true, 'visit_id', v_visit, 'minutes', p_minutes,
                              'period_id', v_period, 'available_minutes', v_avail);
END;
$$;

REVOKE ALL ON FUNCTION public.descontar_horas_manual(uuid, integer, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.descontar_horas_manual(uuid, integer, uuid, text) TO service_role;

COMMENT ON FUNCTION public.descontar_horas_manual(uuid, integer, uuid, text) IS
    'Resta horas al banco de una inscripción registrando una visita manual (status corrected, correction_reason «Descuento manual: …»). Solo BFF (service_role); valida al actor con _actor_rol_finanzas. Reversible con waive_hour_bank_visit.';

COMMIT;
