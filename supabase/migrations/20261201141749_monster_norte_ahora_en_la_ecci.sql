-- =============================================================================
-- 20261201141749_monster_norte_ahora_en_la_ecci.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-01   Versión anterior: 20261201122203
-- Objetivo: DATOS de Monster's Volley Club (escuela eb3ebc77-…). Desde diciembre la Sede Norte
--   entrena en la Universidad ECCI (Campus 170, Cl. 170 #49b-96) y no en el Colegio Bilingüe La
--   Enseñanza (Av. El Polo, Cl. 201 #67-12). El bot seguía dando la dirección vieja desde tres
--   lugares; esta migración corrige los tres, sin tocar nada más:
--     1. school_settings.wa_bienvenida   — la línea «Sede Norte · Calle 201 #67-12».
--     2. school_settings.wa_ficha_prospectos — el renglón «Sede Norte: Colegio Bilingüe La Enseñanza…»
--        (la línea siguiente, el horario de Norte, queda como está: el club no ha dicho que cambie).
--     3. school_branches (Sede Norte).address.
--   La dirección nueva es la misma que ya usan las sesiones de Norte en bot_oferta_sesiones.
-- Guardas: aborta si el texto vivo no es el leído el 2026-12-01 (md5), si falta el fragmento a
--   reemplazar o si después del cambio queda rastro de la dirección vieja. Idempotente: si ya
--   está aplicada (los textos nuevos presentes), no hace nada.
-- =============================================================================
BEGIN;

DO $$
DECLARE
    v_escuela  CONSTANT uuid := 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
    v_branch   uuid;
    v_bien     text;
    v_ficha    text;
    v_addr     text;
    v_bien_n   text;
    v_ficha_n  text;
    -- Lo que hay hoy (leído en producción el 2026-12-01) y lo que debe quedar.
    c_bien_md5  CONSTANT text := 'ae85d0b6f65f1494f6b3acfc984ba811';
    c_ficha_md5 CONSTANT text := 'dd49b8ae7f3c06cdbe75084d43153b82';
    c_bien_ant  CONSTANT text := '🟡 *Sede Norte* · Calle 201 #67-12';
    c_bien_nvo  CONSTANT text := '🟡 *Sede Norte* · Universidad ECCI, Calle 170 #49b-96';
    c_ficha_ant CONSTANT text := '🟡 Sede Norte: Colegio Bilingüe La Enseñanza, Av. El Polo, Cl. 201 #67-12. Mapa: https://maps.app.goo.gl/E3w7yzGCZU9PGBic6';
    c_ficha_nvo CONSTANT text := '🟡 Sede Norte (desde diciembre): Universidad ECCI, Campus 170 (Cl. 170 #49b-96), Bogotá. Mapa: https://maps.app.goo.gl/QCwRCPuVbKiW9zVk7';
    c_addr_ant  CONSTANT text := 'AV. El Polo, Cl. 201 #67-12';
    c_addr_nvo  CONSTANT text := 'Universidad ECCI, Campus 170 (Cl. 170 #49b-96), Bogotá';
BEGIN
    SELECT wa_bienvenida, wa_ficha_prospectos INTO v_bien, v_ficha
      FROM public.school_settings WHERE school_id = v_escuela FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No encontré school_settings de Monster';
    END IF;

    SELECT id, address INTO v_branch, v_addr
      FROM public.school_branches
     WHERE school_id = v_escuela AND id::text LIKE 'e2918c8d-%' FOR UPDATE;
    IF v_branch IS NULL THEN
        RAISE EXCEPTION 'No encontré la Sede Norte de Monster';
    END IF;

    -- Idempotencia: ya aplicada.
    IF position(c_bien_nvo IN v_bien) > 0 AND position(c_ficha_nvo IN v_ficha) > 0 AND v_addr = c_addr_nvo THEN
        RAISE NOTICE 'Monster Norte en la ECCI: ya estaba aplicada';
        RETURN;
    END IF;

    IF md5(v_bien) <> c_bien_md5 THEN
        RAISE EXCEPTION 'wa_bienvenida cambió desde la lectura del 2026-12-01 (md5 %): revisar a mano', md5(v_bien);
    END IF;
    IF md5(v_ficha) <> c_ficha_md5 THEN
        RAISE EXCEPTION 'wa_ficha_prospectos cambió desde la lectura del 2026-12-01 (md5 %): revisar a mano', md5(v_ficha);
    END IF;
    IF v_addr <> c_addr_ant THEN
        RAISE EXCEPTION 'La dirección de la Sede Norte cambió (%): revisar a mano', v_addr;
    END IF;
    IF position(c_bien_ant IN v_bien) = 0 THEN
        RAISE EXCEPTION 'No encontré la línea de la Sede Norte en wa_bienvenida';
    END IF;
    IF position(c_ficha_ant IN v_ficha) = 0 THEN
        RAISE EXCEPTION 'No encontré el renglón de la Sede Norte en wa_ficha_prospectos';
    END IF;

    v_bien_n  := replace(v_bien,  c_bien_ant,  c_bien_nvo);
    v_ficha_n := replace(v_ficha, c_ficha_ant, c_ficha_nvo);

    -- Que no quede rastro de la dirección vieja en lo que se escribe.
    IF v_bien_n ~* '(Cl\.? ?201|Calle 201|El Polo|La Ense[nñ]anza)' OR v_ficha_n ~* '(Cl\.? ?201|Calle 201|El Polo|La Ense[nñ]anza)' THEN
        RAISE EXCEPTION 'Después del reemplazo sigue habiendo rastro de la dirección vieja de Norte';
    END IF;

    UPDATE public.school_settings
       SET wa_bienvenida = v_bien_n, wa_ficha_prospectos = v_ficha_n
     WHERE school_id = v_escuela;
    UPDATE public.school_branches SET address = c_addr_nvo WHERE id = v_branch AND school_id = v_escuela;

    -- Verificación final.
    IF NOT EXISTS (SELECT 1 FROM public.school_settings
                    WHERE school_id = v_escuela
                      AND position(c_bien_nvo IN wa_bienvenida) > 0
                      AND position(c_ficha_nvo IN wa_ficha_prospectos) > 0
                      AND position('Calle 152 #94A-67' IN wa_bienvenida) > 0) THEN
        RAISE EXCEPTION 'Verificación: school_settings no quedó como se esperaba';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.school_branches WHERE id = v_branch AND address = c_addr_nvo) THEN
        RAISE EXCEPTION 'Verificación: la dirección de la Sede Norte no quedó como se esperaba';
    END IF;

    RAISE NOTICE 'Monster Norte en la ECCI: bienvenida, ficha y sede corregidas';
END $$;

COMMIT;
