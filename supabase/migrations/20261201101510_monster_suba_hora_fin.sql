-- =============================================================================
-- 20261201101510_monster_suba_hora_fin.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-01   Versión anterior: 20261130122313
-- Objetivo: DATOS de Monster's Volley Club. Las 75 sesiones de la convocatoria de
--   Suba (oferta 79b4a42b-…) no tienen hora_fin, así que el bot contesta «la hora de
--   cierre no la tengo». Iván Sossa (club) confirmó el 2026-12-01: «Cada sesión dura
--   dos horas». Se pone hora_fin = hora_inicio + 2 h SOLO donde está vacía.
--   No cambia fechas, horas de inicio, lugares, precios ni las otras convocatorias.
-- Guardas: aborta si la oferta no es de la escuela, si el número de sesiones sin
--   hora_fin no es 75, o si alguna terminaría después de las 22:00.
-- =============================================================================
BEGIN;

DO $$
DECLARE
    v_escuela CONSTANT uuid := 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
    v_suba    uuid;
    v_vacias  int;
    v_tarde   int;
    v_hechas  int;
BEGIN
    SELECT id INTO v_suba FROM public.bot_ofertas
     WHERE school_id = v_escuela AND id::text LIKE '79b4a42b-%';
    IF v_suba IS NULL THEN
        RAISE EXCEPTION 'No encontré la convocatoria de Suba de Monster';
    END IF;

    SELECT count(*), count(*) FILTER (WHERE hora_inicio > TIME '20:00')
      INTO v_vacias, v_tarde
      FROM public.bot_oferta_sesiones
     WHERE oferta_id = v_suba AND school_id = v_escuela AND hora_fin IS NULL;
    IF v_vacias <> 75 THEN
        RAISE EXCEPTION 'Esperaba 75 sesiones de Suba sin hora_fin y hay %: revisar a mano', v_vacias;
    END IF;
    IF v_tarde > 0 THEN
        RAISE EXCEPTION '% sesiones empiezan después de las 20:00: +2 h pasaría de las 22:00', v_tarde;
    END IF;

    UPDATE public.bot_oferta_sesiones
       SET hora_fin = hora_inicio + INTERVAL '2 hours'
     WHERE oferta_id = v_suba AND school_id = v_escuela AND hora_fin IS NULL;
    GET DIAGNOSTICS v_hechas = ROW_COUNT;
    IF v_hechas <> 75 THEN
        RAISE EXCEPTION 'Se actualizaron % sesiones, se esperaban 75', v_hechas;
    END IF;

    -- Verificación: ninguna sesión de Suba sin hora_fin y todas duran exactamente 2 h.
    IF EXISTS (SELECT 1 FROM public.bot_oferta_sesiones
                WHERE oferta_id = v_suba AND school_id = v_escuela
                  AND (hora_fin IS NULL OR hora_fin - hora_inicio <> INTERVAL '2 hours')) THEN
        RAISE EXCEPTION 'Verificación: quedaron sesiones de Suba sin hora_fin o con duración distinta de 2 h';
    END IF;

    RAISE NOTICE 'Monster Suba: 75 sesiones con hora_fin = inicio + 2 h';
END $$;

COMMIT;
