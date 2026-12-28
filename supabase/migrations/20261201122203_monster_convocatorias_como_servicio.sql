-- =============================================================================
-- 20261201122203_monster_convocatorias_como_servicio.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-01   Versión anterior: 20261201101510
-- Objetivo: SOLO DATOS de Monster's Volley Club (eb3ebc77-…). «Llegó el pago de
--   convocatoria» y queda en Cobros como cualquier otro pago. Las convocatorias se
--   venden por bot_ofertas (la convocatoria guiada del bot), que NO es un cobro: para
--   que la escuela pueda «Crear desde aquí» en Por clasificar
--   (wa_crear_cobro_desde_comprobante) y registrar pagos ya confirmados
--   (registrar_pago_servicio_manual), cada convocatoria necesita un ítem del catálogo
--   (school_tournament_items). Se crean 3, kind = 'otro' (CHECK
--   school_tournament_items_kind_chk), con dos opciones cada uno:
--     Convocatoria Sede Suba    Pago completo $145.000 · Cyber Lunes 10 % $130.500
--     Convocatoria Sede Norte   Pago completo $200.000 · Cyber Lunes 10 % $180.000
--     Convocatoria Mayores      Pago completo $145.000 · Cyber Lunes 10 % $130.500
--   Opciones y NO precios_por_fecha: wa_crear_cobro_desde_comprobante calcula con la
--   fecha de HOY, y un comprobante del Cyber Lunes (hasta 1-dic 23:59) puede llegar
--   o clasificarse después. La escuela elige la opción; la base exige el monto exacto
--   (±$1) de esa opción (sin abono: allow_installments = false). Sin precio de
--   afiliado: el mismo valor para todos.
--   El concepto del cobro queda «Convocatoria Sede Suba · Pago completo — <nombre>»:
--   el filtro «Convocatorias» de Cobros lo separa por concepto (payment_category 'otro').
-- EL BOT NO LOS VENDE: cada opción lleva "solo_escuela": true (llave extra en el
--   jsonb, que el CHECK school_tournament_items_opciones_check admite). Las superficies
--   de venta del BFF (itemsDeServicio, serviciosDeAnuncio, campañas, anuncios, torneos,
--   carril B) y el modal de pago de las familias los filtran
--   (bff/src/services/servicio-solo-escuela.ts). Aplicar esta migración DESPUÉS de
--   desplegar ese BFF y ese frontend: antes, el bot vería 3 servicios nuevos.
-- Guardas: aborta si la escuela no existe, si hay otros ítems «Convocatoria…» que no
--   son estos 3, si uno de los 3 ya existe distinto, o si la verificación no cuadra.
--   Re-ejecutable: si los 3 ya están idénticos, no hace nada.
-- Sin DDL, sin funciones nuevas, sin GRANT.
-- =============================================================================
BEGIN;

DO $$
DECLARE
    v_escuela CONSTANT uuid := 'eb3ebc77-4ea4-4992-96c8-3c8ec574578c';
    v_fin     CONSTANT timestamptz := TIMESTAMPTZ '2027-01-31 23:59:00-05';
    v_hoy     CONSTANT date := (now() AT TIME ZONE 'America/Bogota')::date;
    v_desc    CONSTANT text := 'Inscripción a la convocatoria (todas sus fechas). Solo para registrar el pago en Cobros: '
                               || 'el bot la ofrece por la convocatoria, no como servicio.';
    v_esperado CONSTANT jsonb := jsonb_build_array(
        jsonb_build_object('nombre', 'Convocatoria Sede Suba',  'completo', 145000, 'cyber', 130500, 'orden', 901),
        jsonb_build_object('nombre', 'Convocatoria Sede Norte', 'completo', 200000, 'cyber', 180000, 'orden', 902),
        jsonb_build_object('nombre', 'Convocatoria Mayores',    'completo', 145000, 'cyber', 130500, 'orden', 903));
    r          jsonb;
    v_opciones jsonb;
    v_otros    int;
    v_iguales  int;
    v_creados  int := 0;
    v_pv       jsonb;
    v_item     public.school_tournament_items%ROWTYPE;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schools WHERE id = v_escuela) THEN
        RAISE EXCEPTION 'No existe la escuela %', v_escuela;
    END IF;

    -- Otro ítem «Convocatoria…» que no es uno de estos 3: no se adivina, se revisa a mano.
    SELECT count(*) INTO v_otros
      FROM public.school_tournament_items i
     WHERE i.school_id = v_escuela AND i.name ILIKE 'convocatoria%'
       AND i.name NOT IN (SELECT e->>'nombre' FROM jsonb_array_elements(v_esperado) e);
    IF v_otros > 0 THEN
        RAISE EXCEPTION 'Monster ya tiene % ítems «Convocatoria…» distintos de los 3 esperados: revisar a mano', v_otros;
    END IF;

    FOR r IN SELECT * FROM jsonb_array_elements(v_esperado) LOOP
        v_opciones := jsonb_build_array(
            jsonb_build_object('clave', 'pago_completo', 'etiqueta', 'Pago completo',
                               'precio', (r->>'completo')::numeric, 'solo_escuela', true),
            jsonb_build_object('clave', 'cyber_lunes', 'etiqueta', 'Cyber Lunes 10 % (comprobante hasta 1-dic 23:59)',
                               'precio', (r->>'cyber')::numeric, 'hasta', '2026-12-01', 'solo_escuela', true));

        SELECT count(*) INTO v_iguales
          FROM public.school_tournament_items i
         WHERE i.school_id = v_escuela AND i.name = r->>'nombre';

        IF v_iguales > 1 THEN
            RAISE EXCEPTION 'Hay % ítems «%» en Monster: revisar a mano', v_iguales, r->>'nombre';
        ELSIF v_iguales = 1 THEN
            -- Re-ejecución: solo se acepta si está EXACTAMENTE como lo deja esta migración.
            IF NOT EXISTS (
                SELECT 1 FROM public.school_tournament_items i
                 WHERE i.school_id = v_escuela AND i.name = r->>'nombre'
                   AND i.kind = 'otro' AND i.active AND i.event_id IS NULL
                   AND i.price = (r->>'completo')::numeric
                   AND i.opciones = v_opciones
                   AND i.precios_por_fecha IS NULL AND i.precio_afiliado IS NULL
                   AND NOT i.allow_installments AND i.capacity IS NULL
                   AND i.ends_at = v_fin
            ) THEN
                RAISE EXCEPTION 'El ítem «%» ya existe y es distinto de lo esperado: revisar a mano', r->>'nombre';
            END IF;
            RAISE NOTICE '«%» ya estaba igual: sin cambios', r->>'nombre';
        ELSE
            INSERT INTO public.school_tournament_items (
                school_id, name, description, price, active, sort_order,
                kind, starts_at, ends_at, capacity, per_athlete, allow_installments,
                precio_afiliado, precios_por_fecha, abono_minimo_pct, opciones
            ) VALUES (
                v_escuela, r->>'nombre', v_desc, (r->>'completo')::numeric, true, (r->>'orden')::int,
                'otro', NULL, v_fin, NULL, true, false,
                NULL, NULL, NULL, v_opciones
            );
            v_creados := v_creados + 1;
        END IF;
    END LOOP;

    -- ── Verificación ──────────────────────────────────────────────────────────
    IF (SELECT count(*) FROM public.school_tournament_items
         WHERE school_id = v_escuela AND name ILIKE 'convocatoria%') <> 3 THEN
        RAISE EXCEPTION 'Verificación: no quedaron exactamente 3 ítems «Convocatoria…»';
    END IF;

    FOR r IN SELECT * FROM jsonb_array_elements(v_esperado) LOOP
        SELECT * INTO v_item FROM public.school_tournament_items
         WHERE school_id = v_escuela AND name = r->>'nombre';
        IF NOT v_item.active OR v_item.event_id IS NOT NULL OR v_item.kind <> 'otro' OR v_item.ends_at <= now() THEN
            RAISE EXCEPTION 'Verificación: «%» no quedó activo, sin evento, kind otro y vigente', v_item.name;
        END IF;
        -- Todas las opciones marcadas: el bot no lo vende.
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_item.opciones) e
                    WHERE (e->'solo_escuela') IS DISTINCT FROM 'true'::jsonb) THEN
            RAISE EXCEPTION 'Verificación: «%» tiene una opción sin solo_escuela', v_item.name;
        END IF;
        -- El precio que calcula la base para cada opción (mismo valor para afiliados: sin precio_afiliado).
        v_pv := public._servicio_precio_vigente(v_item, v_hoy, false, 'pago_completo', false);
        IF (v_pv->>'precio')::numeric IS DISTINCT FROM (r->>'completo')::numeric THEN
            RAISE EXCEPTION 'Verificación: «%» pago completo da % y no %', v_item.name, v_pv->>'precio', r->>'completo';
        END IF;
        v_pv := public._servicio_precio_vigente(v_item, v_hoy, true, 'cyber_lunes', false);
        IF (v_pv->>'precio')::numeric IS DISTINCT FROM (r->>'cyber')::numeric THEN
            RAISE EXCEPTION 'Verificación: «%» Cyber Lunes da % y no %', v_item.name, v_pv->>'precio', r->>'cyber';
        END IF;
        v_pv := public._servicio_precio_vigente(v_item, v_hoy, false, NULL, false);
        IF COALESCE(v_pv->>'codigo', '') <> 'opcion_requerida' THEN
            RAISE EXCEPTION 'Verificación: «%» debería exigir la opción', v_item.name;
        END IF;
    END LOOP;

    RAISE NOTICE 'Monster: % ítems de convocatoria creados (3 en total, solo de la escuela)', v_creados;
END $$;

COMMIT;
