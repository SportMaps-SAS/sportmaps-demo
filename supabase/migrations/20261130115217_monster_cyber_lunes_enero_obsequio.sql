-- =============================================================================
-- 20261130115217_monster_cyber_lunes_enero_obsequio.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-30   Versión anterior: 20261127155727
-- Objetivo: DATOS de Monster's Volley Club (escuela eb3ebc77-…) para reencender
--   el bot el Cyber Lunes 2026-11-30, con las decisiones del club:
--   1. Cyber Lunes: 10 % sobre el valor total de las TRES convocatorias (Suba
--      $145.000, Norte formación $200.000, mayores $145.000) para pagos con
--      comprobante del 30-nov 00:00 al 1-dic 23:59:59 (America/Bogota). El bot
--      calcula el precio (lineaDeValor) y reconoce el monto (ofertasPorMonto).
--   2. Enero como OBSEQUIO del club: sesiones de enero por sede (Suba desde el
--      vie 15, mismos horarios por año que diciembre; Norte formación desde el
--      sáb 16, 7–9 a. m.; mayores mar/jue 19–28 ene, 7–9 p. m., ECCI, fem y masc).
--   3. Al FINAL del cierre (cta) de cada convocatoria se AGREGA un bloque común:
--      qué incluye (dic + enero obsequio + informe final), selección = ubicación
--      en grupo, asistencia a todas las jornadas, máx. 20 por entrenador, edades
--      4–50, pago completo, Nequi/Daviplata 319 450 5150 y llave @3194505150,
--      no reembolso, quién responde (Iván) y quién confirma pagos (Alejandra).
--      Norte suma lo de los adultos que piden Suba (Norte ahora, Suba en febrero).
--   4. Vacacional (ítem fff41827-…): línea Cyber Lunes 5 % al final de su
--      descripción (solo texto: el bot NO calcula ni reconoce ese monto); se
--      corrige «las 3 semanas que quedan» (desde el 30-nov quedan 2: mar 1–jue 3
--      y mar 8–jue 10 de diciembre, martes a jueves hasta el 11-dic) y se quita
--      la línea de Black Days, vencida el 29-nov.
--   5. Medios de pago (school_settings.payment_accounts): «solo Nequi, Daviplata
--      y la llave @3194505150». Se AGREGA la llave (tipo breb, «Llave Bre-B») y
--      se DESACTIVA (active=false, NO se borra) el link de Bold 39ecf390-…:
--      todos los lectores (linkDePago en el BFF, resolvePaymentLink en el
--      frontend) ya saltan los links con active=false, así que el bot, el estado
--      de cuenta, /p/:token y los checkouts simplemente dejan de mostrar Bold.
--      REACTIVARLO: en el panel (Pagos › Automatización › cuentas, interruptor
--      «Oculta/Visible») o con SQL:
--        UPDATE public.school_settings s SET payment_accounts = (
--          SELECT jsonb_agg(CASE WHEN e->>'id' = '39ecf390-21ca-4431-8e03-b8de47d1bf3f'
--                                THEN e || '{"active": true}' ELSE e END ORDER BY o)
--          FROM jsonb_array_elements(s.payment_accounts) WITH ORDINALITY AS x(e, o))
--        WHERE s.school_id = 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
--   6. wa_atencion_presencial y wa_ficha_prospectos (PAGOS): «(Llave: @3194505150)»
--      tras el número. En la ficha además (clase de prueba bloqueada hasta el
--      31-ene): fuera la sección CLASE DE PRUEBA completa y toda mención de la
--      clase; «…los confirma el entrenador en la clase de prueba» → «…los define
--      el club con las pruebas de la convocatoria» + «Para empezar en el club, el
--      ingreso es por las convocatorias de diciembre»; fuera el bloque vencido
--      «REGALO DE CIERRE DE AÑO»; vacacional igual que el ítem (2 semanas, sin
--      Black Days) y sin los precios de 3 semanas ($150k/$170k). Las `opciones`
--      del ítem NO se tocan: concilian pagos viejos de 3 semanas.
--   7. preguntas_ofertas: SOLO su primer párrafo (el club aprobó cambiar el
--      cuestionario de 5 datos por las preguntas con botones; la intro del flujo
--      guiado es ese mismo párrafo, así que el flujo no cambia).
--
--   Lo que YA estaba (textos de la escuela en descripcion/cta, sesiones de
--   diciembre, preguntas_ofertas, nota_ofertas, valores, rangos de año,
--   vigencias) NO se toca: el cta viejo queda tal cual como prefijo y se verifica
--   por md5 contra la lectura de producción del 2026-11-30. Si alguien lo cambió
--   después de esa lectura, la migración aborta en vez de pisarlo.
--   Idempotente (marca «*Qué incluye tu inscripción*» / «*Cyber Lunes*»; sesiones
--   con NOT EXISTS). WHERE por ids exactos. Solo datos: sin DDL ni funciones.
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
    v_norte   constant uuid := 'a43b031a-0e5d-46c5-968c-01def881a16e';  -- Sede Norte — formación ($200.000)
    v_mayores constant uuid := '3de7f143-8dd2-42e9-a406-250740faec60';  -- Mayores de competencia — Superliga ($145.000)
    v_suba    constant uuid := '79b4a42b-83d3-4159-b464-7e1d8d5122d9';  -- Sede Suba — proyección ($145.000)
    v_vac     constant uuid := 'fff41827-cd2f-404a-b0ff-f42dc66c59a8';  -- Vacacional de voleibol — Sede Suba

    -- md5 de los textos vivos leídos en producción el 2026-11-30 (antes de esta migración).
    c_md5_cta_norte   constant text := '62ab85d00223ea4cf362559cea0418bc';
    c_md5_cta_mayores constant text := '44fd9e5606b4a64eb76214671a7468bf';
    c_md5_cta_suba    constant text := 'ccefedce7b89d9bf3b71be7195630562';
    c_md5_vac         constant text := '9694216782f7bdc247cb0ac2b80d6666';

    c_marca     constant text := '*Qué incluye tu inscripción*';
    c_marca_vac constant text := '*Cyber Lunes*';

    v_bloque constant text := $t$*Qué incluye tu inscripción*
• Los entrenamientos de diciembre.
• 🎁 Los entrenamientos de enero, como *obsequio del club*.
• Al final, un informe de desempeño con los resultados de las pruebas.

*Ten en cuenta*
• La selección es para ubicarte en un grupo: todos quedan en el club, cada quien en el grupo que le corresponda.
• Es indispensable asistir a todas las jornadas.
• Grupos de máximo 20 deportistas por entrenador.
• Edades: de 4 a 50 años.

*Cómo pagar*
• Pago completo (no se reciben abonos).
• Nequi o Daviplata al número *319 450 5150*.
• Llave: *@3194505150*
• Envía la foto o el PDF del comprobante por este chat: te avisamos que lo recibimos y Alejandra lo confirma.
• El dinero no se devuelve: se usa para el despliegue logístico de las convocatorias.

¿Quieres hablar con una persona? Iván te responde por este chat.$t$;

    v_extra_norte constant text := $t$*Adultos que buscan Sede Suba:* por ahora los adultos entrenan en Sede Norte. En *febrero* retomamos los entrenamientos en Suba con el grupo de mayores mixto.$t$;

    v_extra_suba constant text := $t$El *domingo 13 de diciembre* es el último entrenamiento del año.$t$;

    v_vac_linea constant text := $t$💛 *Cyber Lunes*: el lunes 30 de noviembre y el martes 1 de diciembre, 5 % de descuento sobre el valor total pagando en esos días (cuenta la fecha y hora del comprobante).$t$;

    v_promo constant text := $t$🏐 *Cyber Lunes* en Monster’s Volley

Por nuestro *CYBER LUNES*, quienes paguen su inscripción a las convocatorias el *lunes 30 de noviembre* o el *martes 1 de diciembre* (hasta las 11:59 p. m.) reciben un *10% de descuento* sobre el valor total.

Aplica para la Sede Suba, la Sede Norte (grupos de formación) y los equipos mayores de competencia. El descuento se toma por la fecha y hora del comprobante.

¡Aprovecha y asegura tu cupo!$t$;

    -- Vacacional: semanas que quedan (martes a jueves hasta el 11-dic) y Black Days vencido.
    c_vac_semanas_viejo constant text := 'Puedes tomar las 3 semanas que quedan, 2 semanas o 1 semana.';
    c_vac_semanas_nuevo constant text := 'Quedan 2 semanas: del martes 1 al jueves 3 y del martes 8 al jueves 10 de diciembre. Puedes tomar las 2 semanas o 1 semana.';
    c_vac_black_days    constant text := E'\n💛 Black Days, hasta el domingo 29 de noviembre: 10 % de descuento por hermanos, pagando el total esta semana.\n';

    -- Medios de pago.
    c_md5_pa   constant text := '88013d252d852d4e6316fa6fe9834456';
    c_id_bold  constant uuid := '39ecf390-21ca-4431-8e03-b8de47d1bf3f';
    c_id_llave constant uuid := '7f444b69-c49d-4b93-9c6c-27620d557206';
    c_llave_txt constant text := '(Llave: @3194505150)';

    -- Atención presencial, ficha y preguntas (md5 de la lectura del 2026-11-30).
    c_md5_atencion  constant text := 'ed29c86572c461876c649ef2f03af904';
    c_md5_ficha     constant text := 'd7ade92b8718ad3641aea49b424e01c1';
    c_md5_preguntas constant text := '66676f8b17938c242ff6d4f53d0ce4e6';
    c_ficha_prueba_nuevo constant text := 'Para empezar en el club, el ingreso es por las convocatorias de diciembre.';
    c_ficha_grupo_viejo  constant text := 'El grupo y el nivel definitivos los confirma el entrenador en la clase de prueba.';
    c_ficha_grupo_nuevo  constant text := 'El grupo y el nivel los define el club con las pruebas de la convocatoria.';
    -- La sección entera: encabezado, sus viñetas y la línea en blanco que la cierra.
    c_re_seccion_prueba  constant text := E'CLASE DE PRUEBA\\r\\n(?:•[^\\n]*\\n)+\\r?\\n';
    -- El bloque hasta su línea en blanco.
    c_re_regalo          constant text := E'🎁 REGALO DE CIERRE DE AÑO[^\\n]*\\n(?:[^\\r\\n][^\\n]*\\n)*\\r?\\n';
    c_ficha_semanas_viejo constant text := 'Ya empezó: se pueden tomar las 3 semanas que quedan, 2 semanas o 1 semana (ya no se ofrecen 4 semanas).';
    c_ficha_semanas_nuevo constant text := 'Ya empezó: quedan 2 semanas (del martes 1 al jueves 3 y del martes 8 al jueves 10 de diciembre); se pueden tomar las 2 semanas o 1 semana.';
    c_re_black_days_ficha constant text := E'💛 Black Days \\(solo hasta el domingo 29 de noviembre\\)[^\\r\\n]*\\r?\\n';
    c_preguntas_nuevo constant text := '¡Queremos conocerte y conocer tu experiencia en el voleibol!';

    v_n int;
    v_cta text;
    v_pa jsonb;
    v_lugar_ecci text;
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

    -- ── 1. Bloque común al final del cierre (cta), sin tocar lo que ya dice ────
    -- Norte
    SELECT cta INTO v_cta FROM public.bot_ofertas WHERE id = v_norte AND school_id = v_escuela;
    IF position(c_marca IN v_cta) = 0 THEN
        IF md5(v_cta) <> c_md5_cta_norte THEN
            RAISE EXCEPTION 'El cta de Norte cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_cta);
        END IF;
        UPDATE public.bot_ofertas SET cta = v_cta || E'\n\n' || v_bloque || E'\n\n' || v_extra_norte
         WHERE id = v_norte AND school_id = v_escuela;
    END IF;

    -- Mayores
    SELECT cta INTO v_cta FROM public.bot_ofertas WHERE id = v_mayores AND school_id = v_escuela;
    IF position(c_marca IN v_cta) = 0 THEN
        IF md5(v_cta) <> c_md5_cta_mayores THEN
            RAISE EXCEPTION 'El cta de mayores cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_cta);
        END IF;
        UPDATE public.bot_ofertas SET cta = v_cta || E'\n\n' || v_bloque
         WHERE id = v_mayores AND school_id = v_escuela;
    END IF;

    -- Suba
    SELECT cta INTO v_cta FROM public.bot_ofertas WHERE id = v_suba AND school_id = v_escuela;
    IF position(c_marca IN v_cta) = 0 THEN
        IF md5(v_cta) <> c_md5_cta_suba THEN
            RAISE EXCEPTION 'El cta de Suba cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_cta);
        END IF;
        UPDATE public.bot_ofertas SET cta = v_cta || E'\n\n' || v_extra_suba || E'\n\n' || v_bloque
         WHERE id = v_suba AND school_id = v_escuela;
    END IF;

    -- ── 2. Sesiones de ENERO (obsequio del club). Diciembre no se toca. ────────
    -- Suba: mismos horarios por año de nacimiento que diciembre (se copian de las
    -- filas del vie 4-dic para los viernes y del sáb 5-dic para sábados y domingos).
    SELECT count(*) INTO v_n FROM public.bot_oferta_sesiones WHERE oferta_id = v_suba AND fecha = DATE '2026-12-04';
    IF v_n <> 5 THEN RAISE EXCEPTION 'Suba: se esperaban 5 sesiones el vie 4-dic (plantilla de viernes) y hay %', v_n; END IF;
    SELECT count(*) INTO v_n FROM public.bot_oferta_sesiones WHERE oferta_id = v_suba AND fecha = DATE '2026-12-05';
    IF v_n <> 5 THEN RAISE EXCEPTION 'Suba: se esperaban 5 sesiones el sáb 5-dic (plantilla de fin de semana) y hay %', v_n; END IF;

    INSERT INTO public.bot_oferta_sesiones (oferta_id, school_id, fecha, hora_inicio, hora_fin, lugar, genero, publico, notas)
    SELECT v_suba, v_escuela, d.fecha, s.hora_inicio, s.hora_fin, s.lugar, s.genero, s.publico, 'Obsequio del club 🎁'
    FROM (VALUES (DATE '2027-01-15', DATE '2026-12-04'), (DATE '2027-01-22', DATE '2026-12-04'), (DATE '2027-01-29', DATE '2026-12-04'),
                 (DATE '2027-01-16', DATE '2026-12-05'), (DATE '2027-01-17', DATE '2026-12-05'),
                 (DATE '2027-01-23', DATE '2026-12-05'), (DATE '2027-01-24', DATE '2026-12-05'),
                 (DATE '2027-01-30', DATE '2026-12-05'), (DATE '2027-01-31', DATE '2026-12-05')) AS d(fecha, plantilla)
    JOIN public.bot_oferta_sesiones s ON s.oferta_id = v_suba AND s.fecha = d.plantilla
    WHERE NOT EXISTS (
        SELECT 1 FROM public.bot_oferta_sesiones x
         WHERE x.oferta_id = v_suba AND x.fecha = d.fecha AND x.hora_inicio = s.hora_inicio
           AND x.publico IS NOT DISTINCT FROM s.publico);

    -- Norte formación: desde el sáb 16-ene, sábados y domingos 7–9 a. m. El club no
    -- dijo el LUGAR de enero: queda sin lugar y la nota lo dice.
    INSERT INTO public.bot_oferta_sesiones (oferta_id, school_id, fecha, hora_inicio, hora_fin, lugar, notas)
    SELECT v_norte, v_escuela, d.fecha, TIME '07:00', TIME '09:00', NULL,
           'Obsequio del club 🎁 · el lugar te lo confirma el club'
    FROM (VALUES (DATE '2027-01-16'), (DATE '2027-01-17'), (DATE '2027-01-23'),
                 (DATE '2027-01-24'), (DATE '2027-01-30'), (DATE '2027-01-31')) AS d(fecha)
    WHERE NOT EXISTS (
        SELECT 1 FROM public.bot_oferta_sesiones x
         WHERE x.oferta_id = v_norte AND x.fecha = d.fecha AND x.hora_inicio = TIME '07:00');

    -- Mayores de competencia: martes y jueves 7–9 p. m. en la ECCI, del mar 19 al
    -- jue 28 de enero, femenino y masculino. El lugar se copia tal cual del de diciembre.
    SELECT lugar INTO v_lugar_ecci FROM public.bot_oferta_sesiones
     WHERE oferta_id = v_mayores AND fecha = DATE '2026-12-01' AND genero = 'femenino';
    IF v_lugar_ecci IS NULL OR v_lugar_ecci NOT ILIKE '%ECCI%' THEN
        RAISE EXCEPTION 'Mayores: no se encontró el lugar ECCI de la sesión del 1-dic (%)', v_lugar_ecci;
    END IF;

    INSERT INTO public.bot_oferta_sesiones (oferta_id, school_id, fecha, hora_inicio, hora_fin, lugar, genero, notas)
    SELECT v_mayores, v_escuela, d.fecha, TIME '19:00', TIME '21:00', v_lugar_ecci, g.genero, 'Obsequio del club 🎁'
    FROM (VALUES (DATE '2027-01-19'), (DATE '2027-01-21'), (DATE '2027-01-26'), (DATE '2027-01-28')) AS d(fecha)
    CROSS JOIN (VALUES ('femenino'), ('masculino')) AS g(genero)
    WHERE NOT EXISTS (
        SELECT 1 FROM public.bot_oferta_sesiones x
         WHERE x.oferta_id = v_mayores AND x.fecha = d.fecha AND x.hora_inicio = TIME '19:00' AND x.genero = g.genero);

    -- ── 3. Promo Cyber Lunes: 10 % a las convocatorias ─────────────────────────
    UPDATE public.bot_ofertas_ajustes SET
        promo_texto         = v_promo,
        promo_desde         = DATE '2026-11-30',
        promo_hasta         = DATE '2026-12-01',
        promo_descuento_pct = 10,
        promo_pago_desde    = TIMESTAMPTZ '2026-11-30 00:00:00-05',
        promo_pago_hasta    = TIMESTAMPTZ '2026-12-01 23:59:59-05',
        updated_at          = now()
    WHERE school_id = v_escuela;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN RAISE EXCEPTION 'Se esperaba 1 fila de bot_ofertas_ajustes de Monster y se tocaron %', v_n; END IF;

    -- ── 4. Vacacional: Cyber Lunes 5 %, semanas que quedan y sin Black Days ───
    IF EXISTS (SELECT 1 FROM public.school_tournament_items WHERE id = v_vac AND school_id = v_escuela) THEN
        SELECT description INTO v_cta FROM public.school_tournament_items WHERE id = v_vac AND school_id = v_escuela;
        IF position(c_marca_vac IN v_cta) = 0 THEN
            IF md5(v_cta) <> c_md5_vac THEN
                RAISE EXCEPTION 'La descripción del vacacional cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_cta);
            END IF;
            v_cta := replace(v_cta, c_vac_semanas_viejo, c_vac_semanas_nuevo);
            v_cta := replace(v_cta, c_vac_black_days, E'\n');
            UPDATE public.school_tournament_items SET description = v_cta || E'\n\n' || v_vac_linea, updated_at = now()
             WHERE id = v_vac AND school_id = v_escuela;
        END IF;
    ELSE
        RAISE EXCEPTION 'No está el ítem del vacacional % de Monster', v_vac;
    END IF;

    -- ── 5. Medios de pago: + llave @3194505150, Bold desactivado (reversible) ──
    SELECT payment_accounts INTO v_pa FROM public.school_settings WHERE school_id = v_escuela;
    IF v_pa IS NULL THEN RAISE EXCEPTION 'Monster no tiene school_settings'; END IF;
    IF NOT (v_pa @> jsonb_build_array(jsonb_build_object('id', c_id_llave::text))) THEN
        IF md5(v_pa::text) <> c_md5_pa THEN
            RAISE EXCEPTION 'payment_accounts de Monster cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_pa::text);
        END IF;
        UPDATE public.school_settings s SET payment_accounts = (
            SELECT jsonb_agg(CASE WHEN x.e->>'id' = c_id_bold::text THEN x.e || '{"active": false}'::jsonb ELSE x.e END ORDER BY x.o)
            FROM jsonb_array_elements(s.payment_accounts) WITH ORDINALITY AS x(e, o)
        ) || jsonb_build_array(jsonb_build_object(
                'id', c_id_llave::text, 'type', 'breb', 'label', 'Llave Bre-B', 'value', '@3194505150', 'active', true))
        WHERE s.school_id = v_escuela;
    END IF;

    -- ── 6. Atención presencial y ficha del bot: la llave; sin clase de prueba ──
    SELECT wa_atencion_presencial INTO v_cta FROM public.school_settings WHERE school_id = v_escuela;
    IF position(c_llave_txt IN coalesce(v_cta, '')) = 0 THEN
        IF md5(v_cta) IS DISTINCT FROM c_md5_atencion THEN
            RAISE EXCEPTION 'wa_atencion_presencial cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_cta);
        END IF;
        UPDATE public.school_settings SET wa_atencion_presencial =
            replace(v_cta, 'al 319 450 5150 y el comprobante', 'al 319 450 5150 ' || c_llave_txt || ' y el comprobante')
        WHERE school_id = v_escuela;
    END IF;

    SELECT wa_ficha_prospectos INTO v_cta FROM public.school_settings WHERE school_id = v_escuela;
    IF position(c_llave_txt IN coalesce(v_cta, '')) = 0 THEN
        IF md5(v_cta) IS DISTINCT FROM c_md5_ficha THEN
            RAISE EXCEPTION 'wa_ficha_prospectos cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_cta);
        END IF;
        IF regexp_count(v_cta, c_re_black_days_ficha) <> 1 THEN
            RAISE EXCEPTION 'Ficha: se esperaba 1 línea de Black Days y hay %', regexp_count(v_cta, c_re_black_days_ficha);
        END IF;
        IF regexp_count(v_cta, c_re_seccion_prueba) <> 1 OR regexp_count(v_cta, c_re_regalo) <> 1 THEN
            RAISE EXCEPTION 'Ficha: se esperaba 1 sección CLASE DE PRUEBA (hay %) y 1 bloque REGALO (hay %)',
                regexp_count(v_cta, c_re_seccion_prueba), regexp_count(v_cta, c_re_regalo);
        END IF;
        -- Sección CLASE DE PRUEBA completa y bloque REGALO DE CIERRE DE AÑO (vencido).
        v_cta := regexp_replace(v_cta, c_re_seccion_prueba, '');
        v_cta := regexp_replace(v_cta, c_re_regalo, '');
        v_cta := replace(v_cta, c_ficha_grupo_viejo, c_ficha_grupo_nuevo || E'\r\n' || c_ficha_prueba_nuevo);
        -- Vacacional: 2 semanas, sin Black Days ni precios de 3 semanas (las `opciones` del ítem NO se tocan).
        v_cta := replace(v_cta, c_ficha_semanas_viejo, c_ficha_semanas_nuevo);
        v_cta := regexp_replace(v_cta, c_re_black_days_ficha, '');
        v_cta := replace(v_cta, ' · 3 semanas $150.000', '');
        v_cta := replace(v_cta, ' · 3 semanas $170.000', '');
        v_cta := replace(v_cta, 'Es una venta aparte: a quien pregunte por él no le ofrezcas la clase de prueba)', 'Es una venta aparte)');
        -- Pagos: sin «clase de prueba» y con la llave.
        v_cta := replace(v_cta, 'Todos los pagos (clase de prueba, matrícula,', 'Todos los pagos (matrícula,');
        v_cta := replace(v_cta, 'al 319 450 5150. Envía la foto', 'al 319 450 5150 ' || c_llave_txt || '. Envía la foto');
        UPDATE public.school_settings SET wa_ficha_prospectos = v_cta WHERE school_id = v_escuela;
    END IF;

    -- ── 7. preguntas_ofertas: solo el primer párrafo ──────────────────────────
    SELECT preguntas_ofertas INTO v_cta FROM public.bot_ofertas_ajustes WHERE school_id = v_escuela;
    IF v_cta IS DISTINCT FROM c_preguntas_nuevo THEN
        IF md5(v_cta) IS DISTINCT FROM c_md5_preguntas THEN
            RAISE EXCEPTION 'preguntas_ofertas cambió desde la lectura del 2026-11-30 (md5 %): revisar a mano', md5(v_cta);
        END IF;
        IF left(v_cta, char_length(c_preguntas_nuevo) + 2) <> c_preguntas_nuevo || E'\n\n' THEN
            RAISE EXCEPTION 'preguntas_ofertas no empieza con el párrafo esperado';
        END IF;
        UPDATE public.bot_ofertas_ajustes SET preguntas_ofertas = c_preguntas_nuevo, updated_at = now()
         WHERE school_id = v_escuela;
    END IF;
END $$;

-- ── Verificación final (aborta la transacción si algo no quedó) ──────────────
DO $$
DECLARE
    v_escuela constant uuid := 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
    v_n int;
    r record;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schools WHERE id = v_escuela) THEN RETURN; END IF;

    -- Textos de la escuela intactos: descripción igual; cta viejo = prefijo exacto.
    FOR r IN
        SELECT o.id, o.descripcion, o.cta, e.md5_desc, e.md5_cta, e.largo_cta
        FROM public.bot_ofertas o
        JOIN (VALUES ('a43b031a-0e5d-46c5-968c-01def881a16e'::uuid, '2f0d20faf7304aa52d4716322c13a5dc', '62ab85d00223ea4cf362559cea0418bc', 220),
                     ('3de7f143-8dd2-42e9-a406-250740faec60'::uuid, '83389c634bd76e846879d91f57ea42b6', '44fd9e5606b4a64eb76214671a7468bf', 672),
                     ('79b4a42b-83d3-4159-b464-7e1d8d5122d9'::uuid, 'd0cbdb1ca638d374c24d70c62ba577fa', 'ccefedce7b89d9bf3b71be7195630562', 635))
             AS e(id, md5_desc, md5_cta, largo_cta) ON e.id = o.id
        WHERE o.school_id = v_escuela
    LOOP
        IF md5(r.descripcion) <> r.md5_desc THEN RAISE EXCEPTION 'Verificación: cambió la descripción de %', r.id; END IF;
        IF md5(left(r.cta, r.largo_cta)) <> r.md5_cta THEN RAISE EXCEPTION 'Verificación: el cta viejo de % no quedó como prefijo', r.id; END IF;
        IF position('*Qué incluye tu inscripción*' IN r.cta) = 0
           OR position('*319 450 5150*' IN r.cta) = 0 OR position('*@3194505150*' IN r.cta) = 0
           OR position('obsequio del club' IN r.cta) = 0 OR position('informe de desempeño' IN r.cta) = 0
           OR position('no se devuelve' IN r.cta) = 0 OR position('todas las jornadas' IN r.cta) = 0
           OR position('Pago completo' IN r.cta) = 0 OR position('de 4 a 50 años' IN r.cta) = 0 THEN
            RAISE EXCEPTION 'Verificación: al cta de % le falta parte del bloque común', r.id;
        END IF;
        IF r.cta ILIKE '%aprobad%' OR r.cta ILIKE '%clase de prueba%' THEN
            RAISE EXCEPTION 'Verificación: el cta de % dice «aprobado» o «clase de prueba»', r.id;
        END IF;
    END LOOP;

    -- Diciembre intacto (41 sesiones, mismo contenido que en la lectura del 2026-11-30).
    SELECT count(*) INTO v_n FROM public.bot_oferta_sesiones WHERE school_id = v_escuela AND fecha < DATE '2027-01-01';
    IF v_n <> 41 THEN RAISE EXCEPTION 'Verificación: se esperaban 41 sesiones de diciembre y hay %', v_n; END IF;
    IF (SELECT md5(string_agg(concat_ws('|', id, oferta_id, fecha, hora_inicio, hora_fin, lugar, genero, publico, notas), ';' ORDER BY id))
          FROM public.bot_oferta_sesiones WHERE school_id = v_escuela AND fecha < DATE '2027-01-01')
       <> '581f78b9c796d2ffe537710d3ff291ec' THEN
        RAISE EXCEPTION 'Verificación: cambió alguna sesión de diciembre';
    END IF;

    -- Enero: Suba 9 días × 5 grupos, Norte 6, mayores 4 días × 2 géneros.
    FOR r IN
        SELECT e.oferta_id, e.esperadas, (SELECT count(*) FROM public.bot_oferta_sesiones s
                                           WHERE s.oferta_id = e.oferta_id AND s.fecha BETWEEN DATE '2027-01-01' AND DATE '2027-01-31') AS hay
        FROM (VALUES ('79b4a42b-83d3-4159-b464-7e1d8d5122d9'::uuid, 45),
                     ('a43b031a-0e5d-46c5-968c-01def881a16e'::uuid, 6),
                     ('3de7f143-8dd2-42e9-a406-250740faec60'::uuid, 8)) AS e(oferta_id, esperadas)
    LOOP
        IF r.hay <> r.esperadas THEN RAISE EXCEPTION 'Verificación: % sesiones de enero en % (se esperaban %)', r.hay, r.oferta_id, r.esperadas; END IF;
    END LOOP;

    -- Promo y valores.
    IF NOT EXISTS (SELECT 1 FROM public.bot_ofertas_ajustes
                    WHERE school_id = v_escuela AND promo_descuento_pct = 10
                      AND promo_pago_desde = TIMESTAMPTZ '2026-11-30 00:00:00-05'
                      AND promo_pago_hasta = TIMESTAMPTZ '2026-12-01 23:59:59-05'
                      AND promo_desde = DATE '2026-11-30' AND promo_hasta = DATE '2026-12-01'
                      AND promo_texto ILIKE '%por nuestro *CYBER LUNES*%') THEN
        RAISE EXCEPTION 'Verificación: la promo Cyber Lunes no quedó';
    END IF;
    IF (SELECT string_agg(id::text || '=' || valor::int, ',' ORDER BY id) FROM public.bot_ofertas
         WHERE school_id = v_escuela AND requiere_pago AND tipo = 'convocatoria')
       <> '3de7f143-8dd2-42e9-a406-250740faec60=145000,79b4a42b-83d3-4159-b464-7e1d8d5122d9=145000,a43b031a-0e5d-46c5-968c-01def881a16e=200000' THEN
        RAISE EXCEPTION 'Verificación: los valores de las convocatorias no son 145.000 / 145.000 / 200.000';
    END IF;

    -- Vacacional: la línea del 5 %, 2 semanas, sin Black Days; el resto igual.
    IF NOT EXISTS (SELECT 1 FROM public.school_tournament_items
                    WHERE id = 'fff41827-cd2f-404a-b0ff-f42dc66c59a8' AND school_id = v_escuela
                      AND description LIKE '%*Cyber Lunes*%5 \% de descuento%'
                      AND description LIKE '%Quedan 2 semanas: del martes 1 al jueves 3 y del martes 8 al jueves 10 de diciembre.%'
                      AND description NOT LIKE '%3 semanas que quedan%'
                      AND description NOT LIKE '%Black Days%'
                      AND description LIKE '🏐 *Vacacional de voleibol · Sede Suba*%'
                      AND description LIKE '%No hay devoluciones ni cambios de semana.%Informes: 318 868 2241.%') THEN
        RAISE EXCEPTION 'Verificación: la descripción del vacacional no quedó como se esperaba';
    END IF;

    -- Medios de pago: Nequi y Daviplata visibles, la llave visible, Bold presente pero oculto.
    SELECT count(*) INTO v_n FROM public.school_settings s, jsonb_array_elements(s.payment_accounts) e
     WHERE s.school_id = v_escuela AND coalesce((e->>'active')::boolean, true);
    IF v_n <> 3 THEN RAISE EXCEPTION 'Verificación: se esperaban 3 medios activos y hay %', v_n; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.school_settings s
                    WHERE s.school_id = v_escuela
                      AND s.payment_accounts @> '[{"id": "39ecf390-21ca-4431-8e03-b8de47d1bf3f", "type": "payment_link", "active": false}]'
                      AND s.payment_accounts @> '[{"type": "nequi", "value": "3194505150", "active": true}]'
                      AND s.payment_accounts @> '[{"type": "daviplata", "value": "3194505150", "active": true}]'
                      AND s.payment_accounts @> '[{"type": "breb", "value": "@3194505150", "active": true}]'
                      AND jsonb_array_length(s.payment_accounts) = 4) THEN
        RAISE EXCEPTION 'Verificación: payment_accounts no quedó (Nequi, Daviplata, llave activas; Bold inactivo)';
    END IF;

    -- Atención presencial y ficha.
    IF NOT EXISTS (SELECT 1 FROM public.school_settings
                    WHERE school_id = v_escuela
                      AND wa_atencion_presencial LIKE '%Nequi o Daviplata al 319 450 5150 (Llave: @3194505150) y el comprobante%'
                      AND wa_ficha_prospectos LIKE '%Nequi o Daviplata al 319 450 5150 (Llave: @3194505150). Envía la foto%'
                      AND wa_ficha_prospectos LIKE '%El grupo y el nivel los define el club con las pruebas de la convocatoria.%'
                      AND wa_ficha_prospectos LIKE '%Para empezar en el club, el ingreso es por las convocatorias de diciembre.%'
                      AND wa_ficha_prospectos NOT ILIKE '%clase de prueba%'
                      AND wa_ficha_prospectos NOT LIKE '%REGALO%'
                      AND wa_ficha_prospectos NOT LIKE '%3 semanas%'
                      AND wa_ficha_prospectos NOT LIKE '%$15.000%'
                      AND wa_ficha_prospectos NOT LIKE '%Black Days%'
                      AND wa_ficha_prospectos LIKE '%1 semana $80.000 · 2 semanas $120.000.%'
                      AND wa_ficha_prospectos LIKE '%1 semana $100.000 · 2 semanas $140.000.%'
                      AND wa_ficha_prospectos LIKE '%VALORES 2026%PAGOS Y MATRÍCULA%'
                      AND wa_ficha_prospectos LIKE 'CLUB DEPORTIVO MONSTER''S VOLLEY%'
                      AND length(wa_ficha_prospectos) <= 6000) THEN
        RAISE EXCEPTION 'Verificación: la ficha o la atención presencial no quedaron como se esperaba';
    END IF;

    -- Preguntas: solo el primer párrafo.
    IF NOT EXISTS (SELECT 1 FROM public.bot_ofertas_ajustes
                    WHERE school_id = v_escuela
                      AND preguntas_ofertas = '¡Queremos conocerte y conocer tu experiencia en el voleibol!') THEN
        RAISE EXCEPTION 'Verificación: preguntas_ofertas no quedó en su primer párrafo';
    END IF;

    RAISE NOTICE 'Monster Cyber Lunes + enero obsequio: verificación OK';
END $$;

COMMIT;
