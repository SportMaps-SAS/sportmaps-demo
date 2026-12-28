-- =============================================================================
-- Monster´s Volley Club acepta comprobantes con fecha de hasta 30 días atrás
-- (antes 7). Es el check 6 del veredicto de comprobantes:
-- school_settings.receipt_date_window_days. Solo datos, sin DDL: no recarga
-- el esquema de PostgREST. Mismo patrón que 20261119120806 (Dreamers → 10).
-- Pedido del dueño, 2026-12-11. Solo Monster: las demás escuelas no cambian.
-- =============================================================================

BEGIN;

UPDATE public.school_settings
   SET receipt_date_window_days = 30
 WHERE school_id = 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c'   -- Monster´s Volley Club
   AND receipt_date_window_days IS DISTINCT FROM 30;

COMMIT;
