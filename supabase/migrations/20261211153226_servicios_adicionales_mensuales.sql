-- Servicios adicionales mensuales por deportista (p. ej. «Coreografía» en Dreamers).
--
-- Problema: una deportista solo puede tener UNA inscripción activa (inscribirla en un
-- segundo plan REEMPLAZA el primero y anula su cobro). La escuela necesita cobrarle,
-- además de su plan, una clase extra mensual, sin tocar el plan ni el banco de horas.
--
-- Diseño: tabla propia `enrollment_addons` + cobro mensual propio. NO se toca
-- open_month / generate_monthly_charges (los usan todas las escuelas).
--
-- El cobro nace con payment_category = 'clase_extra' a propósito: es la categoría que
--   · open_month ya EXCLUYE al decidir si la mensualidad del mes existe (no la bloquea),
--   · apply_late_fees ignora (solo cobra mora sobre 'mensualidad'),
--   · fn_extend_enrollment_on_payment_paid / fn_sync_access_group_on_payment ignoran
--     (pagarla no alarga la inscripción ni mueve el acceso del torniquete),
--   · el descuento por hermanos / pronto pago no toca (solo 'mensualidad').
-- period_uniqueness_exempt = true: el índice único «un cobro activo por periodo» es de la
-- mensualidad. La idempotencia de ESTE cobro la da enrollment_addon_charges (PK addon+mes).

-- ── Tablas ───────────────────────────────────────────────────────────────────
CREATE TABLE public.enrollment_addons (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id            uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  enrollment_id        uuid NOT NULL REFERENCES public.enrollments(id) ON DELETE CASCADE,
  name                 text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  monthly_amount       numeric(12,2) NOT NULL CHECK (monthly_amount > 0),
  start_month          date NOT NULL CHECK (start_month = date_trunc('month', start_month)::date),
  end_month            date CHECK (end_month IS NULL OR end_month = date_trunc('month', end_month)::date),
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  merchandise_item_id  uuid REFERENCES public.school_merchandise_items(id) ON DELETE SET NULL,
  created_by           uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (end_month IS NULL OR end_month >= start_month)
);

-- Un solo servicio vivo con el mismo nombre por inscripción.
CREATE UNIQUE INDEX uq_enrollment_addons_vivo
  ON public.enrollment_addons (enrollment_id, lower(btrim(name)))
  WHERE status IN ('active', 'paused');
CREATE INDEX idx_enrollment_addons_school_activos
  ON public.enrollment_addons (school_id) WHERE status = 'active';

CREATE TABLE public.enrollment_addon_charges (
  addon_id      uuid NOT NULL REFERENCES public.enrollment_addons(id) ON DELETE CASCADE,
  period_year   smallint NOT NULL,
  period_month  smallint NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  payment_id    uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (addon_id, period_year, period_month)
);

CREATE TRIGGER trg_enrollment_addons_updated_at
  BEFORE UPDATE ON public.enrollment_addons
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ── RLS: lectura solo para quien administra la escuela; escritura solo por el BFF ──
ALTER TABLE public.enrollment_addons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enrollment_addon_charges ENABLE ROW LEVEL SECURITY;

CREATE POLICY enrollment_addons_admin_select ON public.enrollment_addons
  FOR SELECT TO authenticated
  USING (school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[]));

CREATE POLICY enrollment_addon_charges_admin_select ON public.enrollment_addon_charges
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.enrollment_addons a
    WHERE a.id = enrollment_addon_charges.addon_id
      AND a.school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
  ));

REVOKE ALL ON public.enrollment_addons, public.enrollment_addon_charges FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.enrollment_addons, public.enrollment_addon_charges FROM authenticated;
GRANT SELECT ON public.enrollment_addons, public.enrollment_addon_charges TO authenticated;
GRANT ALL ON public.enrollment_addons, public.enrollment_addon_charges TO service_role;

-- ── Emisión del cobro del mes ────────────────────────────────────────────────
-- Solo service_role (la llama el BFF, que ya validó que el caller es el owner de la
-- escuela). Idempotente: una fila por (servicio, mes) en enrollment_addon_charges.
CREATE OR REPLACE FUNCTION public.emit_addon_charges(
  p_school_id uuid, p_year integer, p_month integer, p_addon_id uuid DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_month_start date;
  v_month_end   date;
  v_cutoff      int;
  v_grace       int;
  v_due         date;
  v_today       date := (now() AT TIME ZONE 'America/Bogota')::date;
  r             record;
  v_pay         uuid;
  v_n           int := 0;
BEGIN
  IF p_school_id IS NULL OR p_year NOT BETWEEN 2020 AND 2100 OR p_month NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'parámetros inválidos' USING ERRCODE = '22023';
  END IF;

  v_month_start := make_date(p_year, p_month, 1);
  v_month_end   := (v_month_start + interval '1 month')::date;

  -- Misma llave que open_month: no se emiten dos veces en paralelo.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('addons:' || p_school_id::text || ':' || p_year::text || ':' || p_month::text, 0)
  );

  SELECT COALESCE(payment_cutoff_day, 10), COALESCE(payment_grace_days, 5)
    INTO v_cutoff, v_grace
    FROM public.school_settings WHERE school_id = p_school_id;
  v_cutoff := COALESCE(v_cutoff, 10);
  v_grace  := COALESCE(v_grace, 5);

  -- Misma regla de vencimiento que open_month: un cobro nuevo nunca nace vencido.
  v_due := make_date(p_year, p_month, LEAST(v_cutoff, extract(day from (v_month_end - 1))::int));
  IF v_due < v_today THEN
    v_due := v_today + v_grace;
  END IF;

  FOR r IN
    SELECT a.id AS addon_id, a.name, a.monthly_amount,
           e.school_id, e.child_id, e.user_id, e.unregistered_athlete_id, e.team_id,
           c.parent_id,
           COALESCE(t.branch_id, c.branch_id, ua.branch_id) AS branch_id,
           COALESCE(c.full_name, pr.full_name, ua.full_name, 'Atleta') AS athlete_name
      FROM public.enrollment_addons a
      JOIN public.enrollments e              ON e.id = a.enrollment_id
      LEFT JOIN public.children c            ON c.id = e.child_id
      LEFT JOIN public.profiles pr           ON pr.id = e.user_id
      LEFT JOIN public.unregistered_athletes ua ON ua.id = e.unregistered_athlete_id
      LEFT JOIN public.teams t               ON t.id = e.team_id
     WHERE a.school_id = p_school_id
       AND e.school_id = p_school_id
       AND a.status = 'active'
       AND e.status = 'active'
       AND (p_addon_id IS NULL OR a.id = p_addon_id)
       AND a.start_month <= v_month_start
       AND (a.end_month IS NULL OR a.end_month >= v_month_start)
       AND NOT EXISTS (
         SELECT 1 FROM public.enrollment_addon_charges ch
          WHERE ch.addon_id = a.id AND ch.period_year = p_year AND ch.period_month = p_month)
       -- Plan pausado ese mes = no se cobra el servicio (misma regla que la mensualidad).
       AND NOT EXISTS (
         SELECT 1 FROM public.enrollment_pause_requests pz
          WHERE pz.enrollment_id = e.id
            AND pz.status = 'approved'
            AND v_month_start BETWEEN pz.month_from AND pz.month_to
            AND (pz.resumed_at IS NULL
                 OR date_trunc('month', (pz.resumed_at AT TIME ZONE 'America/Bogota')::date)::date >= v_month_start))
  LOOP
    INSERT INTO public.payments (
      school_id, branch_id, parent_id, child_id, user_id, unregistered_athlete_id, team_id,
      concept, amount, due_date, status, payment_type,
      period_year, period_month, payment_category, period_uniqueness_exempt, notes
    ) VALUES (
      r.school_id, r.branch_id, r.parent_id, r.child_id, r.user_id, r.unregistered_athlete_id, r.team_id,
      r.name || ' ' || to_char(v_due, 'MM/YYYY') || ' - ' || r.athlete_name,
      r.monthly_amount, v_due, 'pending', 'subscription',
      p_year::smallint, p_month::smallint, 'clase_extra', true,
      'Servicio adicional mensual'
    ) RETURNING id INTO v_pay;

    INSERT INTO public.enrollment_addon_charges (addon_id, period_year, period_month, payment_id)
    VALUES (r.addon_id, p_year::smallint, p_month::smallint, v_pay);

    v_n := v_n + 1;
  END LOOP;

  RETURN v_n;
END;
$function$;

-- Solo el service_role (el BFF). Ni anon ni authenticated.
REVOKE ALL ON FUNCTION public.emit_addon_charges(uuid, integer, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.emit_addon_charges(uuid, integer, integer, uuid) TO service_role;
