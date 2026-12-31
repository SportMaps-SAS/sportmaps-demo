-- Scouting: la edad minima para compartir la ficha tiene piso de 12 anios.
-- Antes el CHECK permitia 10-18 y el admin de un club (policy "manage admin" FOR ALL sobre school_settings)
-- podia bajarla a 10 por su cuenta. Compartir datos de menores de 12 con terceros es una decision de
-- plataforma, no de club: si algun dia se abre, se hace con una migracion y concepto legal.
-- Verificado antes de escribirla: ninguna escuela tiene un valor < 12 (minimo vivo = 12).
BEGIN;

ALTER TABLE public.school_settings DROP CONSTRAINT IF EXISTS school_settings_scouting_edad_minima_check;
ALTER TABLE public.school_settings
  ADD CONSTRAINT school_settings_scouting_edad_minima_check
  CHECK (scouting_edad_minima BETWEEN 12 AND 18);

COMMIT;
