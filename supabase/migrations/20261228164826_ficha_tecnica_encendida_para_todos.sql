-- =============================================================================
-- 20261228164826_ficha_tecnica_encendida_para_todos.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-28   Versión anterior: 20261228133126
-- Objetivo: encender la ficha del deportista (school_settings.ficha_tecnica_enabled)
--   para todas las escuelas y dejar el default en true para las nuevas.
--   La ficha solo se muestra si hay evaluación firmada o datos: sin datos la
--   familia no ve nada. Sin funciones ni policies nuevas.
-- Reversa: UPDATE public.school_settings SET ficha_tecnica_enabled = false;
--          ALTER TABLE public.school_settings ALTER COLUMN ficha_tecnica_enabled SET DEFAULT false;
-- =============================================================================

BEGIN;

ALTER TABLE public.school_settings
  ALTER COLUMN ficha_tecnica_enabled SET DEFAULT true;

UPDATE public.school_settings
   SET ficha_tecnica_enabled = true
 WHERE ficha_tecnica_enabled IS DISTINCT FROM true;

COMMIT;
