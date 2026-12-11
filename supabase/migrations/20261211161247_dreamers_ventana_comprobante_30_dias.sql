-- =============================================================================
-- Dreamers Gymnastics acepta comprobantes con fecha de hasta 30 días atrás
-- (antes 10, ver 20261119120806). Es el check 6 del veredicto de comprobantes:
-- school_settings.receipt_date_window_days. Solo datos, sin DDL.
-- Y se REVIERTE lo de Monster (20261211160531 la subió a 30 por error de
-- escuela): vuelve a 7. Pedido del dueño, 2026-12-11.
-- =============================================================================

BEGIN;

UPDATE public.school_settings
   SET receipt_date_window_days = 30
 WHERE school_id = '57ba9352-2c11-4b5b-aa5b-e5ec6f526cbe'   -- Dreamers Gymnastics
   AND receipt_date_window_days IS DISTINCT FROM 30;

UPDATE public.school_settings
   SET receipt_date_window_days = 7
 WHERE school_id = 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c'   -- Monster´s Volley Club (vuelve a como estaba)
   AND receipt_date_window_days IS DISTINCT FROM 7;

COMMIT;
