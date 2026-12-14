-- =============================================================================
-- 20261214105320_saldos_a_favor_sin_traspasos.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-14   Versión anterior: 20261212104359
-- Objetivo: _saldos_a_favor (lo que leen Gestión de Pagos, «Mi saldo» y el estado de cuenta)
--   dejaba INFLADA a la hermana que RECIBE un traspaso: aplicar_saldo_a_favor_de_hermana le
--   pone un crédito («Saldo recibido de una hermana») y, en la misma transacción, su consumo
--   al cobro destino. Neto 0 para ella, pero generado y consumido subían X cada uno y la
--   pantalla decía «pagó de más X» sobre plata que nunca pagó.
--   Fix de raíz: ese crédito y su consumo NO son plata que la familia pagó ni que gastó por su
--   cuenta; son un paso intermedio del traspaso y no se cuentan. El DÉBITO de la hermana que
--   cede el saldo sí sigue contando como consumido (el disponible no cambia y cuadra).
--   El consumo del traspaso se reconoce por nacer en la MISMA transacción (mismo created_at,
--   now() fijo por transacción) y sobre el MISMO cobro que el crédito recibido.
-- Solo cambia la lectura: no toca payments ni payment_adjustments. _saldo_a_favor_disponible
--   no cambia (ya era correcto: crédito − consumo = 0 para la destinataria).
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public._saldos_a_favor(p_school_id uuid, p_dueno text DEFAULT NULL)
 RETURNS TABLE (
    dueno text, nombre text, generado numeric, consumido numeric, disponible numeric,
    ultimo_movimiento timestamptz, pago_origen_id uuid)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
    WITH mov AS (
        SELECT public._saldo_a_favor_dueno(p.child_id, p.unregistered_athlete_id, p.user_id, p.parent_id) AS dueno,
               p.child_id, p.unregistered_athlete_id, COALESCE(p.user_id, p.parent_id) AS adulto,
               a.kind, a.amount, a.created_at, a.payment_id
          FROM public.payment_adjustments a
          JOIN public.payments p ON p.id = a.payment_id
         WHERE a.school_id = p_school_id
           AND a.origin = 'saldo_a_favor'
           AND a.kind IN ('saldo_a_favor', 'descuento')
           AND NOT EXISTS (SELECT 1 FROM public.payment_adjustments r WHERE r.reverts_id = a.id)
           -- Traspaso entre hermanas: el crédito recibido no es plata pagada de más…
           AND NOT (a.kind = 'saldo_a_favor' AND a.reason_text = 'Saldo recibido de una hermana')
           -- …ni su consumo inmediato al cobro destino (misma transacción, mismo cobro).
           AND NOT (a.kind = 'descuento' AND EXISTS (
                    SELECT 1 FROM public.payment_adjustments t
                     WHERE t.payment_id = a.payment_id
                       AND t.kind = 'saldo_a_favor'
                       AND t.reason_text = 'Saldo recibido de una hermana'
                       AND t.created_at = a.created_at))
    ), agg AS (
        SELECT m.dueno,
               min(m.child_id::text)::uuid AS child_id,
               min(m.unregistered_athlete_id::text)::uuid AS unreg_id,
               min(m.adulto::text)::uuid AS adulto,
               COALESCE(sum(m.amount) FILTER (WHERE m.kind = 'saldo_a_favor'), 0) AS generado,
               COALESCE(sum(m.amount) FILTER (WHERE m.kind = 'descuento'), 0) AS consumido,
               max(m.created_at) AS ultimo,
               (array_agg(m.payment_id ORDER BY m.created_at DESC) FILTER (WHERE m.kind = 'saldo_a_favor'))[1] AS origen
          FROM mov m
         WHERE m.dueno IS NOT NULL AND (p_dueno IS NULL OR m.dueno = p_dueno)
         GROUP BY m.dueno
    )
    SELECT g.dueno,
           COALESCE(c.full_name, u.full_name, pr.full_name, 'Sin nombre'),
           g.generado, g.consumido, g.generado - g.consumido, g.ultimo, g.origen
      FROM agg g
      LEFT JOIN public.children c ON c.id = g.child_id
      LEFT JOIN public.unregistered_athletes u ON u.id = g.unreg_id
      LEFT JOIN public.profiles pr ON pr.id = g.adulto
     ORDER BY (g.generado - g.consumido) DESC, g.ultimo DESC;
$function$;

REVOKE ALL ON FUNCTION public._saldos_a_favor(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._saldos_a_favor(uuid, text) TO service_role;

COMMIT;
