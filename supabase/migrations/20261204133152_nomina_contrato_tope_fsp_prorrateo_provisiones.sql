-- =============================================================================
-- 20261204133152_nomina_contrato_tope_fsp_prorrateo_provisiones.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-04   Versión anterior: 20261204133134
-- Objetivo: run_payroll (cuerpo vivo = 20261003202424:235+, SECURITY DEFINER)
--   liquidaba a TODOS los payroll_employees activos como empleado de planta de
--   mes completo. Cinco correcciones (spec docs/specs/contabilidad-v2.md §4):
--
--   (a) contract_type (enum: indefinido, fijo, obra_labor, prestacion_servicios,
--       aprendizaje). 'prestacion_servicios' y 'aprendizaje' YA NO se liquidan
--       como empleado: sin auxilio de transporte, sin IBC, sin deducciones de
--       salud/pensión/FSP, sin aportes patronales (salud, pensión, ARL, caja,
--       SENA, ICBF) y sin provisiones (cesantías, intereses, prima, vacaciones).
--       Se muestran como HONORARIOS: base_salary = devengado del mes, net_pay =
--       devengado. Siguen sumando a total_gross / total_net (post_payroll_run los
--       paga como salida de caja: total_gross + total_employer).
--       DECISIÓN PARA EL CONTADOR (el spec §4 no define el tratamiento fino):
--         · contratista: el pago de su propia seguridad social y la retención en
--           la fuente por honorarios, y si se le exige planilla (PILA) como
--           independiente, quedan fuera de este cálculo;
--         · aprendiz SENA: la ley le da "apoyo de sostenimiento" (no salario) y
--           el empleador cotiza salud (y ARL) en ciertas etapas; aquí queda en 0
--           aportes hasta que el contador defina la regla.
--   (b) Tope de IBC: 25 SMMLV (spec N7). IBC mensual = LEAST(GREATEST(salario,
--       1 SMMLV), 25 SMMLV). Constante en la función (payroll_config no tiene
--       columna para el tope; cambiarla exige migración, igual que la ley).
--   (c) FSP escalonado (spec N3), por IBC mensual en SMMLV: >= base (4, de
--       payroll_config.fsp_threshold_smmlv) => payroll_config.fsp_pct (1 %);
--       >= 16 => 1,2 %; >= 17 => 1,4 %; >= 18 => 1,6 %; >= 19 => 1,8 %;
--       >= 20 => 2 %. Los tramos son ley y van fijos en la función; el spec los
--       prevé como payroll_config.fsp_brackets jsonb (columna que NO existe hoy
--       y que esta migración NO crea, para no tocar el esquema).
--   (d) Prorrateo por hire_date / end_date en base comercial de 30 días (mes de
--       28/29/31 días contado como 30). Se EXCLUYEN los contratos terminados
--       antes del período (end_date < 1.º del mes) y los que empiezan después
--       (hire_date > último día). Salario, auxilio e IBC se prorratean por
--       días/30; el tope y los tramos (FSP, exoneración) se evalúan sobre el IBC
--       MENSUAL EQUIVALENTE (sin prorrata), criterio conservador: confirmar con
--       el contador si la exoneración del art. 114-1 ET se mide así en meses
--       parciales. payroll_items.base_salary guarda el devengado del período
--       (ya prorrateado), no el salario mensual pactado.
--       hire_date / end_date NULL = mes completo (como hoy).
--   (e) Provisiones: SIN CAMBIO respecto a la función anterior (20261003202424):
--       se siguen calculando con los porcentajes de payroll_config
--       (cesantias_pct, prima_pct sobre salario + auxilio; vacaciones_pct sobre
--       salario; intereses = cesantías * intereses_cesantias_pct).
--       PENDIENTE DECISIÓN DEL CONTADOR: usar 1/12 y 15/360 exactos (≈ +83 pesos
--       de provisión por empleado/mes con 1 SMMLV); si se adopta, regenerar los
--       casos dorados C08 y el spec §8.4.
--
--   NO IMPLEMENTADO — PENDIENTE (decisión D-RETE, requiere al contador y la
--   tabla del art. 383 ET / procedimiento 1 en UVT): retención en la fuente por
--   salarios. run_payroll NO la calcula; net_pay no la descuenta.
--   TAMPOCO: salario integral (N6), carga de payroll_config 2027 (valores por
--   decreto de fin de año; sin config del año run_payroll sigue devolviendo
--   no_config_for_year).
--
-- Contrato: misma firma, mismo jsonb de salida ({ok, run_id, employees,
--   total_net, total_employer, total_provisions, cash_cost} o {ok:false,error}),
--   mismas columnas insertadas en payroll_items. PayrollPage.tsx solo usa
--   res.ok/error/employees/total_net/run_id y las columnas de payroll_items.
--   'employees' ahora cuenta solo a los liquidados (excluidos no cuentan).
--
-- Riesgo / radio: SOLO afecta runs en estado 'draft' (run_payroll recalcula
--   borradores; los 'approved'/'paid' devuelven run_locked y no se tocan) y
--   únicamente cuando alguien pulse "Calcular". Los números de un borrador
--   recalculado cambiarán si el empleado es contratista/aprendiz, tiene fechas
--   de contrato, IBC >= 16 SMMLV o se mide la provisión (diferencia de redondeo
--   de ~0,01 %). No hay DDL ni cambios de datos fuera de payroll_items/runs.
-- Cómo probar (gemelo; no hay base local garantizada, ver informe) — casos del
--   spec §8.4 + estos: (1) empleado indefinido de 1 SMMLV a mes completo =>
--   idéntico a hoy salvo provisiones; (2) prestacion_servicios => item con
--   ibc 0, deducciones 0, aportes 0, provisiones 0, net = base; (3) hire_date =
--   día 16 de un mes de 31 días => 15 días: base = salario*15/30; (4) end_date
--   < 1.º del mes => no aparece; (5) salario 30 SMMLV => IBC = 25 SMMLV y FSP al
--   2 %; (6) salario 17 SMMLV => FSP 1,4 %.
-- Rollback: migración NUEVA con CREATE OR REPLACE y el cuerpo de
--   20261003202424:235-322 (run_payroll). Los borradores ya recalculados se
--   corrigen volviendo a pulsar "Calcular".
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.run_payroll(p_owner_type text, p_owner_id uuid, p_year integer, p_month integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
    c            public.payroll_config;
    v_run_id     uuid;
    v_existing   public.payroll_runs;
    e            public.payroll_employees;
    v_pstart date; v_pend date; v_from date; v_to date;
    v_d1 integer; v_d2 integer; v_days integer; v_factor numeric;
    v_honorarios boolean;
    v_base numeric; v_aux numeric; v_ibc numeric; v_ibc_m numeric; v_ratio numeric;
    v_he numeric; v_pe numeric; v_fsp numeric; v_fsp_pct numeric; v_ded numeric;
    v_exon boolean;
    v_hr numeric; v_pr numeric; v_arl numeric; v_caja numeric; v_sena numeric; v_icbf numeric; v_er numeric;
    v_arl_rate numeric;
    v_baseprest numeric; v_ces numeric; v_int numeric; v_prima numeric; v_vac numeric; v_prov numeric;
    v_net numeric;
    t_gross numeric := 0; t_ded numeric := 0; t_net numeric := 0; t_er numeric := 0; t_prov numeric := 0; t_cnt integer := 0;
    -- Tope legal de IBC (spec N7).
    k_ibc_cap_smmlv CONSTANT numeric := 25;
BEGIN
    IF NOT public.can_manage_finances(p_owner_type, p_owner_id) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    IF p_month IS NULL OR p_year IS NULL OR p_month < 1 OR p_month > 12 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_month');
    END IF;

    SELECT * INTO c FROM public.payroll_config WHERE year = p_year;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'no_config_for_year', 'year', p_year);
    END IF;

    v_pstart := make_date(p_year, p_month, 1);
    v_pend   := (v_pstart + interval '1 month - 1 day')::date;

    -- Run existente del período.
    SELECT * INTO v_existing FROM public.payroll_runs
     WHERE owner_type = p_owner_type AND owner_id = p_owner_id
       AND period_year = p_year AND period_month = p_month AND status <> 'void'
     FOR UPDATE;

    IF FOUND THEN
        IF v_existing.status <> 'draft' THEN
            RETURN jsonb_build_object('ok', false, 'error', 'run_locked', 'status', v_existing.status);
        END IF;
        v_run_id := v_existing.id;
        DELETE FROM public.payroll_items WHERE run_id = v_run_id;  -- recalcular
    ELSE
        INSERT INTO public.payroll_runs (owner_type, owner_id, period_year, period_month, status, created_by)
        VALUES (p_owner_type, p_owner_id, p_year, p_month, 'draft', auth.uid())
        RETURNING id INTO v_run_id;
    END IF;

    FOR e IN
        SELECT * FROM public.payroll_employees
         WHERE owner_type = p_owner_type AND owner_id = p_owner_id AND active
           -- (d) contratos vigentes en el período: fuera los terminados antes
           -- del 1.º y los que arrancan después del último día.
           AND (hire_date IS NULL OR hire_date <= v_pend)
           AND (end_date  IS NULL OR end_date  >= v_pstart)
           AND (hire_date IS NULL OR end_date IS NULL OR hire_date <= end_date)
    LOOP
        -- (d) días liquidados, base comercial de 30 días.
        v_from := GREATEST(COALESCE(e.hire_date, v_pstart), v_pstart);
        v_to   := LEAST(COALESCE(e.end_date, v_pend), v_pend);
        v_d1   := LEAST(extract(day FROM v_from)::integer, 30);
        v_d2   := CASE WHEN v_to = v_pend THEN 30 ELSE LEAST(extract(day FROM v_to)::integer, 30) END;
        v_days := GREATEST(v_d2 - v_d1 + 1, 1);
        v_factor := v_days::numeric / 30;

        v_honorarios := e.contract_type::text IN ('prestacion_servicios', 'aprendizaje');

        IF v_honorarios THEN
            -- (a) honorarios / apoyo: sin auxilio, IBC, deducciones, aportes ni provisiones.
            v_base := round(e.base_salary * v_factor);
            v_aux := 0; v_ibc := 0; v_he := 0; v_pe := 0; v_fsp := 0; v_ded := 0;
            v_exon := false;
            v_hr := 0; v_pr := 0; v_arl := 0; v_caja := 0; v_sena := 0; v_icbf := 0; v_er := 0;
        ELSE
            v_base := round(e.base_salary * v_factor);
            v_aux  := CASE WHEN e.transport_aid_eligible
                            AND e.base_salary <= c.transport_aid_threshold_smmlv * c.smmlv
                           THEN round(c.transport_aid * v_factor) ELSE 0 END;

            -- (b) IBC mensual: mínimo 1 SMMLV, tope 25 SMMLV (el auxilio no es IBC).
            v_ibc_m := LEAST(GREATEST(e.base_salary, c.smmlv), k_ibc_cap_smmlv * c.smmlv);
            v_ibc   := round(v_ibc_m * v_factor);
            v_ratio := v_ibc_m / c.smmlv;

            -- Deducciones empleado
            v_he  := round(v_ibc * c.health_pct);
            v_pe  := round(v_ibc * c.pension_pct);
            -- (c) FSP escalonado por IBC mensual en SMMLV.
            v_fsp_pct := CASE
                WHEN v_ratio >= 20 THEN 0.02
                WHEN v_ratio >= 19 THEN 0.018
                WHEN v_ratio >= 18 THEN 0.016
                WHEN v_ratio >= 17 THEN 0.014
                WHEN v_ratio >= 16 THEN 0.012
                WHEN v_ratio >= c.fsp_threshold_smmlv THEN c.fsp_pct
                ELSE 0 END;
            v_fsp := round(v_ibc * v_fsp_pct);
            v_ded := v_he + v_pe + v_fsp;

            -- Exoneración Ley 1607 / art. 114-1 ET (IBC mensual < umbral SMMLV)
            v_exon := c.exoneration_enabled AND v_ibc_m < c.exoneration_threshold_smmlv * c.smmlv;

            -- Aportes patronales
            v_hr   := CASE WHEN v_exon THEN 0 ELSE round(v_ibc * c.emp_health_pct) END;
            v_pr   := round(v_ibc * c.emp_pension_pct);
            v_arl_rate := COALESCE((c.arl_rates ->> COALESCE(e.arl_class, 1)::text)::numeric, 0);
            v_arl  := round(v_ibc * v_arl_rate);
            v_caja := round(v_ibc * c.caja_pct);
            v_sena := CASE WHEN v_exon THEN 0 ELSE round(v_ibc * c.sena_pct) END;
            v_icbf := CASE WHEN v_exon THEN 0 ELSE round(v_ibc * c.icbf_pct) END;
            v_er   := v_hr + v_pr + v_arl + v_caja + v_sena + v_icbf;
        END IF;

        IF v_honorarios THEN
            v_ces := 0; v_int := 0; v_prima := 0; v_vac := 0; v_prov := 0;
        ELSE
            -- (e) Provisiones con los porcentajes de payroll_config (base prestacional = salario + auxilio del período).
            v_baseprest := v_base + v_aux;
            v_ces   := round(v_baseprest * c.cesantias_pct);
            v_int   := round(v_ces * c.intereses_cesantias_pct);   -- «C2»: 12 % anual sobre la cesantía causada = porción del mes
            v_prima := round(v_baseprest * c.prima_pct);
            v_vac   := round(v_base * c.vacaciones_pct);           -- vacaciones sobre salario
            v_prov  := v_ces + v_int + v_prima + v_vac;
        END IF;

        v_net := v_base + v_aux - v_ded;

        INSERT INTO public.payroll_items (
            run_id, employee_id, employee_name, base_salary, transport_aid, ibc,
            health_emp, pension_emp, fsp_emp, total_deductions,
            health_er, pension_er, arl_er, caja_er, sena_er, icbf_er, total_employer, exonerated,
            cesantias, intereses_cesantias, prima, vacaciones, total_provisions, net_pay
        ) VALUES (
            v_run_id, e.id, e.full_name, v_base, v_aux, v_ibc,
            v_he, v_pe, v_fsp, v_ded,
            v_hr, v_pr, v_arl, v_caja, v_sena, v_icbf, v_er, v_exon,
            v_ces, v_int, v_prima, v_vac, v_prov, v_net
        );

        t_gross := t_gross + v_base + v_aux;
        t_ded   := t_ded + v_ded;
        t_net   := t_net + v_net;
        t_er    := t_er + v_er;
        t_prov  := t_prov + v_prov;
        t_cnt   := t_cnt + 1;
    END LOOP;

    UPDATE public.payroll_runs
       SET employee_count = t_cnt, total_gross = t_gross, total_deductions = t_ded,
           total_net = t_net, total_employer = t_er, total_provisions = t_prov,
           status = 'draft', updated_at = now()
     WHERE id = v_run_id;

    RETURN jsonb_build_object('ok', true, 'run_id', v_run_id, 'employees', t_cnt,
        'total_net', t_net, 'total_employer', t_er, 'total_provisions', t_prov,
        'cash_cost', t_gross + t_er);   -- bruto + patronal (lo deducido también se paga, por PILA)
END;
$fn$;

-- Mismos GRANT que 20261003202424:420-423.
REVOKE ALL ON FUNCTION public.run_payroll(text, uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.run_payroll(text, uuid, integer, integer) TO authenticated, service_role;

COMMIT;
