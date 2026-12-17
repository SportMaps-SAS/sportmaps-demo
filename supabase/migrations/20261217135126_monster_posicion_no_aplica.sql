-- =============================================================================
-- 20261217135126_monster_posicion_no_aplica.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-17   Versión anterior: 20261217100937
-- Objetivo: Monster pidió (2026-12-17) una posición «No aplica» para los más
--   chicos (U9, U11, U13), que todavía no tienen posición definida. Hoy, sin
--   posición, las pruebas que dependen de ella (armado, levantada, ataque)
--   quedan bloqueadas con «Elige la posición».
--
--   1) Posición del CLUB `sin_posicion` («No aplica», sigla N/A) en voleibol.
--      Es de Monster (school_id), no de la plantilla SportMaps.
--   2) Quien está en «No aplica» hace LEVANTADA y ATAQUE (el manual las deja a
--      «todos menos pasadores» y «todos menos líberos») y NO hace ARMADO
--      («solo pasadores»). Las demás pruebas ya son para todos (aplica_a NULL).
--      Se suma la clave a aplica_a; no cambia a quién le tocaba cada prueba, así
--      que no se toca la versión de la batería ni ningún resultado.
--
--   Solo datos: sin funciones, sin policies, sin DDL (PostgREST no recarga).
--   Re-ejecutable. Si Monster no existe en la base (gemelo vacío), no hace nada.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_school CONSTANT uuid := 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
  v_clave  CONSTANT text := 'sin_posicion';
  v_n      integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.schools WHERE id = v_school) THEN
    RAISE NOTICE 'Monster no existe en esta base: se omite';
    RETURN;
  END IF;

  INSERT INTO public.ficha_jugador_posiciones
    (school_id, sport_key, position_key, sigla, nombre, zona_key, zona_texto, lineup_code, orden)
  VALUES
    (v_school, 'voleibol', v_clave, 'N/A', 'No aplica', NULL, NULL, NULL, 6)
  ON CONFLICT DO NOTHING;

  UPDATE public.bateria_pruebas pr
     SET aplica_a = pr.aplica_a || v_clave, updated_at = now()
    FROM public.bateria_definiciones d
   WHERE d.id = pr.bateria_id
     AND d.school_id = v_school AND d.sport_key = 'voleibol'
     AND pr.clave = ANY (ARRAY['levantada', 'ataque'])
     AND pr.aplica_a IS NOT NULL
     AND NOT (v_clave = ANY (pr.aplica_a));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'No aplica: % prueba(s) actualizadas', v_n;
END $$;

COMMIT;
