-- =============================================================================
-- 20261215105358_saldo_a_favor_al_reabrir_cobro.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-15
-- Objetivo: el saldo a favor se descuenta SOLO de la mensualidad (regla del club, 4-dic), y el
--   consumo automático solo toma cobros en pending/overdue. Si la mensualidad estaba en
--   `awaiting_approval` cuando se generó el saldo, el consumo la saltaba; y cuando el comprobante se
--   rechazaba y el cobro volvía a pending/overdue NADA volvía a disparar el consumo. El saldo quedaba
--   quieto y, como «Aplicar saldo a favor» excluye mensualidades a propósito, no había salida
--   manual (Monster, Samantha Acuña Rojas, 2026-12-15: $200.000 de saldo y mensualidad de $200.000
--   vencida; se consumió a mano ese día).
-- Fix: un trigger que, cuando un cobro vuelve de `awaiting_approval` a `pending`/`overdue`, corre el
--   MISMO consumo que ya corre al crear un cobro (fn_payments_saldo_a_favor_al_crear). La regla de
--   qué se descuenta (solo mensualidades, amount_paid = 0, sin pronto pago, sin enlace vivo) sigue
--   viviendo en _saldo_a_favor_consumir: no cambia. No toca funciones ni datos; solo agrega el trigger.
-- No cambia la regla del club: el saldo sigue sin tocar torneos, copas ni otras categorías.
-- =============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_zzzz_payments_saldo_a_favor_al_reabrir ON public.payments;
CREATE TRIGGER trg_zzzz_payments_saldo_a_favor_al_reabrir
    AFTER UPDATE OF status ON public.payments
    FOR EACH ROW
    WHEN (OLD.status = 'awaiting_approval' AND NEW.status IN ('pending', 'overdue'))
    EXECUTE FUNCTION public.fn_payments_saldo_a_favor_al_crear();

COMMIT;
