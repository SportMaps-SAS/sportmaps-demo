-- =============================================================================
-- 20261130122313_monster_precio_unico_y_edades.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-30   Versión anterior: 20261130115217
-- Objetivo: DATOS de Monster's Volley Club (escuela eb3ebc77-…), sobre lo que dejó
--   vivo 20261130115217 (Cyber Lunes + enero obsequio, YA aplicada en producción):
--
--   R3 · Precio doble. En el cierre (cta) de Mayores (3de7f143-…) y de Suba
--     (79b4a42b-…) se quita el párrafo de la escuela con el valor sin descuento
--     y su subtítulo, que sin el monto quedaba huérfano:
--       Mayores: «*Inversión convocatoria – Grupos de competencia, sede Norte*»
--                «El valor de participación es de *$145.000*.»
--       Suba:    «*Inversión convocatoria – Sede Suba*»
--                «El valor de participación en las convocatorias para los grupos
--                 de proyección es de *$145.000*.»
--     Queda un solo separador \n\n entre lo de antes y lo de después.
--     El BFF (textoDeOferta) ya pone la línea «Valor: …» antes del cta: con la
--     promo en ventana, «~$145.000~ → *$130.500* con el 10 % …»; fuera de ella,
--     como el cta ya no nombra el monto, «Valor: $145.000». Lo demás del cta
--     queda exacto.
--
--   R7 · Edades de 4 a 50 años (año de nacimiento 1976–2022, hoy 2026):
--     · Mayores/Superliga: 1976–2008 (antes ∅–2008). El botón «2008 o antes»
--       sigue saliendo igual (rangosDeAnio arma ese tramo con anio_nacimiento_hasta
--       y lo resuelve como 2008, que cae dentro).
--     · Norte formación: 1976–2022 (antes sin rango: cualquier año, también
--       menores de 4).
--     · Suba: 2009–2022, se verifica que siga igual.
--     · bot_ofertas_ajustes.mensaje_sin_ofertas (estaba NULL): un texto que sirve
--       en los cuatro lugares donde el BFF lo usa hoy (no hay ninguna oferta
--       vigente para la persona: embudo, «sin clase de prueba», «quiero
--       inscribirme», prompt de la IA) y en el caso de edad fuera de 4–50.
--
--   R3b · Contradicción encontrada al revisar los textos vivos:
--     · school_settings.wa_estilo_respuesta ordenaba «Cuando hables de la clase
--       de prueba di siempre «clase de prueba» y su valor ($15.000)», con la clase
--       de prueba bloqueada hasta el 31-ene (bot_oferta_bloqueos 03a0ac76-…). Se
--       antepone «Hasta el 31 de enero no hay clases de prueba: no las ofrezcas ni
--       digas su valor; el ingreso al club es por las convocatorias de diciembre.
--       Desde febrero, …» y se conserva la regla del valor para cuando vuelvan.
--
--   R8 · Norte formación en enero (respuesta del club, punto 8: «En norte desde
--     el 16 de enero mismos horarios (sábado 30 y domingo 31 será 7 a 9 am)»):
--     el horario regular de Norte es sábados y domingos 8:00–10:00 a. m. (ficha),
--     así que las sesiones del 16, 17, 23 y 24 de enero (que 20261130115217 dejó
--     en 7–9) pasan a 8–10; el 30 y el 31 siguen en 7–9. Guarda por id + fecha +
--     hora leída hoy (7–9 → cambia; 8–10 → nada; otra → aborta). Diciembre no
--     se toca.
--
--   Guardas: cada texto se cambia solo si coincide con el md5 de la lectura de
--   producción del 2026-11-30 (después de 20261130115217); si ya está como queda,
--   no hace nada; si es otra cosa, ABORTA (alguien lo cambió: revisar a mano).
--   Idempotente. WHERE por ids exactos. Solo datos: sin DDL ni funciones.
-- =============================================================================
-- Recordatorios (CLAUDE.md):
--   · Inmutable: una vez commiteada no se edita ni se borra. Un fix va en una
--     migración NUEVA con timestamp posterior.
--   · Toda CREATE FUNCTION lleva SET search_path = pg_catalog, public, pg_temp.
--   · Estados/enums en tablas nuevas: text + CHECK, no CREATE TYPE.
-- =============================================================================

BEGIN;

DO $$
DECLARE
    v_escuela constant uuid := 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
    v_norte   constant uuid := 'a43b031a-0e5d-46c5-968c-01def881a16e';  -- Sede Norte — formación
    v_mayores constant uuid := '3de7f143-8dd2-42e9-a406-250740faec60';  -- Mayores — Superliga
    v_suba    constant uuid := '79b4a42b-83d3-4159-b464-7e1d8d5122d9';  -- Sede Suba — proyección

    -- R3: md5 del cta leído en producción el 2026-11-30 y el que debe quedar.
    c_md5_mayores_antes   constant text := 'd3c5de17288d1da1d19c0fa0db8e63a7';
    c_md5_mayores_despues constant text := 'cea5fd335bf178c165418665d1cb0a2d';
    c_md5_suba_antes      constant text := 'ee924b5b18c9d26debcf8e87b3d502ad';
    c_md5_suba_despues    constant text := '28837993c9afb778752956d1c677bda1';
    -- Subtítulo + párrafo con sus separadores: «…\n\n<subtítulo>\n\n<párrafo>\n\n…» → «…\n\n…»
    -- (un solo separador: no quedan dos \n\n seguidos).
    c_par_mayores constant text := E'\n\n*Inversión convocatoria – Grupos de competencia, sede Norte*\n\nEl valor de participación es de *$145.000*.\n\n';
    c_par_suba    constant text := E'\n\n*Inversión convocatoria – Sede Suba*\n\nEl valor de participación en las convocatorias para los grupos de proyección es de *$145.000*.\n\n';

    -- R7
    c_sin_ofertas constant text := 'Por ahora no tengo una convocatoria abierta que te pueda ofrecer: nuestras convocatorias son para deportistas de 4 a 50 años. Si quieres, alguien del club te ayuda por este chat a revisar otras opciones.';

    -- R3b: estilo de respuesta.
    c_md5_estilo_antes   constant text := 'f630cbdbdae804c75dffed4219845c92';
    c_md5_estilo_despues constant text := 'cc501a7633fc9050c06baf42dc1c32f7';
    c_estilo_viejo constant text := 'Cuando hables de la clase de prueba di siempre';
    c_estilo_nuevo constant text := 'Hasta el 31 de enero no hay clases de prueba: no las ofrezcas ni digas su valor; el ingreso al club es por las convocatorias de diciembre. Desde febrero, cuando hables de la clase de prueba di siempre';

    v_txt text;
    v_d smallint;
    v_h smallint;
    v_n int;
    r record;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schools WHERE id = v_escuela) THEN
        RAISE NOTICE 'Monster no existe en esta base (gemelo/otra): se omiten los datos';
        RETURN;
    END IF;

    SELECT count(*) INTO v_n FROM public.bot_ofertas
     WHERE school_id = v_escuela AND id IN (v_norte, v_mayores, v_suba) AND tipo = 'convocatoria';
    IF v_n <> 3 THEN
        RAISE EXCEPTION 'Se esperaban las 3 convocatorias de Monster por id y hay %', v_n;
    END IF;

    -- ── R3. Un solo precio: fuera el párrafo con el valor sin descuento ────────
    SELECT cta INTO v_txt FROM public.bot_ofertas WHERE id = v_mayores AND school_id = v_escuela;
    IF md5(v_txt) = c_md5_mayores_antes THEN
        UPDATE public.bot_ofertas SET cta = replace(v_txt, c_par_mayores, E'\n\n'), updated_at = now()
         WHERE id = v_mayores AND school_id = v_escuela;
    ELSIF md5(v_txt) <> c_md5_mayores_despues THEN
        RAISE EXCEPTION 'El cta de Mayores cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_txt);
    END IF;

    SELECT cta INTO v_txt FROM public.bot_ofertas WHERE id = v_suba AND school_id = v_escuela;
    IF md5(v_txt) = c_md5_suba_antes THEN
        UPDATE public.bot_ofertas SET cta = replace(v_txt, c_par_suba, E'\n\n'), updated_at = now()
         WHERE id = v_suba AND school_id = v_escuela;
    ELSIF md5(v_txt) <> c_md5_suba_despues THEN
        RAISE EXCEPTION 'El cta de Suba cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_txt);
    END IF;

    -- ── R7. Años de nacimiento 1976–2022 (4 a 50 años) ─────────────────────────
    -- Mayores: ∅–2008 → 1976–2008.
    SELECT anio_nacimiento_desde, anio_nacimiento_hasta INTO v_d, v_h FROM public.bot_ofertas WHERE id = v_mayores;
    IF v_d IS NULL AND v_h = 2008 THEN
        UPDATE public.bot_ofertas SET anio_nacimiento_desde = 1976, updated_at = now() WHERE id = v_mayores AND school_id = v_escuela;
    ELSIF NOT (v_d = 1976 AND v_h = 2008) THEN
        RAISE EXCEPTION 'Mayores: rango de años inesperado (% – %): revisar a mano', v_d, v_h;
    END IF;

    -- Norte formación: sin rango → 1976–2022.
    SELECT anio_nacimiento_desde, anio_nacimiento_hasta INTO v_d, v_h FROM public.bot_ofertas WHERE id = v_norte;
    IF v_d IS NULL AND v_h IS NULL THEN
        UPDATE public.bot_ofertas SET anio_nacimiento_desde = 1976, anio_nacimiento_hasta = 2022, updated_at = now()
         WHERE id = v_norte AND school_id = v_escuela;
    ELSIF NOT (v_d = 1976 AND v_h = 2022) THEN
        RAISE EXCEPTION 'Norte: rango de años inesperado (% – %): revisar a mano', v_d, v_h;
    END IF;

    -- Suba: se queda 2009–2022.
    SELECT anio_nacimiento_desde, anio_nacimiento_hasta INTO v_d, v_h FROM public.bot_ofertas WHERE id = v_suba;
    IF NOT (v_d = 2009 AND v_h = 2022) THEN
        RAISE EXCEPTION 'Suba: se esperaba 2009–2022 y hay % – %', v_d, v_h;
    END IF;

    -- Mensaje cuando no hay oferta para la persona (estaba NULL).
    SELECT mensaje_sin_ofertas INTO v_txt FROM public.bot_ofertas_ajustes WHERE school_id = v_escuela;
    IF NOT FOUND THEN RAISE EXCEPTION 'Monster no tiene bot_ofertas_ajustes'; END IF;
    IF v_txt IS NULL THEN
        UPDATE public.bot_ofertas_ajustes SET mensaje_sin_ofertas = c_sin_ofertas, updated_at = now() WHERE school_id = v_escuela;
    ELSIF v_txt <> c_sin_ofertas THEN
        RAISE EXCEPTION 'mensaje_sin_ofertas ya tiene otro texto (md5 %): revisar a mano', md5(v_txt);
    END IF;

    -- ── R3b. Estilo: no ofrecer la clase de prueba mientras está bloqueada ─────
    SELECT wa_estilo_respuesta INTO v_txt FROM public.school_settings WHERE school_id = v_escuela;
    IF md5(v_txt) IS NOT DISTINCT FROM c_md5_estilo_antes THEN
        UPDATE public.school_settings SET wa_estilo_respuesta = replace(v_txt, c_estilo_viejo, c_estilo_nuevo)
         WHERE school_id = v_escuela;
    ELSIF md5(v_txt) IS DISTINCT FROM c_md5_estilo_despues THEN
        RAISE EXCEPTION 'wa_estilo_respuesta cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_txt);
    END IF;

    -- ── R8. Norte formación en enero: horario regular 8–10 a. m. (sáb 30 y dom 31: 7–9) ──
    FOR r IN
        SELECT e.id, e.fecha, s.oferta_id, s.fecha AS fecha_viva, s.hora_inicio, s.hora_fin
          FROM (VALUES ('a5faff00-2030-47aa-9ecc-cf296c82ff75'::uuid, DATE '2027-01-16'),
                       ('693e4619-1d4c-4e06-a227-cabd8886a83b'::uuid, DATE '2027-01-17'),
                       ('9cd9c44b-a9c0-424e-a4cd-8c4f4218a8e9'::uuid, DATE '2027-01-23'),
                       ('0ef75d88-cfe2-4747-9044-759302ee64e8'::uuid, DATE '2027-01-24')) AS e(id, fecha)
          LEFT JOIN public.bot_oferta_sesiones s ON s.id = e.id
    LOOP
        IF r.oferta_id IS DISTINCT FROM v_norte OR r.fecha_viva IS DISTINCT FROM r.fecha THEN
            RAISE EXCEPTION 'Norte enero: la sesión % (%) no está o no es de Norte en esa fecha', r.id, r.fecha;
        END IF;
        IF r.hora_inicio = TIME '07:00' AND r.hora_fin = TIME '09:00' THEN
            UPDATE public.bot_oferta_sesiones SET hora_inicio = TIME '08:00', hora_fin = TIME '10:00'
             WHERE id = r.id AND oferta_id = v_norte AND school_id = v_escuela;
        ELSIF NOT (r.hora_inicio = TIME '08:00' AND r.hora_fin = TIME '10:00') THEN
            RAISE EXCEPTION 'Norte enero: la sesión del % tiene % – % (se esperaba 7–9 o 8–10): revisar a mano', r.fecha, r.hora_inicio, r.hora_fin;
        END IF;
    END LOOP;
END $$;

-- ── Verificación final (aborta la transacción si algo no quedó) ──────────────
DO $$
DECLARE
    v_escuela constant uuid := 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schools WHERE id = v_escuela) THEN RETURN; END IF;

    -- Los tres cta: Mayores y Suba como deben quedar, Norte intacto; descripciones intactas.
    SELECT count(*) INTO v_n
      FROM public.bot_ofertas o
      JOIN (VALUES ('a43b031a-0e5d-46c5-968c-01def881a16e'::uuid, '183e4396fc7ab21427078f279839970c', '2f0d20faf7304aa52d4716322c13a5dc', 1976::smallint, 2022::smallint),
                   ('3de7f143-8dd2-42e9-a406-250740faec60'::uuid, 'cea5fd335bf178c165418665d1cb0a2d', '83389c634bd76e846879d91f57ea42b6', 1976::smallint, 2008::smallint),
                   ('79b4a42b-83d3-4159-b464-7e1d8d5122d9'::uuid, '28837993c9afb778752956d1c677bda1', 'd0cbdb1ca638d374c24d70c62ba577fa', 2009::smallint, 2022::smallint))
           AS e(id, md5_cta, md5_desc, desde, hasta) ON e.id = o.id
     WHERE o.school_id = v_escuela AND md5(o.cta) = e.md5_cta AND md5(o.descripcion) = e.md5_desc
       AND o.anio_nacimiento_desde = e.desde AND o.anio_nacimiento_hasta = e.hasta
       AND o.cta NOT LIKE '%145.000%' AND o.cta NOT LIKE '%Inversión convocatoria%'
       AND position(E'\n\n\n' IN o.cta) = 0 AND o.valor IS NOT NULL;
    IF v_n <> 3 THEN RAISE EXCEPTION 'Verificación: solo % de 3 convocatorias quedaron como se esperaba (cta, descripción, años)', v_n; END IF;

    -- Ninguna oferta activa de Monster admite menores de 4 ni mayores de 50.
    SELECT count(*) INTO v_n FROM public.bot_ofertas
     WHERE school_id = v_escuela AND estado = 'activa'
       AND (anio_nacimiento_desde IS NULL OR anio_nacimiento_desde < 1976
            OR anio_nacimiento_hasta IS NULL OR anio_nacimiento_hasta > 2022);
    IF v_n <> 0 THEN RAISE EXCEPTION 'Verificación: % oferta(s) activa(s) fuera de 1976–2022', v_n; END IF;

    -- Ajustes: el mensaje nuevo; nota, promo y preguntas intactas.
    IF NOT EXISTS (SELECT 1 FROM public.bot_ofertas_ajustes
                    WHERE school_id = v_escuela
                      AND mensaje_sin_ofertas LIKE 'Por ahora no tengo una convocatoria abierta%de 4 a 50 años.%'
                      AND md5(nota_ofertas) = 'a711d75a4ee5be6dd0b36b4998d4b79a'
                      AND md5(promo_texto) = '3cf37a9deb46368402f6fa9dababcdec'
                      AND promo_descuento_pct = 10
                      AND promo_pago_hasta = TIMESTAMPTZ '2026-12-01 23:59:59-05'
                      AND preguntas_ofertas = '¡Queremos conocerte y conocer tu experiencia en el voleibol!') THEN
        RAISE EXCEPTION 'Verificación: bot_ofertas_ajustes no quedó como se esperaba';
    END IF;

    -- Estilo nuevo; ficha, atención presencial y vacacional intactos.
    IF NOT EXISTS (SELECT 1 FROM public.school_settings
                    WHERE school_id = v_escuela
                      AND md5(wa_estilo_respuesta) = 'cc501a7633fc9050c06baf42dc1c32f7'
                      AND md5(wa_ficha_prospectos) = 'dd49b8ae7f3c06cdbe75084d43153b82'
                      AND md5(wa_atencion_presencial) = '902de76731ba30571ffc0d3b3d82c276') THEN
        RAISE EXCEPTION 'Verificación: school_settings (estilo/ficha/atención) no quedó como se esperaba';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.school_tournament_items
                    WHERE id = 'fff41827-cd2f-404a-b0ff-f42dc66c59a8' AND school_id = v_escuela
                      AND md5(description) = '8bcc89c1b5cc37d65427b57657f63a38') THEN
        RAISE EXCEPTION 'Verificación: cambió la descripción del vacacional';
    END IF;

    -- Sesiones de Norte formación: diciembre intacto; enero 16/17/23/24 a 8–10, 30/31 a 7–9.
    IF (SELECT string_agg(concat_ws('|', fecha, hora_inicio, hora_fin, coalesce(lugar, '∅')), ';' ORDER BY fecha, hora_inicio)
          FROM public.bot_oferta_sesiones WHERE oferta_id = 'a43b031a-0e5d-46c5-968c-01def881a16e' AND school_id = v_escuela)
       IS DISTINCT FROM
          '2026-12-05|07:00:00|09:00:00|Locos por Pádel;2026-12-06|07:00:00|09:00:00|Locos por Pádel;'
       || '2026-12-12|08:00:00|10:00:00|Universidad ECCI, Campus 170 (Cl. 170 #49b-96), Bogotá · https://maps.app.goo.gl/QCwRCPuVbKiW9zVk7;'
       || '2027-01-16|08:00:00|10:00:00|∅;2027-01-17|08:00:00|10:00:00|∅;2027-01-23|08:00:00|10:00:00|∅;2027-01-24|08:00:00|10:00:00|∅;'
       || '2027-01-30|07:00:00|09:00:00|∅;2027-01-31|07:00:00|09:00:00|∅' THEN
        RAISE EXCEPTION 'Verificación: las sesiones de Norte formación no quedaron como se esperaba';
    END IF;

    RAISE NOTICE 'Monster precio único + edades 4–50: verificación OK';
END $$;

COMMIT;
