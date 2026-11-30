-- =============================================================================
-- 20261127130509_mover_comprobante_a_otro_cobro_y_ratificar_libera.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-27   Versión anterior: 20261127130507
-- Objetivo: H8 del informe del incidente Monster. La escuela no tenía cómo decir
-- «este comprobante es de otro cobro»: aceptó la glosa del torneo de la mamá con
-- la nota «no corresponde a torneo, sino a mensualidad de nov y uniformes» y
-- eso APROBÓ el torneo. Y si ratificaba, el comprobante quedaba pegado al cobro
-- (huella y referencia) y el índice único impedía volver a aplicarlo.
-- Revisión adversarial 2026-11-27 (B1, I5, I6, I7 y menores) y TERCERA
-- auditoría (B1′, N1, N3, I6 de WhatsApp, cron, candados) incorporadas.
--
-- v4 (cuarta auditoría, contable y atacante) — con el LIBRO de comprobantes
-- (payment_receipt_ledger, 20261127130504):
--   · Mover usa el libro: lo que ESE comprobante acreditó en el origen se
--     REVERSA (motivo 'mover', baja su amount_paid) — mover es decir «no era de
--     este cobro»; lo que acreditó en destinos/hermanos/otros cobros se descuenta
--     de lo disponible (B1, B2, A5, 49ce7a75). Reemplaza el B1′ por fechas.
--   · Destinos secundarios sueltan la huella vieja (el libro la recuerda).
--   · H5: a otra familia no viajan titular/banco/cuenta/respuesta cruda, y la
--     policy «Parents can view own payment receipts via DB» ya no le deja
--     descargar el archivo de otra familia.
--   · M1: «no existe» = «sin permiso» (sin oráculo) en mover, candidatos e historial.
--   · resolve_glosa: ACEPTADA exige el cobro GLOSADO con su comprobante (R1, R2,
--     D1, H2); RATIFICADA solo suelta el comprobante DE LA GLOSA (H3; mismo
--     filtro que el cron); el cron no suelta comprobantes que llegaron después
--     de la glosa (D2). reopen_glosa no reabre sin comprobante y fija el actor
--     (INV5). _glosa_actor_is_admin = mismo conjunto que user_admin_school_ids (M3).
--   · historial_comprobante(cobro): lo que el libro sabe del comprobante (hoja).
--   · GUC: sportmaps.actor / audit_nota / libro_motivo se limpian al terminar (M2).
--
-- v5 (quinta auditoría, contable y atacante):
--   · Candados: mover y resolve_glosa toman los candados por LLAVE del
--     comprobante (_libro_candados*, 130504) antes que los de las filas, igual
--     que el trigger del libro y el núcleo (carreras A1/A2).
--   · Mover nunca reversa en el origen más de lo que vale el comprobante que se
--     mueve; lo que el libro tenía de más con su huella (abonos que no hizo ese
--     comprobante) queda en el origen sin huella (contable A2, c939354d/ae80b383).
--   · resolve_glosa ACEPTADA: autorización 'administracion' para el libro (el
--     BFF entra con service_role): familia dudosa → revisión, no bloqueo (B5/B6).
--   · historial_comprobante y _comprobante_visible_para_familia: «otra familia»
--     por las llaves ACTUALES de cada cobro (_libro_llaves), no la etiqueta.
--   · Helpers internos sin EXECUTE para service_role (atacante A3).
--
-- v7 (séptima auditoría, N11): el destino principal suelta su huella cuando el
-- archivo que se mueve no trae una (no mezcla llaves de dos comprobantes).
--
-- v6 (sexta auditoría): «el comprobante» es su GRUPO (130504 v6, N1) en el
-- mover (lo acreditado en el origen y el reverso), en el historial (todos los
-- movimientos del grupo) y en los candados; «misma familia» con
-- _libro_misma_familia (N3: el teléfono de perfil no une dos cuentas) en el
-- historial y en _comprobante_visible_para_familia.
--
-- Tercera auditoría, en corto (B1′ queda REEMPLAZADO por el libro, ver arriba):
--   · N1: el valor del comprobante es el VIGENTE (_comprobante_valor): un
--     confirmado de un abono anterior no viaja al destino.
--   · N3: los destinos secundarios pierden lectura, veredicto y confirmado viejos.
--   · I6: si algún destino es de otra familia, la fila de WhatsApp NO se
--     reapunta: queda cerrada (cerrado_escuela, outcome_notified_at) con el
--     motivo para la escuela; el job de desenlace no le escribe al remitente.
--   · Candados: archivos (advisory, ordenados) y luego todas las filas en una
--     sentencia por id: sin deadlock A→B / B→A ni contra el núcleo.
--   · RATIFICADA (manual y cron) limpia lectura, veredicto y confirmado; el cron
--     no avisa «sigue pendiente» si el cobro ya no estaba en revisión.
--   · create_glosa (copia de la viva) fija el actor: el log dice quién glosó.
--   · PWA vieja: una glosa REASIGNADA se ve sin etiqueta en la app instalada
--     vieja (no conoce el estado); no cambia plata ni permisos. Se corrige al
--     actualizar la app.
--
--   1. payment_glosas.status admite 'REASIGNADA' (el comprobante se movió a otro
--      cobro): text + CHECK, se reemplaza la restricción.
--   2. _pagos_estado_sin_comprobante(cobro): el estado al que vuelve un cobro
--      cuando le quitan el comprobante (partial con abonos; si no, el que tenía
--      antes del comprobante según payment_audit_logs; si no, por due_date).
--   3. mover_comprobante_a_cobros(origen, destinos[], nota, monto?) — RPC de la
--      app, SECURITY DEFINER, transaccional:
--      · B1: el monto del comprobante es obligatorio (lectura del origen, del
--        cobro del grupo que la tenga, o el valor que escribe la escuela) y se
--        le RESTA lo que ese archivo ya acreditó en cobros paid/partial que no
--        son destino. Tope: lo que piden los destinos ≤ lo que queda (con un
--        solo destino y nada acreditado, puede ser menor: queda abono al aprobar).
--      · Los destinos se validan (misma escuela, 42501 si no) ANTES de bloquear
--        filas: nunca se bloquea una fila de otra escuela.
--      · I5: la huella/referencia del archivo va a un destino que NO tenga las
--        suyas (un partial con el comprobante de un abono ya aprobado conserva
--        las de ese abono). Los cobros que compartían el archivo y no son
--        destino quedan sin archivo, sin lectura ni veredicto, y sus glosas
--        abiertas se cierran como REASIGNADA.
--      · I6: el aviso va SOLO a la familia dueña del comprobante, con texto de
--        «recibido» y sin nombres; si algún destino es de otra familia no hay
--        aviso automático (lo decide la escuela) y las notas visibles a las
--        familias no nombran a la otra.
--      Los destinos quedan en awaiting_approval (NO aprueba). La fila de
--      WhatsApp pasa al cobro nuevo. Queda quién lo hizo (payment_audit_logs).
--   4. cobros_candidatos_para_comprobante(cobro, buscar?) — RPC de la app, solo
--      lectura: cobros abiertos de la familia del teléfono o por nombre, el
--      reclamo de la familia guardado en la bandeja, cuántas cuentas tiene el
--      teléfono, el monto del comprobante y lo que ese archivo ya acreditó.
--   5. resolve_glosa: RATIFICADA hace lo mismo que reject_payment_receipt (pasa
--      el archivo a rejected_receipt_url, suelta huella y referencia, marca
--      receipt_rejected_at → el desenlace de WhatsApp lo avisa, H18). ACEPTADA
--      es un camino explícito de aprobación: si el comprobante (menos lo que ya
--      acreditó en otros cobros) no cubre, queda ABONO (partial) con nota.
--   6. ratify_expired_glosas (cron): misma RATIFICADA que la manual (I7); solo
--      toca cobros que siguen con el comprobante en revisión.
--
-- Índices únicos: el origen pasa de awaiting_approval/glosado a pending/overdue
-- (los dos dentro del conjunto «activo» de uniq_payment_active_period_*) y los
-- destinos de pending/overdue/partial a awaiting_approval: ninguno entra ni sale
-- del conjunto. La huella y la referencia se SUELTAN en el origen y los
-- hermanos ANTES de ponerlas en el destino (índices no diferibles).
--
-- NO APLICADA. Ensayo: scratchpad/pagos-v7/ensayo_pagos_seguros_v7.sql (ROLLBACK).
-- =============================================================================
-- Recordatorios (CLAUDE.md): search_path fijo; GRANT/REVOKE explícitos.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '900ms';

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Estado REASIGNADA
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.payment_glosas DROP CONSTRAINT IF EXISTS payment_glosas_status_check;
ALTER TABLE public.payment_glosas ADD CONSTRAINT payment_glosas_status_check
    CHECK (status = ANY (ARRAY['GLOSADA', 'EN_RESPUESTA', 'EN_CONCILIACION', 'ACEPTADA', 'RATIFICADA', 'REASIGNADA']));

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Estado de un cobro al que le quitan el comprobante
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._pagos_estado_sin_comprobante(p_payment public.payments)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT CASE
        WHEN COALESCE(p_payment.amount_paid, 0) > 0 THEN 'partial'
        WHEN p_payment.status IN ('pending', 'overdue') THEN p_payment.status
        ELSE COALESCE(
            (SELECT l.old_status FROM public.payment_audit_logs l
              WHERE l.payment_id = p_payment.id
                AND l.new_status IN ('awaiting_approval', 'glosado')
                AND l.old_status IN ('pending', 'overdue')
              ORDER BY l.created_at DESC LIMIT 1),
            CASE WHEN p_payment.due_date IS NOT NULL
                      AND p_payment.due_date < (now() AT TIME ZONE 'America/Bogota')::date
                 THEN 'overdue' ELSE 'pending' END)
    END;
$$;

REVOKE ALL ON FUNCTION public._pagos_estado_sin_comprobante(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- Quién recibe los avisos de un cobro (misma regla que aprobar_comprobante_nucleo).
CREATE OR REPLACE FUNCTION public._pagos_dueno_aviso(p_payment public.payments)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT COALESCE(p_payment.parent_id,
                    (SELECT c.parent_id FROM public.children c WHERE c.id = p_payment.child_id),
                    p_payment.user_id);
$$;

REVOKE ALL ON FUNCTION public._pagos_dueno_aviso(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. «Este comprobante es de otro cobro»
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mover_comprobante_a_cobros(
    p_origen            uuid,
    p_destinos          uuid[],
    p_nota              text,
    p_monto_confirmado  numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_uid          uuid := auth.uid();
    o              public.payments%ROWTYPE;
    v_lect         public.payments%ROWTYPE;
    v_nota         text := NULLIF(btrim(COALESCE(p_nota, '')), '');
    v_dest         uuid[];
    v_n            int;
    v_principal    uuid;
    v_hermanos     uuid[];
    v_hermanos2    uuid[];
    v_validos      int;
    v_monto        numeric;
    v_tiene_lect   boolean;
    v_conf         numeric;
    v_conf_by      uuid;
    v_conf_reason  text;
    v_acreditado   numeric := 0;
    v_acred_origen numeric := 0;
    v_disp         numeric;
    v_suma         numeric;
    v_conceptos    text;
    v_reasons      jsonb;
    v_verdict      text;
    v_estado       text;
    v_glosas       uuid[];
    v_filas        int := 0;
    v_dueno        uuid;
    v_misma        boolean;
    v_aviso        boolean := false;
    v_escuela      text;
    v_fmt          text;
    v_sha          text;
    v_sha_src      text;
    v_ref          text;
    v_ref_norm     text;
    v_mueve_huella boolean;
    v_txt_origen   text;
    v_txt_destino  text;
    v_url_origen   text;
    v_ref_libro    text;
    v_rev_origen   numeric := 0;
    v_o_sin        public.payments%ROWTYPE;
    v_llaves_txt   text[];
    v_rev_tope     numeric := 0;
    v_reetiqueta   numeric := 0;
    v_grupo_k      text[];
    r              public.payments%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'no_autenticado' USING ERRCODE = '42501';
    END IF;
    IF v_nota IS NULL OR length(v_nota) < 3 THEN
        RAISE EXCEPTION 'nota_obligatoria: escribe por qué el comprobante es de otro cobro' USING ERRCODE = '22023';
    END IF;
    IF p_monto_confirmado IS NOT NULL AND p_monto_confirmado <= 0 THEN
        RAISE EXCEPTION 'monto_invalido: el valor confirmado tiene que ser mayor que cero' USING ERRCODE = '22023';
    END IF;

    -- Alcance ANTES de bloquear nada: escuela del origen y de cada destino. M1:
    -- «no existe» y «no es de tu escuela» dan el mismo error (sin oráculo).
    SELECT * INTO o FROM public.payments WHERE id = p_origen;
    IF NOT FOUND OR NOT (o.school_id = ANY (public.user_admin_school_ids()) OR COALESCE(public.is_platform_admin(), false)) THEN
        RAISE EXCEPTION 'sin_permiso: solo la administración de la escuela mueve comprobantes' USING ERRCODE = '42501';
    END IF;
    IF NOT public.school_is_operational(o.school_id) THEN
        RAISE EXCEPTION 'escuela_no_operativa: la cuenta de la escuela está bloqueada para esta operación' USING ERRCODE = '42501';
    END IF;

    -- Destinos sin repetir, en el orden en que llegaron.
    SELECT array_agg(x ORDER BY ord) INTO v_dest
      FROM (SELECT t.x, min(t.ord) AS ord
              FROM unnest(COALESCE(p_destinos, '{}'::uuid[])) WITH ORDINALITY AS t(x, ord)
             WHERE t.x IS NOT NULL AND t.x <> p_origen
             GROUP BY t.x) s;
    v_n := COALESCE(array_length(v_dest, 1), 0);
    IF v_n = 0 THEN
        RAISE EXCEPTION 'sin_destinos: elige el cobro al que corresponde el comprobante' USING ERRCODE = '22023';
    END IF;
    IF v_n > 8 THEN
        RAISE EXCEPTION 'demasiados_destinos: máximo 8 cobros por comprobante' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(v_dest) AS d(id)
                LEFT JOIN public.payments p ON p.id = d.id
               WHERE p.id IS NULL OR p.school_id IS DISTINCT FROM o.school_id) THEN
        RAISE EXCEPTION 'destino_otra_escuela: algún cobro elegido no existe o no es de esta escuela' USING ERRCODE = '42501';
    END IF;
    IF o.receipt_url IS NULL THEN
        RAISE EXCEPTION 'sin_comprobante: este cobro no tiene comprobante para mover' USING ERRCODE = 'P0001';
    END IF;
    v_url_origen := o.receipt_url;

    -- Candados en ORDEN FIJO (sin deadlock entre movers cruzados ni con el
    -- núcleo): 1) las LLAVES de los comprobantes en juego (v5: sha, referencia
    -- y archivo del origen, de sus hermanos y de los destinos; las MISMAS que
    -- toman el trigger del libro y el núcleo, en una sola llamada ordenada),
    -- 2) todas las filas —origen, destinos y hermanos— en UNA sentencia por id.
    SELECT array_agg(x)
      INTO v_llaves_txt
      FROM public.payments p
     CROSS JOIN LATERAL unnest(ARRAY['sha:' || p.receipt_image_sha256,
                                     'ref:' || public._libro_ref(p.ocr_reference, p.receipt_reference_norm),
                                     'url:' || p.receipt_url]) AS x
     WHERE p.school_id = o.school_id
       AND (p.id = ANY (v_dest || p_origen)
            OR (p.receipt_url = o.receipt_url AND p.status IN ('awaiting_approval', 'glosado')))
       AND x IS NOT NULL;
    PERFORM public._libro_candados_n(o.school_id, v_llaves_txt);

    -- Cobros que hoy comparten el comprobante del origen y siguen en revisión.
    SELECT array_agg(p.id ORDER BY p.id) INTO v_hermanos
      FROM public.payments p
     WHERE p.school_id = o.school_id AND p.id <> o.id
       AND p.receipt_url = v_url_origen
       AND p.status IN ('awaiting_approval', 'glosado');

    PERFORM 1 FROM public.payments
     WHERE id = ANY (v_dest || p_origen || COALESCE(v_hermanos, '{}'::uuid[]))
     ORDER BY id FOR UPDATE;

    -- Releer con las filas bloqueadas.
    SELECT * INTO o FROM public.payments WHERE id = p_origen;
    IF o.receipt_url IS DISTINCT FROM v_url_origen THEN
        RAISE EXCEPTION 'cobro_cambio: el comprobante de este cobro cambió mientras tanto; actualiza la lista' USING ERRCODE = 'P0001';
    END IF;
    SELECT array_agg(p.id ORDER BY p.id) INTO v_hermanos2
      FROM public.payments p
     WHERE p.school_id = o.school_id AND p.id <> o.id
       AND p.receipt_url = v_url_origen
       AND p.status IN ('awaiting_approval', 'glosado');
    IF v_hermanos2 IS DISTINCT FROM v_hermanos THEN
        RAISE EXCEPTION 'cobro_cambio: los cobros que comparten el comprobante cambiaron mientras tanto; vuelve a intentarlo' USING ERRCODE = 'P0001';
    END IF;

    -- Origen movible: comprobante en revisión (awaiting/glosado) o pegado a un
    -- cobro abierto (pending/overdue/partial). Un cobro pagado no se mueve aquí.
    IF o.status NOT IN ('awaiting_approval', 'glosado', 'pending', 'overdue', 'partial') THEN
        RAISE EXCEPTION 'cobro_no_movible: el cobro está %; un pago ya aprobado no se mueve desde aquí', o.status
            USING ERRCODE = 'P0001';
    END IF;

    -- Destino válido: abierto sin otro comprobante en revisión (un 'partial'
    -- recibe el comprobante como su siguiente abono; uno que ya comparte este
    -- mismo archivo también vale).
    SELECT count(*) INTO v_validos
      FROM public.payments p
     WHERE p.id = ANY (v_dest)
       AND p.school_id = o.school_id
       AND (   (p.status IN ('pending', 'overdue') AND p.receipt_url IS NULL)
            OR  p.status = 'partial'
            OR (p.status = 'awaiting_approval' AND p.receipt_url = o.receipt_url));
    IF v_validos <> v_n THEN
        RAISE EXCEPTION 'destino_invalido: algún cobro elegido ya tiene otro comprobante o no está pendiente'
            USING ERRCODE = 'P0001';
    END IF;

    -- B1/N1. Valor del comprobante: el que escribe la escuela, el VIGENTE del
    -- origen (confirmado de ESTE comprobante o lectura) o el del cobro del grupo
    -- que lo tenga. Obligatorio siempre.
    v_tiene_lect := public._comprobante_valor(o) IS NOT NULL;
    IF NOT v_tiene_lect THEN
        SELECT g.* INTO v_lect
          FROM public.payments g
         WHERE g.school_id = o.school_id AND g.id <> o.id
           AND g.receipt_url = o.receipt_url
           AND g.status NOT IN ('rejected', 'cancelled', 'failed')
           AND public._comprobante_valor(g) IS NOT NULL
         ORDER BY (public._comprobante_confirmado_vigente(g) IS NOT NULL) DESC,
                  g.receipt_amount_confirmed_at DESC NULLS LAST, g.created_at, g.id
         LIMIT 1;
    END IF;
    v_monto := COALESCE(p_monto_confirmado, public._comprobante_valor(o), public._comprobante_valor(v_lect));
    IF v_monto IS NULL OR v_monto <= 0 THEN
        RAISE EXCEPTION 'sin_monto: el comprobante no tiene valor leído; escribe el valor del comprobante'
            USING ERRCODE = '22023';
    END IF;
    -- Valor confirmado que viaja al destino: solo uno VIGENTE (N1).
    IF p_monto_confirmado IS NOT NULL THEN
        v_conf := p_monto_confirmado; v_conf_by := v_uid;
        v_conf_reason := left('Valor del comprobante escrito al moverlo: ' || v_nota, 300);
    ELSIF public._comprobante_confirmado_vigente(o) IS NOT NULL THEN
        v_conf := o.receipt_amount_confirmed; v_conf_by := o.receipt_amount_confirmed_by;
        v_conf_reason := o.receipt_amount_change_reason;
    ELSIF public._comprobante_confirmado_vigente(v_lect) IS NOT NULL THEN
        v_conf := v_lect.receipt_amount_confirmed; v_conf_by := v_lect.receipt_amount_confirmed_by;
        v_conf_reason := v_lect.receipt_amount_change_reason;
    END IF;

    -- Huella y referencia del archivo: las del origen o, si no tiene, las de un
    -- hermano (fn_payments_huella_pasa_al_anular pudo dejarlas ahí).
    SELECT COALESCE(o.receipt_image_sha256, h.receipt_image_sha256),
           CASE WHEN o.receipt_image_sha256 IS NOT NULL THEN o.receipt_image_sha256_source ELSE h.receipt_image_sha256_source END,
           COALESCE(o.ocr_reference, h.ocr_reference),
           COALESCE(o.receipt_reference_norm, h.receipt_reference_norm)
      INTO v_sha, v_sha_src, v_ref, v_ref_norm
      FROM (SELECT 1) uno
      LEFT JOIN LATERAL (
            SELECT p.receipt_image_sha256, p.receipt_image_sha256_source, p.ocr_reference, p.receipt_reference_norm
              FROM public.payments p
             WHERE p.id = ANY (COALESCE(v_hermanos, '{}'::uuid[]))
               AND (p.receipt_image_sha256 IS NOT NULL OR p.ocr_reference IS NOT NULL)
             ORDER BY p.id LIMIT 1) h ON true;
    v_mueve_huella := v_sha IS NOT NULL OR v_ref IS NOT NULL;
    v_ref_libro    := public._libro_ref(v_ref, v_ref_norm);

    -- LIBRO. Lo que ESTE comprobante ya acreditó EN EL ORIGEN se deshace: mover
    -- es decir «este comprobante no era de este cobro» (A5, caso 49ce7a75). Lo
    -- demás que acreditó (destinos, hermanos, otros cobros: B1/B2) se queda y se
    -- descuenta de lo que se puede mover.
    -- v6 (N1): «ese comprobante» es su GRUPO (cualquier llave del grupo).
    v_grupo_k := public._libro_grupo_llaves(o.school_id, v_sha, v_ref_libro, v_url_origen);
    v_acred_origen := GREATEST((SELECT COALESCE(sum(l.monto), 0)
                                  FROM public.payment_receipt_ledger l
                                 WHERE l.payment_id = o.id AND NOT l.sin_comprobante
                                   AND public._libro_fila_en(v_grupo_k, l.receipt_image_sha256, l.referencia, l.receipt_url)), 0);
    v_acreditado := GREATEST(public._libro_neto(o.school_id, v_sha, v_ref_libro, v_url_origen) - v_acred_origen, 0);
    v_disp := v_monto - v_acreditado;
    IF v_disp <= 0 THEN
        RAISE EXCEPTION 'comprobante_ya_acreditado: el comprobante (%) ya se acreditó completo en otros cobros (%)',
            public._formato_cop(v_monto), public._formato_cop(v_acreditado) USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(sum(GREATEST(p.amount - COALESCE(p.early_payment_discount_applied, 0) - COALESCE(p.amount_paid, 0), 0)), 0),
           string_agg(COALESCE(NULLIF(btrim(p.concept), ''), 'cobro'), '; ' ORDER BY array_position(v_dest, p.id)),
           bool_and(public._pagos_dueno_aviso(p) IS NOT DISTINCT FROM public._pagos_dueno_aviso(o)
                    AND public._pagos_dueno_aviso(o) IS NOT NULL)
      INTO v_suma, v_conceptos, v_misma
      FROM public.payments p
     WHERE p.id = ANY (v_dest);
    -- Tope: con varios destinos (los «cubiertos» no tienen lectura propia) o con
    -- parte del archivo ya acreditada, los destinos no pueden pedir más de lo
    -- que queda. Un solo destino sin nada acreditado puede pedir más: es abono.
    IF (v_n > 1 OR v_acreditado > 0) AND v_suma > v_disp * 1.005 THEN
        RAISE EXCEPTION 'supera_monto: los cobros elegidos suman % y del comprobante quedan %', v_suma, v_disp
            USING ERRCODE = '22023';
    END IF;
    v_fmt := public._formato_cop(v_monto);

    -- I5: el destino que lleva la lectura y la huella NO puede tener huella propia
    -- (la de un abono ya aprobado se perdería y ese comprobante se podría reusar).
    IF v_mueve_huella THEN
        SELECT d.id INTO v_principal
          FROM unnest(v_dest) WITH ORDINALITY AS d(id, ord)
          JOIN public.payments p ON p.id = d.id
         WHERE p.receipt_image_sha256 IS NULL AND p.ocr_reference IS NULL
         ORDER BY d.ord LIMIT 1;
        IF v_principal IS NULL THEN
            RAISE EXCEPTION 'destino_con_huella: los cobros elegidos ya tienen el comprobante de un abono aprobado; elige también un cobro sin comprobante o registra el abono desde ese cobro'
                USING ERRCODE = 'P0001';
        END IF;
    ELSE
        v_principal := v_dest[1];
    END IF;

    -- Veredicto contra el DESTINO (H17): fuera el MONTO_DIFIERE del origen; si
    -- no cuadra con lo que piden los destinos (±0,5 %), uno nuevo; y si parte del
    -- archivo ya se acreditó, dicho en el veredicto (lo ve también la pantalla vieja).
    v_reasons := COALESCE((
        SELECT jsonb_agg(x)
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o.receipt_verdict_reasons) = 'array'
                                         THEN o.receipt_verdict_reasons ELSE '[]'::jsonb END) AS x
         WHERE x ->> 'code' IS DISTINCT FROM 'MONTO_DIFIERE'), '[]'::jsonb);
    IF v_suma > 0 AND abs(v_disp - v_suma) / v_suma > 0.005 THEN
        v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
            'check', 'monto', 'code', 'MONTO_DIFIERE', 'level', 'amarillo',
            'message', format('Del comprobante quedan %s y %s %s.', public._formato_cop(v_disp),
                              CASE WHEN v_n > 1 THEN 'los cobros elegidos piden en total' ELSE 'el cobro elegido pide' END,
                              public._formato_cop(v_suma)),
            'detail', jsonb_build_object('leido', v_monto, 'disponible', v_disp, 'esperado', v_suma, 'origen', 'mover_comprobante')));
    END IF;
    IF v_acreditado > 0 THEN
        v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
            'check', 'monto', 'code', 'COMPROBANTE_YA_APLICADO', 'level', 'amarillo',
            'message', format('El comprobante trae %s y %s ya se acreditaron en otros cobros: quedan %s.',
                              v_fmt, public._formato_cop(v_acreditado), public._formato_cop(v_disp)),
            'detail', jsonb_build_object('leido', v_monto, 'acreditado', v_acreditado, 'disponible', v_disp)));
    END IF;
    v_verdict := CASE
        WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_reasons) x WHERE x ->> 'level' = 'rojo') THEN 'rojo'
        WHEN jsonb_array_length(v_reasons) > 0 THEN 'amarillo'
        WHEN o.receipt_verdict IS NULL THEN NULL
        ELSE 'verde'
    END;

    -- I6: lo que ven las familias (notas del cobro, glosa) no nombra a otra familia.
    v_misma       := COALESCE(v_misma, false);
    v_txt_origen  := CASE WHEN v_misma THEN 'Comprobante movido a: ' || v_conceptos || ' (' || v_nota || ')'
                          ELSE 'Comprobante movido a otro cobro de la escuela' END;
    v_txt_destino := CASE WHEN v_misma
                          THEN 'Comprobante movido desde: ' || COALESCE(NULLIF(btrim(o.concept), ''), 'otro cobro') || ' (' || v_nota || ')'
                          ELSE 'Comprobante movido desde otro cobro de la escuela' END;

    -- Quién y por qué, para payment_audit_logs (solo la administración lo ve).
    PERFORM set_config('sportmaps.actor', v_uid::text, true);
    PERFORM set_config('sportmaps.audit_nota',
        left('Comprobante movido (' || v_fmt || ') de ' || o.id::text || ' a ' || array_to_string(v_dest, ',') || ': ' || v_nota, 300), true);

    -- (a) El ORIGEN vuelve a como estaba antes del comprobante. Primero, para
    --     soltar la huella y la referencia antes de ponerlas en el destino. Lo
    --     que este comprobante le había acreditado se REVERSA en el libro
    --     (motivo 'mover') y sale de su amount_paid.
    -- v5 (contable A2): nunca se reversa en el origen MÁS de lo que vale el
    -- comprobante que se mueve. Lo que el libro tenía de más con sus llaves son
    -- abonos que NO hizo este comprobante (backfill sin valor leído, ae80b383):
    -- se quedan en el origen, re-etiquetados SIN huella (−X con la huella, +X
    -- «otro_medio» sin comprobante), para que no viajen con el comprobante.
    v_rev_tope   := LEAST(v_acred_origen, v_monto);
    v_reetiqueta := GREATEST(v_acred_origen - v_rev_tope, 0);
    IF v_rev_tope > 0 THEN
        v_rev_origen := public._libro_reversar(o.id, v_rev_tope, 'mover', v_uid,
            left('Comprobante movido a ' || array_to_string(v_dest, ',') || ': ' || v_nota, 500),
            v_sha, v_ref_libro, v_url_origen);
    END IF;
    IF v_reetiqueta > 0 THEN
        PERFORM public._libro_reversar(o.id, v_reetiqueta, 'reverso', v_uid,
            left('Abonos anteriores que no eran de este comprobante (' || v_fmt || '): siguen en el cobro sin huella', 500),
            v_sha, v_ref_libro, v_url_origen);
        INSERT INTO public.payment_receipt_ledger
            (school_id, payment_id, familia, valor_comprobante, monto, motivo, sin_comprobante, actor, nota)
        VALUES (o.school_id, o.id, public._libro_familia(o), NULL, v_reetiqueta, 'otro_medio', true, v_uid,
                left('Abonos anteriores que no eran del comprobante movido (' || v_fmt || ')', 500));
    END IF;
    v_o_sin := o;
    v_o_sin.amount_paid := NULLIF(GREATEST(COALESCE(o.amount_paid, 0) - v_rev_origen, 0), 0);
    v_estado := public._pagos_estado_sin_comprobante(v_o_sin);
    PERFORM set_config('sportmaps.libro_motivo', 'mover', true);
    UPDATE public.payments SET
        status                       = v_estado,
        receipt_url                  = NULL,
        receipt_storage_bucket       = NULL,
        receipt_submitted_at         = NULL,
        payment_date                 = CASE WHEN v_estado = 'partial' THEN payment_date ELSE NULL END,
        amount_paid                  = v_o_sin.amount_paid,
        ocr_amount = NULL, ocr_currency = NULL, ocr_date = NULL, ocr_bank = NULL, ocr_reference = NULL,
        ocr_provider = NULL, ocr_destination = NULL, ocr_destination_name = NULL, ocr_origin_name = NULL,
        ocr_time = NULL, ocr_raw_response = NULL,
        receipt_verdict = NULL, receipt_verdict_reasons = NULL, receipt_verdict_at = NULL,
        receipt_reference_norm = NULL, receipt_image_sha256 = NULL, receipt_image_sha256_source = NULL,
        receipt_amount_confirmed = NULL, receipt_amount_confirmed_by = NULL,
        receipt_amount_confirmed_at = NULL, receipt_amount_change_reason = NULL,
        notes = left(v_txt_origen || CASE WHEN notes IS NULL OR btrim(notes) = '' THEN '' ELSE ' · ' || notes END, 500),
        updated_at = now()
    WHERE id = o.id;
    PERFORM set_config('sportmaps.libro_motivo', '', true);

    -- (b) Los que compartían el archivo en revisión y no son destino: sin
    --     archivo, sin lectura, sin veredicto ni huella (I5), y su glosa se cierra.
    FOR r IN SELECT * FROM public.payments
              WHERE id = ANY (COALESCE(v_hermanos, '{}'::uuid[])) AND NOT (id = ANY (v_dest))
    LOOP
        UPDATE public.payments SET
            status                 = public._pagos_estado_sin_comprobante(r),
            receipt_url            = NULL,
            receipt_storage_bucket = NULL,
            receipt_submitted_at   = NULL,
            payment_date           = CASE WHEN COALESCE(amount_paid, 0) > 0 THEN payment_date ELSE NULL END,
            ocr_amount = NULL, ocr_currency = NULL, ocr_date = NULL, ocr_bank = NULL, ocr_reference = NULL,
            ocr_provider = NULL, ocr_destination = NULL, ocr_destination_name = NULL, ocr_origin_name = NULL,
            ocr_time = NULL, ocr_raw_response = NULL,
            receipt_verdict = NULL, receipt_verdict_reasons = NULL, receipt_verdict_at = NULL,
            receipt_reference_norm = NULL, receipt_image_sha256 = NULL, receipt_image_sha256_source = NULL,
            receipt_amount_confirmed = NULL, receipt_amount_confirmed_by = NULL,
            receipt_amount_confirmed_at = NULL, receipt_amount_change_reason = NULL,
            notes = left('El comprobante que lo cubría se movió a otro cobro'
                         || CASE WHEN notes IS NULL OR btrim(notes) = '' THEN '' ELSE ' · ' || notes END, 500),
            updated_at = now()
        WHERE id = r.id;
    END LOOP;

    -- (c) El destino principal recibe el comprobante, la lectura y la huella del
    --     archivo. Si el archivo no trae huella, el destino queda SIN huella
    --     (v7, N11; antes conservaba la suya, de otro comprobante). La
    --     lectura se copia A PROPÓSITO (trg_zzzzz_payments_comprobante_vigente no
    --     la borra) y el confirmado solo si es vigente, re-fechado ahora.
    PERFORM set_config('sportmaps.lectura_explicita', 'on', true);
    UPDATE public.payments SET
        status                 = 'awaiting_approval',
        receipt_url            = o.receipt_url,
        receipt_storage_bucket = o.receipt_storage_bucket,
        receipt_submitted_at   = COALESCE(o.receipt_submitted_at, now()),
        ocr_amount   = CASE WHEN v_tiene_lect THEN o.ocr_amount   ELSE v_lect.ocr_amount   END,
        ocr_currency = CASE WHEN v_tiene_lect THEN o.ocr_currency ELSE v_lect.ocr_currency END,
        ocr_date     = CASE WHEN v_tiene_lect THEN o.ocr_date     ELSE v_lect.ocr_date     END,
        -- H5: a OTRA familia no viajan los datos del pagador (titular, banco,
        -- cuenta de origen, respuesta cruda): quedan en el origen y en el log.
        ocr_bank     = CASE WHEN v_misma THEN (CASE WHEN v_tiene_lect THEN o.ocr_bank ELSE v_lect.ocr_bank END) END,
        ocr_provider = o.ocr_provider, ocr_destination = o.ocr_destination,
        ocr_destination_name = CASE WHEN v_misma THEN o.ocr_destination_name END,
        ocr_origin_name      = CASE WHEN v_misma THEN o.ocr_origin_name END,
        ocr_time             = CASE WHEN v_misma THEN o.ocr_time END,
        ocr_raw_response     = CASE WHEN v_misma THEN o.ocr_raw_response END,
        -- v7 (N11): si el archivo no trae huella, el destino SUELTA la suya: era
        -- de otro comprobante (un abono anterior; el libro recuerda lo que
        -- acreditó) y el libro la habría tomado como llave de ESTE archivo.
        ocr_reference               = CASE WHEN v_mueve_huella THEN v_ref      END,
        receipt_reference_norm      = CASE WHEN v_mueve_huella THEN v_ref_norm END,
        receipt_image_sha256        = CASE WHEN v_mueve_huella THEN v_sha      END,
        receipt_image_sha256_source = CASE WHEN v_mueve_huella THEN v_sha_src  END,
        receipt_verdict             = v_verdict,
        receipt_verdict_reasons     = CASE WHEN v_verdict IS NULL THEN o.receipt_verdict_reasons ELSE v_reasons END,
        receipt_verdict_at          = CASE WHEN v_verdict IS NULL THEN o.receipt_verdict_at ELSE now() END,
        -- Valor DEL COMPROBANTE (no el saldo), solo si es de este comprobante.
        receipt_amount_confirmed     = v_conf,
        receipt_amount_confirmed_by  = CASE WHEN v_conf IS NOT NULL THEN v_conf_by END,
        receipt_amount_confirmed_at  = CASE WHEN v_conf IS NOT NULL THEN now() END,
        receipt_amount_change_reason = CASE WHEN v_conf IS NOT NULL THEN v_conf_reason END,
        notes = left(v_txt_destino || CASE WHEN notes IS NULL OR btrim(notes) = '' THEN '' ELSE ' · ' || notes END, 500),
        updated_at = now()
    WHERE id = v_principal;
    PERFORM set_config('sportmaps.lectura_explicita', '', true);

    -- (d) Los demás destinos quedan cubiertos por el mismo archivo (como
    --     wa_cubrir_cobros_con_comprobante). Pierden lectura, veredicto y
    --     confirmado viejos (N3) y también la huella y la referencia de un abono
    --     anterior: eran de OTRO comprobante y mezclarían las llaves del libro
    --     (que guarda lo que ese comprobante viejo acreditó, así que sigue
    --     protegido contra el reuso).
    UPDATE public.payments SET
        status                 = 'awaiting_approval',
        receipt_url            = o.receipt_url,
        receipt_storage_bucket = o.receipt_storage_bucket,
        receipt_submitted_at   = COALESCE(o.receipt_submitted_at, now()),
        receipt_image_sha256 = NULL, receipt_image_sha256_source = NULL,
        ocr_reference = NULL, receipt_reference_norm = NULL,
        ocr_amount = NULL, ocr_currency = NULL, ocr_date = NULL, ocr_bank = NULL,
        ocr_provider = NULL, ocr_destination = NULL, ocr_destination_name = NULL, ocr_origin_name = NULL,
        ocr_time = NULL, ocr_raw_response = NULL,
        receipt_verdict = NULL, receipt_verdict_reasons = NULL, receipt_verdict_at = NULL,
        receipt_amount_confirmed = NULL, receipt_amount_confirmed_by = NULL,
        receipt_amount_confirmed_at = NULL, receipt_amount_change_reason = NULL,
        notes = left('Cubierto por el comprobante de otro cobro (movido)'
                     || CASE WHEN notes IS NULL OR btrim(notes) = '' THEN '' ELSE ' · ' || notes END, 500),
        updated_at = now()
    WHERE id = ANY (v_dest) AND id <> v_principal;

    -- (e) Glosas abiertas del origen y de los hermanos que soltaron el archivo.
    WITH g AS (
        UPDATE public.payment_glosas SET
            status          = 'REASIGNADA',
            resolution_note = left(v_txt_origen, 1000),
            resolved_at     = now(),
            resolved_by     = v_uid,
            updated_at      = now()
        WHERE (payment_id = o.id
               OR payment_id = ANY (ARRAY(SELECT h FROM unnest(COALESCE(v_hermanos, '{}'::uuid[])) h
                                           WHERE NOT (h = ANY (v_dest)))))
          AND status IN ('GLOSADA', 'EN_RESPUESTA', 'EN_CONCILIACION')
        RETURNING id)
    SELECT array_agg(id) INTO v_glosas FROM g;

    -- (f) La fila de WhatsApp.
    IF v_misma THEN
        -- Misma familia: sigue al comprobante y el desenlace se avisa del cobro nuevo.
        UPDATE public.whatsapp_inbound_queue q
           SET result_ref_id = v_principal
         WHERE q.school_id = o.school_id
           AND q.result_ref_id = o.id
           AND q.result_type = 'payment_receipt';
    ELSE
        -- I6: algún destino es de OTRA familia. La fila NO se reapunta (el job de
        -- desenlace le escribiría al remitente el concepto y el saldo de otra
        -- familia): queda cerrada, marcada como avisada, con el motivo para la escuela.
        UPDATE public.whatsapp_inbound_queue q
           SET status              = CASE WHEN q.status IN ('failed', 'ignored', 'waiting_user', 'pending')
                                          THEN 'ignored' ELSE q.status END,
               locked_until        = NULL,
               outcome_notified_at = COALESCE(q.outcome_notified_at, now()),
               error_message       = left('cerrado_escuela: comprobante movido por la escuela a un cobro de otra familia; '
                                          || 'sin aviso automático por WhatsApp (avísale tú a la familia) | '
                                          || COALESCE(q.error_message, ''), 1000),
               updated_at          = now()
         WHERE q.school_id = o.school_id
           AND q.result_ref_id = o.id
           AND q.result_type = 'payment_receipt';
    END IF;
    GET DIAGNOSTICS v_filas = ROW_COUNT;

    PERFORM set_config('sportmaps.audit_nota', '', true);
    PERFORM set_config('sportmaps.actor', '', true);

    -- (g) I6: aviso SOLO a la familia dueña del comprobante, y solo si todos los
    --     destinos son suyos. «Recibido», nunca «aprobado». Sin nombres.
    v_dueno := public._pagos_dueno_aviso(o);
    IF v_misma AND v_dueno IS NOT NULL THEN
        BEGIN
            SELECT NULLIF(btrim(s.name), '') INTO v_escuela FROM public.schools s WHERE s.id = o.school_id;
            INSERT INTO public.notifications (user_id, school_id, title, message, type, link, category)
            VALUES (v_dueno, o.school_id, 'Comprobante recibido',
                    left(format('%s recibió tu comprobante de %s y lo aplicó a: %s. Lo revisa y te confirma.',
                                COALESCE(v_escuela, 'La escuela'), v_fmt, v_conceptos), 1000),
                    'payment', '/my-payments', 'payment');
            v_aviso := true;
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'mover_comprobante_a_cobros: no se pudo avisar (%): %', SQLSTATE, SQLERRM;
        END;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'origen', jsonb_build_object('id', o.id, 'estado', v_estado),
        'destinos', to_jsonb(v_dest),
        'principal', v_principal,
        'veredicto', v_verdict,
        'monto_comprobante', v_monto,
        'acreditado_en_otros', v_acreditado,
        'reversado_en_origen', v_rev_origen,
        'disponible', v_disp,
        'suma_destinos', v_suma,
        'misma_familia', v_misma,
        'aviso_familia', v_aviso,
        'glosas_cerradas', COALESCE(to_jsonb(v_glosas), '[]'::jsonb),
        'filas_whatsapp', v_filas,
        'whatsapp_reapuntado', v_misma,
        'movido_por', v_uid);
END;
$$;

REVOKE ALL ON FUNCTION public.mover_comprobante_a_cobros(uuid, uuid[], text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mover_comprobante_a_cobros(uuid, uuid[], text, numeric) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Cobros candidatos (familia del teléfono o búsqueda por nombre) + reclamo
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.cobros_candidatos_para_comprobante(p_payment_id uuid, p_buscar text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    o        public.payments%ROWTYPE;
    v_tel    text;
    v_ident  jsonb;
    v_pids   uuid[];
    v_cids   uuid[];
    v_uids   uuid[];
    v_buscar text := lower(NULLIF(btrim(COALESCE(p_buscar, '')), ''));
    v_cobros jsonb;
    v_recl   jsonb;
    v_monto  numeric;
    v_acred  numeric;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'no_autenticado' USING ERRCODE = '42501';
    END IF;
    -- M1: un solo error para «no existe» y «no es de tu escuela».
    SELECT * INTO o FROM public.payments WHERE id = p_payment_id;
    IF NOT FOUND OR NOT (o.school_id = ANY (public.user_admin_school_ids()) OR COALESCE(public.is_platform_admin(), false)) THEN
        RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
    END IF;
    IF v_buscar IS NOT NULL AND length(v_buscar) < 3 THEN
        v_buscar := NULL;
    END IF;

    -- Teléfono: el que mandó el comprobante por WhatsApp; si no, el de quien paga.
    SELECT public.wa_celular_remitente_co(q.wa_phone_number) INTO v_tel
      FROM public.whatsapp_inbound_queue q
     WHERE q.school_id = o.school_id AND q.result_ref_id = o.id
     ORDER BY q.created_at DESC LIMIT 1;
    IF v_tel IS NULL THEN
        SELECT public.wa_celular_remitente_co(pr.phone) INTO v_tel
          FROM public.profiles pr
         WHERE pr.id = public._pagos_dueno_aviso(o);
    END IF;
    IF v_tel IS NULL AND o.unregistered_athlete_id IS NOT NULL THEN
        SELECT COALESCE(public.wa_celular_remitente_co(ua.guardian_phone), public.wa_celular_remitente_co(ua.phone))
          INTO v_tel FROM public.unregistered_athletes ua WHERE ua.id = o.unregistered_athlete_id;
    END IF;

    IF v_tel IS NOT NULL THEN
        v_ident := public._wa_identidades_por_telefono(o.school_id, v_tel);
    END IF;

    -- Llaves de la familia: las del teléfono + las del propio cobro + los hijos de su acudiente.
    SELECT array_agg(DISTINCT x) INTO v_pids FROM (
        SELECT (jsonb_array_elements_text(COALESCE(v_ident -> 'llaves' -> 'parent_ids', '[]'::jsonb)))::uuid
        UNION ALL SELECT o.parent_id UNION ALL SELECT o.user_id) s(x) WHERE x IS NOT NULL;
    SELECT array_agg(DISTINCT x) INTO v_cids FROM (
        SELECT (jsonb_array_elements_text(COALESCE(v_ident -> 'llaves' -> 'child_ids', '[]'::jsonb)))::uuid
        UNION ALL SELECT o.child_id
        UNION ALL SELECT c.id FROM public.children c
                   WHERE c.parent_id = ANY (ARRAY[o.parent_id, o.user_id]) AND c.is_active) s(x) WHERE x IS NOT NULL;
    SELECT array_agg(DISTINCT x) INTO v_uids FROM (
        SELECT (jsonb_array_elements_text(COALESCE(v_ident -> 'llaves' -> 'unregistered_ids', '[]'::jsonb)))::uuid
        UNION ALL SELECT o.unregistered_athlete_id) s(x) WHERE x IS NOT NULL;

    WITH abiertos AS (
        SELECT p.*,
               COALESCE(c.full_name, ua.full_name, pu.full_name, pp.full_name) AS persona,
               pp.full_name AS acudiente,
               (   p.parent_id = ANY (COALESCE(v_pids, '{}'::uuid[]))
                OR p.user_id   = ANY (COALESCE(v_pids, '{}'::uuid[]))
                OR p.child_id  = ANY (COALESCE(v_cids, '{}'::uuid[]))
                OR p.unregistered_athlete_id = ANY (COALESCE(v_uids, '{}'::uuid[]))) AS de_la_familia
          FROM public.payments p
          LEFT JOIN public.children c               ON c.id  = p.child_id
          LEFT JOIN public.unregistered_athletes ua ON ua.id = p.unregistered_athlete_id
          LEFT JOIN public.profiles pu              ON pu.id = p.user_id
          LEFT JOIN public.profiles pp              ON pp.id = p.parent_id
         WHERE p.school_id = o.school_id
           AND p.id <> o.id
           AND (   (p.status IN ('pending', 'overdue') AND p.receipt_url IS NULL)
                OR  p.status = 'partial'
                OR (p.status = 'awaiting_approval' AND p.receipt_url = o.receipt_url))
    ), elegidos AS (
        SELECT a.* FROM abiertos a
         WHERE a.de_la_familia
            OR (v_buscar IS NOT NULL AND (
                   position(v_buscar IN lower(COALESCE(a.persona, ''))) > 0
                OR position(v_buscar IN lower(COALESCE(a.acudiente, ''))) > 0
                OR position(v_buscar IN lower(COALESCE(a.concept, ''))) > 0))
         ORDER BY a.de_la_familia DESC, a.due_date NULLS LAST, a.created_at
         LIMIT 60
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', e.id, 'concept', e.concept, 'amount', e.amount,
               'saldo', GREATEST(e.amount - COALESCE(e.early_payment_discount_applied, 0) - COALESCE(e.amount_paid, 0), 0),
               'status', e.status, 'due_date', e.due_date,
               'period_year', e.period_year, 'period_month', e.period_month,
               'payment_category', e.payment_category,
               'persona', e.persona, 'acudiente', e.acudiente,
               'de_la_familia', e.de_la_familia,
               'comparte_comprobante', e.receipt_url IS NOT NULL AND e.receipt_url = o.receipt_url,
               'tiene_huella', e.receipt_image_sha256 IS NOT NULL OR e.ocr_reference IS NOT NULL)
             ORDER BY e.de_la_familia DESC, e.due_date NULLS LAST, e.created_at), '[]'::jsonb)
      INTO v_cobros FROM elegidos e;

    -- Lo que la familia corrigió o reclamó por WhatsApp sobre ESTE pago.
    SELECT COALESCE(jsonb_agg(jsonb_build_object('texto', q.error_message, 'at', q.updated_at)
                              ORDER BY q.updated_at DESC), '[]'::jsonb)
      INTO v_recl
      FROM public.whatsapp_inbound_queue q
     WHERE q.school_id = o.school_id
       AND q.result_ref_id = o.id
       AND q.error_message LIKE 'reclamo_del_cliente%';

    -- Valor del comprobante y lo que ese comprobante ya acreditó según el LIBRO
    -- (incluido este cobro; el mover descuenta lo del origen al moverlo).
    IF o.receipt_url IS NOT NULL THEN
        SELECT r.recibido, r.acreditado INTO v_monto, v_acred FROM public._comprobante_lo_recibido(o) r;
    END IF;

    RETURN jsonb_build_object(
        'telefono', v_tel,
        'cuentas', COALESCE((v_ident ->> 'cuentas')::int, 0),
        'varias_identidades', COALESCE((v_ident ->> 'varias_identidades')::boolean, false),
        'monto_comprobante', v_monto,
        'ya_acreditado', COALESCE(v_acred, 0),
        'cobros', v_cobros,
        'reclamos', v_recl);
END;
$$;

REVOKE ALL ON FUNCTION public.cobros_candidatos_para_comprobante(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cobros_candidatos_para_comprobante(uuid, text) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4b. create_glosa: el log de payments dice QUIÉN glosó (tercera auditoría)
-- ─────────────────────────────────────────────────────────────────────────────
-- Copia de la viva (md5 169c7578…) con el actor y la nota fijados para
-- fn_log_payment_status_change (antes: changed_by NULL, «sistema (service_role)»).
CREATE OR REPLACE FUNCTION public.create_glosa(p_actor uuid, p_payment_id uuid, p_reason text, p_reason_detail jsonb DEFAULT NULL::jsonb, p_responds_by date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_today      date := (now() AT TIME ZONE 'America/Bogota')::date;
    v_school_id  uuid;
    v_parent_id  uuid;
    v_days       int;
    v_glosa_id   uuid;
BEGIN
    SELECT p.school_id, p.parent_id INTO v_school_id, v_parent_id
    FROM public.payments p WHERE p.id = p_payment_id;
    IF v_school_id IS NULL THEN
        RAISE EXCEPTION 'Pago no encontrado' USING ERRCODE = '02000';
    END IF;

    -- Autoriza: admin de la escuela, o p_actor NULL = creación de sistema
    -- (auto-glosa app-layer / cron). NUNCA un usuario que no sea admin.
    IF p_actor IS NOT NULL AND NOT public._glosa_actor_is_admin(p_actor, v_school_id) THEN
        RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(glosa_response_days, 5) INTO v_days
    FROM public.school_settings WHERE school_id = v_school_id;
    v_days := COALESCE(v_days, 5);

    INSERT INTO public.payment_glosas (
        school_id, payment_id, reason, reason_detail, status,
        responds_by, created_by
    ) VALUES (
        v_school_id, p_payment_id, p_reason, p_reason_detail, 'GLOSADA',
        COALESCE(p_responds_by, v_today + v_days), p_actor
    )
    RETURNING id INTO v_glosa_id;

    -- (20261127130509) El BFF entra con service_role: el actor va al log.
    IF p_actor IS NOT NULL THEN
        PERFORM set_config('sportmaps.actor', p_actor::text, true);
    END IF;
    PERFORM set_config('sportmaps.audit_nota', left('Glosa creada: ' || COALESCE(p_reason, ''), 300), true);

    -- El pago sale de la cola de aprobación: pasa a 'glosado'.
    UPDATE public.payments SET status = 'glosado', updated_at = now()
    WHERE id = p_payment_id;

    PERFORM set_config('sportmaps.audit_nota', '', true);
    PERFORM set_config('sportmaps.actor', '', true);

    -- Notificar al acudiente (lenguaje simple: nunca "GLOSADA").
    PERFORM public._glosa_notify(
        v_parent_id, v_school_id,
        'Tu comprobante necesita una aclaración',
        'Revisamos tu comprobante y necesitamos que aclares un detalle. Ábrelo para responder.',
        '/my-payments'
    );

    RETURN v_glosa_id;
END;
$function$;

-- Igual que la viva: solo service_role (el BFF valida el JWT y pasa p_actor).
REVOKE ALL ON FUNCTION public.create_glosa(uuid, uuid, text, jsonb, date) FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. resolve_glosa: RATIFICADA suelta el comprobante; ACEPTADA respeta el abono
-- ─────────────────────────────────────────────────────────────────────────────
-- Copia de la viva (md5 c1119563…) con: actor fijado para el log, RATIFICADA
-- como reject_payment_receipt, ACEPTADA con el abono explícito y aviso /
-- inscripción según el estado que de verdad quedó.
CREATE OR REPLACE FUNCTION public.resolve_glosa(p_actor uuid, p_glosa_id uuid, p_outcome text, p_resolution_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_school_id  uuid;
    v_status     text;
    v_payment_id uuid;
    v_parent_id  uuid;
    v_child_id   uuid;
    v_team_id    uuid;
    v_amount     numeric;
    v_discount   numeric;
    v_paid       numeric;
    v_data       jsonb;
    v_p          public.payments%ROWTYPE;
    v_estado     text;
    v_final      text;
    v_pagado     numeric;
    v_prev       numeric;
    v_rem        numeric;
    v_recibido   numeric;
    v_acreditado numeric;
    v_disp       numeric;
    v_abono      boolean := false;
    v_nota       text;
    v_glosa_at   timestamptz;
    v_suelta     boolean := false;
BEGIN
    IF p_outcome NOT IN ('ACEPTADA', 'RATIFICADA') THEN
        RAISE EXCEPTION 'Resultado inválido: %', p_outcome USING ERRCODE = '22023';
    END IF;
    IF p_resolution_note IS NULL OR btrim(p_resolution_note) = '' THEN
        RAISE EXCEPTION 'La nota de resolución es obligatoria' USING ERRCODE = '22023';
    END IF;

    SELECT g.school_id, g.status, g.payment_id, g.created_at
    INTO v_school_id, v_status, v_payment_id, v_glosa_at
    FROM public.payment_glosas g WHERE g.id = p_glosa_id;
    IF v_school_id IS NULL THEN
        RAISE EXCEPTION 'Glosa no encontrada' USING ERRCODE = '02000';
    END IF;
    IF NOT public._glosa_actor_is_admin(p_actor, v_school_id) THEN
        RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
    END IF;

    -- v5 (A1/A2): candados por llave del comprobante ANTES que el de la fila
    -- (mismo orden que el trigger del libro, el núcleo y el mover).
    SELECT * INTO v_p FROM public.payments WHERE id = v_payment_id;
    PERFORM public._libro_candados(v_p.school_id, v_p.receipt_image_sha256,
                                   public._libro_ref(v_p.ocr_reference, v_p.receipt_reference_norm), v_p.receipt_url);
    -- Cobro y glosa bloqueados (cobro primero, como el núcleo y el mover).
    SELECT * INTO v_p FROM public.payments WHERE id = v_payment_id FOR UPDATE;
    SELECT g.status INTO v_status FROM public.payment_glosas g WHERE g.id = p_glosa_id FOR UPDATE;
    IF v_status NOT IN ('GLOSADA', 'EN_RESPUESTA', 'EN_CONCILIACION') THEN
        RAISE EXCEPTION 'La glosa ya está resuelta (%)', v_status USING ERRCODE = '22023';
    END IF;
    -- R1/R2/D1/H2: ACEPTADA es aprobar el comprobante en aclaración. Exige el
    -- cobro GLOSADO y con su comprobante; si ya no lo está (se pagó, se devolvió
    -- a revisión, se soltó el archivo) no se acredita nada.
    IF p_outcome = 'ACEPTADA' AND (v_p.status IS DISTINCT FROM 'glosado' OR v_p.receipt_url IS NULL) THEN
        RAISE EXCEPTION 'glosa_sin_comprobante: el cobro ya no está en aclaración con su comprobante (está %); resuélvelo desde Pagos o ratifica la glosa',
            COALESCE(v_p.status, 'sin cobro') USING ERRCODE = 'P0001';
    END IF;

    -- El BFF entra con service_role (auth.uid() NULL): el actor va al log.
    PERFORM set_config('sportmaps.actor', p_actor::text, true);
    PERFORM set_config('sportmaps.audit_nota', left('Glosa ' || p_outcome || ': ' || btrim(p_resolution_note), 300), true);

    UPDATE public.payment_glosas
    SET status = p_outcome, resolution_note = p_resolution_note,
        resolved_at = now(), resolved_by = p_actor, updated_at = now()
    WHERE id = p_glosa_id;

    v_parent_id := v_p.parent_id;
    v_child_id  := v_p.child_id;
    v_team_id   := v_p.team_id;
    v_amount    := v_p.amount;
    v_discount  := COALESCE(v_p.early_payment_discount_applied, 0);
    v_paid      := v_amount - v_discount;
    v_prev      := COALESCE(v_p.amount_paid, 0);
    v_rem       := GREATEST(v_paid - v_prev, 0);

    IF p_outcome = 'ACEPTADA' THEN
        -- Camino explícito de aprobación: lo que trae el comprobante menos lo que
        -- el LIBRO dice que ya acreditó (en cualquier cobro, incluido éste)
        -- decide si es pago completo o abono. El trigger del libro lo valida otra vez.
        SELECT r.recibido, r.acreditado INTO v_recibido, v_acreditado
          FROM public._comprobante_lo_recibido(v_p) r;
        IF v_recibido IS NULL AND COALESCE(v_acreditado, 0) > 0 THEN
            RAISE EXCEPTION 'comprobante_ya_acreditado: ese comprobante ya acreditó % y no tiene valor leído; ratifica la glosa o apruébalo desde Pagos con su valor',
                public._formato_cop(v_acreditado) USING ERRCODE = 'P0001';
        END IF;
        IF v_recibido IS NOT NULL THEN
            v_disp := GREATEST(v_recibido - COALESCE(v_acreditado, 0), 0);
            IF v_disp <= 0 THEN
                RAISE EXCEPTION 'comprobante_ya_acreditado: el comprobante ya se acreditó completo; ratifica la glosa o mueve el comprobante'
                    USING ERRCODE = 'P0001';
            END IF;
            IF v_disp < v_rem * 0.995 THEN
                v_abono := true;
                v_nota  := format('Glosa aceptada como ABONO: el comprobante trae %s%s y faltaban %s (queda saldo de %s).',
                                  public._formato_cop(v_recibido),
                                  CASE WHEN COALESCE(v_acreditado, 0) > 0
                                       THEN format(', de los que %s ya se habían acreditado', public._formato_cop(v_acreditado))
                                       ELSE '' END,
                                  public._formato_cop(v_rem), public._formato_cop(v_rem - v_disp));
            END IF;
        END IF;

        -- v5 (B5/B6): la acredita la ADMINISTRACIÓN (p_actor validado arriba)
        -- aunque el BFF entre con service_role: ante una familia dudosa (sin
        -- cuenta), el libro la deja en revisión en vez de bloquear. Autorización
        -- de un solo uso para este cobro en esta transacción.
        INSERT INTO public.payment_receipt_ledger_autorizacion (payment_id, txid, tipo, monto, nota, actor)
        VALUES (v_payment_id, txid_current(), 'administracion', 0, 'resolve_glosa ACEPTADA', p_actor);

        UPDATE public.payments
        SET status = CASE WHEN v_abono THEN 'partial' ELSE 'paid' END,
            approved_by = p_actor,
            approved_at = now(),
            amount_paid = CASE WHEN v_abono THEN v_prev + v_disp ELSE v_paid END,
            reconciliation_status = 'pendiente',
            notes = CASE WHEN v_nota IS NULL THEN notes
                         ELSE left(v_nota || CASE WHEN notes IS NULL OR btrim(notes) = '' THEN '' ELSE ' · ' || notes END, 500) END,
            updated_at = now()
        WHERE id = v_payment_id
        RETURNING status, amount_paid INTO v_final, v_pagado;

        DELETE FROM public.payment_receipt_ledger_autorizacion a
         WHERE a.payment_id = v_payment_id AND a.txid = txid_current() AND a.tipo = 'administracion';

        v_data := public._payment_notif_data(v_parent_id, v_child_id, v_team_id, v_school_id,
                                             CASE WHEN v_final = 'paid' THEN v_paid ELSE v_pagado - v_prev END);

        IF v_final = 'paid' THEN
            UPDATE public.enrollments
            SET status = 'active', updated_at = now()
            WHERE school_id = v_school_id
              AND status = 'pending'
              AND (
                    (v_child_id IS NOT NULL AND child_id = v_child_id)
                 OR (v_child_id IS NULL AND v_parent_id IS NOT NULL AND user_id = v_parent_id)
              )
              AND (v_team_id IS NULL OR team_id = v_team_id);
        END IF;

        IF v_parent_id IS NOT NULL THEN
            INSERT INTO public.notifications
                (user_id, school_id, title, message, type, link, category, data)
            VALUES (v_parent_id, v_school_id,
                    CASE WHEN v_final = 'paid' THEN 'Pago aprobado' ELSE 'Abono registrado' END,
                    CASE WHEN v_final = 'paid'
                         THEN 'Revisamos tu aclaración y tu pago quedó aprobado. ¡Gracias!'
                         ELSE 'Revisamos tu aclaración y registramos tu comprobante como un abono. Aún queda saldo pendiente en este cobro.'
                    END,
                    'glosa', '/my-payments', 'glosa', v_data);
        END IF;

        PERFORM public._notify_school_staff(
            v_school_id, 'glosa', 'success',
            CASE WHEN v_final = 'paid' THEN 'Revisión resuelta: pago aprobado' ELSE 'Revisión resuelta: abono registrado' END,
            format('%s — %s', v_data->>'payer_name', v_data->>'concept'),
            '/payments-automation', v_data
        );
    ELSE  -- RATIFICADA: el comprobante NO paga este cobro. Se suelta como en un rechazo.
        -- H3: mismo filtro que el cron. Solo se suelta si el cobro sigue en
        -- aclaración/revisión con SU comprobante (glosado, o en revisión con un
        -- archivo que llegó antes de la glosa). Si ya se pagó por otro camino o
        -- llegó un comprobante NUEVO, la glosa se cierra y el cobro no se toca.
        v_suelta := v_p.receipt_url IS NOT NULL
                    AND (v_p.status = 'glosado'
                         OR (v_p.status = 'awaiting_approval'
                             AND (v_p.receipt_submitted_at IS NULL OR v_p.receipt_submitted_at <= v_glosa_at)));
    END IF;

    IF p_outcome = 'RATIFICADA' AND v_suelta THEN
        v_data := public._payment_notif_data(v_parent_id, v_child_id, v_team_id, v_school_id, v_paid);
        v_estado := public._pagos_estado_sin_comprobante(v_p);
        UPDATE public.payments
        SET status                      = v_estado,
            rejection_reason            = left('Aclaración ratificada: ' || btrim(p_resolution_note), 500),
            receipt_rejection_code      = 'OTRO',
            receipt_rejected_at         = now(),
            receipt_rejected_by         = p_actor,
            rejected_receipt_url        = COALESCE(receipt_url, rejected_receipt_url),
            receipt_url                 = NULL,
            receipt_submitted_at        = NULL,
            payment_date                = CASE WHEN v_estado = 'partial' THEN payment_date ELSE NULL END,
            -- Liberan los índices únicos: la familia puede volver a mandar el
            -- mismo comprobante para el cobro correcto.
            receipt_image_sha256        = NULL,
            receipt_image_sha256_source = NULL,
            ocr_reference               = NULL,
            receipt_reference_norm      = NULL,
            -- N1: la lectura, el veredicto y el valor confirmado eran de ESE
            -- comprobante; no pueden quedar para el siguiente.
            ocr_amount = NULL, ocr_currency = NULL, ocr_date = NULL, ocr_bank = NULL,
            ocr_provider = NULL, ocr_destination = NULL, ocr_destination_name = NULL,
            ocr_origin_name = NULL, ocr_time = NULL, ocr_raw_response = NULL,
            receipt_verdict = NULL, receipt_verdict_reasons = NULL, receipt_verdict_at = NULL,
            receipt_amount_confirmed = NULL, receipt_amount_confirmed_by = NULL,
            receipt_amount_confirmed_at = NULL, receipt_amount_change_reason = NULL,
            updated_at                  = now()
        WHERE id = v_payment_id;

        IF v_parent_id IS NOT NULL THEN
            INSERT INTO public.notifications
                (user_id, school_id, title, message, type, link, category, data)
            VALUES (v_parent_id, v_school_id, 'Tu pago sigue pendiente',
                    'Revisamos tu aclaración y el comprobante no se aplicó a este cobro. Si ya pagaste, vuelve a enviarlo indicando para qué es, o comunícate con la escuela.',
                    'glosa', '/my-payments', 'glosa', v_data);
        END IF;

        PERFORM public._notify_school_staff(
            v_school_id, 'glosa', 'warning',
            'Revisión ratificada: pago pendiente',
            format('%s — %s', v_data->>'payer_name', v_data->>'concept'),
            '/payments-automation', v_data
        );
    END IF;

    PERFORM set_config('sportmaps.audit_nota', '', true);
    PERFORM set_config('sportmaps.actor', '', true);
END;
$function$;

-- Igual que la viva: solo service_role (el BFF valida el JWT y pasa p_actor).
REVOKE ALL ON FUNCTION public.resolve_glosa(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. ratify_expired_glosas (cron): la misma RATIFICADA que la manual (I7)
-- ─────────────────────────────────────────────────────────────────────────────
-- Copia de la viva (md5 a8dcdd14…). Antes ponía 'pending' a ciegas (aunque el
-- cobro ya estuviera pagado) y dejaba el comprobante, la lectura y la huella
-- pegados al cobro. Ahora, por glosa vencida: la glosa pasa a RATIFICADA y, si
-- el cobro sigue con el comprobante en revisión (glosado / awaiting_approval),
-- se suelta como en reject_payment_receipt (estado previo, archivo a
-- rejected_receipt_url, huella y referencia libres, receipt_rejected_at → la
-- bandeja de WhatsApp lo cierra). Mismo aviso a la familia que antes.
CREATE OR REPLACE FUNCTION public.ratify_expired_glosas()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_today   date := (now() AT TIME ZONE 'America/Bogota')::date;
    v_count   integer := 0;
    v_sueltos integer := 0;
    g         record;
    v_p       public.payments%ROWTYPE;
    v_estado  text;
    v_dest    uuid;
BEGIN
    FOR g IN
        SELECT gl.id, gl.payment_id, gl.school_id, gl.created_at
          FROM public.payment_glosas gl
         WHERE gl.status = 'GLOSADA'
           AND gl.responds_by < v_today
         ORDER BY gl.id
           FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE public.payment_glosas
           SET status = 'RATIFICADA', resolved_at = now(), updated_at = now(),
               resolution_note = COALESCE(resolution_note, 'Ratificada automáticamente: la aclaración no llegó a tiempo.')
         WHERE id = g.id;
        v_count := v_count + 1;

        SELECT * INTO v_p FROM public.payments WHERE id = g.payment_id FOR UPDATE;
        IF NOT FOUND THEN
            CONTINUE;
        END IF;

        -- D2: solo se suelta el comprobante DE LA GLOSA. En revisión con un
        -- archivo que llegó DESPUÉS de la glosa es un comprobante nuevo que nadie
        -- revisó: se queda para la escuela (y no se le dice a la familia nada).
        IF v_p.receipt_url IS NOT NULL
           AND (v_p.status = 'glosado'
                OR (v_p.status = 'awaiting_approval'
                    AND (v_p.receipt_submitted_at IS NULL OR v_p.receipt_submitted_at <= g.created_at))) THEN
            PERFORM set_config('sportmaps.audit_nota', 'Glosa RATIFICADA automáticamente: venció el plazo de la aclaración', true);
            v_estado := public._pagos_estado_sin_comprobante(v_p);
            UPDATE public.payments
               SET status                      = v_estado,
                   rejection_reason            = 'Aclaración no recibida a tiempo: el comprobante no se aplicó a este cobro.',
                   receipt_rejection_code      = 'OTRO',
                   receipt_rejected_at         = now(),
                   rejected_receipt_url        = COALESCE(receipt_url, rejected_receipt_url),
                   receipt_url                 = NULL,
                   receipt_submitted_at        = NULL,
                   payment_date                = CASE WHEN v_estado = 'partial' THEN payment_date ELSE NULL END,
                   receipt_image_sha256        = NULL,
                   receipt_image_sha256_source = NULL,
                   ocr_reference               = NULL,
                   receipt_reference_norm      = NULL,
                   ocr_amount = NULL, ocr_currency = NULL, ocr_date = NULL, ocr_bank = NULL,
                   ocr_provider = NULL, ocr_destination = NULL, ocr_destination_name = NULL,
                   ocr_origin_name = NULL, ocr_time = NULL, ocr_raw_response = NULL,
                   receipt_verdict = NULL, receipt_verdict_reasons = NULL, receipt_verdict_at = NULL,
                   receipt_amount_confirmed = NULL, receipt_amount_confirmed_by = NULL,
                   receipt_amount_confirmed_at = NULL, receipt_amount_change_reason = NULL,
                   updated_at                  = now()
             WHERE id = v_p.id;
            PERFORM set_config('sportmaps.audit_nota', '', true);
            v_sueltos := v_sueltos + 1;
        ELSIF v_p.status = 'glosado' THEN
            -- Sin archivo (raro): vuelve a su estado previo como antes.
            PERFORM set_config('sportmaps.audit_nota', 'Glosa RATIFICADA automáticamente: venció el plazo de la aclaración', true);
            UPDATE public.payments SET status = public._pagos_estado_sin_comprobante(v_p), updated_at = now()
             WHERE id = v_p.id;
            PERFORM set_config('sportmaps.audit_nota', '', true);
        ELSE
            -- El cobro ya no estaba en revisión (p. ej. ya se pagó por otro
            -- camino): no se toca y NO se le dice a la familia que sigue pendiente.
            CONTINUE;
        END IF;

        v_dest := v_p.parent_id;
        IF v_dest IS NOT NULL THEN
            INSERT INTO public.notifications (user_id, school_id, title, message, type, link)
            VALUES (v_dest, g.school_id,
                    'Tu pago sigue pendiente',
                    'No recibimos tu aclaración a tiempo, así que el pago sigue pendiente. Comunícate con la escuela para regularizarlo.',
                    'glosa', '/my-payments');
        END IF;
    END LOOP;

    RAISE NOTICE '[ratify_expired_glosas] fecha=% ratificadas=% comprobantes_sueltos=%', v_today, v_count, v_sueltos;
    RETURN jsonb_build_object('run_date', v_today, 'ratified', v_count, 'receipts_released', v_sueltos);
END;
$function$;

-- Igual que la viva: solo service_role (cron / BFF).
REVOKE ALL ON FUNCTION public.ratify_expired_glosas() FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. reopen_glosa: no reabre si el comprobante ya se soltó (R1/R2, H2) y fija
--    el actor del log (INV5)
-- ─────────────────────────────────────────────────────────────────────────────
-- Copia de la viva (sin cambios desde 20261015…) con: el cobro tiene que seguir
-- ABIERTO y con su comprobante pegado. Desde v3 la RATIFICADA suelta el
-- comprobante (archivo a rejected_receipt_url, huella libre): reabrir ponía
-- 'glosado' a un cobro SIN comprobante y la ACEPTADA lo pagaba completo con la
-- plata de nadie (R1/R2). Si la familia todavía tiene el comprobante, lo vuelve
-- a enviar y entra por la revisión normal (el libro valida que no se reuse).
CREATE OR REPLACE FUNCTION public.reopen_glosa(p_actor uuid, p_glosa_id uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_school_id  uuid;
    v_status     text;
    v_payment_id uuid;
    v_parent_id  uuid;
    v_days       int;
    v_today      date := (now() AT TIME ZONE 'America/Bogota')::date;
    v_p          public.payments%ROWTYPE;
BEGIN
    IF p_note IS NULL OR btrim(p_note) = '' THEN
        RAISE EXCEPTION 'La nota de reapertura es obligatoria' USING ERRCODE = '22023';
    END IF;
    SELECT school_id, status, payment_id INTO v_school_id, v_status, v_payment_id
    FROM public.payment_glosas WHERE id = p_glosa_id;
    IF v_school_id IS NULL THEN
        RAISE EXCEPTION 'Glosa no encontrada' USING ERRCODE = '02000';
    END IF;
    IF NOT public._glosa_actor_is_admin(p_actor, v_school_id) THEN
        RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_p FROM public.payments WHERE id = v_payment_id FOR UPDATE;
    SELECT status INTO v_status FROM public.payment_glosas WHERE id = p_glosa_id FOR UPDATE;
    IF v_status <> 'RATIFICADA' THEN
        RAISE EXCEPTION 'Solo se puede reabrir una glosa RATIFICADA (actual: %)', v_status
            USING ERRCODE = '22023';
    END IF;
    IF v_p.id IS NULL OR v_p.receipt_url IS NULL
       OR v_p.status NOT IN ('pending', 'overdue', 'partial', 'awaiting_approval', 'glosado') THEN
        RAISE EXCEPTION 'glosa_no_reabrible: el comprobante ya se soltó del cobro o el cobro ya no está abierto (%); pide a la familia que lo envíe de nuevo',
            COALESCE(v_p.status, 'sin cobro') USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(glosa_response_days, 5) INTO v_days
    FROM public.school_settings WHERE school_id = v_school_id;

    UPDATE public.payment_glosas
    SET status = 'GLOSADA',
        responds_by = v_today + COALESCE(v_days, 5),
        resolution_note = p_note,
        resolved_at = NULL, resolved_by = NULL, responded_at = NULL,
        reminder_sent_at = NULL, ratify_email_sent_at = NULL,
        updated_at = now()
    WHERE id = p_glosa_id;

    -- INV5: el BFF entra con service_role; el log dice quién reabrió.
    PERFORM set_config('sportmaps.actor', p_actor::text, true);
    PERFORM set_config('sportmaps.audit_nota', left('Glosa reabierta: ' || btrim(p_note), 300), true);
    UPDATE public.payments SET status = 'glosado', updated_at = now()
    WHERE id = v_payment_id;
    PERFORM set_config('sportmaps.audit_nota', '', true);
    PERFORM set_config('sportmaps.actor', '', true);

    v_parent_id := v_p.parent_id;
    PERFORM public._glosa_notify(
        v_parent_id, v_school_id,
        'Reabrimos tu aclaración',
        'Reabrimos la aclaración de tu comprobante. Ábrela para responder de nuevo.',
        '/my-payments'
    );
END;
$function$;

-- Igual que la viva: solo service_role (el BFF valida el JWT y pasa p_actor).
REVOKE ALL ON FUNCTION public.reopen_glosa(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_glosa(uuid, uuid, text) TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. M3: quién administra glosas = quién administra pagos (user_admin_school_ids)
-- ─────────────────────────────────────────────────────────────────────────────
-- La viva aceptaba solo owner/admin; aprobar, rechazar y mover ya aceptaban
-- también school_admin / super_admin (rol de escuela) y el dueño en
-- schools.owner_id. Se alinea con user_admin_school_ids() pero por p_actor (el
-- BFF entra con service_role). NO amplía a nadie que no pueda ya aprobar o
-- rechazar pagos de esa escuela: es el mismo conjunto, más platform admins
-- activos (que ya estaban). Coach, parent y athlete siguen fuera.
CREATE OR REPLACE FUNCTION public._glosa_actor_is_admin(p_actor uuid, p_school_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
    SELECT p_actor IS NOT NULL AND (
        EXISTS (
            SELECT 1 FROM public.school_members
             WHERE profile_id = p_actor
               AND school_id = p_school_id
               AND role IN ('owner', 'admin', 'school_admin', 'super_admin')
               AND status = 'active')
     OR EXISTS (SELECT 1 FROM public.schools s WHERE s.id = p_school_id AND s.owner_id = p_actor)
     OR EXISTS (SELECT 1 FROM public.platform_admins WHERE profile_id = p_actor AND is_active = true));
$function$;

REVOKE ALL ON FUNCTION public._glosa_actor_is_admin(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._glosa_actor_is_admin(uuid, uuid) TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. Historial de un comprobante (hoja de aprobación)
-- ─────────────────────────────────────────────────────────────────────────────
-- Lo que el LIBRO sabe del comprobante de un cobro (el que tiene hoy, o el
-- último rechazado): valor, cuánto acreditó, cuánto queda y cada movimiento
-- (aprobado, abono, movido, rechazado…) con el cobro, si es de la misma familia
-- y quién lo hizo. Solo la administración de la escuela del cobro.
CREATE OR REPLACE FUNCTION public.historial_comprobante(p_payment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    o       public.payments%ROWTYPE;
    v_sha   text;
    v_ref   text;
    v_url   text;
    v_fam   text;
    v_llaves text[];
    v_valor numeric;
    v_neto  numeric;
    v_movs  jsonb;
    v_k     text[];
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'no_autenticado' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO o FROM public.payments WHERE id = p_payment_id;
    IF NOT FOUND OR NOT (o.school_id = ANY (public.user_admin_school_ids()) OR COALESCE(public.is_platform_admin(), false)) THEN
        RAISE EXCEPTION 'sin_permiso' USING ERRCODE = '42501';
    END IF;

    v_sha := o.receipt_image_sha256;
    v_ref := public._libro_ref(o.ocr_reference, o.receipt_reference_norm);
    v_url := COALESCE(o.receipt_url, o.rejected_receipt_url);
    v_fam := public._libro_familia(o);
    v_llaves := public._libro_llaves(o);
    IF v_sha IS NULL AND v_ref IS NULL AND v_url IS NULL THEN
        RETURN jsonb_build_object('valor', NULL, 'acreditado', 0, 'disponible', NULL, 'movimientos', '[]'::jsonb);
    END IF;

    v_valor := CASE WHEN o.receipt_url IS NOT NULL THEN public._libro_valor(o) END;
    v_neto  := public._libro_neto(o.school_id, v_sha, v_ref, v_url);
    -- v6 (N1): los movimientos de TODO el grupo del comprobante.
    v_k     := public._libro_grupo_llaves(o.school_id, v_sha, v_ref, v_url);

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'fecha', l.created_at, 'motivo', l.motivo, 'monto', l.monto,
               'sin_comprobante', l.sin_comprobante,
               'cobro_id', l.payment_id, 'este_cobro', l.payment_id = o.id,
               'concepto', p.concept,
               -- v5: familia por las llaves ACTUALES de cada cobro (no la
               -- etiqueta guardada): una fusión o una cuenta reclamada no
               -- pinta «otra familia».
               -- v6 (N3): el teléfono de perfil no une dos cuentas.
               'misma_familia', l.familia = v_fam OR public._libro_misma_familia(public._libro_llaves_cobro(l.payment_id, l.familia), v_llaves),
               'valor_comprobante', l.valor_comprobante,
               'actor', pr.full_name, 'nota', l.nota)
             ORDER BY l.id), '[]'::jsonb)
      INTO v_movs
      FROM (SELECT * FROM public.payment_receipt_ledger x
             WHERE x.school_id = o.school_id
               AND (   x.receipt_image_sha256 = ANY (ARRAY(SELECT substr(k, 5) FROM unnest(v_k) k WHERE k LIKE 'sha:%'))
                    OR x.referencia           = ANY (ARRAY(SELECT substr(k, 5) FROM unnest(v_k) k WHERE k LIKE 'ref:%'))
                    OR x.receipt_url          = ANY (ARRAY(SELECT substr(k, 5) FROM unnest(v_k) k WHERE k LIKE 'url:%'))
                    OR (x.payment_id = o.id AND x.sin_comprobante))
             ORDER BY x.id DESC LIMIT 50) l
      LEFT JOIN public.payments p  ON p.id = l.payment_id
      LEFT JOIN public.profiles pr ON pr.id = l.actor;

    RETURN jsonb_build_object(
        'valor', v_valor,
        'acreditado', v_neto,
        'disponible', CASE WHEN v_valor IS NOT NULL THEN GREATEST(v_valor - v_neto, 0) END,
        'movimientos', v_movs);
END;
$$;

REVOKE ALL ON FUNCTION public.historial_comprobante(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.historial_comprobante(uuid) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10. H5: el archivo de una familia no queda legible para otra al moverlo
-- ─────────────────────────────────────────────────────────────────────────────
-- La policy «Parents can view own payment receipts via DB 18eicde_0» dejaba
-- descargar cualquier archivo que estuviera en receipt_url de un cobro propio:
-- al mover el comprobante de fam1 al cobro de fam2, fam2 bajaba el archivo de
-- fam1. Ahora vale solo si el libro no registra ese archivo en OTRA familia
-- (el mover deja el evento 'retirado' con la familia del origen). Los archivos
-- que la familia subió (su carpeta {uid}/…) los sigue viendo por «Users can
-- view own payment receipts». Helper de policy: SECURITY DEFINER + EXECUTE para
-- authenticated (la policy corre con el rol de quien consulta).
CREATE OR REPLACE FUNCTION public._comprobante_visible_para_familia(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    -- v5: «otra familia» por las llaves ACTUALES de cada cobro (como el libro).
    SELECT EXISTS (
        SELECT 1 FROM public.payments p
         WHERE p.receipt_url = p_name
           AND p.parent_id = auth.uid()
           AND NOT EXISTS (SELECT 1 FROM public.payment_receipt_ledger l
                            WHERE l.school_id = p.school_id
                              AND l.receipt_url = p_name
                              AND l.familia IS DISTINCT FROM public._libro_familia(p)
                              -- v6 (N3): el teléfono de perfil no une dos cuentas.
                              AND NOT public._libro_misma_familia(public._libro_llaves_cobro(l.payment_id, l.familia), public._libro_llaves(p))));
$$;

REVOKE ALL ON FUNCTION public._comprobante_visible_para_familia(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._comprobante_visible_para_familia(text) TO authenticated;

DROP POLICY IF EXISTS "Parents can view own payment receipts via DB 18eicde_0" ON storage.objects;
CREATE POLICY "Parents can view own payment receipts via DB 18eicde_0" ON storage.objects
    FOR SELECT TO authenticated
    -- rls-lint: ok (la llamada depende de objects.name: no hay initplan posible)
    USING (bucket_id = 'payment-receipts' AND public._comprobante_visible_para_familia(objects.name));

COMMIT;
