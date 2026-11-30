-- =============================================================================
-- 20261127130504_pagos_aprobacion_abono_saldo_a_favor_y_auditoria.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-11-27   Versión anterior: 20261126161937
-- Objetivo: arreglos de plata del incidente Monster (11-18/20) y de las cuatro
-- auditorías de pagos seguros del 11-27. v4: LIBRO DE COMPROBANTES.
--
-- DIAGNÓSTICO (cuarta auditoría, contable + atacante): todos los huecos (A1–A5,
-- B1–B2, R1–R2, D1, C1, H1) venían de que NO había un registro durable de qué
-- comprobante ya acreditó qué cobro: receipt_url, huella, referencia, lectura,
-- confirmado y receipt_submitted_at se sueltan o se reescriben, y los cálculos
-- (_comprobante_lo_recibido, v_antes del saldo a favor, B1′ del mover) se
-- engañaban con columnas mutables.
--
--   0. LIBRO payment_receipt_ledger (append-only). Una fila por cada peso que un
--      comprobante acredita (+) o deja de acreditar (−), con la huella del
--      comprobante (sha256 de la imagen, referencia normalizada, receipt_url como
--      dato), su valor, la familia del cobro, el motivo y el actor.
--      · Sin UPDATE/DELETE/TRUNCATE (trigger), sin escritura para ningún rol
--        cliente ni para service_role: solo funciones SECURITY DEFINER.
--      · Lectura: staff/administración de la escuela (RLS) y platform admin.
--      · LO ESCRIBE UN SOLO TRIGGER (trg_payments_libro_comprobantes, AFTER
--        INSERT/UPDATE de payments): cubre TODOS los caminos que acreditan
--        (núcleo aprobar_comprobante*, auto_approve_payment, resolve_glosa
--        ACEPTADA, el UPDATE directo del front viejo/PWA, register_manual_*, el
--        bot, saldo a favor) y todos los reversos (anular, rechazar el pago,
--        despagar, mover). El trigger VALIDA antes de escribir: si el
--        comprobante (por sha, referencia o archivo: cualquiera que coincida) ya
--        acreditó su valor, o ya pagó a OTRA familia, la sentencia falla con
--        comprobante_ya_acreditado / comprobante_otra_familia y no se acredita.
--      · «Comprobante en juego»: la plata que sube en un UPDATE se atribuye al
--        comprobante de la fila solo si el comprobante estaba EN REVISIÓN
--        (awaiting_approval/glosado), si cambió en ese mismo UPDATE (archivo,
--        huella o referencia) o si el cobro se crea así (INSERT). Un overdue que
--        la escuela marca pagado con el archivo viejo pegado no se le cobra al
--        archivo viejo (es decisión de la escuela: efectivo / resto).
--      · La escuela puede acreditar MÁS que el comprobante solo por el camino
--        explícito del núcleo (confirma pago completo / abono mayor), que deja
--        una autorización de un solo uso en payment_receipt_ledger_autorizacion
--        (tabla sin acceso para nadie salvo el dueño): el trigger anota ese
--        exceso como «otro_medio», sin huella. Sin GUC: un GUC no autoriza plata.
--      · Backfill (sección 0b): lo YA acreditado hoy (cobros vivos con
--        amount_paid > 0 y comprobante, fuera de efectivo/pasarela/saldo) entra
--        como motivo 'backfill' en la MISMA transacción, antes de los triggers.
--        Las inconsistencias preexistentes NO se corrigen: quedan a la vista
--        (invariantes_prod.sql).
--
--   1. AUDITORÍA. payment_audit_logs.changed_by = auth.uid(); sin sesión, el
--      actor que fijó la RPC (GUC sportmaps.actor, solo ETIQUETA del log); si
--      no, quien aprobó o rechazó. Backfill de school_id e índice.
--
--   2. N1 — VALOR CONFIRMADO VIGENTE (sin cambios desde v3): el confirmado solo
--      vale para SU comprobante; trg_zzzzz_payments_comprobante_vigente limpia
--      lectura/confirmado al entrar o salir un comprobante.
--
--   3. SALDO A FAVOR solo del SOBRANTE REAL SEGÚN EL LIBRO: valor del
--      comprobante − lo que el libro ya le acreditó (incluida esta aprobación) −
--      lo que deben los cobros del grupo aún en revisión. C1: si el cobro que lo
--      originó se anula/despaga/reembolsa, el saldo a favor se REVIERTE
--      (payment_adjustments kind 'reversion', no se borra) y los cobros donde ya
--      se consumió quedan en requires_review con nota.
--
--   4. Pronto pago: el tope se recalcula SIEMPRE en el servidor (sin el GUC
--      sportmaps.pronto_pago_validado de v3, M2), con la fecha en que llegó el
--      comprobante, y sobre la base SIN mora (H1 contable: amount − late_fee_amount).
--
--   5. aprobar_comprobante_nucleo: permisos ANTES de bloquear (M1; mismo error
--      para «no existe» y «sin permiso»: sin oráculo); lo recibido y lo ya
--      acreditado salen del LIBRO (incluye lo acreditado en ESTE cobro con ese
--      comprobante: A1/A4); comprobante_ya_acreditado si no queda nada.
--
--   6. fn_guard_payments_client (H1 atacante): un cliente que no es
--      administración solo pasa un cobro a awaiting_approval con un archivo NUEVO,
--      y ese archivo no puede ser uno que el libro ya tiene acreditado.
--
--   7. auto_approve_payment: no aprueba (devuelve false, lo decide una persona)
--      si el libro dice que el comprobante ya no cubre o pagó a otra familia.
--
--   8. admin_unpay_invoiced_payment: despagar vuelve amount_paid a NULL (el
--      libro registra el reverso 'despago'); antes dejaba la plata «pagada» en
--      un cobro pendiente.
--
--   9. wa_bandeja_cerrar_por_pago (N2, sin cambios desde v3).
--
-- v5 (quinta auditoría, contable A1–A6 + bloqueos legítimos B1–B6; atacante
-- A1–A5):
--   · CARRERAS (contable A1 / atacante A2): el trigger del libro toma
--     pg_advisory_xact_lock por cada llave del comprobante (escuela+sha,
--     escuela+referencia, escuela+archivo) en ORDEN FIJO (_libro_candados) ANTES
--     de leer el libro. El núcleo, el mover, register_manual_*, auto_approve y
--     resolve_glosa toman los MISMOS candados en el mismo orden antes del de la
--     fila. Dos sesiones que acreditan el mismo comprobante (mismo sha, o la
--     misma referencia escrita distinto, o el mismo archivo) se serializan y la
--     segunda ve lo que la primera acreditó.
--   · MÉTODO/CANAL (atacante A1/A4): _libro_excluido decide SOLO con datos que
--     escribe el servidor o la administración (provider_transaction_id,
--     wompi_*, cash_session_id, canal 'cash'/'saldo_a_favor'); payment_method ya
--     no cuenta. La guarda ignora método y canal de quien no administra (solo
--     'transfer'/'other' al crear; 'transfer' al subir un archivo nuevo) y el
--     staff sin administración no fija pronto pago. El núcleo aprueba un
--     comprobante SIEMPRE como transferencia. auto_approve_payment no aprueba si
--     el método no es NULL/transfer.
--   · FAMILIA (B5/B6): «otra familia» se decide con las LLAVES ACTUALES de cada
--     cobro (_libro_llaves: acudiente/adulto con cuenta, ficha, hijo y los
--     teléfonos de la familia —misma regla que _wa_identidades_por_telefono de
--     130507—), no con la etiqueta guardada en el libro: una fusión de
--     identidades o una cuenta reclamada ya no bloquea. En caminos de la
--     ADMINISTRACIÓN, si las familias no son CLARAMENTE distintas (alguna sin
--     cuenta), se acredita y el cobro queda en revisión con nota; el bloqueo
--     duro queda para familias con cuenta y sin ninguna llave en común.
--   · AUTORIZACIÓN EXPLÍCITA en un solo statement (B1/B3/B4): si la
--     administración (sesión) escribe en la MISMA sentencia el valor del
--     comprobante (receipt_amount_confirmed) con su nota
--     (receipt_amount_change_reason), lo que pase de ese valor entra como
--     «otro_medio» con la nota. Así el modal «Registrar pago» y
--     register_manual_* registran «dos transferencias / resto en efectivo». Sin
--     nota, el front viejo/PWA recibe un mensaje claro que lo manda a la hoja.
--   · A3 anular→reactivar: un cobro anulado/rechazado que vuelve a tener plata
--     pone su comprobante EN JUEGO (el libro lo vuelve a acreditar o lo frena).
--   · A4 borrado: trigger AFTER DELETE en payments reversa en el libro (motivo
--     'borrado') lo que el cobro tenía acreditado: el borrado total de usuario
--     (que borra sus cobros en cascada) no deja plata huérfana ni bloquea el
--     re-registro.
--   · A2 backfill: al comprobante actual, como máximo su valor (repartido en el
--     grupo que comparte el archivo); el resto entra SIN huella (motivo
--     'backfill', «abonos anteriores sin huella»).
--   · A5: register_manual_* escribe la lectura/huella en el MISMO UPDATE que la
--     plata (antes llegaba en un segundo UPDATE y el libro no la veía).
--   · A6: revertir un saldo a favor ya consumido no deja disponible negativo: lo
--     consumido queda como saldo explícito «consumido antes de revertir» y los
--     cobros que lo usaron, en revisión con nota.
--   · admin_unpay conserva los abonos hechos con OTRO comprobante.
--   · Índice payments (school_id, receipt_url) (rendimiento: v_cubiertos y
--     _libro_valor recorrían los cobros de la escuela por cada aprobación).
--   · Policy del libro: lectura solo de la administración (como el historial).
--   · Sin EXECUTE para service_role en los helpers internos del libro y del
--     saldo a favor (el BFF no los llama: verificado con grep el 11-27).
--
-- v6 (sexta auditoría, contable + atacante interno, N1–N9):
--   · N1 GRUPO DE COMPROBANTE (identidad TRANSITIVA). Tabla
--     payment_receipt_grupo_llave (escuela, llave → grupo): toda llave (sha,
--     referencia normalizada, archivo) de una fila del libro que acredita queda
--     en un grupo; una llave nueva que coincide con una de un grupo se une a él;
--     si une dos grupos se FUSIONAN (payment_receipt_grupo_fusion lo registra).
--     Lo escribe un trigger BEFORE INSERT del propio libro (todos los caminos:
--     trigger de payments, backfill, mover). Neto, valor, otras familias,
--     historial y candados operan por GRUPO: el hermano «cubierto» (solo
--     archivo) y la copia por otra ruta (referencia escrita distinto) son EL
--     MISMO comprobante. Además, las llaves de un archivo incluyen el sha y la
--     referencia de los cobros de la escuela con ese mismo archivo (el bot cubre
--     cobros copiando solo el archivo), y wa_cubrir_cobros_con_comprobante copia
--     también la referencia normalizada (el sha no: índice único).
--     Candados: las llaves (orden fijo) y luego el candado de cada GRUPO que
--     resulten (orden fijo, re-resuelto hasta que no cambie).
--   · N2 huellas de pasarela/caja (provider_transaction_id, wompi_*,
--     cash_session_id, reconciliation_status): ningún cliente que no administre
--     (staff/coach incluidos, INSERT y UPDATE) las escribe; _libro_excluido no
--     saca del libro un comprobante EN REVISIÓN por una huella de pasarela que
--     ya estaba (solo si llega en la misma sentencia: webhook / caja); el núcleo
--     las limpia al aprobar un comprobante (queda en la nota).
--   · N3 el teléfono de PERFIL (ptel:) no une dos cuentas: el teléfono solo une
--     una identidad sin cuenta (ficha, hijo sin acudiente) con una cuenta o con
--     otra sin cuenta. Fuera de la administración (bot, auto_approve) la familia
--     se decide SIN teléfonos (cuenta, hijo, ficha). En la administración, dos
--     cuentas que solo comparten el celular de perfil son familia DUDOSA: se
--     acredita (dentro del valor del grupo) y el cobro queda en revisión con
--     nota (no bloqueo duro: la mamá con cuenta de acudiente y de atleta, B5).
--   · N4 backfill: cobros en awaiting_approval/glosado con abonos previos → lo
--     abonado entra SIN huella; el comprobante en revisión queda sin acreditar.
--   · N5 valor de un comprobante para reuso = el MÁXIMO leído/confirmado del
--     grupo: bajar el confirmado con una nota no libera valor (el «otro medio»
--     solo es lo que pasa del máximo).
--   · N6 aprobar_comprobante_nucleo devuelve revision_familia + nota_revision.
--   · N7 borrar el cobro que originó un saldo a favor ya consumido: mismo
--     tratamiento que A6 (consumo explícito + revisión) ANTES de la cascada.
--   · N8 la unión de grupos solo corre en filas que acreditan (monto > 0): los
--     eventos y reversos no toman candados. Runbook: docs/runbook-libro-comprobantes.md.
--
-- v7 (séptima auditoría, N10–N12):
--   · N10 VALOR PARA REUSO solo de filas del libro que ACREDITARON (monto > 0,
--     motivo aprobacion / backfill / glosa_aceptada, con comprobante): nunca de
--     eventos (rechazo, ratificada, retirado), reversos, saldo a favor ni «otro
--     medio». Si el grupo ya acreditó, su valor es el de esas filas (una lectura
--     nueva de OTRO archivo con la misma referencia no lo sube); si no, el mayor
--     LEÍDO del grupo (lecturas, no confirmaciones de otros cobros). Una
--     confirmación de la escuela cuenta solo para SU cobro (valor_confirmado,
--     trazada en el libro). N5 sigue cerrado: el valor es el máximo de las filas
--     que acreditaron y bajar el confirmado no lo baja.
--   · N10 saldo a favor con el valor del comprobante de ESE cobro (su lectura, o
--     el confirmado de la escuela con nota), no el del grupo.
--   · N11 llaves viejas limpiadas donde nacen: reject_payment_receipt suelta
--     también receipt_reference_norm; wa_cubrir_cobros_con_comprobante deja en
--     los cubiertos sha y ocr_reference NULL y la referencia del principal o
--     NULL; register_manual_* limpia sha/referencia propios de los cobros que
--     reciben un archivo nuevo sin su lectura; el mover (130509) limpia la
--     huella del destino cuando no la mueve. _libro_llaves_ext toma la
--     referencia de OTRO cobro con el mismo archivo solo si ese cobro tiene
--     lectura propia (sha u ocr_reference): una referencia suelta (copiada o de
--     un rechazo) no arrastra el grupo de otro comprobante.
--   · Índice idx_payments_school_receipt_url ANTES del backfill.
--   · Referencia normalizada (regla del libro, la misma que debe usar el BFF):
--     upper(regexp_replace(ref, '[^0-9A-Za-z]', '', 'g')), y menos de 6
--     caracteres no identifica (NULL). Ver _libro_ref.
--
-- v8 (octava auditoría, D1–D3; cambios quirúrgicos):
--   · D1 (regresión de N11): wa_cubrir_cobros_con_comprobante y
--     register_manual_payments_nucleo/_familia, en el cobro que recibe un
--     archivo NUEVO sin su lectura, limpian TAMBIÉN la lectura vieja (ocr_*,
--     receipt_verdict*, receipt_amount_confirmed*), como el mover (130509 (d)).
--     Al poner sha/ocr_reference en NULL en el mismo UPDATE, el trigger
--     comprobante_vigente ya no reconocía «archivo nuevo con la lectura vieja» y
--     esa lectura (p. ej. un pantallazo editado devuelto a pendiente) entraba al
--     valor de reuso y al saldo a favor.
--   · D2 _libro_valor_reuso_k: el valor de reuso sale solo de acreditaciones
--     VIGENTES (el cobro tiene neto > 0 en el libro con llaves del grupo). Si se
--     reversaron todas (anular, rechazar el pago, despagar, admin_unpay, mover,
--     borrar), el grupo vuelve a «sin valor fijado» y la siguiente acreditación
--     toma la lectura nueva.
--   · D3 una lectura que NO es del servidor no fija valor de reuso por encima de
--     lo que se acredita con ella, salvo nota (≥ 5 caracteres) trazada en la
--     fila del libro:
--       - «Registrar pago» (lectura del navegador en p_receipt_fields): tope =
--         lo que el registro acredita con ese comprobante (+ lo que ya tenía);
--       - la administración escribiendo la lectura desde el navegador (OCR del
--         cliente al subir o PATCH de ocr_amount): fn_guard_payments_client la
--         marca receipt_image_sha256_source = 'admin_lectura'; al acreditar, tope
--         = lo que el grupo acredita con esta aprobación + lo que deben los
--         cubiertos en revisión; sin nota no deja saldo a favor (revisión).
--     El valor guardado en la fila es el tope; nunca BAJA el valor de reuso de
--     un grupo que ya tenía acreditaciones vigentes (es un máximo).
--
-- Definiciones de partida: las VIVAS el 2026-11-27 (pg_get_functiondef).
-- NO APLICADA. Ensayo: scratchpad/pagos-v8/ensayo_pagos_seguros_v8.sql (ROLLBACK).
-- =============================================================================
-- Recordatorios (CLAUDE.md): search_path fijo; GRANT/REVOKE explícitos; las
-- funciones de trigger y los helpers sin EXECUTE para nadie; estados con
-- text + CHECK; policies con helpers envueltos.
-- =============================================================================

BEGIN;

-- DROP/CREATE TRIGGER sobre payments (tabla caliente) pide AccessExclusiveLock:
-- por debajo de deadlock_timeout para fallar con 55P03 reintentable en vez de
-- colgar la app. Si falla, volver a correrlo.
SET LOCAL lock_timeout = '900ms';

-- ─────────────────────────────────────────────────────────────────────────────
-- 0. Libro de comprobantes
-- ─────────────────────────────────────────────────────────────────────────────
-- payment_id sin FK a propósito: el libro es append-only y no puede bloquear el
-- borrado total de un usuario (payments ON DELETE CASCADE en otras tablas).
CREATE TABLE IF NOT EXISTS public.payment_receipt_ledger (
    id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    school_id            uuid        NOT NULL,
    payment_id           uuid        NOT NULL,
    familia              text        NOT NULL,
    receipt_image_sha256 text,
    referencia           text,
    receipt_url          text,
    valor_comprobante    numeric(14,2),
    monto                numeric(14,2) NOT NULL,
    motivo               text        NOT NULL,
    sin_comprobante      boolean     NOT NULL DEFAULT false,
    actor                uuid,
    nota                 text,
    created_at           timestamptz NOT NULL DEFAULT now(),
    -- v6 (N1): grupo del comprobante al escribir la fila (informativo: si luego
    -- se fusiona, manda payment_receipt_grupo_llave).
    grupo                bigint,
    -- v7 (N10): valor_comprobante = lo que el LIBRO cree que vale el comprobante
    -- para REUSO (lecturas y filas que acreditaron; nunca una confirmación de la
    -- escuela). valor_confirmado = el valor que la escuela confirmó para ESE
    -- cobro cuando pasa de valor_comprobante: cuenta solo para ese cobro y queda
    -- trazado aquí (NULL si no hubo confirmación por encima).
    valor_confirmado     numeric(14,2),
    CONSTRAINT prl_motivo_check CHECK (motivo IN (
        'backfill', 'aprobacion', 'glosa_aceptada', 'saldo_a_favor', 'otro_medio',
        'anulacion', 'despago', 'reembolso', 'mover', 'reverso', 'borrado',
        'rechazo', 'ratificada', 'retirado')),
    -- Los eventos (rechazo, ratificada, retirado) no mueven plata; el resto sí.
    CONSTRAINT prl_monto_check CHECK (
        (motivo IN ('rechazo', 'ratificada', 'retirado')) = (monto = 0)),
    CONSTRAINT prl_signo_check CHECK (
        monto >= 0 OR motivo IN ('anulacion', 'despago', 'reembolso', 'mover', 'reverso', 'borrado')),
    CONSTRAINT prl_huella_check CHECK (
        sin_comprobante OR receipt_image_sha256 IS NOT NULL OR referencia IS NOT NULL OR receipt_url IS NOT NULL),
    CONSTRAINT prl_nota_check CHECK (nota IS NULL OR length(nota) <= 500)
);

COMMENT ON TABLE public.payment_receipt_ledger IS
    'Libro append-only de lo que cada comprobante acreditó (+) o dejó de acreditar (−). Lo escribe solo trg_payments_libro_comprobantes (20261127130504).';

CREATE INDEX IF NOT EXISTS idx_prl_school_sha ON public.payment_receipt_ledger (school_id, receipt_image_sha256)
    WHERE receipt_image_sha256 IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prl_school_ref ON public.payment_receipt_ledger (school_id, referencia)
    WHERE referencia IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prl_school_url ON public.payment_receipt_ledger (school_id, receipt_url)
    WHERE receipt_url IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prl_payment ON public.payment_receipt_ledger (payment_id, id);

ALTER TABLE public.payment_receipt_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_receipt_ledger FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payment_receipt_ledger TO authenticated, service_role;

-- v5 (atacante, B6): solo la ADMINISTRACIÓN de la escuela (como el historial
-- y la hoja de aprobación). Un coach ve los cobros, no qué familia pagó qué
-- con qué comprobante.
DROP POLICY IF EXISTS prl_select_staff ON public.payment_receipt_ledger;
DROP POLICY IF EXISTS prl_select_admin ON public.payment_receipt_ledger;
CREATE POLICY prl_select_admin ON public.payment_receipt_ledger
    FOR SELECT TO authenticated
    USING (school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
           OR (SELECT public.is_platform_admin()));

-- Inmutable: ni UPDATE, ni DELETE, ni TRUNCATE (tampoco el dueño).
CREATE OR REPLACE FUNCTION public.fn_payment_receipt_ledger_inmutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'LIBRO_INMUTABLE: payment_receipt_ledger no admite %; los reversos son filas nuevas', TG_OP
        USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.fn_payment_receipt_ledger_inmutable() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_prl_inmutable ON public.payment_receipt_ledger;
CREATE TRIGGER trg_prl_inmutable
    BEFORE UPDATE OR DELETE ON public.payment_receipt_ledger
    FOR EACH ROW EXECUTE FUNCTION public.fn_payment_receipt_ledger_inmutable();
DROP TRIGGER IF EXISTS trg_prl_inmutable_truncate ON public.payment_receipt_ledger;
CREATE TRIGGER trg_prl_inmutable_truncate
    BEFORE TRUNCATE ON public.payment_receipt_ledger
    FOR EACH STATEMENT EXECUTE FUNCTION public.fn_payment_receipt_ledger_inmutable();

-- Autorización de un solo uso, escrita por una RPC SECURITY DEFINER y
-- consumida por el trigger en la MISMA transacción (txid):
--   'otro_medio'      la escuela confirmó, por el camino explícito del núcleo,
--                     que llegó MÁS plata que la del comprobante (el resto por
--                     otro medio);
--   'administracion'  la operación la hace la administración aunque entre con
--                     service_role (resolve_glosa: el BFF validó p_actor): ante
--                     una familia dudosa, revisión en vez de bloqueo.
CREATE TABLE IF NOT EXISTS public.payment_receipt_ledger_autorizacion (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    payment_id  uuid        NOT NULL,
    txid        bigint      NOT NULL,
    tipo        text        NOT NULL DEFAULT 'otro_medio',
    monto       numeric(14,2) NOT NULL DEFAULT 0,
    nota        text,
    actor       uuid,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT prla_tipo_check CHECK (tipo IN ('otro_medio', 'administracion')),
    CONSTRAINT prla_monto_check CHECK (monto >= 0 AND (tipo <> 'otro_medio' OR monto > 0))
);
CREATE INDEX IF NOT EXISTS idx_prla_payment_tx ON public.payment_receipt_ledger_autorizacion (payment_id, txid);
ALTER TABLE public.payment_receipt_ledger_autorizacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_receipt_ledger_autorizacion FROM PUBLIC, anon, authenticated, service_role;

-- ── Ayudas del libro (sin EXECUTE para nadie: las llaman funciones SECURITY DEFINER) ──

-- Referencia normalizada: solo letras y dígitos, en mayúsculas; menos de 6
-- caracteres no identifica un comprobante (un «1234» chocaría entre familias).
-- v7: ESTA es la regla (el BFF debe normalizar igual para su rojo
-- REFERENCIA_DUPLICADA y para receipt_reference_norm): se quita TODO lo que no
-- sea [0-9A-Za-z] (espacios, guiones, puntos, barras, «#», tildes y letras con
-- tilde incluidas) y se pasa a mayúsculas. «A71.REF/445-566» → «A71REF445566».
CREATE OR REPLACE FUNCTION public._libro_ref(p_ocr_reference text, p_norm text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT CASE WHEN length(x) >= 6 THEN x END
      FROM (SELECT upper(regexp_replace(COALESCE(NULLIF(btrim(p_norm), ''), p_ocr_reference, ''),
                                        '[^0-9A-Za-z]', '', 'g')) AS x) s;
$$;

REVOKE ALL ON FUNCTION public._libro_ref(text, text) FROM PUBLIC, anon, authenticated, service_role;

-- Familia del cobro: el acudiente (o el adulto) con cuenta; si no, el teléfono
-- del acudiente de la ficha / del hijo sin cuenta; si no, el propio cobro.
CREATE OR REPLACE FUNCTION public._libro_familia(p public.payments)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT COALESCE(
        'p:' || COALESCE(p.parent_id,
                         (SELECT c.parent_id FROM public.children c WHERE c.id = p.child_id),
                         p.user_id)::text,
        (SELECT 'tel:' || NULLIF(right(regexp_replace(COALESCE(ua.guardian_phone, ua.phone, ''), '[^0-9]', '', 'g'), 10), '')
           FROM public.unregistered_athletes ua WHERE ua.id = p.unregistered_athlete_id),
        (SELECT 'tel:' || NULLIF(right(regexp_replace(COALESCE(c.parent_phone_temp, ''), '[^0-9]', '', 'g'), 10), '')
           FROM public.children c WHERE c.id = p.child_id),
        'u:' || p.unregistered_athlete_id::text,
        'c:' || p.child_id::text,
        'pay:' || p.id::text);
$$;

REVOKE ALL ON FUNCTION public._libro_familia(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- Plata acreditada HOY en un cobro (la que el libro tiene que poder explicar).
CREATE OR REPLACE FUNCTION public._libro_acreditado_fila(p public.payments)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT CASE
        WHEN p.status IN ('cancelled', 'rejected', 'failed', 'refunded') THEN 0
        WHEN p.status = 'paid'
            THEN GREATEST(COALESCE(p.amount_paid, p.amount - COALESCE(p.early_payment_discount_applied, 0)), 0)
        ELSE GREATEST(COALESCE(p.amount_paid, 0), 0)
    END;
$$;

REVOKE ALL ON FUNCTION public._libro_acreditado_fila(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- Plata que no es la de un comprobante: efectivo, pasarela, saldo a favor.
-- v5 (atacante A1): SOLO datos que escribe el servidor o la administración.
--   · provider_transaction_id / wompi_transaction_id / cash_session_id: el
--     cliente no los escribe (fn_guard_payments_client los bloquea).
--   · payment_channel 'cash' / 'saldo_a_favor': el canal lo fijan las RPC del
--     servidor (_saldo_a_favor_consumir, register_manual_*) o la administración
--     («Registrar pago» en efectivo); la guarda IGNORA el canal que mande quien
--     no administra.
--   · payment_method YA NO cuenta: un acudiente lo cambiaba con un PATCH a
--     'pse'/'card' y el libro dejaba de ver la aprobación de su comprobante.
CREATE OR REPLACE FUNCTION public._libro_excluido(p public.payments)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT COALESCE(p.payment_channel, '') IN ('saldo_a_favor', 'cash')
        OR p.provider_transaction_id IS NOT NULL
        OR p.wompi_transaction_id IS NOT NULL
        OR p.cash_session_id IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public._libro_excluido(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- ── v6 (N1): GRUPO DE COMPROBANTE ────────────────────────────────────────────
-- Una llave es 'sha:<sha256>', 'ref:<referencia normalizada>' o 'url:<archivo>',
-- siempre dentro de una escuela. Toda llave de una fila del libro que ACREDITA
-- (monto > 0, con comprobante) pertenece a UN grupo. Dos llaves del mismo grupo
-- son el mismo comprobante aunque nunca hayan aparecido juntas en una fila
-- (identidad transitiva: el hermano cubierto solo por el archivo y la copia que
-- llegó por otra ruta con la referencia escrita distinto).
-- Mutable a propósito (el libro es inmutable): al fusionar dos grupos se
-- re-apuntan las llaves del absorbido y la fusión queda en
-- payment_receipt_grupo_fusion. Sin acceso para ningún rol cliente ni para
-- service_role: solo funciones SECURITY DEFINER del libro.
CREATE SEQUENCE IF NOT EXISTS public.payment_receipt_grupo_seq;
REVOKE ALL ON SEQUENCE public.payment_receipt_grupo_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.payment_receipt_grupo_llave (
    school_id   uuid        NOT NULL,
    llave       text        NOT NULL,
    grupo       bigint      NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (school_id, llave),
    CONSTRAINT prgl_llave_check CHECK (llave ~ '^(sha|ref|url):.+')
);
CREATE INDEX IF NOT EXISTS idx_prgl_grupo ON public.payment_receipt_grupo_llave (grupo);
ALTER TABLE public.payment_receipt_grupo_llave ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_receipt_grupo_llave FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.payment_receipt_grupo_llave IS
    'Llave de comprobante (sha/ref/url por escuela) → grupo (mismo comprobante). La escribe el trigger trg_prl_grupo del libro (20261127130504 v6).';

CREATE TABLE IF NOT EXISTS public.payment_receipt_grupo_fusion (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    school_id        uuid        NOT NULL,
    grupo_destino    bigint      NOT NULL,
    grupo_absorbido  bigint      NOT NULL,
    llaves           text[],
    payment_id       uuid,
    actor            uuid,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_prgf_school ON public.payment_receipt_grupo_fusion (school_id, created_at);
ALTER TABLE public.payment_receipt_grupo_fusion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_receipt_grupo_fusion FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.payment_receipt_grupo_fusion IS
    'Fusiones de grupos de comprobante (una llave nueva unió dos grupos). Solo auditoría.';

-- Llaves de un comprobante, ampliadas: por cada 'url:' se agregan el sha y la
-- referencia de los cobros de la escuela que tienen ese MISMO archivo (el bot
-- cubre varios cobros copiando solo el archivo: el sha no se puede copiar por
-- el índice único uq_payments_school_receipt_hash). Ordenadas y sin repetir.
-- v7 (N11): solo llaves COHERENTES con ese archivo. El sha siempre (lo escribe
-- el sellado del archivo y las rutas que cambian el archivo lo sueltan). La
-- referencia solo si ese cobro tiene lectura propia (sha u ocr_reference): una
-- receipt_reference_norm suelta es una copia (cubierto por el bot, que ya
-- entra por el principal) o el resto de un comprobante rechazado, y arrastraba
-- el grupo de OTRO comprobante (A7-3/A7-4/A7-5).
CREATE OR REPLACE FUNCTION public._libro_llaves_ext(p_school uuid, p_llaves text[])
RETURNS text[]
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_k text[] := ARRAY(SELECT DISTINCT y FROM unnest(COALESCE(p_llaves, '{}'::text[])) y WHERE y ~ '^(sha|ref|url):.+');
    v_u text[];
BEGIN
    v_u := ARRAY(SELECT substr(y, 5) FROM unnest(v_k) y WHERE y LIKE 'url:%');
    IF p_school IS NOT NULL AND cardinality(v_u) > 0 THEN
        v_k := v_k || ARRAY(
            SELECT z.x
              FROM public.payments q
             CROSS JOIN LATERAL (VALUES ('sha:' || q.receipt_image_sha256),
                                        ('ref:' || CASE WHEN q.receipt_image_sha256 IS NOT NULL OR q.ocr_reference IS NOT NULL
                                                        THEN public._libro_ref(q.ocr_reference, q.receipt_reference_norm) END)) z(x)
             WHERE q.school_id = p_school AND q.receipt_url = ANY (v_u) AND z.x IS NOT NULL);
    END IF;
    RETURN ARRAY(SELECT DISTINCT x FROM unnest(v_k) x ORDER BY x);
END;
$$;

-- Llaves de un comprobante (sha, referencia normalizada, archivo) ampliadas.
CREATE OR REPLACE FUNCTION public._libro_llaves_k0(p_school uuid, p_sha text, p_ref text, p_url text)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT public._libro_llaves_ext(p_school, ARRAY['sha:' || p_sha, 'ref:' || p_ref, 'url:' || p_url]);
$$;

-- Cierre del comprobante: sus llaves + TODAS las llaves de los grupos a los que
-- pertenece alguna (un salto basta: los grupos se fusionan al escribir).
CREATE OR REPLACE FUNCTION public._libro_grupo_cerrar(p_school uuid, p_llaves text[])
RETURNS text[]
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_g bigint[];
BEGIN
    v_g := ARRAY(SELECT DISTINCT m.grupo FROM public.payment_receipt_grupo_llave m
                  WHERE m.school_id = p_school AND m.llave = ANY (COALESCE(p_llaves, '{}'::text[])));
    IF cardinality(v_g) = 0 THEN
        RETURN ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(p_llaves, '{}'::text[])) x WHERE x IS NOT NULL ORDER BY x);
    END IF;
    RETURN ARRAY(SELECT DISTINCT x
                   FROM (SELECT unnest(COALESCE(p_llaves, '{}'::text[]))
                         UNION ALL
                         SELECT m.llave FROM public.payment_receipt_grupo_llave m
                          WHERE m.school_id = p_school AND m.grupo = ANY (v_g)) s(x)
                  WHERE x IS NOT NULL ORDER BY x);
END;
$$;

CREATE OR REPLACE FUNCTION public._libro_grupo_llaves(p_school uuid, p_sha text, p_ref text, p_url text)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT public._libro_grupo_cerrar(p_school, public._libro_llaves_k0(p_school, p_sha, p_ref, p_url));
$$;

-- ¿La fila del libro (sha, ref, url) es de ese cierre de llaves?
CREATE OR REPLACE FUNCTION public._libro_fila_en(p_k text[], p_sha text, p_ref text, p_url text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT COALESCE(('sha:' || p_sha) = ANY (p_k), false)
        OR COALESCE(('ref:' || p_ref) = ANY (p_k), false)
        OR COALESCE(('url:' || p_url) = ANY (p_k), false);
$$;

-- Neto acreditado por un cierre de llaves (excluye «otro_medio» / sin comprobante).
CREATE OR REPLACE FUNCTION public._libro_neto_k(p_school uuid, p_k text[])
RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_s text[] := ARRAY(SELECT substr(x, 5) FROM unnest(COALESCE(p_k, '{}'::text[])) x WHERE x LIKE 'sha:%');
    v_r text[] := ARRAY(SELECT substr(x, 5) FROM unnest(COALESCE(p_k, '{}'::text[])) x WHERE x LIKE 'ref:%');
    v_u text[] := ARRAY(SELECT substr(x, 5) FROM unnest(COALESCE(p_k, '{}'::text[])) x WHERE x LIKE 'url:%');
    v_n numeric;
BEGIN
    IF p_school IS NULL OR COALESCE(cardinality(p_k), 0) = 0 THEN
        RETURN 0;
    END IF;
    SELECT COALESCE(sum(l.monto), 0) INTO v_n
      FROM public.payment_receipt_ledger l
     WHERE l.school_id = p_school
       AND NOT l.sin_comprobante
       AND (l.receipt_image_sha256 = ANY (v_s) OR l.referencia = ANY (v_r) OR l.receipt_url = ANY (v_u));
    RETURN v_n;
END;
$$;

-- Neto acreditado por un comprobante: todo su GRUPO (v6, N1).
CREATE OR REPLACE FUNCTION public._libro_neto(p_school uuid, p_sha text, p_ref text, p_url text)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT public._libro_neto_k(p_school, public._libro_grupo_llaves(p_school, p_sha, p_ref, p_url));
$$;

REVOKE ALL ON FUNCTION public._libro_llaves_ext(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_llaves_k0(uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_grupo_cerrar(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_grupo_llaves(uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_fila_en(text[], text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_neto_k(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_neto(uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role;

-- ── v5: familia por LLAVES ACTUALES (B5/B6); v6: teléfono sin unir cuentas (N3) ──
-- Teléfono normalizado a los 10 últimos dígitos (como 130507); menos, nada.
CREATE OR REPLACE FUNCTION public._libro_tel(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT CASE WHEN length(x) = 10 THEN x END
      FROM (SELECT right(regexp_replace(COALESCE(p, ''), '[^0-9]', '', 'g'), 10) AS x) s;
$$;

-- Las llaves de la familia de un cobro, con los datos de HOY (no los del día
-- en que se acreditó):
--   p:<perfil>   acudiente del cobro o del hijo, el adulto del cobro, el perfil
--                ligado a la ficha sin cuenta;
--   c:/u:        el hijo / la ficha;
--   tel:<10>     teléfono de una identidad SIN cuenta: la ficha (acudiente o
--                propio) y el parent_phone_temp del hijo sin acudiente con
--                cuenta (regla H4 de 130507);
--   ptel:<10>    v6 (N3): teléfono del PERFIL de una cuenta (acudiente del
--                cobro o del hijo, adulto). El usuario lo edita libremente
--                («Profiles: update own»): une una cuenta con una identidad SIN
--                cuenta del mismo celular, NUNCA dos cuentas entre sí;
--   pay:<cobro>  el propio cobro.
-- La comparación la hace _libro_misma_familia (no `&&`).
CREATE OR REPLACE FUNCTION public._libro_llaves(p public.payments)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT array_remove(ARRAY[
               'p:' || p.parent_id::text,
               'p:' || c.parent_id::text,
               'p:' || p.user_id::text,
               'p:' || ua.linked_profile_id::text,
               'c:' || p.child_id::text,
               'u:' || p.unregistered_athlete_id::text,
               'ptel:' || public._libro_tel(pp.phone),
               'ptel:' || public._libro_tel(cp.phone),
               'ptel:' || public._libro_tel(up.phone),
               'tel:' || public._libro_tel(ua.guardian_phone),
               'tel:' || public._libro_tel(ua.phone),
               CASE WHEN c.id IS NOT NULL AND c.parent_id IS NULL
                    THEN 'tel:' || public._libro_tel(c.parent_phone_temp) END,
               'pay:' || p.id::text], NULL)
      FROM (SELECT 1) uno
      LEFT JOIN public.children c               ON c.id  = p.child_id
      LEFT JOIN public.unregistered_athletes ua ON ua.id = p.unregistered_athlete_id
      LEFT JOIN public.profiles pp              ON pp.id = p.parent_id
      LEFT JOIN public.profiles cp              ON cp.id = c.parent_id
      LEFT JOIN public.profiles up              ON up.id = p.user_id;
$$;

REVOKE ALL ON FUNCTION public._libro_tel(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_llaves(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- ¿Misma familia? Comparten una llave de identidad (p:, c:, u:, pay:), o —salvo
-- p_sin_tel— un teléfono donde al menos un lado es de una identidad SIN cuenta
-- (tel:↔tel:, tel:↔ptel:). ptel:↔ptel: (dos cuentas con el mismo celular de
-- perfil) NO basta (N3). p_sin_tel: el bot y la auto-aprobación deciden solo
-- por cuenta/hijo/ficha (un cambio de teléfono no da «misma familia»).
CREATE OR REPLACE FUNCTION public._libro_misma_familia(p_a text[], p_b text[], p_sin_tel boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM unnest(COALESCE(p_a, '{}'::text[])) x
                    WHERE x !~ '^p?tel:' AND x = ANY (COALESCE(p_b, '{}'::text[])))
        OR (NOT COALESCE(p_sin_tel, false) AND (
               EXISTS (SELECT 1 FROM unnest(COALESCE(p_a, '{}'::text[])) x
                        WHERE x LIKE 'tel:%' AND (x = ANY (COALESCE(p_b, '{}'::text[]))
                                                  OR ('p' || x) = ANY (COALESCE(p_b, '{}'::text[]))))
            OR EXISTS (SELECT 1 FROM unnest(COALESCE(p_b, '{}'::text[])) y
                        WHERE y LIKE 'tel:%' AND ('p' || y) = ANY (COALESCE(p_a, '{}'::text[])))));
$$;

REVOKE ALL ON FUNCTION public._libro_misma_familia(text[], text[], boolean) FROM PUBLIC, anon, authenticated, service_role;

-- ¿Comparten algún celular (de ficha o de perfil)? No los hace la misma
-- familia; en caminos de la ADMINISTRACIÓN los vuelve «dudosos» (se acredita y
-- queda en revisión con nota) en vez de «claramente distintos» (bloqueo): la
-- mamá con su cuenta de acudiente y su cuenta de atleta adulta (B5) no se
-- bloquea, pero tampoco pasa como misma familia sin que la escuela lo vea.
CREATE OR REPLACE FUNCTION public._libro_comparte_tel(p_a text[], p_b text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT EXISTS (SELECT 1
                     FROM unnest(COALESCE(p_a, '{}'::text[])) x
                     JOIN unnest(COALESCE(p_b, '{}'::text[])) y
                       ON regexp_replace(x, '^p?tel:', '') = regexp_replace(y, '^p?tel:', '')
                    WHERE x ~ '^p?tel:' AND y ~ '^p?tel:');
$$;

REVOKE ALL ON FUNCTION public._libro_comparte_tel(text[], text[]) FROM PUBLIC, anon, authenticated, service_role;

-- Llaves del cobro de una fila del libro: las de HOY; si el cobro ya no existe
-- (borrado), la etiqueta que quedó guardada.
CREATE OR REPLACE FUNCTION public._libro_llaves_cobro(p_payment_id uuid, p_familia text)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT COALESCE((SELECT public._libro_llaves(p) FROM public.payments p WHERE p.id = p_payment_id),
                    ARRAY[p_familia]);
$$;

REVOKE ALL ON FUNCTION public._libro_llaves_cobro(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Lo acreditado por ese comprobante (su GRUPO; neto > 0 por cobro) a cobros de
-- OTRA familia (_libro_misma_familia falso). Con p_solo_claras, solo las
-- CLARAMENTE distintas: las dos con cuenta (llave p:), sin nada en común y sin
-- un celular en común; una identidad sin cuenta (ficha, teléfono, cobro suelto)
-- o dos cuentas con el mismo celular de perfil son «dudosas» (v6, N3: no son la
-- misma familia, la escuela lo revisa). Con p_sin_tel (bot, auto_approve) los
-- teléfonos no unen familias.
DROP FUNCTION IF EXISTS public._libro_neto_otras_familias(uuid, text, text, text, text[], boolean);
CREATE OR REPLACE FUNCTION public._libro_neto_otras_familias_k(p_school uuid, p_k text[],
                                                               p_llaves text[], p_solo_claras boolean DEFAULT false,
                                                               p_sin_tel boolean DEFAULT false)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_k text[] := p_k;
    v_s text[];
    v_r text[];
    v_u text[];
    v_n numeric;
BEGIN
    IF p_school IS NULL OR COALESCE(cardinality(v_k), 0) = 0 THEN
        RETURN 0;
    END IF;
    v_s := ARRAY(SELECT substr(x, 5) FROM unnest(v_k) x WHERE x LIKE 'sha:%');
    v_r := ARRAY(SELECT substr(x, 5) FROM unnest(v_k) x WHERE x LIKE 'ref:%');
    v_u := ARRAY(SELECT substr(x, 5) FROM unnest(v_k) x WHERE x LIKE 'url:%');
    SELECT COALESCE(sum(f.neto), 0) INTO v_n
      FROM (SELECT l.payment_id, max(l.familia) AS familia, sum(l.monto) AS neto
              FROM public.payment_receipt_ledger l
             WHERE l.school_id = p_school
               AND NOT l.sin_comprobante
               AND (l.receipt_image_sha256 = ANY (v_s) OR l.referencia = ANY (v_r) OR l.receipt_url = ANY (v_u))
             GROUP BY l.payment_id
            HAVING sum(l.monto) > 0) f
     CROSS JOIN LATERAL (SELECT public._libro_llaves_cobro(f.payment_id, f.familia) AS ll) k
     WHERE NOT public._libro_misma_familia(k.ll, p_llaves, p_sin_tel)
       AND (NOT p_solo_claras
            OR (EXISTS (SELECT 1 FROM unnest(k.ll) x WHERE x LIKE 'p:%')
                AND EXISTS (SELECT 1 FROM unnest(COALESCE(p_llaves, '{}'::text[])) y WHERE y LIKE 'p:%')
                AND NOT public._libro_comparte_tel(k.ll, p_llaves)));
    RETURN v_n;
END;
$$;

CREATE OR REPLACE FUNCTION public._libro_neto_otras_familias(p_school uuid, p_sha text, p_ref text, p_url text,
                                                             p_llaves text[], p_solo_claras boolean DEFAULT false,
                                                             p_sin_tel boolean DEFAULT false)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT public._libro_neto_otras_familias_k(p_school, public._libro_grupo_llaves(p_school, p_sha, p_ref, p_url),
                                               p_llaves, p_solo_claras, p_sin_tel);
$$;

REVOKE ALL ON FUNCTION public._libro_neto_otras_familias(uuid, text, text, text, text[], boolean, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_neto_otras_familias_k(uuid, text[], text[], boolean, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- ── v5: candados del comprobante (contable A1 / atacante A2); v6: por GRUPO ──
-- 1) Un advisory lock de transacción por cada llave (ampliada con
--    _libro_llaves_ext), SIEMPRE en el mismo orden (por hash de la llave).
-- 2) v6 (N1): el candado de cada GRUPO al que pertenecen esas llaves, en orden
--    de grupo; se vuelve a resolver hasta que no cambie (una fusión concurrente
--    re-apunta llaves a otro grupo: se toma también ese).
-- Lo toman el trigger del libro antes de leerlo y las RPC que acreditan
-- (núcleo, mover, register_manual_*, auto_approve, resolve_glosa,
-- wa_cubrir_cobros_con_comprobante) antes de bloquear filas: dos acreditaciones
-- del mismo comprobante (por cualquier llave del grupo, por cualquier camino)
-- se serializan. Re-entrante. Un UPDATE directo bloquea la fila ANTES que el
-- trigger tome el candado: contra una RPC sobre esa MISMA fila puede haber
-- deadlock, que PostgreSQL detecta y aborta una de las dos (40P01,
-- reintentable): nunca acredita dos veces.
CREATE OR REPLACE FUNCTION public._libro_candados_k(p_school uuid, p_k text[])
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_k      text[];
    v_g      bigint[];
    v_tengo  bigint[] := '{}'::bigint[];
    v_x      bigint;
    v_vuelta int := 0;
BEGIN
    IF p_school IS NULL THEN
        RETURN;
    END IF;
    v_k := p_k;
    IF COALESCE(cardinality(v_k), 0) = 0 THEN
        RETURN;
    END IF;
    FOR v_x IN
        SELECT DISTINCT hashtextextended('libro:' || p_school::text || ':' || x, 0) AS k
          FROM unnest(v_k) AS x
         ORDER BY 1
    LOOP
        PERFORM pg_advisory_xact_lock(v_x);
    END LOOP;
    LOOP
        SELECT array_agg(DISTINCT m.grupo ORDER BY m.grupo) INTO v_g
          FROM public.payment_receipt_grupo_llave m
         WHERE m.school_id = p_school AND m.llave = ANY (v_k);
        EXIT WHEN v_g IS NULL OR v_g <@ v_tengo;
        FOR v_x IN SELECT g FROM unnest(v_g) g WHERE NOT (g = ANY (v_tengo)) ORDER BY g LOOP
            PERFORM pg_advisory_xact_lock(hashtextextended('libro:' || p_school::text || ':grupo:' || v_x::text, 0));
            v_tengo := v_tengo || v_x;
        END LOOP;
        v_vuelta := v_vuelta + 1;
        EXIT WHEN v_vuelta >= 8;      -- fusiones encadenadas en cadena: no pasa en la práctica
    END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public._libro_candados_n(p_school uuid, p_llaves text[])
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    PERFORM public._libro_candados_k(p_school, public._libro_llaves_ext(p_school, p_llaves));
END;
$$;

CREATE OR REPLACE FUNCTION public._libro_candados(p_school uuid, p_sha text, p_ref text, p_url text)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    PERFORM public._libro_candados_n(p_school, ARRAY['sha:' || p_sha, 'ref:' || p_ref, 'url:' || p_url]);
END;
$$;

REVOKE ALL ON FUNCTION public._libro_candados_n(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_candados_k(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_candados(uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role;

-- Une las llaves en UN grupo (crea uno nuevo o fusiona los que haya). Lo llama
-- solo el trigger del libro, con los candados de las llaves y de sus grupos ya
-- tomados (_libro_candados_n).
CREATE OR REPLACE FUNCTION public._libro_grupo_unir(p_school uuid, p_llaves text[], p_payment_id uuid, p_actor uuid)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_gs bigint[];
    v_g  bigint;
    v_o  bigint;
BEGIN
    IF p_school IS NULL OR COALESCE(cardinality(p_llaves), 0) = 0 THEN
        RETURN NULL;
    END IF;
    SELECT array_agg(DISTINCT m.grupo ORDER BY m.grupo) INTO v_gs
      FROM public.payment_receipt_grupo_llave m
     WHERE m.school_id = p_school AND m.llave = ANY (p_llaves);
    IF v_gs IS NULL THEN
        v_g := nextval('public.payment_receipt_grupo_seq');
    ELSE
        v_g := v_gs[1];
        IF cardinality(v_gs) > 1 THEN
            FOREACH v_o IN ARRAY v_gs[2:] LOOP
                INSERT INTO public.payment_receipt_grupo_fusion
                    (school_id, grupo_destino, grupo_absorbido, llaves, payment_id, actor)
                SELECT p_school, v_g, v_o, array_agg(m.llave ORDER BY m.llave), p_payment_id, p_actor
                  FROM public.payment_receipt_grupo_llave m
                 WHERE m.school_id = p_school AND m.grupo = v_o;
                UPDATE public.payment_receipt_grupo_llave SET grupo = v_g
                 WHERE school_id = p_school AND grupo = v_o;
            END LOOP;
        END IF;
    END IF;
    INSERT INTO public.payment_receipt_grupo_llave (school_id, llave, grupo)
    SELECT p_school, x, v_g FROM unnest(p_llaves) x
     WHERE x ~ '^(sha|ref|url):.+'
    ON CONFLICT (school_id, llave) DO NOTHING;
    RETURN v_g;
END;
$$;

REVOKE ALL ON FUNCTION public._libro_grupo_unir(uuid, text[], uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- BEFORE INSERT del libro: cada fila que ACREDITA (monto > 0, con comprobante)
-- une sus llaves (ampliadas) en un grupo. Eventos (monto 0), reversos
-- (negativos) y «otro_medio» no unen nada ni toman candados (sus llaves ya
-- están, o no identifican plata del comprobante): solo anotan el grupo actual.
CREATE OR REPLACE FUNCTION public.fn_prl_grupo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_k text[];
BEGIN
    v_k := ARRAY['sha:' || NEW.receipt_image_sha256, 'ref:' || NEW.referencia, 'url:' || NEW.receipt_url];
    IF NEW.sin_comprobante OR NEW.monto <= 0 THEN
        NEW.grupo := (SELECT min(m.grupo) FROM public.payment_receipt_grupo_llave m
                       WHERE m.school_id = NEW.school_id AND m.llave = ANY (v_k));
        RETURN NEW;
    END IF;
    v_k := public._libro_llaves_ext(NEW.school_id, v_k);
    PERFORM public._libro_candados_k(NEW.school_id, v_k);
    NEW.grupo := public._libro_grupo_unir(NEW.school_id, v_k, NEW.payment_id, NEW.actor);
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_prl_grupo() FROM PUBLIC, anon, authenticated, service_role;
-- El trigger trg_prl_grupo se crea DESPUÉS del backfill (sección 0b): el
-- backfill arma los grupos en una sola sentencia, sin un candado por fila.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Log de cambios de estado con actor y escuela
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_log_payment_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_actor    uuid := auth.uid();
    v_origen   text := 'sesión';
    v_guc      text;
    v_nota     text;
    v_huerfano uuid;
BEGIN
    IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
        RETURN NEW;
    END IF;

    -- Sin sesión (BFF con service_role, cron): el actor que fijó la RPC.
    IF v_actor IS NULL THEN
        v_guc := NULLIF(btrim(COALESCE(current_setting('sportmaps.actor', true), '')), '');
        IF v_guc ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            v_actor  := v_guc::uuid;
            v_origen := 'actor de la operación';
        END IF;
    END IF;
    -- Si tampoco, quien aprobó en ESTE cambio (approved_at se reescribe en cada
    -- aprobación: el segundo abono del mismo admin también cuenta).
    IF v_actor IS NULL AND NEW.status IN ('paid', 'partial') AND NEW.approved_by IS NOT NULL
       AND (NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.approved_by IS DISTINCT FROM OLD.approved_by) THEN
        v_actor  := NEW.approved_by;
        v_origen := 'aprobado por';
    END IF;
    IF v_actor IS NULL AND NEW.receipt_rejected_by IS NOT NULL
       AND NEW.receipt_rejected_at IS DISTINCT FROM OLD.receipt_rejected_at THEN
        v_actor  := NEW.receipt_rejected_by;
        v_origen := 'rechazado por';
    END IF;

    -- changed_by tiene FK a auth.users: un perfil sin usuario va a la nota.
    IF v_actor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_actor) THEN
        v_huerfano := v_actor;
        v_actor    := NULL;
    END IF;
    IF v_actor IS NULL AND v_huerfano IS NULL THEN
        v_origen := 'sistema (' || COALESCE(NULLIF(auth.role(), ''), session_user::text) || ')';
    END IF;

    v_nota := format('%s → %s · %s', OLD.status, NEW.status, v_origen)
           || CASE WHEN v_huerfano IS NOT NULL THEN ' ' || v_huerfano::text || ' (sin usuario)' ELSE '' END
           || COALESCE(' · ' || NULLIF(btrim(COALESCE(current_setting('sportmaps.audit_nota', true), '')), ''), '');

    INSERT INTO public.payment_audit_logs (payment_id, school_id, old_status, new_status, changed_by, notes)
    VALUES (NEW.id, NEW.school_id, OLD.status, NEW.status, v_actor, left(v_nota, 1000));

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_log_payment_status_change() FROM PUBLIC, anon, authenticated, service_role;

-- Historia: la escuela no veía NINGÚN log (school_id NULL en 8.785 de 8.785 el
-- 11-27, todos con su cobro vivo). Una sola sentencia: son pocas filas y la
-- tabla no tiene triggers.
UPDATE public.payment_audit_logs l
   SET school_id = p.school_id
  FROM public.payments p
 WHERE p.id = l.payment_id
   AND l.school_id IS NULL
   AND p.school_id IS NOT NULL;

-- Lo leen reject_payment_receipt, _pagos_estado_sin_comprobante (ratificar,
-- cron, mover) y la pantalla del historial. ~8,8 mil filas: CREATE INDEX normal
-- (CONCURRENTLY no corre dentro de la transacción de la migración).
CREATE INDEX IF NOT EXISTS idx_payment_audit_logs_payment_created
    ON public.payment_audit_logs (payment_id, created_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. N1: el valor confirmado vale solo para SU comprobante
-- ─────────────────────────────────────────────────────────────────────────────
-- receipt_amount_confirmed si se confirmó DESPUÉS de que llegara el comprobante
-- actual; si no (o sin fechas), NULL. Pura sobre la fila.
CREATE OR REPLACE FUNCTION public._comprobante_confirmado_vigente(p public.payments)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT CASE WHEN p.receipt_amount_confirmed > 0
                 AND p.receipt_amount_confirmed_at IS NOT NULL
                 AND p.receipt_submitted_at IS NOT NULL
                 AND p.receipt_amount_confirmed_at >= p.receipt_submitted_at
                THEN p.receipt_amount_confirmed END;
$$;

REVOKE ALL ON FUNCTION public._comprobante_confirmado_vigente(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- Lo que vale el comprobante ACTUAL de un cobro: confirmado vigente o lectura en COP.
CREATE OR REPLACE FUNCTION public._comprobante_valor(p public.payments)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT NULLIF(GREATEST(COALESCE(
               public._comprobante_confirmado_vigente(p),
               CASE WHEN COALESCE(NULLIF(upper(btrim(p.ocr_currency)), ''), 'COP') = 'COP' THEN p.ocr_amount END), 0), 0);
$$;

REVOKE ALL ON FUNCTION public._comprobante_valor(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- BEFORE UPDATE, el ÚLTIMO de payments (nombre trg_zzzzz_…): corre después de
-- fn_guard_payments_client, que en un UPDATE de cliente conserva el confirmado
-- de OLD y limpia la lectura si el archivo cambió.
CREATE OR REPLACE FUNCTION public.fn_payments_comprobante_vigente()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_entra boolean;
    v_sale  boolean;
BEGIN
    -- Entra un comprobante: archivo distinto, o el cobro vuelve a revisión
    -- (glosado → awaiting no: es el mismo comprobante en aclaración).
    v_entra := NEW.receipt_url IS NOT NULL
               AND (NEW.receipt_url IS DISTINCT FROM OLD.receipt_url
                    OR (NEW.status = 'awaiting_approval'
                        AND OLD.status IS DISTINCT FROM 'awaiting_approval'
                        AND OLD.status IS DISTINCT FROM 'glosado'));
    -- Sale el comprobante y el cobro sigue debiendo (rechazo, RATIFICADA, cron, mover).
    v_sale  := OLD.receipt_url IS NOT NULL AND NEW.receipt_url IS NULL
               AND NEW.status IN ('pending', 'overdue', 'partial');

    IF v_entra THEN
        -- El confirmado viejo es de OTRO comprobante, salvo que este mismo UPDATE
        -- lo escriba (mover con el valor que escribe la escuela).
        IF NEW.receipt_amount_confirmed    IS NOT DISTINCT FROM OLD.receipt_amount_confirmed
           AND NEW.receipt_amount_confirmed_at IS NOT DISTINCT FROM OLD.receipt_amount_confirmed_at THEN
            NEW.receipt_amount_confirmed     := NULL;
            NEW.receipt_amount_confirmed_by  := NULL;
            NEW.receipt_amount_confirmed_at  := NULL;
            NEW.receipt_amount_change_reason := NULL;
        END IF;
        -- Archivo nuevo con la lectura del anterior intacta (el UPDATE no la
        -- reescribió): fuera. El mover copia la lectura a propósito y lo dice
        -- con sportmaps.lectura_explicita.
        IF NEW.receipt_url IS DISTINCT FROM OLD.receipt_url
           AND COALESCE(current_setting('sportmaps.lectura_explicita', true), '') <> 'on'
           AND NEW.ocr_amount       IS NOT DISTINCT FROM OLD.ocr_amount
           AND NEW.ocr_reference    IS NOT DISTINCT FROM OLD.ocr_reference
           AND NEW.ocr_date         IS NOT DISTINCT FROM OLD.ocr_date
           AND NEW.ocr_raw_response IS NOT DISTINCT FROM OLD.ocr_raw_response
           AND NEW.receipt_image_sha256 IS NOT DISTINCT FROM OLD.receipt_image_sha256
           AND (OLD.ocr_amount IS NOT NULL OR OLD.receipt_verdict IS NOT NULL) THEN
            NEW.ocr_amount := NULL; NEW.ocr_currency := NULL; NEW.ocr_date := NULL; NEW.ocr_bank := NULL;
            NEW.ocr_provider := NULL; NEW.ocr_destination := NULL; NEW.ocr_destination_name := NULL;
            NEW.ocr_origin_name := NULL; NEW.ocr_time := NULL; NEW.ocr_raw_response := NULL;
            NEW.receipt_verdict := NULL; NEW.receipt_verdict_reasons := NULL; NEW.receipt_verdict_at := NULL;
        END IF;
    ELSIF v_sale THEN
        NEW.ocr_amount := NULL; NEW.ocr_currency := NULL; NEW.ocr_date := NULL; NEW.ocr_bank := NULL;
        NEW.ocr_provider := NULL; NEW.ocr_destination := NULL; NEW.ocr_destination_name := NULL;
        NEW.ocr_origin_name := NULL; NEW.ocr_time := NULL; NEW.ocr_raw_response := NULL;
        NEW.receipt_verdict := NULL; NEW.receipt_verdict_reasons := NULL; NEW.receipt_verdict_at := NULL;
        NEW.receipt_amount_confirmed     := NULL;
        NEW.receipt_amount_confirmed_by  := NULL;
        NEW.receipt_amount_confirmed_at  := NULL;
        NEW.receipt_amount_change_reason := NULL;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_payments_comprobante_vigente() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_zzzzz_payments_comprobante_vigente ON public.payments;
CREATE TRIGGER trg_zzzzz_payments_comprobante_vigente
    BEFORE UPDATE ON public.payments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_payments_comprobante_vigente();

-- ─────────────────────────────────────────────────────────────────────────────
-- 0a. El libro en acción: valor, reversos y el trigger que lo escribe
-- ─────────────────────────────────────────────────────────────────────────────
-- Lo que vale el comprobante ACTUAL de un cobro para fines de REUSO (v6, N5):
-- el MAYOR entre el confirmado vigente y la lectura en COP. Bajar el confirmado
-- con una nota no libera valor del comprobante para otros cobros.
CREATE OR REPLACE FUNCTION public._comprobante_valor_max(p public.payments)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT NULLIF(GREATEST(COALESCE(public._comprobante_confirmado_vigente(p), 0),
                           COALESCE(CASE WHEN COALESCE(NULLIF(upper(btrim(p.ocr_currency)), ''), 'COP') = 'COP'
                                         THEN p.ocr_amount END, 0)), 0);
$$;

REVOKE ALL ON FUNCTION public._comprobante_valor_max(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- Lectura del comprobante actual de un cobro (en COP), sin confirmaciones.
CREATE OR REPLACE FUNCTION public._comprobante_lectura(p public.payments)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT NULLIF(GREATEST(COALESCE(CASE WHEN COALESCE(NULLIF(upper(btrim(p.ocr_currency)), ''), 'COP') = 'COP'
                                         THEN p.ocr_amount END, 0), 0), 0);
$$;

REVOKE ALL ON FUNCTION public._comprobante_lectura(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- v7 (N10): valor de un comprobante para REUSO (lo que el libro cree que vale y
-- lo que otros cobros pueden usar). Solo dos fuentes:
--   1. Las filas del libro del GRUPO que ACREDITARON (monto > 0, con
--      comprobante, motivo aprobacion/backfill/glosa_aceptada): su
--      valor_comprobante. Nunca eventos (rechazo, ratificada, retirado), que
--      guardan la lectura de un comprobante que la escuela NO aceptó, ni
--      reversos, saldo a favor u «otro medio». Si existen, ESE es el valor: una
--      lectura nueva (otro archivo con la misma referencia) no lo sube.
--   2. Si el grupo no acreditó nada todavía: la mayor LECTURA del cobro y de los
--      cobros vivos con un archivo del grupo. No las confirmaciones de otros
--      cobros: una confirmación de la escuela cuenta solo para su cobro.
-- v8 (D2): solo acreditaciones VIGENTES: filas de cobros cuyo neto en el libro
-- (con llaves del grupo) sigue > 0. Una aprobación anulada, rechazada,
-- despagada, movida o borrada ya no fija el valor; si no queda ninguna, el
-- grupo vuelve al punto 2 (la lectura nueva). En el punto 2 tampoco cuenta la
-- lectura de un cobro pendiente/vencido que conserva el archivo (despagado o
-- devuelto a pendiente): no está en revisión ni acreditado.
CREATE OR REPLACE FUNCTION public._libro_valor_reuso_k(p public.payments, p_k text[])
RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_s text[];
    v_r text[];
    v_u text[];
    v_otros numeric;
    v_libro numeric;
    v_hist  numeric;
    v_lect  numeric;
BEGIN
    IF p.school_id IS NULL OR COALESCE(cardinality(p_k), 0) = 0 THEN
        RETURN public._comprobante_lectura(p);
    END IF;
    v_s := ARRAY(SELECT substr(x, 5) FROM unnest(p_k) x WHERE x LIKE 'sha:%');
    v_r := ARRAY(SELECT substr(x, 5) FROM unnest(p_k) x WHERE x LIKE 'ref:%');
    v_u := ARRAY(SELECT substr(x, 5) FROM unnest(p_k) x WHERE x LIKE 'url:%');
    SELECT max(l.valor_comprobante) INTO v_libro
      FROM public.payment_receipt_ledger l
     WHERE l.school_id = p.school_id AND NOT l.sin_comprobante
       AND l.monto > 0
       AND l.motivo IN ('aprobacion', 'backfill', 'glosa_aceptada')
       AND l.valor_comprobante > 0
       AND (l.receipt_image_sha256 = ANY (v_s) OR l.referencia = ANY (v_r) OR l.receipt_url = ANY (v_u))
       AND (SELECT COALESCE(sum(v.monto), 0)
              FROM public.payment_receipt_ledger v
             WHERE v.payment_id = l.payment_id AND NOT v.sin_comprobante
               AND (v.receipt_image_sha256 = ANY (v_s) OR v.referencia = ANY (v_r) OR v.receipt_url = ANY (v_u))) > 1;
    IF v_libro IS NOT NULL THEN
        RETURN v_libro;
    END IF;
    -- AUD9-1: sin acreditaciones vigentes, las REVERSADAS no fijan el valor pero
    -- sí lo ACOTAN: una lectura nueva del grupo no sube por encima de lo que ya
    -- valió (D2 sigue cerrado: el MENOR entre la lectura nueva y el histórico).
    SELECT max(l.valor_comprobante) INTO v_hist
      FROM public.payment_receipt_ledger l
     WHERE l.school_id = p.school_id AND NOT l.sin_comprobante
       AND l.monto > 0
       AND l.motivo IN ('aprobacion', 'backfill', 'glosa_aceptada')
       AND l.valor_comprobante > 0
       AND (l.receipt_image_sha256 = ANY (v_s) OR l.referencia = ANY (v_r) OR l.receipt_url = ANY (v_u));
    SELECT max(public._comprobante_lectura(o)) INTO v_otros
      FROM public.payments o
     WHERE o.school_id = p.school_id AND o.id <> p.id
       AND o.receipt_url = ANY (v_u)
       AND o.status NOT IN ('rejected', 'cancelled', 'failed', 'pending', 'overdue');   -- v8 (D2)
    v_lect := NULLIF(GREATEST(COALESCE(public._comprobante_lectura(p), 0), COALESCE(v_otros, 0)), 0);
    RETURN CASE WHEN v_lect IS NOT NULL AND v_hist IS NOT NULL THEN LEAST(v_lect, v_hist) ELSE v_lect END;
END;
$$;

-- Valor de un comprobante PARA ESTE COBRO (decidir cuánto acredita aquí): el de
-- reuso del grupo o, si es mayor, lo que la escuela confirmó para ESTE cobro
-- (confirmado vigente). v6 N5: el máximo, bajar el confirmado no libera valor.
CREATE OR REPLACE FUNCTION public._libro_valor_k(p public.payments, p_k text[])
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT NULLIF(GREATEST(COALESCE(public._libro_valor_reuso_k(p, p_k), 0),
                           COALESCE(public._comprobante_confirmado_vigente(p), 0)), 0);
$$;

CREATE OR REPLACE FUNCTION public._libro_valor_llaves(p public.payments, p_sha text, p_ref text, p_url text)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT public._libro_valor_k(p, public._libro_grupo_llaves(p.school_id, p_sha, p_ref, p_url));
$$;

CREATE OR REPLACE FUNCTION public._libro_valor(p public.payments)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT public._libro_valor_llaves(p, p.receipt_image_sha256,
                                      public._libro_ref(p.ocr_reference, p.receipt_reference_norm), p.receipt_url);
$$;

REVOKE ALL ON FUNCTION public._libro_valor_llaves(public.payments, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_valor_k(public.payments, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_valor_reuso_k(public.payments, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._libro_valor(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- Reverso: entradas negativas para el cobro, de la más reciente a la más vieja,
-- hasta p_monto (nunca más de lo que el libro tiene acreditado en ese cobro).
-- Con p_sha/p_ref/p_url solo reversa lo de ESE comprobante (el mover).
CREATE OR REPLACE FUNCTION public._libro_reversar(p_payment_id uuid, p_monto numeric, p_motivo text,
                                                  p_actor uuid, p_nota text,
                                                  p_sha text DEFAULT NULL, p_ref text DEFAULT NULL, p_url text DEFAULT NULL)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_falta numeric := GREATEST(COALESCE(p_monto, 0), 0);
    v_hecho numeric := 0;
    v_x     numeric;
    g       record;
    v_filtro boolean := p_sha IS NOT NULL OR p_ref IS NOT NULL OR p_url IS NOT NULL;
    v_k      text[];
BEGIN
    IF v_falta <= 0 THEN
        RETURN 0;
    END IF;
    -- v6 (N1): «ese comprobante» es su GRUPO (cualquier llave del grupo).
    IF v_filtro THEN
        v_k := public._libro_grupo_llaves(
                   (SELECT l.school_id FROM public.payment_receipt_ledger l WHERE l.payment_id = p_payment_id LIMIT 1),
                   p_sha, p_ref, p_url);
    END IF;
    FOR g IN
        SELECT l.school_id, l.familia, l.receipt_image_sha256, l.referencia, l.receipt_url,
               l.sin_comprobante, max(l.valor_comprobante) AS valor, sum(l.monto) AS neto, max(l.id) AS ult
          FROM public.payment_receipt_ledger l
         WHERE l.payment_id = p_payment_id
           AND (NOT v_filtro OR (NOT l.sin_comprobante
                                 AND public._libro_fila_en(v_k, l.receipt_image_sha256, l.referencia, l.receipt_url)))
         GROUP BY l.school_id, l.familia, l.receipt_image_sha256, l.referencia, l.receipt_url, l.sin_comprobante
        HAVING sum(l.monto) > 0
         ORDER BY max(l.id) DESC
    LOOP
        EXIT WHEN v_falta <= 0;
        v_x := LEAST(g.neto, v_falta);
        INSERT INTO public.payment_receipt_ledger
            (school_id, payment_id, familia, receipt_image_sha256, referencia, receipt_url,
             valor_comprobante, monto, motivo, sin_comprobante, actor, nota)
        VALUES (g.school_id, p_payment_id, g.familia, g.receipt_image_sha256, g.referencia, g.receipt_url,
                g.valor, -v_x, p_motivo, g.sin_comprobante, p_actor, left(p_nota, 500));
        v_falta := v_falta - v_x;
        v_hecho := v_hecho + v_x;
    END LOOP;
    RETURN v_hecho;
END;
$$;

REVOKE ALL ON FUNCTION public._libro_reversar(uuid, numeric, text, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;

-- C1: el cobro que originó un saldo a favor se deshizo. El saldo se REVIERTE
-- (no se borra: payment_adjustments es inmutable) y los cobros donde ya se
-- consumió quedan marcados para revisión.
CREATE OR REPLACE FUNCTION public._libro_revertir_saldo_a_favor(p_payment public.payments, p_actor uuid, p_motivo text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    a       public.payment_adjustments%ROWTYPE;
    v_seq   integer;
    v_dueno text;
    v_disp  numeric;
    v_cons  numeric;
    v_resta numeric;
    v_x     numeric;
    v_actor uuid := (SELECT pr.id FROM public.profiles pr WHERE pr.id = p_actor);
    c       record;
BEGIN
    -- El saldo a favor VIVO de este cobro.
    SELECT * INTO a FROM public.payment_adjustments x
     WHERE x.payment_id = p_payment.id AND x.kind = 'saldo_a_favor'
       AND COALESCE(x.reason_text, '') NOT LIKE 'Consumido antes de revertir%'
       AND NOT EXISTS (SELECT 1 FROM public.payment_adjustments r WHERE r.reverts_id = x.id)
     ORDER BY x.created_at DESC
     LIMIT 1;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    v_dueno := public._saldo_a_favor_dueno(p_payment.child_id, p_payment.unregistered_athlete_id,
                                           p_payment.user_id, p_payment.parent_id);
    -- A6 (v5): lo que de este saldo YA se gastó. Con la reversión sola el
    -- disponible de la familia quedaba NEGATIVO y el próximo saldo a favor se
    -- comía en silencio contra esa deuda.
    v_disp  := public._saldo_a_favor_disponible(a.school_id, v_dueno);
    v_cons  := GREATEST(a.amount - GREATEST(COALESCE(v_disp, 0), 0), 0);
    v_resta := v_cons;

    SELECT COALESCE(max(x.sequence), 0) + 1 INTO v_seq FROM public.payment_adjustments x WHERE x.payment_id = p_payment.id;
    INSERT INTO public.payment_adjustments (
        school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
        basis, pct, amount, scope, context, reason_code, reason_text,
        amount_before, amount_after, amount_paid_at, reverts_id, created_by)
    VALUES (
        a.school_id, a.payment_id, NULL, 'reversion', 'saldo_a_favor', 'pago', v_seq,
        NULL, NULL, a.amount, 'linea', 'al_pagar', 'saldo_a_favor',
        left('Saldo a favor revertido: ' || COALESCE(p_motivo, 'el pago que lo originó se deshizo'), 300),
        GREATEST(COALESCE(p_payment.amount, 0), 0), GREATEST(COALESCE(p_payment.amount, 0), 0), 0, a.id,
        v_actor);

    -- Donde ya se gastó: a revisión, con el rastro (no se deshace solo). A6
    -- (v5): lo consumido queda como saldo explícito «Consumido antes de
    -- revertir» EN EL COBRO QUE LO USÓ (un saldo a favor por cobro: índice
    -- uq_padj_saldo_a_favor_por_pago), así el disponible de la familia vuelve a
    -- 0 y no a negativo. Es plata que la familia ya usó y que salió de un pago
    -- que se deshizo: la escuela decide en la revisión (cobrarla o dejarla).
    FOR c IN
        SELECT d.payment_id, sum(d.amount) AS usado, max(d.created_at) AS ult, max(q.amount) AS monto_cobro
          FROM public.payment_adjustments d
          JOIN public.payments q ON q.id = d.payment_id
         WHERE d.school_id = a.school_id AND d.origin = 'saldo_a_favor' AND d.kind = 'descuento'
           AND d.created_at >= a.created_at
           AND NOT EXISTS (SELECT 1 FROM public.payment_adjustments r WHERE r.reverts_id = d.id)
           AND public._saldo_a_favor_dueno(q.child_id, q.unregistered_athlete_id, q.user_id, q.parent_id) = v_dueno
         GROUP BY d.payment_id
         ORDER BY max(d.created_at) DESC, d.payment_id
    LOOP
        v_x := LEAST(v_resta, c.usado);
        IF v_x > 0 AND NOT EXISTS (SELECT 1 FROM public.payment_adjustments s
                                     WHERE s.payment_id = c.payment_id AND s.kind = 'saldo_a_favor') THEN
            INSERT INTO public.payment_adjustments (
                school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
                basis, pct, amount, scope, context, reason_code, reason_text,
                amount_before, amount_after, amount_paid_at, created_by)
            VALUES (
                a.school_id, c.payment_id, NULL, 'saldo_a_favor', 'saldo_a_favor', 'pago',
                (SELECT COALESCE(max(x.sequence), 0) + 1 FROM public.payment_adjustments x WHERE x.payment_id = c.payment_id),
                'valor', NULL, v_x, 'linea', 'al_pagar', 'saldo_a_favor',
                left('Consumido antes de revertir: ' || public._formato_cop(v_x)
                     || ' del saldo a favor de un pago que se deshizo se usaron en este cobro (en revisión).', 300),
                GREATEST(COALESCE(c.monto_cobro, 0), 0), GREATEST(COALESCE(c.monto_cobro, 0), 0), 0, v_actor);
            v_resta := v_resta - v_x;
        ELSE
            v_x := 0;
        END IF;
        PERFORM public._pagos_marcar_revision(c.payment_id,
            'Revisar: el saldo a favor aplicado aquí salió de un pago que se deshizo ('
            || COALESCE(left(p_payment.concept, 60), 'cobro') || ', ' || public._formato_cop(a.amount)
            || CASE WHEN v_x > 0 THEN '; ya usado aquí: ' || public._formato_cop(v_x) ELSE '' END || ').');
    END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._libro_revertir_saldo_a_favor(public.payments, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- EL trigger del libro. AFTER INSERT/UPDATE de payments (WHEN en el CREATE TRIGGER).
-- v5: candados por llave ANTES de leer el libro (A1/A2); familia por llaves
-- actuales con revisión en vez de bloqueo en caminos de la administración
-- (B5/B6); autorización explícita del valor del comprobante + nota en la MISMA
-- sentencia (B1/B3/B4); anulado/rechazado que vuelve a tener plata = en juego
-- (A3); mensaje claro al front viejo (supera_comprobante).
CREATE OR REPLACE FUNCTION public.fn_payments_libro_comprobantes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_label     text := NULLIF(btrim(COALESCE(current_setting('sportmaps.libro_motivo', true), '')), '');
    v_guc       text := NULLIF(btrim(COALESCE(current_setting('sportmaps.actor', true), '')), '');
    v_actor     uuid := auth.uid();
    v_antes     numeric;
    v_despues   numeric;
    v_delta     numeric;
    v_sobra     numeric;
    v_en_juego  boolean;
    v_sha       text;
    v_ref       text;
    v_url       text;
    v_fam       text;
    v_llaves    text[];
    v_valor     numeric;
    v_neto      numeric;
    v_otras     numeric;
    v_claras    numeric;
    v_disp      numeric;
    v_rec       numeric;
    v_resto     numeric;
    v_aut       numeric := 0;
    v_motivo    text;
    v_nota_aut  text;
    v_admin     boolean;
    v_conf_aqui boolean;
    v_conf_nota text;
    v_revision  text;
    v_k_sha     text;
    v_k_ref     text;
    v_k0        text[];
    v_k         text[];
    v_reuso     numeric;
    v_conf_fila numeric;
    v_tope      text;
    v_tope_n    numeric;
    v_nota_lect text;
    v_reuso_fila numeric;
    v_traza     text := '';
BEGIN
    IF v_actor IS NULL AND v_guc ~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_actor := v_guc::uuid;          -- solo etiqueta: quién, no cuánto
    END IF;
    v_actor := COALESCE(v_actor, NEW.approved_by, NEW.receipt_rejected_by);

    -- (a) Evento: el comprobante SALE del cobro (rechazo, RATIFICADA, mover).
    -- v7 (N10): su valor_comprobante es la lectura del comprobante que salió
    -- (puede ser un pantallazo editado): queda como dato, NUNCA como valor de
    -- reuso (_libro_valor_reuso_k solo lee filas que acreditaron).
    IF TG_OP = 'UPDATE' AND OLD.receipt_url IS NOT NULL AND NEW.receipt_url IS NULL THEN
        INSERT INTO public.payment_receipt_ledger
            (school_id, payment_id, familia, receipt_image_sha256, referencia, receipt_url,
             valor_comprobante, monto, motivo, actor, nota)
        VALUES (NEW.school_id, NEW.id, public._libro_familia(NEW), OLD.receipt_image_sha256,
                public._libro_ref(OLD.ocr_reference, OLD.receipt_reference_norm), OLD.receipt_url,
                public._comprobante_valor(OLD), 0,
                CASE WHEN NEW.receipt_rejected_at IS DISTINCT FROM OLD.receipt_rejected_at
                     THEN CASE WHEN COALESCE(NEW.rejection_reason, '') LIKE 'Aclaraci%' THEN 'ratificada' ELSE 'rechazo' END
                     ELSE 'retirado' END,
                v_actor, left(NULLIF(btrim(COALESCE(NEW.rejection_reason, '')), ''), 500));
    END IF;

    v_antes   := CASE WHEN TG_OP = 'INSERT' THEN 0 ELSE public._libro_acreditado_fila(OLD) END;
    v_despues := public._libro_acreditado_fila(NEW);
    v_delta   := v_despues - v_antes;

    -- (b) Baja la plata del cobro: reverso de lo que el libro tenga de más.
    IF v_delta < 0 THEN
        v_sobra := (SELECT COALESCE(sum(l.monto), 0) FROM public.payment_receipt_ledger l WHERE l.payment_id = NEW.id)
                   - v_despues;
        v_motivo := COALESCE(CASE WHEN v_label IN ('mover', 'despago', 'reverso') THEN v_label END,
                             CASE WHEN NEW.status IN ('cancelled', 'rejected', 'failed') THEN 'anulacion'
                                  WHEN NEW.status = 'refunded' THEN 'reembolso'
                                  WHEN OLD.status = 'paid' THEN 'despago'
                                  ELSE 'reverso' END);
        IF v_sobra > 0 THEN
            PERFORM public._libro_reversar(NEW.id, v_sobra, v_motivo, v_actor,
                                           format('%s → %s', OLD.status, NEW.status));
        END IF;
        -- C1: el cobro ya no está pagado y había generado saldo a favor.
        IF OLD.status = 'paid' AND NEW.status <> 'paid' THEN
            PERFORM public._libro_revertir_saldo_a_favor(NEW, v_actor, v_motivo || ' (' || OLD.status || ' → ' || NEW.status || ')');
        END IF;
        RETURN NULL;
    END IF;
    IF v_delta = 0 THEN
        RETURN NULL;
    END IF;

    -- (c) Sube la plata. ¿Viene del comprobante de la fila?
    -- v6 (N2): una huella de pasarela/caja que YA estaba en la fila no saca del
    -- libro un comprobante EN REVISIÓN (un coach la sembraba al crear el cobro);
    -- solo excluye si llega en ESTA sentencia (webhook, caja) o por el canal que
    -- fijan el servidor y la administración (efectivo, saldo a favor).
    IF public._libro_excluido(NEW)
       AND NOT (TG_OP = 'UPDATE'
                AND OLD.status IN ('awaiting_approval', 'glosado')
                AND NEW.receipt_url IS NOT NULL
                AND COALESCE(NEW.payment_channel, '') NOT IN ('saldo_a_favor', 'cash')
                AND NEW.provider_transaction_id IS NOT DISTINCT FROM OLD.provider_transaction_id
                AND NEW.wompi_transaction_id    IS NOT DISTINCT FROM OLD.wompi_transaction_id
                AND NEW.cash_session_id         IS NOT DISTINCT FROM OLD.cash_session_id) THEN
        RETURN NULL;
    END IF;
    -- Llaves del comprobante. Si el archivo cambió en este UPDATE y la huella o la
    -- referencia NO, esas son del comprobante anterior (p. ej. el bot registra un
    -- cobro secundario con otro archivo): no se usan para no mezclar comprobantes.
    v_url := NEW.receipt_url;
    v_sha := CASE WHEN TG_OP = 'INSERT' OR NEW.receipt_url IS NOT DISTINCT FROM OLD.receipt_url
                       OR NEW.receipt_image_sha256 IS DISTINCT FROM OLD.receipt_image_sha256
                  THEN NEW.receipt_image_sha256 END;
    v_ref := CASE WHEN TG_OP = 'INSERT' OR NEW.receipt_url IS NOT DISTINCT FROM OLD.receipt_url
                       OR NEW.ocr_reference IS DISTINCT FROM OLD.ocr_reference
                       OR NEW.receipt_reference_norm IS DISTINCT FROM OLD.receipt_reference_norm
                  THEN public._libro_ref(NEW.ocr_reference, NEW.receipt_reference_norm) END;
    IF v_sha IS NULL AND v_ref IS NULL AND v_url IS NULL THEN
        RETURN NULL;
    END IF;
    -- A3 (v5): un cobro anulado/rechazado que vuelve a tener plata (reactivar)
    -- pone su comprobante EN JUEGO: el reverso de la anulación lo había liberado.
    v_en_juego := TG_OP = 'INSERT'
               OR OLD.status IN ('awaiting_approval', 'glosado', 'cancelled', 'rejected', 'failed')
               OR NEW.receipt_url          IS DISTINCT FROM OLD.receipt_url
               OR NEW.receipt_image_sha256 IS DISTINCT FROM OLD.receipt_image_sha256
               OR NEW.ocr_reference        IS DISTINCT FROM OLD.ocr_reference
               OR COALESCE(v_label, '') = 'saldo_a_favor';   -- el sobrante del mismo comprobante (solo endurece)
    v_en_juego := COALESCE(v_en_juego, false);
    IF NOT v_en_juego THEN
        RETURN NULL;
    END IF;
    -- A3 (v5): al anular, fn_payments_huella_pasa_al_anular suelta la huella y la
    -- referencia del cobro (libera los índices únicos). Si el MISMO archivo vuelve
    -- a acreditar (reactivar), sus llaves se recuperan de lo que el libro anotó
    -- para este cobro y este archivo: si no, el comprobante quedaría identificado
    -- solo por la ruta y podría acreditarse otra vez con otra ruta.
    IF TG_OP = 'UPDATE' AND v_url IS NOT NULL AND (v_sha IS NULL OR v_ref IS NULL) THEN
        SELECT l.receipt_image_sha256, l.referencia
          INTO v_k_sha, v_k_ref
          FROM public.payment_receipt_ledger l
         WHERE l.payment_id = NEW.id AND l.receipt_url = v_url AND NOT l.sin_comprobante
           AND (l.receipt_image_sha256 IS NOT NULL OR l.referencia IS NOT NULL)
         ORDER BY l.id DESC
         LIMIT 1;
        IF FOUND THEN
            v_sha := COALESCE(v_sha, v_k_sha);
            v_ref := COALESCE(v_ref, v_k_ref);
        END IF;
    END IF;

    -- A1/A2 (v5): candados por llave ANTES de leer el libro. Cada sentencia que
    -- sigue toma una foto nueva (READ COMMITTED): ve lo que confirmó quien tenía
    -- el candado.
    -- v6 (N1): llaves ampliadas y candado del GRUPO del comprobante; el
    -- cierre del grupo se calcula UNA vez, ya con los candados tomados.
    v_k0 := public._libro_llaves_k0(NEW.school_id, v_sha, v_ref, v_url);
    PERFORM public._libro_candados_k(NEW.school_id, v_k0);
    v_k  := public._libro_grupo_cerrar(NEW.school_id, v_k0);

    -- ¿Quién acredita? La administración de la escuela (sesión), o una RPC que
    -- ya validó a la administración y entra con service_role (autorización de
    -- tipo 'administracion' en esta transacción).
    v_admin := (auth.uid() IS NOT NULL
                AND (NEW.school_id = ANY (public.user_admin_school_ids())
                     OR COALESCE(public.is_platform_admin(), false)))
            OR EXISTS (SELECT 1 FROM public.payment_receipt_ledger_autorizacion a
                        WHERE a.payment_id = NEW.id AND a.txid = txid_current() AND a.tipo = 'administracion');
    v_admin := COALESCE(v_admin, false);
    -- B1/B3/B4 (v5): la administración escribe en ESTA sentencia el valor del
    -- comprobante y su nota: lo que pase de ese valor queda autorizado como
    -- «otro medio» (dos transferencias, resto en efectivo…), con la nota.
    v_conf_aqui := NEW.receipt_amount_confirmed > 0
                   AND (TG_OP = 'INSERT'
                        OR NEW.receipt_amount_confirmed     IS DISTINCT FROM OLD.receipt_amount_confirmed
                        OR NEW.receipt_amount_confirmed_at  IS DISTINCT FROM OLD.receipt_amount_confirmed_at
                        OR NEW.receipt_amount_change_reason IS DISTINCT FROM OLD.receipt_amount_change_reason);
    v_conf_aqui := COALESCE(v_conf_aqui, false);
    v_conf_nota := CASE WHEN v_admin AND v_conf_aqui
                        THEN NULLIF(btrim(COALESCE(NEW.receipt_amount_change_reason, '')), '') END;
    IF length(COALESCE(v_conf_nota, '')) < 5 THEN
        v_conf_nota := NULL;
    END IF;

    v_fam    := public._libro_familia(NEW);
    v_llaves := public._libro_llaves(NEW);
    -- v7 (N10): valor de REUSO del grupo (solo filas que acreditaron; si no hay,
    -- lecturas). Es lo que se anota como valor_comprobante.
    v_reuso  := public._libro_valor_reuso_k(NEW, v_k);
    -- Valor para ESTE cobro: v6 (N5) el MÁXIMO (un confirmado MENOR no libera
    -- valor); una confirmación de la escuela MAYOR cuenta solo aquí y queda en
    -- valor_confirmado.
    v_valor  := NULLIF(GREATEST(COALESCE(CASE WHEN v_conf_aqui THEN NEW.receipt_amount_confirmed END, 0),
                                COALESCE(public._comprobante_confirmado_vigente(NEW), 0),
                                COALESCE(v_reuso, 0)), 0);
    v_conf_fila := CASE WHEN v_valor > COALESCE(v_reuso, 0) + 1 THEN v_valor END;
    v_neto   := public._libro_neto_k(NEW.school_id, v_k);
    -- v6 (N3): fuera de la administración (bot, auto-aprobación) la familia se
    -- decide sin teléfonos.
    v_otras  := public._libro_neto_otras_familias_k(NEW.school_id, v_k, v_llaves, false, NOT v_admin);

    -- Autorización explícita de la escuela (núcleo) para ESTE cobro en ESTA transacción.
    WITH usadas AS (
        DELETE FROM public.payment_receipt_ledger_autorizacion a
         WHERE a.payment_id = NEW.id AND a.txid = txid_current() AND a.tipo = 'otro_medio'
        RETURNING a.monto, a.nota)
    SELECT COALESCE(sum(monto), 0), max(nota) INTO v_aut, v_nota_aut FROM usadas;

    IF v_valor IS NULL THEN
        -- Sin valor conocido: solo si el comprobante no ha acreditado nada.
        v_rec := CASE WHEN v_neto > 0 THEN 0 ELSE v_delta END;
    ELSE
        v_disp := GREATEST(v_valor - v_neto, 0);
        v_rec  := CASE WHEN v_delta <= v_disp * 1.005 + 1 THEN v_delta ELSE v_disp END;
    END IF;
    v_resto := v_delta - v_rec;
    -- La nota de la escuela con el valor del comprobante autoriza el resto.
    IF v_resto > 1 AND v_aut < v_resto - 1 AND v_conf_nota IS NOT NULL THEN
        v_aut      := v_resto;
        v_nota_aut := left('La escuela confirmó: ' || v_conf_nota, 500);
    END IF;

    IF v_rec > 0 AND v_otras > 0 THEN
        -- B5/B6 (v5): familia por llaves actuales. Fuera de la administración,
        -- cualquier familia distinta bloquea (bot, auto-aprobación). En la
        -- administración, el bloqueo duro es solo para familias CLARAMENTE
        -- distintas; si alguna no tiene cuenta, se acredita y queda en revisión.
        v_claras := CASE WHEN v_admin
                         THEN public._libro_neto_otras_familias_k(NEW.school_id, v_k, v_llaves, true)
                         ELSE v_otras END;
        IF v_claras > 0 THEN
            RAISE EXCEPTION 'comprobante_otra_familia: este comprobante ya pagó % a otra familia; si es de este cobro, muévelo desde el cobro donde quedó («Este comprobante es de otro cobro»)',
                public._formato_cop(v_claras) USING ERRCODE = 'P0001';
        END IF;
        v_revision := format('Revisar: este comprobante también acreditó %s en un cobro de otra identidad de la escuela (sin cuenta o sin datos en común); confirma que es la misma familia.',
                             public._formato_cop(v_otras));
    END IF;
    IF v_resto > 1 AND v_aut < v_resto - 1 THEN
        IF v_neto > 0 THEN
            RAISE EXCEPTION 'comprobante_ya_acreditado: el comprobante (%) ya acreditó %; quedan % y se intentó acreditar %',
                COALESCE(public._formato_cop(v_valor), 'sin valor leído'), public._formato_cop(v_neto),
                public._formato_cop(GREATEST(COALESCE(v_valor, 0) - v_neto, 0)), public._formato_cop(v_delta)
                USING ERRCODE = 'P0001',
                      HINT = 'Si llegó más plata, confírmalo al aprobar (pago completo) o regístrala con su propio comprobante.';
        END IF;
        -- v5: el front viejo / la PWA en caché muestran el mensaje tal cual: en
        -- palabras de la escuela y con la salida (la hoja nueva). El código va
        -- en DETAIL (lo leen el front nuevo y el BFF).
        RAISE EXCEPTION 'El comprobante trae % y se intentó registrar %. No se registró: abre el pago en la hoja de aprobación (si no la ves, actualiza la app) y apruébalo como abono, o confirma ahí que el resto llegó por otro medio.',
            public._formato_cop(v_valor), public._formato_cop(v_delta)
            USING ERRCODE = 'P0001',
                  DETAIL = 'supera_comprobante',
                  HINT = 'La hoja de aprobación deja aprobarlo como abono o confirmar el pago completo con una nota.';
    END IF;
    IF v_resto <= 1 THEN
        v_rec := v_delta; v_resto := 0;
    END IF;

    -- v8 (D3): una lectura que NO es del servidor no fija valor de reuso por
    -- encima de lo que se acredita con ella, salvo nota (≥ 5) trazada aquí.
    --   · «Registrar pago»: register_manual_* fija el tope (GUC, solo baja).
    --   · Lectura escrita por la administración (admin_lectura): lo que el
    --     grupo acredita con esta aprobación + lo que deben los cubiertos.
    v_reuso_fila := v_reuso;
    v_tope := NULLIF(btrim(COALESCE(current_setting('sportmaps.libro_tope_lectura', true), '')), '');
    IF v_tope ~ '^[0-9]+(\.[0-9]+)?$' THEN
        v_tope_n    := v_tope::numeric;
        v_nota_lect := NULLIF(btrim(COALESCE(current_setting('sportmaps.libro_nota_lectura', true), '')), '');
        v_traza     := 'Registrar pago';
    ELSIF NEW.receipt_image_sha256_source = 'admin_lectura' AND v_label IS DISTINCT FROM 'saldo_a_favor' THEN
        v_tope_n := v_neto + v_delta
                  + (SELECT COALESCE(sum(GREATEST(o.amount - COALESCE(o.early_payment_discount_applied, 0) - COALESCE(o.amount_paid, 0), 0)), 0)
                       FROM public.payments o
                      WHERE o.school_id = NEW.school_id AND o.id <> NEW.id
                        AND o.status IN ('awaiting_approval', 'glosado')
                        AND o.receipt_url = ANY (ARRAY(SELECT substr(x, 5) FROM unnest(v_k) x WHERE x LIKE 'url:%')));
        v_nota_lect := CASE WHEN length(btrim(COALESCE(NEW.receipt_amount_change_reason, ''))) >= 5
                             AND (v_conf_aqui OR public._comprobante_confirmado_vigente(NEW) IS NOT NULL)
                            THEN btrim(NEW.receipt_amount_change_reason) END;
        v_traza  := 'lectura escrita por la administración';
    END IF;
    IF v_tope_n IS NOT NULL AND v_reuso_fila > v_tope_n + 1 THEN
        IF length(COALESCE(v_nota_lect, '')) >= 5 THEN
            v_traza := format(' · %s: lectura %s por encima de lo acreditado (%s), vale para otros cobros con la nota: %s',
                              v_traza, public._formato_cop(v_reuso_fila), public._formato_cop(v_tope_n), left(v_nota_lect, 200));
        ELSE
            v_traza := format(' · %s: lectura %s; para otros cobros vale solo lo acreditado (%s), sin nota',
                              v_traza, public._formato_cop(v_reuso_fila), public._formato_cop(v_tope_n));
            v_reuso_fila := GREATEST(v_tope_n, 0);
        END IF;
    ELSE
        v_traza := '';
    END IF;

    v_motivo := CASE WHEN v_label = 'saldo_a_favor' THEN 'saldo_a_favor'
                     WHEN TG_OP = 'UPDATE' AND OLD.status = 'glosado' THEN 'glosa_aceptada'
                     ELSE 'aprobacion' END;
    -- v7 (N10): valor_comprobante = valor de REUSO (sin la confirmación de la
    -- escuela); si la escuela confirmó MÁS para este cobro, va en
    -- valor_confirmado y en la nota (trazado; no lo hereda otro cobro).
    IF v_rec > 0 THEN
        INSERT INTO public.payment_receipt_ledger
            (school_id, payment_id, familia, receipt_image_sha256, referencia, receipt_url,
             valor_comprobante, valor_confirmado, monto, motivo, actor, nota)
        VALUES (NEW.school_id, NEW.id, v_fam, v_sha, v_ref, v_url, v_reuso_fila, v_conf_fila, v_rec, v_motivo, v_actor,
                left(format('%s → %s', CASE WHEN TG_OP = 'INSERT' THEN 'nuevo' ELSE OLD.status END, NEW.status)
                     || v_traza
                     || CASE WHEN v_conf_fila IS NOT NULL
                             THEN format(' · la escuela confirmó %s para este cobro (valor del comprobante para otros cobros: %s)%s',
                                         public._formato_cop(v_conf_fila), COALESCE(public._formato_cop(v_reuso), 'sin lectura'),
                                         COALESCE(': ' || left(NULLIF(btrim(COALESCE(NEW.receipt_amount_change_reason, '')), ''), 200), ''))
                             ELSE '' END, 500));
    END IF;
    IF v_resto > 0 THEN
        INSERT INTO public.payment_receipt_ledger
            (school_id, payment_id, familia, receipt_image_sha256, referencia, receipt_url,
             valor_comprobante, valor_confirmado, monto, motivo, sin_comprobante, actor, nota)
        VALUES (NEW.school_id, NEW.id, v_fam, v_sha, v_ref, v_url, v_reuso_fila, v_conf_fila, v_resto, 'otro_medio', true, v_actor,
                left(COALESCE(v_nota_aut, 'La escuela confirmó plata por otro medio'), 500));
    END IF;
    IF v_revision IS NOT NULL THEN
        PERFORM public._pagos_marcar_revision(NEW.id, v_revision);
        -- v6 (N6): el núcleo lo devuelve (revision_familia) para que Mapi lo
        -- diga. Solo un aviso: no autoriza nada.
        PERFORM set_config('sportmaps.libro_revision_familia', left(v_revision, 300), true);
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_payments_libro_comprobantes() FROM PUBLIC, anon, authenticated, service_role;

-- Sobrante de un comprobante como saldo a favor (lo llama el trigger de saldo
-- a favor con el excedente YA calculado contra el libro). Sube amount_paid
-- (el libro lo anota como 'saldo_a_favor' y lo valida), registra el ajuste y
-- lo consume en los cobros abiertos de la familia.
CREATE OR REPLACE FUNCTION public._libro_saldo_a_favor_registrar(p_payment_id uuid, p_excedente numeric, p_actor uuid, p_motivo text)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    r          public.payments%ROWTYPE;
    v_esperado numeric;
    v_paid     numeric;
    v_seq      integer;
BEGIN
    SELECT * INTO r FROM public.payments WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND OR r.status <> 'paid' OR COALESCE(p_excedente, 0) <= 0 THEN
        RETURN 0;
    END IF;
    IF EXISTS (SELECT 1 FROM public.payment_adjustments a WHERE a.payment_id = r.id AND a.kind = 'saldo_a_favor') THEN
        RETURN 0;
    END IF;
    v_esperado := r.amount - COALESCE(r.early_payment_discount_applied, 0);
    v_paid     := GREATEST(COALESCE(r.amount_paid, v_esperado), v_esperado) + round(p_excedente);

    PERFORM set_config('sportmaps.libro_motivo', 'saldo_a_favor', true);
    UPDATE public.payments SET amount_paid = v_paid, updated_at = now() WHERE id = r.id;
    PERFORM set_config('sportmaps.libro_motivo', '', true);

    SELECT COALESCE(max(a.sequence), 0) + 1 INTO v_seq FROM public.payment_adjustments a WHERE a.payment_id = r.id;
    INSERT INTO public.payment_adjustments (
        school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
        basis, pct, amount, scope, context, reason_code, reason_text,
        amount_before, amount_after, amount_paid_at, created_by)
    VALUES (
        r.school_id, r.id, NULL, 'saldo_a_favor', 'saldo_a_favor', 'pago', v_seq,
        'valor', NULL, round(p_excedente), 'linea', 'al_pagar', 'saldo_a_favor',
        left(COALESCE(NULLIF(btrim(p_motivo), ''), 'Pagó de más: saldo a favor'), 300),
        r.amount, r.amount, v_paid, (SELECT pr.id FROM public.profiles pr WHERE pr.id = p_actor));

    PERFORM public._saldo_a_favor_consumir(
        r.school_id,
        public._saldo_a_favor_dueno(r.child_id, r.unregistered_athlete_id, r.user_id, r.parent_id),
        p_actor);
    RETURN round(p_excedente);
END;
$$;

REVOKE ALL ON FUNCTION public._libro_saldo_a_favor_registrar(uuid, numeric, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0b. Backfill: lo YA acreditado hoy (una sola sentencia, antes de los triggers)
-- ─────────────────────────────────────────────────────────────────────────────
-- Cobros vivos con plata y comprobante, fuera de efectivo/pasarela/saldo a favor.
-- v5 (contable A2): al comprobante ACTUAL se le atribuye como máximo su valor,
-- repartido en orden de aprobación entre los cobros que comparten el archivo
-- (un grupo de 3 cobros con un comprobante de 493.119 no puede sumar más). Lo
-- que sobra son abonos anteriores hechos con OTROS comprobantes que ya no están
-- pegados al cobro: entran SIN huella (sin_comprobante, motivo 'backfill'). Así
-- un «mover» o un «despagar» posterior nunca reversa abonos que ese comprobante
-- no hizo (c939354d: 50.000 abonados, comprobante de 10.000). Sin valor
-- conocido, todo al comprobante (no se sabe más; el mover pide el valor y nunca
-- reversa más que él). Las inconsistencias que ya existan entre familias quedan
-- registradas TAL CUAL para que se vean (invariantes_prod.sql).
-- v6 (N4): un cobro EN REVISIÓN (awaiting_approval/glosado) con abonos previos
-- tiene pegado el comprobante NUEVO, todavía sin aprobar: lo abonado antes entra
-- SIN huella (no se le atribuye a ese comprobante) y no consume el valor del
-- archivo para los demás cobros del grupo. Correr
-- docs/libro_comprobantes_precheck_backfill.sql justo antes de aplicar.
-- Rendimiento (quinta auditoría, D): v_cubiertos (saldo a favor) y _libro_valor
-- buscan los cobros del grupo por archivo; sin índice recorrían los cobros de
-- la escuela en cada aprobación (1,3 ms/fila aprobando 1.000). Parcial: solo
-- filas con comprobante. CREATE INDEX normal (CONCURRENTLY no corre dentro de
-- la transacción de la migración); bloquea escrituras de payments mientras se
-- construye (segundos con el volumen de hoy).
-- v7: se crea ANTES del backfill (que corre _libro_llaves_ext por cada fila y
-- buscaba por archivo sin índice: ~2,5 M tuplas en memoria con el volumen de prod).
CREATE INDEX IF NOT EXISTS idx_payments_school_receipt_url
    ON public.payments (school_id, receipt_url)
    WHERE receipt_url IS NOT NULL;

WITH base AS (
    SELECT p.id, p.school_id, p.status, p.receipt_url, p.receipt_image_sha256,
           public._libro_familia(p) AS familia,
           public._libro_ref(p.ocr_reference, p.receipt_reference_norm) AS referencia,
           public._comprobante_valor(p) AS valor_fila,
           public._libro_acreditado_fila(p) AS acred,
           p.status IN ('awaiting_approval', 'glosado') AS en_revision,
           COALESCE(p.approved_at, p.updated_at, now()) AS cuando,
           COALESCE(p.receipt_url, 'cobro:' || p.id::text) AS grupo
      FROM public.payments p
     WHERE p.school_id IS NOT NULL
       AND p.status NOT IN ('cancelled', 'rejected', 'failed')
       AND public._libro_acreditado_fila(p) > 0
       AND (p.receipt_url IS NOT NULL OR p.receipt_image_sha256 IS NOT NULL
            OR public._libro_ref(p.ocr_reference, p.receipt_reference_norm) IS NOT NULL)
       AND NOT public._libro_excluido(p)
       AND NOT EXISTS (SELECT 1 FROM public.payment_receipt_ledger l WHERE l.payment_id = p.id)
),
grupo AS (
    SELECT b.*,
           COALESCE(b.valor_fila, max(b.valor_fila) OVER (PARTITION BY b.school_id, b.grupo)) AS valor,
           COALESCE(sum(CASE WHEN b.en_revision THEN 0 ELSE b.acred END)
                        OVER (PARTITION BY b.school_id, b.grupo ORDER BY b.cuando, b.id
                              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS acred_antes
      FROM base b
),
reparto AS (
    SELECT g.*,
           CASE WHEN g.en_revision THEN 0
                WHEN g.valor IS NULL THEN g.acred
                ELSE LEAST(g.acred, GREATEST(g.valor - g.acred_antes, 0)) END AS al_comprobante
      FROM grupo g
)
INSERT INTO public.payment_receipt_ledger
    (school_id, payment_id, familia, receipt_image_sha256, referencia, receipt_url,
     valor_comprobante, monto, motivo, sin_comprobante, nota, created_at)
SELECT r.school_id, r.id, r.familia, r.receipt_image_sha256, r.referencia, r.receipt_url,
       r.valor, r.al_comprobante, 'backfill', false,
       'Acreditado antes del libro (' || r.status || ')', r.cuando
  FROM reparto r
 WHERE r.al_comprobante > 0
UNION ALL
SELECT r.school_id, r.id, r.familia, NULL, NULL, NULL,
       NULL, r.acred - r.al_comprobante, 'backfill', true,
       CASE WHEN r.en_revision
            THEN 'Abonos anteriores sin huella: el comprobante pegado hoy sigue en revisión (' || r.status || ')'
            ELSE 'Abonos anteriores sin huella: más de lo que vale el comprobante pegado hoy (' || r.status || ')' END,
       r.cuando
  FROM reparto r
 WHERE r.acred - r.al_comprobante > 0;

-- v6 (N1): grupos de lo que el backfill acreditó, en UNA sentencia (sin un
-- candado por fila: nadie más escribe el libro todavía). Componentes conexas
-- de las llaves de cada fila que acredita (sha, referencia, archivo y, por el
-- archivo, el sha/referencia de los cobros con ese mismo archivo).
WITH RECURSIVE
filas AS (
    SELECT l.id, l.school_id,
           public._libro_llaves_ext(l.school_id, ARRAY['sha:' || l.receipt_image_sha256, 'ref:' || l.referencia,
                                                        'url:' || l.receipt_url]) AS ks
      FROM public.payment_receipt_ledger l
     WHERE NOT l.sin_comprobante AND l.monto > 0
),
arista AS (
    SELECT DISTINCT f.school_id, a.k AS a, b.k AS b
      FROM filas f, unnest(f.ks) a(k), unnest(f.ks) b(k)
),
r(school_id, k, comp) AS (
    SELECT DISTINCT e.school_id, e.a, e.a FROM arista e
    UNION
    SELECT r.school_id, e.b, r.comp
      FROM r JOIN arista e ON e.school_id = r.school_id AND e.a = r.k
),
c AS (
    SELECT r.school_id, r.k, min(r.comp) AS comp FROM r GROUP BY r.school_id, r.k
),
g AS (
    SELECT s.school_id, s.comp, nextval('public.payment_receipt_grupo_seq') AS grupo
      FROM (SELECT DISTINCT c.school_id, c.comp FROM c) s
)
INSERT INTO public.payment_receipt_grupo_llave (school_id, llave, grupo)
SELECT c.school_id, c.k, g.grupo
  FROM c JOIN g ON g.school_id = c.school_id AND g.comp = c.comp
ON CONFLICT (school_id, llave) DO NOTHING;

DROP TRIGGER IF EXISTS trg_prl_grupo ON public.payment_receipt_ledger;
CREATE TRIGGER trg_prl_grupo
    BEFORE INSERT ON public.payment_receipt_ledger
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_prl_grupo();

DROP TRIGGER IF EXISTS trg_payments_libro_comprobantes ON public.payments;
CREATE TRIGGER trg_payments_libro_comprobantes
    AFTER UPDATE ON public.payments
    FOR EACH ROW
    WHEN (OLD.status IS DISTINCT FROM NEW.status
          OR OLD.amount_paid IS DISTINCT FROM NEW.amount_paid
          OR OLD.amount IS DISTINCT FROM NEW.amount
          OR OLD.early_payment_discount_applied IS DISTINCT FROM NEW.early_payment_discount_applied
          OR (OLD.receipt_url IS NOT NULL AND NEW.receipt_url IS NULL))
    EXECUTE FUNCTION public.fn_payments_libro_comprobantes();

DROP TRIGGER IF EXISTS trg_payments_libro_comprobantes_ins ON public.payments;
CREATE TRIGGER trg_payments_libro_comprobantes_ins
    AFTER INSERT ON public.payments
    FOR EACH ROW
    WHEN (NEW.status IN ('paid', 'partial') OR COALESCE(NEW.amount_paid, 0) > 0)
    EXECUTE FUNCTION public.fn_payments_libro_comprobantes();

-- A4 (v5): borrar un cobro (el borrado total de un usuario lo hace en cascada:
-- children/profiles → payments) reversa en el libro lo que tenía acreditado
-- (motivo 'borrado'). Sin esto la plata quedaba viva en el libro para siempre
-- (payment_id sin FK, a propósito: el libro no puede bloquear el borrado) y el
-- comprobante no se podía volver a registrar en la cuenta que queda. No bloquea
-- el borrado: solo inserta filas en el libro.
CREATE OR REPLACE FUNCTION public.fn_payments_libro_borrado()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_neto numeric;
BEGIN
    SELECT COALESCE(sum(l.monto), 0) INTO v_neto FROM public.payment_receipt_ledger l WHERE l.payment_id = OLD.id;
    IF v_neto > 0 THEN
        PERFORM public._libro_reversar(OLD.id, v_neto, 'borrado', auth.uid(),
            left('Cobro borrado (' || OLD.status || COALESCE(': ' || left(OLD.concept, 80), '') || ')', 500));
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_payments_libro_borrado() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_payments_libro_borrado ON public.payments;
CREATE TRIGGER trg_payments_libro_borrado
    AFTER DELETE ON public.payments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_payments_libro_borrado();

-- v6 (N7): borrar el cobro que ORIGINÓ un saldo a favor. El FK de
-- payment_adjustments es CASCADE: se lleva el saldo a favor y el descuento que
-- ya se consumió en otro cobro quedaba solo → disponible NEGATIVO de la familia.
-- ANTES de la cascada se aplica lo mismo que al anular (A6): lo consumido queda
-- explícito («Consumido antes de revertir») en el cobro que lo usó y ese cobro
-- pasa a revisión. No bloquea el borrado (borrado total de usuario).
CREATE OR REPLACE FUNCTION public.fn_payments_saldo_a_favor_antes_de_borrar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.payment_adjustments a
                WHERE a.payment_id = OLD.id AND a.kind = 'saldo_a_favor'
                  AND COALESCE(a.reason_text, '') NOT LIKE 'Consumido antes de revertir%') THEN
        PERFORM public._libro_revertir_saldo_a_favor(OLD, auth.uid(),
            'el pago que lo originó se borró (' || OLD.status || ')');
    END IF;
    RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_payments_saldo_a_favor_antes_de_borrar() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_payments_saldo_a_favor_antes_de_borrar ON public.payments;
CREATE TRIGGER trg_payments_saldo_a_favor_antes_de_borrar
    BEFORE DELETE ON public.payments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_payments_saldo_a_favor_antes_de_borrar();

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Saldo a favor: solo el SOBRANTE REAL según el libro
-- ─────────────────────────────────────────────────────────────────────────────
-- Marca el cobro en revisión con una nota al principio (notes ≤ 500).
-- Lo llaman solo funciones SECURITY DEFINER: sin EXECUTE para nadie.
CREATE OR REPLACE FUNCTION public._pagos_marcar_revision(p_payment_id uuid, p_nota text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    UPDATE public.payments
       SET requires_review = true,
           notes = left(p_nota || CASE WHEN notes IS NULL OR btrim(notes) = '' THEN ''
                                       ELSE ' · ' || notes END, 500),
           updated_at = now()
     WHERE id = p_payment_id;
$$;

REVOKE ALL ON FUNCTION public._pagos_marcar_revision(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- AFTER UPDATE OF status, cuando el cobro QUEDA pagado con un comprobante. Corre
-- DESPUÉS de trg_payments_libro_comprobantes (orden alfabético): el libro ya
-- tiene la entrada de esta aprobación. Sobrante = valor del comprobante − lo
-- que el libro le acreditó − lo que deben los cobros del grupo que siguen en
-- revisión con ese mismo archivo (lo van a usar ellos).
CREATE OR REPLACE FUNCTION public.fn_payments_saldo_a_favor_al_aprobar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_valor     numeric;
    v_esperado  numeric := NEW.amount - COALESCE(NEW.early_payment_discount_applied, 0);
    v_sha       text := NEW.receipt_image_sha256;
    v_ref       text := public._libro_ref(NEW.ocr_reference, NEW.receipt_reference_norm);
    v_neto      numeric;
    v_cubiertos numeric := 0;
    v_exc       numeric;
    v_fmt       text;
    v_k         text[];
BEGIN
    IF NEW.receipt_url IS NULL OR public._libro_excluido(NEW) THEN
        RETURN NULL;
    END IF;
    -- v5: register_manual_* (la escuela escribe CUÁNTO recibió) no deja saldo a
    -- favor implícito: el excedente lo registra explícito la RPC familiar. La
    -- marca solo APAGA el saldo a favor (nunca acredita): un GUC no autoriza plata.
    IF COALESCE(current_setting('sportmaps.sin_saldo_a_favor', true), '') = 'on' THEN
        RETURN NULL;
    END IF;
    -- Solo si el comprobante estuvo EN JUEGO en esta aprobación (en revisión o
    -- nuevo en este UPDATE): el archivo viejo de un overdue/partial no es plata nueva.
    IF NOT (OLD.status IN ('awaiting_approval', 'glosado')
            OR NEW.receipt_url IS DISTINCT FROM OLD.receipt_url
            OR NEW.receipt_image_sha256 IS DISTINCT FROM OLD.receipt_image_sha256) THEN
        RETURN NULL;
    END IF;

    -- v6 (N1): el cierre del grupo del comprobante, una vez.
    v_k := public._libro_grupo_llaves(NEW.school_id, v_sha, v_ref, NEW.receipt_url);
    -- v7 (N10): el valor del comprobante DE ESTE COBRO, no el del grupo (el del
    -- grupo podía venir de otro archivo con la misma referencia o de un
    -- pantallazo rechazado: 100.000 reales creaban 250.000 de saldo a favor).
    --   · H19: lo que la escuela confirma en ESTA aprobación, si viene con su
    --     nota o no pasa de la lectura;
    --   · si no, su lectura o su confirmado vigente con nota.
    -- Un cobro cubierto sin lectura propia no genera saldo a favor (lo genera
    -- el principal, descontando lo que deben los cubiertos).
    v_valor := CASE
        WHEN NEW.receipt_amount_confirmed > 0
             AND (NEW.receipt_amount_confirmed    IS DISTINCT FROM OLD.receipt_amount_confirmed
               OR NEW.receipt_amount_confirmed_at IS DISTINCT FROM OLD.receipt_amount_confirmed_at)
             AND (length(btrim(COALESCE(NEW.receipt_amount_change_reason, ''))) >= 5
                  OR NEW.receipt_amount_confirmed <= COALESCE(public._comprobante_lectura(NEW), 0) + 1)
            THEN NEW.receipt_amount_confirmed
        ELSE NULLIF(GREATEST(COALESCE(public._comprobante_lectura(NEW), 0),
                             COALESCE(CASE WHEN length(btrim(COALESCE(NEW.receipt_amount_change_reason, ''))) >= 5
                                           THEN public._comprobante_confirmado_vigente(NEW) END, 0)), 0)
    END;
    IF v_valor IS NULL OR v_valor <= 0 THEN
        RETURN NULL;
    END IF;

    v_neto := public._libro_neto_k(NEW.school_id, v_k);
    -- v8 (D3): lectura escrita por la administración (no del servidor) y sin
    -- nota: el sobrante no se acredita solo; queda en revisión con el rastro.
    IF NEW.receipt_image_sha256_source = 'admin_lectura'
       AND length(btrim(COALESCE(NEW.receipt_amount_change_reason, ''))) < 5
       AND round(v_valor - v_neto) > 1 THEN
        PERFORM public._pagos_marcar_revision(NEW.id,
            'Saldo a favor NO acreditado: la lectura del comprobante (' || public._formato_cop(v_valor)
            || ') la escribió la administración, no la leyó el servidor; si llegó esa plata, confírmala con una nota.');
        RETURN NULL;
    END IF;
    -- v6 (N1): los cobros en revisión con CUALQUIER archivo del grupo.
    SELECT COALESCE(sum(GREATEST(o.amount - COALESCE(o.early_payment_discount_applied, 0) - COALESCE(o.amount_paid, 0), 0)), 0)
      INTO v_cubiertos
      FROM public.payments o
     WHERE o.school_id = NEW.school_id AND o.id <> NEW.id
       AND o.status IN ('awaiting_approval', 'glosado')
       AND o.receipt_url = ANY (ARRAY(SELECT substr(x, 5) FROM unnest(v_k) x WHERE x LIKE 'url:%'));
    v_exc := round(v_valor - v_neto - v_cubiertos);
    IF v_exc <= 1 THEN
        RETURN NULL;
    END IF;

    v_fmt := '$' || replace(to_char(round(v_valor), 'FM999,999,999,990'), ',', '.');

    BEGIN
        -- a. Recargo del enlace de pago: es de la escuela, no saldo a favor.
        IF v_valor = NEW.gross_amount
           OR EXISTS (SELECT 1 FROM public.payment_links l
                       WHERE l.payment_id = NEW.id
                         AND (l.gross_amount = v_valor
                              OR round(NEW.amount * (1 + COALESCE(l.fee_pct, 0) / 100)) = v_valor
                              OR round(l.base_amount * (1 + COALESCE(l.fee_pct, 0) / 100)) = v_valor)) THEN
            IF NEW.gross_amount IS NULL THEN
                UPDATE public.payments SET gross_amount = v_valor, updated_at = now() WHERE id = NEW.id;
            END IF;
            RETURN NULL;
        END IF;

        -- Sin huella de imagen NI referencia: no se sabe si el comprobante ya se
        -- usó con otro archivo. Queda en revisión (spec pago-hermanas-un-comprobante, Q4).
        IF v_sha IS NULL AND v_ref IS NULL THEN
            PERFORM public._pagos_marcar_revision(NEW.id,
                'Saldo a favor NO acreditado: el comprobante (' || v_fmt
                || ') llegó sin huella ni referencia; revisar a mano.');
            RETURN NULL;
        END IF;

        -- Lectura dudosa (más de 4 veces lo esperado): no se acredita, pero queda rastro.
        IF v_valor > 4 * (v_esperado + v_cubiertos) THEN
            PERFORM public._pagos_marcar_revision(NEW.id,
                'Saldo a favor NO acreditado: el comprobante dice ' || v_fmt
                || ', más de 4 veces lo esperado; confirmar el valor y registrar a mano.');
            RETURN NULL;
        END IF;

        -- b. Plata de más: saldo a favor por el sobrante que el libro confirma.
        PERFORM public._libro_saldo_a_favor_registrar(NEW.id, v_exc, NEW.approved_by,
            'Pagó de más con el comprobante (' || v_fmt || '): saldo a favor');
    EXCEPTION WHEN OTHERS THEN
        -- El saldo a favor nunca traba la aprobación, pero tampoco se pierde en silencio.
        RAISE WARNING 'fn_payments_saldo_a_favor_al_aprobar: % (pago %)', SQLERRM, NEW.id;
        BEGIN
            PERFORM public._pagos_marcar_revision(NEW.id,
                left('Saldo a favor NO acreditado por un error (' || SQLERRM || '); comprobante de '
                     || v_fmt || '. Revisar a mano.', 300));
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'fn_payments_saldo_a_favor_al_aprobar: tampoco se pudo marcar (pago %): %', NEW.id, SQLERRM;
        END;
    END;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_payments_saldo_a_favor_al_aprobar() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_payments_saldo_a_favor_al_aprobar ON public.payments;
CREATE TRIGGER trg_payments_saldo_a_favor_al_aprobar
    AFTER UPDATE OF status ON public.payments
    FOR EACH ROW
    WHEN (NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid' AND NEW.receipt_url IS NOT NULL)
    EXECUTE FUNCTION public.fn_payments_saldo_a_favor_al_aprobar();

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Pronto pago: tope SIEMPRE del servidor, con la fecha del comprobante y
--    sobre la base SIN mora
-- ─────────────────────────────────────────────────────────────────────────────
-- Mensualidad, escuela con pronto pago, dentro de la ventana (días desde la
-- creación o día del mes) y sin cobros impagos anteriores. Devuelve el
-- descuento en pesos (0 = no aplica). H1 contable: el % va sobre amount −
-- late_fee_amount (el recargo por mora no se descuenta).
CREATE OR REPLACE FUNCTION public._pronto_pago_vigente(p_payment public.payments, p_fecha date)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_enabled boolean;
    v_days    integer;
    v_pct     numeric;
    v_modo    text;
    v_limite  date;
    v_impago  boolean := false;
    v_base    numeric;
BEGIN
    v_base := GREATEST(COALESCE(p_payment.amount, 0) - COALESCE(p_payment.late_fee_amount, 0), 0);
    IF p_payment.id IS NULL OR p_fecha IS NULL OR p_payment.created_at IS NULL
       OR v_base <= 0
       OR NOT (p_payment.payment_category IS NULL OR p_payment.payment_category = 'mensualidad') THEN
        RETURN 0;
    END IF;

    SELECT ss.early_payment_discount_enabled,
           COALESCE(NULLIF(ss.early_payment_discount_days, 0), 5),
           COALESCE(ss.early_payment_discount_percentage, 0),
           COALESCE(ss.early_payment_discount_mode, 'days_from_creation')
      INTO v_enabled, v_days, v_pct, v_modo
      FROM public.school_settings ss
     WHERE ss.school_id = p_payment.school_id;
    IF NOT COALESCE(v_enabled, false) OR COALESCE(v_pct, 0) <= 0 THEN
        RETURN 0;
    END IF;

    IF v_modo = 'day_of_month' THEN
        v_limite := date_trunc('month', p_payment.created_at AT TIME ZONE 'America/Bogota')::date
                    + (LEAST(GREATEST(v_days, 1), 28) - 1);
    ELSE
        v_limite := (p_payment.created_at AT TIME ZONE 'America/Bogota')::date + v_days;
    END IF;
    IF p_fecha > v_limite THEN
        RETURN 0;
    END IF;

    IF p_payment.child_id IS NOT NULL THEN
        SELECT EXISTS (SELECT 1 FROM public.payments p
                        WHERE p.school_id = p_payment.school_id AND p.child_id = p_payment.child_id
                          AND p.status IN ('pending', 'overdue', 'partial')
                          AND p.created_at < p_payment.created_at AND p.id <> p_payment.id)
          INTO v_impago;
    ELSIF p_payment.parent_id IS NOT NULL THEN
        SELECT EXISTS (SELECT 1 FROM public.payments p
                        WHERE p.school_id = p_payment.school_id AND p.parent_id = p_payment.parent_id
                          AND p.status IN ('pending', 'overdue', 'partial')
                          AND p.created_at < p_payment.created_at AND p.id <> p_payment.id)
          INTO v_impago;
    END IF;
    IF v_impago THEN
        RETURN 0;
    END IF;

    RETURN round(v_base * v_pct / 100);
END;
$$;

REVOKE ALL ON FUNCTION public._pronto_pago_vigente(public.payments, date) FROM PUBLIC, anon, authenticated, service_role;

-- Copia de la viva (20261105111401) con dos cambios: (M2) sin atajo por GUC: el
-- tope se recalcula siempre, con la FECHA EN QUE LLEGÓ EL COMPROBANTE
-- (receipt_submitted_at: la escribe solo el servidor, fn_payments_receipt_review_columns
-- corre antes), y (H1) sobre la base sin mora (_pronto_pago_vigente).
CREATE OR REPLACE FUNCTION public.fn_payments_pronto_pago_servidor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_rol      text := COALESCE(auth.role(), '');
    v_pedido   numeric;
    v_max      numeric := 0;
    v_final    numeric;
    v_fecha    date;
    v_base     public.payments;
BEGIN
    -- Solo peticiones de cliente (PostgREST con JWT de usuario). service_role,
    -- crons, SQL editor y migraciones (sin claims) no se tocan.
    IF v_rol NOT IN ('authenticated', 'anon') THEN
        RETURN NEW;
    END IF;

    -- Personal de la escuela del cobro: decide el pronto pago a mano
    -- (spec §15). Mismo criterio que fn_guard_payments_client.
    IF NEW.school_id IS NOT NULL
       AND NEW.school_id = ANY (public.user_staff_school_ids())
       AND (TG_OP = 'INSERT' OR OLD.school_id IS NOT DISTINCT FROM NEW.school_id) THEN
        RETURN NEW;
    END IF;

    -- created_at abre la ventana del pronto pago: el cliente no lo mueve.
    IF TG_OP = 'UPDATE' THEN
        NEW.created_at := OLD.created_at;
    ELSIF NEW.created_at IS NULL OR NEW.created_at > now() THEN
        NEW.created_at := now();
    END IF;

    -- Descuento por hermanos: solo lo estampa open_month (servidor).
    IF TG_OP = 'INSERT' AND COALESCE(NEW.sibling_discount_applied, 0) <> 0 THEN
        RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: sibling_discount_applied'
            USING ERRCODE = '42501',
                  HINT = 'El descuento por hermanos lo calcula el sistema.';
    END IF;

    v_pedido := NEW.early_payment_discount_applied;
    IF v_pedido IS NULL THEN
        RETURN NEW;
    END IF;
    -- El valor congelado que el front reenvía sin cambios no se recalcula
    -- (ya pasó por aquí cuando se escribió).
    IF TG_OP = 'UPDATE' AND v_pedido IS NOT DISTINCT FROM OLD.early_payment_discount_applied THEN
        RETURN NEW;
    END IF;

    -- ── Tope calculado por el servidor ─────────────────────────────────────
    -- Fecha: la del comprobante (si llegó) y nunca futura; si no, hoy.
    v_fecha := (LEAST(COALESCE(CASE WHEN TG_OP = 'UPDATE' THEN NEW.receipt_submitted_at END, now()), now())
                AT TIME ZONE 'America/Bogota')::date;
    IF v_pedido > 0 THEN
        v_base := NEW;
        v_max  := public._pronto_pago_vigente(v_base, v_fecha);
    END IF;

    v_final := LEAST(GREATEST(v_pedido, 0), COALESCE(v_max, 0));
    NEW.early_payment_discount_applied := CASE WHEN v_final > 0 THEN v_final ELSE NULL END;

    RETURN NEW;
END;
$function$;

-- Función de trigger: sin EXECUTE para nadie (igual que antes).
REVOKE ALL ON FUNCTION public.fn_payments_pronto_pago_servidor() FROM PUBLIC, anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4b. Lo que trae el comprobante de un cobro y lo que ESE comprobante ya pagó
-- ─────────────────────────────────────────────────────────────────────────────
-- recibido:   _libro_valor. v7 (N10): el valor que el libro registró para el
--             grupo en filas que ACREDITARON (si las hay) o la mayor lectura del
--             grupo; o, si es mayor, lo que la escuela confirmó para ESTE cobro.
-- acreditado: el NETO del libro para esa huella (sha O referencia O archivo),
--             en TODOS los cobros, incluido éste (A1/A4: un abono ya aprobado
--             con el mismo comprobante cuenta). Ya no depende de columnas que
--             se sueltan o se reescriben.
CREATE OR REPLACE FUNCTION public._comprobante_lo_recibido(
    p_payment public.payments, OUT recibido numeric, OUT acreditado numeric)
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    recibido   := NULL;
    acreditado := 0;
    IF p_payment.id IS NULL OR p_payment.receipt_url IS NULL THEN
        RETURN;
    END IF;
    recibido   := public._libro_valor(p_payment);
    acreditado := public._libro_neto(p_payment.school_id, p_payment.receipt_image_sha256,
                                     public._libro_ref(p_payment.ocr_reference, p_payment.receipt_reference_norm),
                                     p_payment.receipt_url);
END;
$$;

REVOKE ALL ON FUNCTION public._comprobante_lo_recibido(public.payments) FROM PUBLIC, anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. aprobar_comprobante_nucleo: el camino explícito de aprobación
-- ─────────────────────────────────────────────────────────────────────────────
-- Copia de la viva (20261126101150, md5 0d1224ce…) con: permisos ANTES de
-- cualquier candado y un solo error para «no existe»/«sin permiso» (M1),
-- comprobante en revisión obligatorio, candado por archivo, lo recibido y lo YA
-- ACREDITADO POR ESE COMPROBANTE según el LIBRO (incluido este cobro: A1/A4),
-- pronto pago vigente a la fecha del comprobante (el tope lo recalcula el
-- servidor, sin GUC), autorización de un solo uso cuando la escuela acredita
-- más que el comprobante (el resto «por otro medio»), Mapi sin abonos si la
-- escuela no recibe cuotas, y el estado final releído.
CREATE OR REPLACE FUNCTION public.aprobar_comprobante_nucleo(p_actor uuid, p_payment_id uuid, p_abono numeric DEFAULT NULL::numeric, p_pagado_antes numeric DEFAULT NULL::numeric, p_monto_confirmado numeric DEFAULT NULL::numeric, p_motivo_confirmado text DEFAULT NULL::text, p_avisar boolean DEFAULT true, p_solo_nivel2 boolean DEFAULT false, p_tope numeric DEFAULT NULL::numeric, p_idempotency_key uuid DEFAULT NULL::uuid, p_canal text DEFAULT 'app'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_p           public.payments%ROWTYPE;
  v_url         text;
  v_ya          jsonb;
  v_due         numeric;
  v_prev        numeric;
  v_rem         numeric;
  v_abono       numeric;
  v_total       numeric;
  v_es_abono    boolean;
  v_saldo       numeric;
  v_pagado      numeric;
  v_metodo      text;
  v_falta       text;
  v_dest        uuid;
  v_escuela     text;
  v_activadas   int := 0;
  v_res         jsonb;
  v_lectura     numeric;
  v_recibido    numeric;
  v_acreditado  numeric := 0;
  v_disp        numeric;
  v_desc        numeric := 0;
  v_desc_nuevo  numeric;
  v_cuotas      boolean;
  v_nota        text;
  v_estado      text;
  v_pagado_fin  numeric;
  v_guardar_conf boolean := false;
  v_escuela_id  uuid;
  v_extra       numeric;
  v_sha_k       text;
  v_ref_k       text;
  v_pasarela    text;
  v_rev_fam     text;
BEGIN
  IF p_actor IS NULL THEN
    RAISE EXCEPTION 'no_autenticado' USING ERRCODE = '42501';
  END IF;
  IF p_actor IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'actor_distinto: el actor no coincide con la sesión' USING ERRCODE = '42501';
  END IF;
  IF p_abono IS NOT NULL AND p_abono <= 0 THEN
    RAISE EXCEPTION 'monto_invalido: el abono tiene que ser mayor que cero' USING ERRCODE = '22023';
  END IF;
  IF p_monto_confirmado IS NOT NULL AND p_monto_confirmado <= 0 THEN
    RAISE EXCEPTION 'monto_invalido: el valor confirmado tiene que ser mayor que cero' USING ERRCODE = '22023';
  END IF;
  IF p_canal IS NULL OR p_canal NOT IN ('app', 'mapi_app', 'mapi_whatsapp') THEN
    RAISE EXCEPTION 'canal_invalido: %', p_canal USING ERRCODE = '22023';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('pago_operaciones:' || p_idempotency_key::text, 0));
    SELECT o.resultado INTO v_ya FROM public.pago_operaciones o WHERE o.idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_ya || jsonb_build_object('ya_aplicada', true);
    END IF;
  END IF;

  -- M1: el alcance se valida con una lectura simple, ANTES de cualquier
  -- candado (advisory o de fila), y «no existe» y «no es tuyo» dan el mismo
  -- error (sin oráculo de existencia).
  SELECT p.receipt_url, p.school_id, p.receipt_image_sha256, public._libro_ref(p.ocr_reference, p.receipt_reference_norm)
    INTO v_url, v_escuela_id, v_sha_k, v_ref_k
    FROM public.payments p WHERE p.id = p_payment_id;
  IF NOT FOUND OR NOT (v_escuela_id = ANY (public.user_admin_school_ids()) OR COALESCE(public.is_platform_admin(), false)) THEN
    RAISE EXCEPTION 'sin_permiso: solo la administración de la escuela aprueba pagos' USING ERRCODE = '42501';
  END IF;

  -- v5 (A1/A2): candados por LLAVE del comprobante (sha, referencia, archivo),
  -- en el mismo orden que el trigger del libro y el mover, ANTES que el de la
  -- fila: dos aprobaciones del mismo comprobante (aunque lleguen con archivos
  -- distintos) se esperan y la segunda ve lo que la primera acreditó.
  PERFORM public._libro_candados(v_escuela_id, v_sha_k, v_ref_k, v_url);

  SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cobro_no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_p.receipt_image_sha256 IS DISTINCT FROM v_sha_k
     OR public._libro_ref(v_p.ocr_reference, v_p.receipt_reference_norm) IS DISTINCT FROM v_ref_k THEN
    RAISE EXCEPTION 'cobro_cambio: el comprobante del cobro cambió desde que se preparó; vuelve a revisarlo'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_p.school_id IS DISTINCT FROM v_escuela_id THEN
    RAISE EXCEPTION 'cobro_cambio: el cobro cambió desde que se preparó; vuelve a revisarlo' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.school_is_operational(v_p.school_id) THEN
    RAISE EXCEPTION 'escuela_no_operativa: la cuenta de la escuela está bloqueada para esta operación'
      USING ERRCODE = '42501';
  END IF;
  IF v_p.status NOT IN ('awaiting_approval', 'pending', 'overdue', 'partial') THEN
    RAISE EXCEPTION 'cobro_no_abierto: este cobro ya no está abierto (pudo aprobarse mientras tanto)'
      USING ERRCODE = 'P0001';
  END IF;
  -- (20261127130504) «Aprobar comprobante» exige un comprobante EN REVISIÓN. Si
  -- otro admin lo movió, lo rechazó o se ratificó la glosa con la hoja abierta,
  -- no se aprueba un cobro sin comprobante.
  IF v_p.status <> 'awaiting_approval' OR v_p.receipt_url IS NULL THEN
    RAISE EXCEPTION 'sin_comprobante: este cobro ya no tiene un comprobante en revisión (pudo moverse, rechazarse o ratificarse mientras tanto)'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_p.receipt_url IS DISTINCT FROM v_url THEN
    RAISE EXCEPTION 'cobro_cambio: el comprobante del cobro cambió desde que se preparó; vuelve a revisarlo'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_pagado_antes IS NOT NULL AND COALESCE(v_p.amount_paid, 0) <> p_pagado_antes THEN
    RAISE EXCEPTION 'cobro_cambio: el cobro cambió desde que se preparó; vuelve a revisarlo'
      USING ERRCODE = 'P0001';
  END IF;

  v_due  := GREATEST(COALESCE(v_p.amount, 0) - GREATEST(COALESCE(v_p.early_payment_discount_applied, 0), 0), 0);
  v_prev := COALESCE(v_p.amount_paid, 0);
  v_rem  := GREATEST(v_due - v_prev, 0);

  -- Lo que trae el comprobante (confirmado vigente, lectura, grupo o libro) y
  -- lo que ESE comprobante ya acreditó según el libro, en cualquier cobro
  -- (incluido éste: A1/A4; destinos y hermanos: B1/B2; I8).
  SELECT r.recibido, r.acreditado INTO v_lectura, v_acreditado
    FROM public._comprobante_lo_recibido(v_p) r;
  v_acreditado := COALESCE(v_acreditado, 0);
  -- El valor que confirma la escuela AHORA manda. Se guarda como valor DEL
  -- COMPROBANTE solo si hay lectura o la escuela escribió por qué lo cambió: sin
  -- las dos cosas es el saldo que la hoja precarga, no el valor del comprobante.
  v_guardar_conf := p_monto_confirmado IS NOT NULL
                    AND (v_lectura IS NOT NULL OR NULLIF(btrim(COALESCE(p_motivo_confirmado, '')), '') IS NOT NULL);
  v_recibido := COALESCE(p_monto_confirmado, v_lectura);
  IF v_recibido IS NOT NULL THEN
    v_disp := GREATEST(v_recibido - v_acreditado, 0);
  END IF;

  IF p_abono IS NULL AND v_disp IS NOT NULL AND v_disp <= 0 THEN
    RAISE EXCEPTION 'comprobante_ya_acreditado: el comprobante (%) ya acreditó % en este u otros cobros; si llegó más plata, confirma el pago completo o regístrala con su comprobante',
      public._formato_cop(v_recibido), public._formato_cop(v_acreditado) USING ERRCODE = 'P0001';
  END IF;
  -- Sin valor conocido y con plata ya acreditada por ese comprobante: no se
  -- adivina; la escuela escribe el valor (o confirma el pago completo).
  IF p_abono IS NULL AND v_recibido IS NULL AND v_acreditado > 0 THEN
    RAISE EXCEPTION 'comprobante_ya_acreditado: ese comprobante ya acreditó % y no tiene valor leído; escribe el valor del comprobante para aprobarlo',
      public._formato_cop(v_acreditado) USING ERRCODE = 'P0001';
  END IF;

  -- I4: pronto pago que el bot no estampó. Lo recibido cubre amount − descuento
  -- vigente (a la fecha en que llegó el comprobante): no es un abono.
  IF p_abono IS NULL AND v_disp IS NOT NULL AND v_disp < v_rem * 0.995
     AND COALESCE(v_p.early_payment_discount_applied, 0) = 0 AND v_prev = 0 THEN
    v_desc := public._pronto_pago_vigente(v_p,
                (COALESCE(v_p.receipt_submitted_at, now()) AT TIME ZONE 'America/Bogota')::date);
    IF v_desc > 0 AND v_desc < COALESCE(v_p.amount, 0)
       AND v_disp >= (v_p.amount - v_desc) * 0.995 THEN
      v_desc_nuevo := v_desc;
      v_due := v_p.amount - v_desc;
      v_rem := GREATEST(v_due - v_prev, 0);
    END IF;
  END IF;

  v_abono    := COALESCE(p_abono,
                         CASE WHEN v_disp IS NOT NULL AND v_disp < v_rem * 0.995 THEN v_disp END,
                         v_rem);
  v_total    := v_prev + v_abono;
  v_es_abono := v_total < v_due;
  v_saldo    := GREATEST(v_due - v_total, 0);
  v_pagado   := CASE WHEN v_es_abono THEN v_total ELSE GREATEST(v_due, v_prev) END;

  IF p_tope IS NOT NULL AND GREATEST(v_abono, COALESCE(v_p.ocr_amount, 0)) > p_tope THEN
    RAISE EXCEPTION 'supera_tope: % supera el tope de % de la escuela para Mapi',
      GREATEST(v_abono, COALESCE(v_p.ocr_amount, 0)), p_tope USING ERRCODE = 'P0001';
  END IF;

  IF p_solo_nivel2 THEN
    -- Mapi no deja abonos donde la escuela no los recibe: lo decide una persona.
    IF v_es_abono THEN
      SELECT ss.allow_installments INTO v_cuotas FROM public.school_settings ss WHERE ss.school_id = v_p.school_id;
      IF NOT COALESCE(v_cuotas, false) THEN
        RAISE EXCEPTION 'nivel_3: el comprobante no cubre el cobro y la escuela no recibe abonos' USING ERRCODE = 'P0001';
      END IF;
    END IF;
    v_falta := public._comprobante_nivel2_falta(p_payment_id, v_abono);
    IF v_falta IS NOT NULL THEN
      RAISE EXCEPTION 'nivel_3: %', v_falta USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- La nota del cobro: por qué quedó así.
  IF p_abono IS NOT NULL AND p_monto_confirmado IS NULL
     AND v_disp IS NOT NULL AND p_abono > v_disp * 1.005 THEN
    -- I3: la escuela acredita más que el comprobante. El valor del comprobante
    -- no se toca; queda escrito quién lo decidió y por qué.
    v_nota := format('Acreditado %s con un comprobante de %s%s: lo confirmó la escuela%s.',
                     public._formato_cop(p_abono), public._formato_cop(v_recibido),
                     CASE WHEN v_acreditado > 0
                          THEN format(' (ya acreditado con ese comprobante: %s)', public._formato_cop(v_acreditado))
                          ELSE '' END,
                     COALESCE(' (' || left(NULLIF(btrim(p_motivo_confirmado), ''), 200) || ')', ''));
  ELSIF v_es_abono AND p_abono IS NULL AND v_disp IS NOT NULL THEN
    v_nota := format('Aprobado como ABONO: el comprobante trae %s%s y faltaban %s (queda saldo de %s). '
                     'Si la escuela recibió el resto, confirma el pago completo al aprobar.',
                     public._formato_cop(v_recibido),
                     CASE WHEN v_acreditado > 0
                          THEN format(', de los que %s ya se habían acreditado', public._formato_cop(v_acreditado))
                          ELSE '' END,
                     public._formato_cop(v_rem), public._formato_cop(v_saldo));
  ELSIF v_desc_nuevo IS NOT NULL THEN
    v_nota := format('Pronto pago aplicado al aprobar: %s de descuento (el comprobante trae %s).',
                     public._formato_cop(v_desc_nuevo), public._formato_cop(v_recibido));
  END IF;

  -- v5 (atacante A1): aprobar un COMPROBANTE es una transferencia, siempre. El
  -- método que traía la fila lo podía haber escrito la familia ('pse', 'card',
  -- 'cash') para que el libro no viera la aprobación.
  v_metodo := 'transfer';
  -- v6 (N2): y sin huella de pasarela/caja vieja (un coach la sembraba al crear
  -- el cobro para sacar el comprobante del libro). Queda en la nota.
  v_pasarela := NULLIF(concat_ws(', ',
                  'provider_transaction_id ' || v_p.provider_transaction_id,
                  'wompi_transaction_id ' || v_p.wompi_transaction_id,
                  'wompi_id ' || v_p.wompi_id,
                  'cash_session_id ' || v_p.cash_session_id::text), '');
  IF v_pasarela IS NOT NULL THEN
    v_nota := left(COALESCE(v_nota || ' ', '') || 'Huella de pasarela/caja retirada al aprobar el comprobante ('
                   || v_pasarela || ').', 500);
  END IF;

  -- La escuela acredita MÁS de lo que queda del comprobante (confirma el pago
  -- completo o escribe un abono mayor): ese resto entra al libro como «otro
  -- medio», sin huella, con una autorización de UN solo uso que consume el
  -- trigger del libro en esta misma transacción. Sin ella, el trigger rechaza.
  v_extra := GREATEST(v_abono - COALESCE(v_disp, CASE WHEN v_acreditado > 0 THEN 0 END, v_abono), 0);
  IF p_abono IS NOT NULL AND v_extra > 0 THEN
    INSERT INTO public.payment_receipt_ledger_autorizacion (payment_id, txid, monto, nota, actor)
    VALUES (p_payment_id, txid_current(), v_extra,
            left(COALESCE(v_nota, 'La escuela confirmó plata por otro medio'), 500), p_actor);
  END IF;

  IF v_nota IS NOT NULL THEN
    PERFORM set_config('sportmaps.audit_nota', left(v_nota, 300), true);
  END IF;

  PERFORM set_config('sportmaps.libro_revision_familia', '', true);
  UPDATE public.payments SET
    status          = CASE WHEN v_es_abono THEN 'partial' ELSE 'paid' END,
    payment_method  = v_metodo,
    payment_channel = 'transfer',
    provider_transaction_id = NULL,
    wompi_transaction_id    = NULL,
    wompi_id                = NULL,
    cash_session_id         = NULL,
    payment_date    = (now() AT TIME ZONE 'America/Bogota')::date,
    approved_by     = p_actor,
    approved_at     = now(),
    amount_paid     = v_pagado,
    requires_review = false,
    unblocked_at    = now(),
    unblocked_by    = p_actor,
    early_payment_discount_applied = COALESCE(v_desc_nuevo, early_payment_discount_applied),
    notes           = CASE WHEN v_nota IS NULL THEN notes
                           ELSE left(v_nota || CASE WHEN notes IS NULL OR btrim(notes) = '' THEN '' ELSE ' · ' || notes END, 500) END,
    receipt_amount_confirmed     = CASE WHEN v_guardar_conf THEN p_monto_confirmado  ELSE receipt_amount_confirmed     END,
    receipt_amount_change_reason = CASE WHEN v_guardar_conf THEN p_motivo_confirmado ELSE receipt_amount_change_reason END,
    receipt_amount_confirmed_by  = CASE WHEN v_guardar_conf THEN p_actor             ELSE receipt_amount_confirmed_by  END,
    receipt_amount_confirmed_at  = CASE WHEN v_guardar_conf THEN now()               ELSE receipt_amount_confirmed_at  END
  WHERE id = p_payment_id
  RETURNING status, amount_paid INTO v_estado, v_pagado_fin;

  PERFORM set_config('sportmaps.audit_nota', '', true);
  -- v6 (N6): familia dudosa → el trigger del libro acreditó y dejó el cobro en
  -- revisión con nota; la respuesta lo dice (Mapi tiene que mostrarlo).
  v_rev_fam := NULLIF(current_setting('sportmaps.libro_revision_familia', true), '');
  PERFORM set_config('sportmaps.libro_revision_familia', '', true);
  -- Autorización no usada (la plata no llegó a subir): no queda viva.
  DELETE FROM public.payment_receipt_ledger_autorizacion a
   WHERE a.payment_id = p_payment_id AND a.txid = txid_current();

  -- I2: lo que de verdad quedó manda sobre la cuenta de arriba.
  IF v_estado = 'partial' THEN
    v_es_abono := true;
    v_abono    := GREATEST(COALESCE(v_pagado_fin, 0) - v_prev, 0);
    v_saldo    := GREATEST(v_due - COALESCE(v_pagado_fin, 0), 0);
  ELSIF v_estado = 'paid' THEN
    v_es_abono := false;
    v_saldo    := 0;
  END IF;

  IF v_estado = 'paid' AND COALESCE(v_p.payment_category, 'mensualidad') = 'mensualidad' THEN
    UPDATE public.enrollments e
       SET status = 'active', updated_at = now()
     WHERE e.school_id = v_p.school_id
       AND e.status = 'pending'
       AND CASE
             WHEN v_p.child_id IS NOT NULL                THEN e.child_id = v_p.child_id
             WHEN v_p.unregistered_athlete_id IS NOT NULL THEN e.unregistered_athlete_id = v_p.unregistered_athlete_id
             WHEN v_p.user_id IS NOT NULL                 THEN e.user_id = v_p.user_id AND e.child_id IS NULL
             ELSE false
           END
       AND (v_p.team_id IS NULL OR e.team_id = v_p.team_id);
    GET DIAGNOSTICS v_activadas = ROW_COUNT;
  END IF;

  IF p_avisar AND v_estado IN ('paid', 'partial') THEN
    v_dest := COALESCE(v_p.parent_id,
                       (SELECT c.parent_id FROM public.children c WHERE c.id = v_p.child_id),
                       v_p.user_id);
    IF v_dest IS NOT NULL THEN
      BEGIN
        SELECT NULLIF(btrim(s.name), '') INTO v_escuela FROM public.schools s WHERE s.id = v_p.school_id;
        INSERT INTO public.notifications (user_id, school_id, title, message, type, link, category, data)
        VALUES (
          v_dest, v_p.school_id,
          CASE WHEN v_es_abono THEN '💰 Abono registrado' ELSE '✅ Pago confirmado' END,
          CASE WHEN v_es_abono
               THEN format('%s registró un abono de %s por %s. Saldo pendiente: %s.',
                           COALESCE(v_escuela, 'La escuela'), public._formato_cop(v_abono),
                           COALESCE(v_p.concept, 'tu cobro'), public._formato_cop(v_saldo))
               ELSE format('%s confirmó tu pago de %s por %s.',
                           COALESCE(v_escuela, 'La escuela'), public._formato_cop(v_rem),
                           COALESCE(v_p.concept, 'tu cobro'))
          END,
          CASE WHEN v_es_abono THEN 'payment' ELSE 'success' END,
          '/my-payments', 'payment',
          public._payment_notif_data(v_dest, v_p.child_id, v_p.team_id, v_p.school_id, v_abono));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'aprobar_comprobante: no se pudo avisar (%): %', SQLSTATE, SQLERRM;
      END;
    END IF;
  END IF;

  v_res := jsonb_build_object(
    'ok', true,
    'payment_id', p_payment_id,
    'estado', v_estado,
    'es_abono', v_es_abono,
    'abono', v_abono,
    'saldo_pendiente', v_saldo,
    'recibido', v_recibido,
    'acreditado_en_otros', v_acreditado,
    'acreditado_con_el_comprobante', v_acreditado,
    'pronto_pago_aplicado', v_desc_nuevo,
    'inscripciones_activadas', v_activadas,
    'revision_familia', v_rev_fam IS NOT NULL,
    'nota_revision', v_rev_fam,
    'ya_aplicada', false);

  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.pago_operaciones (idempotency_key, tipo, canal, school_id, actor_id, payment_ids, monto, resultado)
    VALUES (p_idempotency_key, 'aprobar_comprobante', p_canal, v_p.school_id, p_actor, ARRAY[p_payment_id], v_abono, v_res);
  END IF;

  RETURN v_res;
END;
$function$;

-- Igual que la viva: sin EXECUTE para nadie (la llaman las gemelas SECURITY DEFINER).
REVOKE ALL ON FUNCTION public.aprobar_comprobante_nucleo(uuid, uuid, numeric, numeric, numeric, text, boolean, boolean, numeric, uuid, text)
    FROM PUBLIC, anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. H1 (atacante): a revisión solo con un comprobante NUEVO
-- ─────────────────────────────────────────────────────────────────────────────
-- ¿Ese archivo (de la carpeta de quien pregunta) ya acreditó plata en la escuela?
-- Lo usa fn_guard_payments_client, que corre con el rol del cliente: SECURITY
-- DEFINER + EXECUTE para authenticated. Solo responde por archivos de la
-- carpeta propia ({uid}/…): no sirve para sondear archivos ajenos.
CREATE OR REPLACE FUNCTION public._libro_url_acreditada(p_school uuid, p_url text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT auth.uid() IS NOT NULL
       AND p_url IS NOT NULL
       AND starts_with(p_url, auth.uid()::text || '/')
       AND COALESCE((SELECT sum(l.monto) FROM public.payment_receipt_ledger l
                      WHERE l.school_id = p_school AND l.receipt_url = p_url AND NOT l.sin_comprobante), 0) > 0;
$$;

REVOKE ALL ON FUNCTION public._libro_url_acreditada(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._libro_url_acreditada(uuid, text) TO authenticated;

-- Copia de la viva (md5 coincide prod/gemelo el 11-27) con el bloque H1.
CREATE OR REPLACE FUNCTION public.fn_guard_payments_client()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_open_states text[] := ARRAY['pending','overdue','partial','rejected','failed','awaiting_approval'];
    v_col text;
    v_admin boolean := false;        -- (veredicto servidor)
    v_archivo_nuevo boolean;         -- (veredicto servidor)
    v_carpeta text;                  -- (veredicto servidor) D10
BEGIN
    IF current_user NOT IN ('authenticated', 'anon') THEN
        RETURN NEW;
    END IF;

    -- (cobros F1) Columnas que solo escriben las RPC de «Cobros y pagos», para
    -- TODO cliente del navegador (staff incluido).
    IF TG_OP = 'INSERT' THEN
        v_col := CASE
            WHEN NEW.charge_batch_id IS NOT NULL               THEN 'charge_batch_id'
            WHEN COALESCE(NEW.discount_amount, 0) <> 0         THEN 'discount_amount'
            WHEN COALESCE(NEW.late_fee_waived_amount, 0) <> 0  THEN 'late_fee_waived_amount'
            WHEN NEW.list_amount IS NOT NULL                   THEN 'list_amount'
        END;
    ELSE
        v_col := CASE
            WHEN NEW.charge_batch_id        IS DISTINCT FROM OLD.charge_batch_id        THEN 'charge_batch_id'
            WHEN NEW.discount_amount        IS DISTINCT FROM OLD.discount_amount        THEN 'discount_amount'
            WHEN NEW.late_fee_waived_amount IS DISTINCT FROM OLD.late_fee_waived_amount THEN 'late_fee_waived_amount'
            WHEN NEW.list_amount            IS DISTINCT FROM OLD.list_amount            THEN 'list_amount'
        END;
    END IF;
    IF v_col IS NOT NULL THEN
        RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: %', v_col USING ERRCODE = '42501',
            HINT = 'Descuentos, condonaciones y lotes solo se registran desde «Cobros y pagos».';
    END IF;

    -- (veredicto servidor) Lectura, veredicto y huella del comprobante: solo el
    -- servidor o la administración de la escuela. Al resto se le IGNORA (no se
    -- lanza error: la PWA instalada vieja sigue mandando estos campos al subir).
    -- Va ANTES del atajo de staff: un coach (staff sin administración) también
    -- cae aquí (D2). user_admin_school_ids() no tiene EXECUTE para anon: solo se
    -- consulta con sesión.
    IF current_user = 'authenticated' AND NEW.school_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR OLD.school_id IS NOT DISTINCT FROM NEW.school_id) THEN
        v_admin := NEW.school_id = ANY (public.user_admin_school_ids());
    END IF;

    -- v8 (D3): la lectura que escribe la administración desde el navegador (OCR
    -- del cliente al subir, o un PATCH de ocr_amount) no es del servidor: queda
    -- marcada y el libro no la usa como valor de reuso por encima de lo que se
    -- acredita, salvo con nota. El BFF (service_role) no pasa por aquí.
    IF COALESCE(v_admin, false) AND NEW.ocr_amount IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.ocr_amount IS DISTINCT FROM OLD.ocr_amount
            OR NEW.ocr_currency IS DISTINCT FROM OLD.ocr_currency) THEN
        NEW.receipt_image_sha256_source := 'admin_lectura';
    END IF;

    IF NOT v_admin THEN
        -- (veredicto servidor) D10: el archivo tiene que ser de la carpeta de
        -- quien escribe ({uid}/…, useStorage). Va primero: un receipt_url ajeno
        -- ignorado no cuenta como «archivo nuevo» abajo.
        v_carpeta := auth.uid()::text || '/';
        IF TG_OP = 'INSERT' THEN
            IF NEW.receipt_url IS NOT NULL
               AND NOT (v_carpeta IS NOT NULL
                        AND starts_with(NEW.receipt_url, v_carpeta)
                        AND strpos(NEW.receipt_url, '..') = 0) THEN
                NEW.receipt_url := NULL;
            END IF;
        ELSIF NEW.receipt_url IS DISTINCT FROM OLD.receipt_url
              AND NOT (v_carpeta IS NOT NULL
                       AND NEW.receipt_url IS NOT NULL
                       AND starts_with(NEW.receipt_url, v_carpeta)
                       AND strpos(NEW.receipt_url, '..') = 0) THEN
            NEW.receipt_url := OLD.receipt_url;
        END IF;

        IF TG_OP = 'INSERT' THEN
            v_archivo_nuevo := true;
        ELSE
            v_archivo_nuevo := NEW.receipt_url IS DISTINCT FROM OLD.receipt_url;
        END IF;

        IF v_archivo_nuevo THEN
            -- Archivo nuevo (o cobro nuevo): nada de lo que diga el navegador
            -- cuenta; el BFF lo lee del archivo guardado (/sellar-comprobante).
            NEW.ocr_amount                  := NULL;
            NEW.ocr_currency                := NULL;
            NEW.ocr_date                    := NULL;
            NEW.ocr_bank                    := NULL;
            NEW.ocr_reference               := NULL;
            NEW.ocr_provider                := NULL;
            NEW.ocr_destination             := NULL;
            NEW.ocr_destination_name        := NULL;
            NEW.ocr_origin_name             := NULL;
            NEW.ocr_time                    := NULL;
            NEW.ocr_raw_response            := NULL;
            NEW.receipt_verdict             := NULL;
            NEW.receipt_verdict_reasons     := NULL;
            NEW.receipt_verdict_at          := NULL;
            NEW.receipt_reference_norm      := NULL;
            NEW.receipt_image_sha256        := NULL;
            NEW.receipt_image_sha256_source := NULL;
        ELSE
            NEW.ocr_amount                  := OLD.ocr_amount;
            NEW.ocr_currency                := OLD.ocr_currency;
            NEW.ocr_date                    := OLD.ocr_date;
            NEW.ocr_bank                    := OLD.ocr_bank;
            NEW.ocr_reference               := OLD.ocr_reference;
            NEW.ocr_provider                := OLD.ocr_provider;
            NEW.ocr_destination             := OLD.ocr_destination;
            NEW.ocr_destination_name        := OLD.ocr_destination_name;
            NEW.ocr_origin_name             := OLD.ocr_origin_name;
            NEW.ocr_time                    := OLD.ocr_time;
            NEW.ocr_raw_response            := OLD.ocr_raw_response;
            NEW.receipt_verdict             := OLD.receipt_verdict;
            NEW.receipt_verdict_reasons     := OLD.receipt_verdict_reasons;
            NEW.receipt_verdict_at          := OLD.receipt_verdict_at;
            NEW.receipt_reference_norm      := OLD.receipt_reference_norm;
            NEW.receipt_image_sha256        := OLD.receipt_image_sha256;
            NEW.receipt_image_sha256_source := OLD.receipt_image_sha256_source;
        END IF;

        -- (veredicto servidor) D3: el valor que la ESCUELA confirmó al aprobar
        -- (approvePayment.ts).
        IF TG_OP = 'INSERT' THEN
            NEW.receipt_amount_confirmed     := NULL;
            NEW.receipt_amount_confirmed_by  := NULL;
            NEW.receipt_amount_confirmed_at  := NULL;
            NEW.receipt_amount_change_reason := NULL;
        ELSE
            NEW.receipt_amount_confirmed     := OLD.receipt_amount_confirmed;
            NEW.receipt_amount_confirmed_by  := OLD.receipt_amount_confirmed_by;
            NEW.receipt_amount_confirmed_at  := OLD.receipt_amount_confirmed_at;
            NEW.receipt_amount_change_reason := OLD.receipt_amount_change_reason;
        END IF;

        -- (20261127130504, H1 atacante) Volver a revisión SOLO con un archivo
        -- NUEVO: un PATCH status=awaiting_approval sin archivo (o con el mismo)
        -- reabría el comprobante ya acreditado de un abono. Y el archivo nuevo no
        -- puede ser uno que el libro ya tiene acreditado en la escuela.
        IF TG_OP = 'UPDATE' AND NEW.status = 'awaiting_approval'
           AND OLD.status IS DISTINCT FROM 'awaiting_approval' AND NOT v_archivo_nuevo THEN
            RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: status (sube el comprobante nuevo)' USING ERRCODE = '42501',
                HINT = 'Para enviar un pago a revisión adjunta el comprobante de ESE pago.';
        END IF;
        IF current_user = 'authenticated' AND v_archivo_nuevo AND NEW.receipt_url IS NOT NULL
           AND NEW.school_id IS NOT NULL
           AND public._libro_url_acreditada(NEW.school_id, NEW.receipt_url) THEN
            RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: receipt_url (ese comprobante ya se acreditó)' USING ERRCODE = '42501',
                HINT = 'Ese comprobante ya pagó otro cobro. Sube el comprobante de este pago.';
        END IF;

        -- (v5, atacante A1/A4) Método y canal los deciden la administración o el
        -- servidor: el libro y el auto-aprobador los leían y un PATCH de la
        -- familia a 'pse'/'card'/'cash' sacaba su comprobante del libro. Se
        -- IGNORAN (como la lectura: la PWA vieja no se rompe). Quien no
        -- administra solo crea con 'transfer' (comprobante) u 'other' (pasarela,
        -- la resuelve el webhook) y, al subir un archivo NUEVO, 'transfer'.
        IF TG_OP = 'INSERT' THEN
            IF NEW.payment_method IS NOT NULL AND NEW.payment_method NOT IN ('transfer', 'other') THEN
                NEW.payment_method := NULL;
            END IF;
            IF NEW.payment_channel IS DISTINCT FROM 'transfer' THEN
                NEW.payment_channel := 'manual';      -- el default de la tabla
            END IF;
        ELSE
            IF NEW.payment_method IS DISTINCT FROM OLD.payment_method
               AND NOT (NEW.payment_method = 'transfer' AND v_archivo_nuevo) THEN
                NEW.payment_method := OLD.payment_method;
            END IF;
            NEW.payment_channel := OLD.payment_channel;
        END IF;

        -- (v5, atacante A4) El staff que no administra (coach, recepción) no fija
        -- pronto pago al crear un cobro: fn_payments_pronto_pago_servidor exime al
        -- staff del tope y quedaba un cobro de 100.000 con 99.000 de descuento.
        IF TG_OP = 'INSERT' AND COALESCE(NEW.early_payment_discount_applied, 0) <> 0
           AND NEW.school_id IS NOT NULL
           AND NEW.school_id = ANY (public.user_staff_school_ids()) THEN
            RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: early_payment_discount_applied (solo la administración aplica pronto pago)'
                USING ERRCODE = '42501',
                      HINT = 'Crea el cobro sin descuento; el pronto pago lo calcula el sistema al pagar.';
        END IF;

        -- (v6, N2) Huellas de pasarela y de caja: _libro_excluido las usa para
        -- saber que la plata NO es de un comprobante. Solo las escriben el
        -- servidor (webhooks, RPC SECURITY DEFINER, service_role) y la
        -- administración. Va ANTES del atajo de staff: un coach las sembraba al
        -- crear el cobro y su comprobante quedaba fuera del libro (AUD6-1).
        IF TG_OP = 'INSERT' THEN
            v_col := CASE
                WHEN NEW.provider_transaction_id IS NOT NULL THEN 'provider_transaction_id'
                WHEN NEW.wompi_transaction_id    IS NOT NULL THEN 'wompi_transaction_id'
                WHEN NEW.wompi_id                IS NOT NULL THEN 'wompi_id'
                WHEN NEW.cash_session_id         IS NOT NULL THEN 'cash_session_id'
                WHEN NEW.reconciliation_status   IS NOT NULL THEN 'reconciliation_status'
            END;
        ELSE
            v_col := CASE
                WHEN NEW.provider_transaction_id IS DISTINCT FROM OLD.provider_transaction_id THEN 'provider_transaction_id'
                WHEN NEW.wompi_transaction_id    IS DISTINCT FROM OLD.wompi_transaction_id    THEN 'wompi_transaction_id'
                WHEN NEW.wompi_id                IS DISTINCT FROM OLD.wompi_id                THEN 'wompi_id'
                WHEN NEW.cash_session_id         IS DISTINCT FROM OLD.cash_session_id         THEN 'cash_session_id'
                WHEN NEW.reconciliation_status   IS DISTINCT FROM OLD.reconciliation_status   THEN 'reconciliation_status'
            END;
        END IF;
        IF v_col IS NOT NULL THEN
            RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: % (lo escribe la pasarela o la administración)', v_col
                USING ERRCODE = '42501',
                      HINT = 'Crea el cobro sin datos de pasarela; el pago en línea los registra solo.';
        END IF;
    END IF;

    IF NEW.school_id IS NOT NULL
       AND NEW.school_id = ANY (public.user_staff_school_ids())
       AND (TG_OP = 'INSERT' OR OLD.school_id IS NOT DISTINCT FROM NEW.school_id) THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.school_id IS NULL
           OR NOT (
                NEW.school_id = ANY (public.user_school_ids())
                OR EXISTS (SELECT 1 FROM public.children c
                            WHERE c.parent_id = auth.uid() AND c.school_id = NEW.school_id)
           ) THEN
            RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: school_id' USING ERRCODE = '42501',
                HINT = 'Solo puedes registrar pagos en una escuela de la que eres miembro.';
        END IF;
        IF NEW.status NOT IN ('pending', 'awaiting_approval') THEN
            RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: status'
                USING ERRCODE = '42501',
                      HINT = 'Solo la escuela o la pasarela marcan un pago como pagado.';
        END IF;

        v_col := CASE
            WHEN COALESCE(NEW.amount_paid, 0) <> 0      THEN 'amount_paid'
            WHEN NEW.approved_at IS NOT NULL            THEN 'approved_at'
            WHEN NEW.approved_by IS NOT NULL            THEN 'approved_by'
            WHEN COALESCE(NEW.late_fee_amount, 0) <> 0  THEN 'late_fee_amount'
            WHEN NEW.late_fee_applied_at IS NOT NULL    THEN 'late_fee_applied_at'
            WHEN NEW.gross_amount IS NOT NULL           THEN 'gross_amount'
            WHEN NEW.sportmaps_fee IS NOT NULL          THEN 'sportmaps_fee'
            WHEN NEW.epayco_fee IS NOT NULL             THEN 'epayco_fee'
            WHEN NEW.wompi_transaction_id IS NOT NULL   THEN 'wompi_transaction_id'
            WHEN NEW.provider_transaction_id IS NOT NULL THEN 'provider_transaction_id'
            WHEN NEW.cash_session_id IS NOT NULL        THEN 'cash_session_id'
            WHEN NEW.reconciliation_status IS NOT NULL  THEN 'reconciliation_status'
            WHEN NEW.unblocked_at IS NOT NULL           THEN 'unblocked_at'
            WHEN NEW.unblocked_by IS NOT NULL           THEN 'unblocked_by'
            WHEN NEW.discount_pct IS NOT NULL           THEN 'discount_pct'
            WHEN NEW.list_amount IS NOT NULL            THEN 'list_amount'
            -- (cobros F1)
            WHEN COALESCE(NEW.sibling_discount_applied, 0) <> 0 THEN 'sibling_discount_applied'
            WHEN NEW.created_by IS NOT NULL             THEN 'created_by'
            WHEN NEW.notes IS NOT NULL                  THEN 'notes'
        END;
        IF v_col IS NOT NULL THEN
            RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: %', v_col USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.status IN ('paid', 'glosado', 'cancelled')
       AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
        RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: status (cobro %)', OLD.status USING ERRCODE = '42501';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT (NEW.status = 'awaiting_approval' AND OLD.status = ANY (v_open_states)) THEN
        RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: status (% -> %)', OLD.status, NEW.status
            USING ERRCODE = '42501';
    END IF;

    v_col := CASE
        WHEN NEW.amount                   IS DISTINCT FROM OLD.amount                   THEN 'amount'
        WHEN NEW.amount_paid              IS DISTINCT FROM OLD.amount_paid              THEN 'amount_paid'
        WHEN NEW.school_id                IS DISTINCT FROM OLD.school_id                THEN 'school_id'
        WHEN NEW.branch_id                IS DISTINCT FROM OLD.branch_id                THEN 'branch_id'
        WHEN NEW.offering_plan_id         IS DISTINCT FROM OLD.offering_plan_id         THEN 'offering_plan_id'
        WHEN NEW.team_id                  IS DISTINCT FROM OLD.team_id                  THEN 'team_id'
        WHEN NEW.child_id                 IS DISTINCT FROM OLD.child_id                 THEN 'child_id'
        WHEN NEW.parent_id                IS DISTINCT FROM OLD.parent_id                THEN 'parent_id'
        WHEN NEW.user_id                  IS DISTINCT FROM OLD.user_id                  THEN 'user_id'
        WHEN NEW.unregistered_athlete_id  IS DISTINCT FROM OLD.unregistered_athlete_id  THEN 'unregistered_athlete_id'
        WHEN NEW.coach_id                 IS DISTINCT FROM OLD.coach_id                 THEN 'coach_id'
        WHEN NEW.late_fee_amount          IS DISTINCT FROM OLD.late_fee_amount          THEN 'late_fee_amount'
        WHEN NEW.late_fee_applied_at      IS DISTINCT FROM OLD.late_fee_applied_at      THEN 'late_fee_applied_at'
        WHEN NEW.approved_at              IS DISTINCT FROM OLD.approved_at              THEN 'approved_at'
        WHEN NEW.approved_by              IS DISTINCT FROM OLD.approved_by              THEN 'approved_by'
        WHEN NEW.rejection_reason         IS DISTINCT FROM OLD.rejection_reason         THEN 'rejection_reason'
        WHEN NEW.gross_amount             IS DISTINCT FROM OLD.gross_amount             THEN 'gross_amount'
        WHEN NEW.sportmaps_fee            IS DISTINCT FROM OLD.sportmaps_fee            THEN 'sportmaps_fee'
        WHEN NEW.epayco_fee               IS DISTINCT FROM OLD.epayco_fee               THEN 'epayco_fee'
        WHEN NEW.payment_category         IS DISTINCT FROM OLD.payment_category         THEN 'payment_category'
        WHEN NEW.period_uniqueness_exempt IS DISTINCT FROM OLD.period_uniqueness_exempt THEN 'period_uniqueness_exempt'
        WHEN NEW.sibling_discount_applied IS DISTINCT FROM OLD.sibling_discount_applied THEN 'sibling_discount_applied'
        WHEN NEW.discount_pct             IS DISTINCT FROM OLD.discount_pct             THEN 'discount_pct'
        WHEN NEW.list_amount              IS DISTINCT FROM OLD.list_amount              THEN 'list_amount'
        WHEN NEW.due_date                 IS DISTINCT FROM OLD.due_date                 THEN 'due_date'
        WHEN NEW.concept                  IS DISTINCT FROM OLD.concept                  THEN 'concept'
        WHEN NEW.payment_type             IS DISTINCT FROM OLD.payment_type             THEN 'payment_type'
        WHEN NEW.provider_transaction_id  IS DISTINCT FROM OLD.provider_transaction_id  THEN 'provider_transaction_id'
        WHEN NEW.wompi_transaction_id     IS DISTINCT FROM OLD.wompi_transaction_id     THEN 'wompi_transaction_id'
        WHEN NEW.wompi_id                 IS DISTINCT FROM OLD.wompi_id                 THEN 'wompi_id'
        WHEN NEW.cash_session_id          IS DISTINCT FROM OLD.cash_session_id          THEN 'cash_session_id'
        WHEN NEW.reconciliation_status    IS DISTINCT FROM OLD.reconciliation_status    THEN 'reconciliation_status'
        WHEN NEW.requires_review          IS DISTINCT FROM OLD.requires_review          THEN 'requires_review'
        WHEN NEW.unblocked_at             IS DISTINCT FROM OLD.unblocked_at             THEN 'unblocked_at'
        WHEN NEW.unblocked_by             IS DISTINCT FROM OLD.unblocked_by             THEN 'unblocked_by'
        -- (cobros F1)
        WHEN NEW.created_by               IS DISTINCT FROM OLD.created_by               THEN 'created_by'
        WHEN NEW.notes                    IS DISTINCT FROM OLD.notes                    THEN 'notes'
        WHEN OLD.period_year  IS NOT NULL AND NEW.period_year  IS DISTINCT FROM OLD.period_year  THEN 'period_year'
        WHEN OLD.period_month IS NOT NULL AND NEW.period_month IS DISTINCT FROM OLD.period_month THEN 'period_month'
        WHEN NEW.status <> 'awaiting_approval'
             AND NEW.payment_date IS DISTINCT FROM OLD.payment_date THEN 'payment_date'
        WHEN NEW.status <> 'awaiting_approval'
             AND NEW.early_payment_discount_applied IS DISTINCT FROM OLD.early_payment_discount_applied
             THEN 'early_payment_discount_applied'
    END;
    IF v_col IS NOT NULL THEN
        RAISE EXCEPTION 'PAYMENT_FIELD_LOCKED: %', v_col USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_guard_payments_client() FROM PUBLIC, anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. auto_approve_payment: el libro decide si el comprobante todavía alcanza
-- ─────────────────────────────────────────────────────────────────────────────
-- Copia de la viva el 11-27 con la verificación contra el libro (A3).
CREATE OR REPLACE FUNCTION public.auto_approve_payment(p_payment_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_school_id uuid;
    v_status    text;
    v_parent_id uuid;
    v_user_id   uuid;
    v_category  text;
    v_notify_id uuid;
    v_child_id  uuid;
    v_team_id   uuid;
    v_amount    numeric;
    v_discount  numeric;
    v_paid      numeric;
    v_data      jsonb;
    v_source    text;
    v_p         public.payments%ROWTYPE;
    v_valor     numeric;
    v_neto      numeric;
    v_ref       text;
    v_delta     numeric;
BEGIN
    SELECT school_id, status, parent_id, user_id, payment_category, child_id, team_id, amount,
           COALESCE(early_payment_discount_applied, 0), amount_source
    INTO v_school_id, v_status, v_parent_id, v_user_id, v_category, v_child_id, v_team_id, v_amount, v_discount, v_source
    FROM public.payments WHERE id = p_payment_id;

    IF v_school_id IS NULL THEN RETURN false; END IF;
    IF v_status <> 'awaiting_approval' THEN RETURN false; END IF;  -- idempotente / no pisa al admin
    -- El monto lo eligió el navegador: el comprobante se compara contra un
    -- valor que controla quien paga. Lo aprueba una persona.
    IF v_source = 'cliente' THEN RETURN false; END IF;

    v_paid := v_amount - v_discount;
    v_notify_id := COALESCE(v_parent_id, v_user_id);

    -- (20261127130504) El LIBRO decide si el comprobante todavía alcanza: si ya
    -- acreditó su valor (reenvío del mismo pantallazo, A3) o pagó a otra
    -- familia, no se auto-aprueba (lo revisa una persona). El trigger del libro
    -- lo rechazaría igual; así el BFF recibe false y no un error.
    -- v5 (A1/A2): candados por llave del comprobante ANTES que el de la fila
    -- (mismo orden que el trigger del libro y el núcleo).
    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id;
    PERFORM public._libro_candados(v_p.school_id, v_p.receipt_image_sha256,
                                   public._libro_ref(v_p.ocr_reference, v_p.receipt_reference_norm), v_p.receipt_url);
    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id FOR UPDATE;
    IF v_p.status <> 'awaiting_approval' THEN RETURN false; END IF;
    -- v5 (atacante A1): un comprobante se auto-aprueba SOLO como transferencia.
    -- Otro método (que pudo escribir la familia) lo decide una persona.
    IF COALESCE(v_p.payment_method, 'transfer') <> 'transfer' OR public._libro_excluido(v_p) THEN
        RETURN false;
    END IF;
    v_ref   := public._libro_ref(v_p.ocr_reference, v_p.receipt_reference_norm);
    v_valor := public._libro_valor(v_p);
    v_neto  := public._libro_neto(v_p.school_id, v_p.receipt_image_sha256, v_ref, v_p.receipt_url);
    v_delta := v_paid - public._libro_acreditado_fila(v_p);
    IF (v_valor IS NULL AND v_neto > 0)
       OR (v_valor IS NOT NULL AND v_delta > GREATEST(v_valor - v_neto, 0) * 1.005 + 1)
       -- v6 (N3): sin humano, la familia se decide SIN teléfonos (cuenta, hijo,
       -- ficha): un usuario que pone en su perfil el celular de otra familia no
       -- queda «misma familia».
       OR public._libro_neto_otras_familias(v_p.school_id, v_p.receipt_image_sha256, v_ref, v_p.receipt_url,
                                            public._libro_llaves(v_p), false, true) > 0 THEN
        RETURN false;
    END IF;

    UPDATE public.payments
    SET status = 'paid',
        approved_by = NULL,                       -- sistema
        approved_at = now(),
        amount_paid = v_paid,
        reconciliation_status = 'pendiente',
        updated_at = now()
    WHERE id = p_payment_id AND status = 'awaiting_approval';

    -- Solo la mensualidad activa la inscripción (plan §5.4): un cobro de otra
    -- categoría con equipo no la toca.
    IF COALESCE(v_category, 'mensualidad') = 'mensualidad' THEN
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

    v_data := public._payment_notif_data(v_notify_id, v_child_id, v_team_id, v_school_id, v_paid);

    -- Notificación al PAGADOR (padre, o el propio atleta adulto) con category + data.
    IF v_notify_id IS NOT NULL THEN
        INSERT INTO public.notifications
            (user_id, school_id, title, message, type, link, category, data)
        VALUES (v_notify_id, v_school_id, 'Pago aprobado',
                'Validamos tu comprobante automáticamente y tu pago quedó aprobado. ¡Gracias!',
                'success', '/my-payments', 'payment', v_data);
    END IF;

    -- Notificación al STAFF de la sede (prerequisito Modo Recepción).
    PERFORM public._notify_school_staff(
        v_school_id, 'payment', 'success',
        'Pago recibido',
        format('Pago aprobado automáticamente: %s (%s)',
               v_data->>'payer_name', v_data->>'concept'),
        '/payments-automation',
        v_data
    );

    RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.auto_approve_payment(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.auto_approve_payment(uuid) TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. admin_unpay_invoiced_payment: despagar deshace la plata (reverso en el libro)
-- ─────────────────────────────────────────────────────────────────────────────
-- Copia de la viva el 11-27 (gate is_super_admin, motivo ≥ 10, audit_logs).
CREATE OR REPLACE FUNCTION public.admin_unpay_invoiced_payment(p_payment_id uuid, p_new_status text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_old public.payments;
  v_new public.payments;
  v_ref      text;
  v_del_comp numeric;
  v_pagado   numeric;
  v_queda    numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: solo un admin de plataforma' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: el motivo debe tener al menos 10 caracteres' USING ERRCODE = '22023';
  END IF;
  IF p_new_status IS NULL OR p_new_status = 'paid' THEN
    RAISE EXCEPTION 'INVALID_STATUS: %', p_new_status USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'payment_not_found');
  END IF;
  IF v_old.status IS DISTINCT FROM 'paid' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'payment_not_paid', 'status', v_old.status);
  END IF;

  PERFORM set_config('sportmaps.allow_unpay_invoiced', 'on', true);
  -- (20261127130504) Despagar deshace la plata del pago (el libro anota el
  -- reverso 'despago' y, si el cobro había dejado saldo a favor, lo revierte).
  -- Antes el cobro quedaba pendiente con la plata «pagada».
  -- v5 (contable C/B3): deshace SOLO lo que acreditó el comprobante del pago
  -- (y el «otro medio» que se confirmó con él). Los abonos hechos ANTES con
  -- OTROS comprobantes (o heredados sin huella) siguen en el cobro: queda
  -- partial. Sin plata del comprobante (efectivo, pasarela) se deshace todo.
  v_ref := public._libro_ref(v_old.ocr_reference, v_old.receipt_reference_norm);
  SELECT COALESCE(sum(l.monto), 0) INTO v_del_comp
    FROM public.payment_receipt_ledger l
   WHERE l.payment_id = p_payment_id
     AND (   (v_old.receipt_image_sha256 IS NOT NULL AND l.receipt_image_sha256 = v_old.receipt_image_sha256)
          OR (v_ref IS NOT NULL AND l.referencia = v_ref)
          OR (v_old.receipt_url IS NOT NULL AND l.receipt_url = v_old.receipt_url));
  v_pagado := public._libro_acreditado_fila(v_old);
  v_queda  := CASE WHEN v_del_comp > 0 THEN GREATEST(v_pagado - v_del_comp, 0) ELSE 0 END;
  IF v_del_comp > 0 THEN
    -- Reverso explícito de cada grupo de ESE comprobante (lo que acreditó y el
    -- «otro medio» confirmado con él); el trigger ya no encuentra sobrante.
    INSERT INTO public.payment_receipt_ledger
        (school_id, payment_id, familia, receipt_image_sha256, referencia, receipt_url,
         valor_comprobante, monto, motivo, sin_comprobante, actor, nota)
    SELECT l.school_id, l.payment_id, l.familia, l.receipt_image_sha256, l.referencia, l.receipt_url,
           max(l.valor_comprobante), -sum(l.monto), 'despago', l.sin_comprobante,
           (SELECT pr.id FROM public.profiles pr WHERE pr.id = auth.uid()),
           left('Despagado: ' || btrim(p_reason), 500)
      FROM public.payment_receipt_ledger l
     WHERE l.payment_id = p_payment_id
       AND (   (v_old.receipt_image_sha256 IS NOT NULL AND l.receipt_image_sha256 = v_old.receipt_image_sha256)
            OR (v_ref IS NOT NULL AND l.referencia = v_ref)
            OR (v_old.receipt_url IS NOT NULL AND l.receipt_url = v_old.receipt_url))
     GROUP BY l.school_id, l.payment_id, l.familia, l.receipt_image_sha256, l.referencia, l.receipt_url, l.sin_comprobante
    HAVING sum(l.monto) > 0;
  END IF;
  PERFORM set_config('sportmaps.libro_motivo', 'despago', true);
  UPDATE public.payments
     SET status      = CASE WHEN v_queda > 0 AND p_new_status IN ('pending', 'overdue') THEN 'partial' ELSE p_new_status END,
         amount_paid = NULLIF(v_queda, 0)
   WHERE id = p_payment_id
  RETURNING * INTO v_new;
  PERFORM set_config('sportmaps.libro_motivo', '', true);
  PERFORM set_config('sportmaps.allow_unpay_invoiced', 'off', true);

  INSERT INTO public.audit_logs (school_id, profile_id, table_name, record_id, action, old_data, new_data)
  VALUES (v_old.school_id,
          (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
          'payments', p_payment_id::text, 'UNPAY_INVOICED',
          jsonb_build_object('status', v_old.status),
          jsonb_build_object('status', v_new.status, 'reason', btrim(p_reason)));

  RETURN jsonb_build_object('ok', true, 'payment_id', p_payment_id, 'status', v_new.status);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_unpay_invoiced_payment(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_unpay_invoiced_payment(uuid, text, text) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. La fila de WhatsApp se cierra con el desenlace VERDADERO
-- ─────────────────────────────────────────────────────────────────────────────
-- Copia de la viva (md5 68c15e0e…). N2: primero el rechazo/ratificación (un
-- rechazo con abonos previos deja 'partial' y NO es un abono), después el abono
-- (solo si la aprobación ocurrió en este UPDATE). El trigger
-- (trg_wa_bandeja_cerrar_por_pago, WHEN status o receipt_rejected_at cambió) no cambia.
CREATE OR REPLACE FUNCTION public.wa_bandeja_cerrar_por_pago()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_decision text;
    v_cuando   timestamptz;
    v_motivo   text;
BEGIN
    IF NEW.status IN ('paid', 'approved', 'completed')
       AND OLD.status IS DISTINCT FROM NEW.status THEN
        v_decision := 'aprobado';
        v_cuando   := COALESCE(NEW.approved_at, now());
    ELSIF NEW.receipt_rejected_at IS NOT NULL
       AND NEW.receipt_rejected_at IS DISTINCT FROM OLD.receipt_rejected_at THEN
        -- Rechazo en Pagos, o glosa RATIFICADA (manual o por vencimiento).
        v_decision := CASE WHEN COALESCE(NEW.rejection_reason, '') LIKE 'Aclaración%' THEN 'ratificado' ELSE 'rechazado' END;
        v_cuando   := NEW.receipt_rejected_at;
    ELSIF NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM NEW.status THEN
        v_decision := 'rechazado';
        v_cuando   := now();
    ELSIF NEW.status = 'partial' AND OLD.status IN ('awaiting_approval', 'glosado')
          AND NEW.approved_at IS NOT NULL
          AND NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
        -- (20261127130504) El comprobante en revisión se aprobó como ABONO.
        v_decision := 'abono';
        v_cuando   := NEW.approved_at;
    ELSE
        -- Otros cambios (p. ej. el comprobante se movió a otro cobro: el mover
        -- decide qué pasa con la fila de WhatsApp).
        RETURN NEW;
    END IF;

    v_motivo := CASE v_decision
        WHEN 'aprobado'   THEN 'el pago se aprobó (' || NEW.status || ': ' || left(COALESCE(NEW.concept, ''), 80) || ')'
        WHEN 'abono'      THEN 'el comprobante se aprobó como abono (partial: ' || left(COALESCE(NEW.concept, ''), 80)
                               || '; saldo ' || public._formato_cop(GREATEST(COALESCE(NEW.amount, 0)
                                    - COALESCE(NEW.early_payment_discount_applied, 0) - COALESCE(NEW.amount_paid, 0), 0)) || ')'
        WHEN 'ratificado' THEN 'la escuela ratificó la aclaración: el comprobante no se aplicó a este cobro ('
                               || left(COALESCE(NEW.concept, ''), 80) || ')'
        ELSE 'el comprobante se rechazó en Pagos (' || left(COALESCE(NEW.concept, ''), 80)
             || COALESCE(': ' || left(NULLIF(btrim(NEW.rejection_reason), ''), 120), '') || ')'
    END;
    v_motivo := replace(v_motivo, '|', '/');

    BEGIN
        UPDATE public.whatsapp_inbound_queue q
           SET status        = 'ignored',
               locked_until  = NULL,
               error_message = left('cerrado_escuela: resuelto_auto — ' || v_motivo || ' | '
                                    || COALESCE(q.error_message, ''), 1000),
               updated_at    = now()
         WHERE q.school_id = NEW.school_id
           AND q.status IN ('failed', 'ignored', 'waiting_user')
           AND COALESCE(q.error_message, '') NOT LIKE 'cerrado_escuela:%'
           AND COALESCE(q.error_message, '') NOT LIKE 'recuperado: ya_registrado%'
           AND COALESCE(q.error_message, '') NOT LIKE 'referencia ya usada%'
           AND q.created_at <= v_cuando + interval '5 minutes'
           AND (
                q.result_ref_id = NEW.id
             OR (NEW.receipt_image_sha256 IS NOT NULL AND q.pregunta_ocr->>'sha' = NEW.receipt_image_sha256)
             OR (NEW.ocr_reference IS NOT NULL AND q.pregunta_ocr->'ocr'->>'reference' = NEW.ocr_reference)
             OR (NEW.receipt_reference_norm IS NOT NULL AND q.pregunta_ocr->'ocr'->>'reference' = NEW.receipt_reference_norm)
             OR (NEW.ocr_reference IS NOT NULL
                 AND jsonb_typeof(q.pregunta_ocr->'referencias') = 'array'
                 AND q.pregunta_ocr->'referencias' ? NEW.ocr_reference)
             OR (NEW.receipt_reference_norm IS NOT NULL
                 AND jsonb_typeof(q.pregunta_ocr->'referencias') = 'array'
                 AND q.pregunta_ocr->'referencias' ? NEW.receipt_reference_norm)
           );
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'wa_bandeja_cerrar_por_pago: % (pago %)', SQLERRM, NEW.id;
    END;
    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.wa_bandeja_cerrar_por_pago() FROM PUBLIC, anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10. register_manual_payments_* (v5): candados, lectura en el MISMO UPDATE y
--     autorización explícita de lo que pase del comprobante
-- ─────────────────────────────────────────────────────────────────────────────
-- Copias de las vivas el 11-27 (nucleo md5 d59a98cd…, register_manual_payments
-- 57e09372…, _familia 42feca31…) con:
--   · A1/A2: candados por llave del comprobante (sha, referencia, archivo)
--     ANTES de bloquear las filas (mismo orden que el trigger del libro).
--   · A5: la lectura, la huella y la referencia del comprobante van en el MISMO
--     UPDATE que la plata (antes en un segundo UPDATE: el trigger del libro no
--     las veía y el comprobante quedaba en el libro solo por su archivo).
--   · B1/B4: si la plata que se registra pasa de lo que el comprobante trae (o
--     de lo que le queda), hace falta la NOTA de la escuela (p_nota_otro_medio:
--     «dos transferencias», «el resto en efectivo»): con ella cada cobro lleva el
--     valor del comprobante + la nota en la misma sentencia y el libro anota el
--     exceso como «otro_medio». Sin nota: supera_comprobante (el modal pregunta).
--   · B3: comprobante SIN lectura para varios cobros: el valor del comprobante
--     es lo que la escuela registra con él (la suma), escrito en cada cobro: el
--     segundo cobro ya no choca con «ya acreditado» por no tener valor.
--   · Sin saldo a favor implícito (la escuela escribe cuánto recibió; el
--     excedente explícito lo registra la RPC familiar).
-- Firma nueva (parámetro opcional al final): se borran las anteriores. Los
-- llamadores por posición (register_manual_payments_por, Mapi) siguen igual.
DROP FUNCTION IF EXISTS public.register_manual_payments_nucleo(uuid, uuid, uuid[], text, date, text, text, jsonb, numeric, numeric, boolean, numeric, uuid, text);
DROP FUNCTION IF EXISTS public.register_manual_payments(uuid, uuid[], text, date, text, text, jsonb);
DROP FUNCTION IF EXISTS public.register_manual_payments_familia(uuid, uuid[], text, date, text, text, jsonb, numeric, uuid);

-- Lo que el comprobante del registro aporta: valor (lectura en COP), llaves y
-- lo que ya acreditó. Pura lectura; la llaman las RPC de abajo.
CREATE OR REPLACE FUNCTION public._registro_comprobante(p_school_id uuid, p_receipt_url text, p_rf public.payments,
    OUT valor numeric, OUT sha text, OUT ref text, OUT neto numeric)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT CASE WHEN COALESCE(NULLIF(upper(btrim(p_rf.ocr_currency)), ''), 'COP') = 'COP'
                THEN NULLIF(GREATEST(COALESCE(p_rf.ocr_amount, 0), 0), 0) END,
           p_rf.receipt_image_sha256,
           public._libro_ref(p_rf.ocr_reference, p_rf.receipt_reference_norm),
           public._libro_neto(p_school_id, p_rf.receipt_image_sha256,
                              public._libro_ref(p_rf.ocr_reference, p_rf.receipt_reference_norm), p_receipt_url);
$$;

REVOKE ALL ON FUNCTION public._registro_comprobante(uuid, text, public.payments) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_manual_payments_nucleo(p_actor uuid, p_school_id uuid, p_payment_ids uuid[], p_method text, p_payment_date date, p_reference_base text, p_receipt_url text DEFAULT NULL::text, p_receipt_fields jsonb DEFAULT NULL::jsonb, p_monto numeric DEFAULT NULL::numeric, p_pagado_antes numeric DEFAULT NULL::numeric, p_avisar boolean DEFAULT false, p_tope numeric DEFAULT NULL::numeric, p_idempotency_key uuid DEFAULT NULL::uuid, p_canal text DEFAULT 'app'::text, p_nota_otro_medio text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid       uuid := p_actor;
  v_ids       uuid[];
  v_found     integer;
  v_bad       integer;
  v_athletes  integer;
  v_a_cobrar  numeric;
  v_row       record;
  v_rf        public.payments;
  v_i         integer := 0;
  v_total     numeric := 0;
  v_paid_ids  uuid[] := ARRAY[]::uuid[];
  v_ref       text;
  v_p         public.payments%ROWTYPE;
  v_saldo     numeric;
  v_es_abono  boolean := false;
  v_resta     numeric := 0;
  v_ya        jsonb;
  v_res       jsonb;
  v_dest      uuid;
  v_escuela   text;
  -- v5
  v_comp      record;
  v_con_comp  boolean;
  v_sube      numeric := 0;
  v_nota      text := NULLIF(btrim(COALESCE(p_nota_otro_medio, '')), '');
  v_conf      numeric;
  v_conf_why  text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'no_autenticado' USING ERRCODE = '42501';
  END IF;
  -- El actor es el de la sesión (plan §3.3): la original pasa auth.uid(); la _por lo fijó.
  IF v_uid IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'actor_distinto: el actor no coincide con la sesión' USING ERRCODE = '42501';
  END IF;
  IF p_school_id IS NULL THEN
    RAISE EXCEPTION 'school_id obligatorio' USING ERRCODE = '22023';
  END IF;
  IF NOT (public.is_school_admin(p_school_id) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'sin_permiso: solo el owner o los administradores de la escuela pueden registrar pagos'
      USING ERRCODE = '42501';
  END IF;
  IF NOT public.school_is_operational(p_school_id) THEN
    RAISE EXCEPTION 'escuela_no_operativa: la cuenta de la escuela está bloqueada para esta operación'
      USING ERRCODE = '42501';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'transfer') THEN
    RAISE EXCEPTION 'metodo_invalido: debe ser cash o transfer' USING ERRCODE = '22023';
  END IF;
  IF p_reference_base IS NULL OR length(btrim(p_reference_base)) = 0 THEN
    RAISE EXCEPTION 'referencia_obligatoria' USING ERRCODE = '22023';
  END IF;
  IF p_canal IS NULL OR p_canal NOT IN ('app', 'mapi_app', 'mapi_whatsapp') THEN
    RAISE EXCEPTION 'canal_invalido: %', p_canal USING ERRCODE = '22023';
  END IF;
  IF v_nota IS NOT NULL AND length(v_nota) < 5 THEN
    RAISE EXCEPTION 'nota_obligatoria: escribe cómo llegó el resto (por ejemplo «dos transferencias» o «el resto en efectivo»)'
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[]) INTO v_ids
    FROM unnest(COALESCE(p_payment_ids, ARRAY[]::uuid[])) AS x;
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'sin_cobros: selecciona al menos un cobro' USING ERRCODE = '22023';
  END IF;
  IF cardinality(v_ids) > 50 THEN
    RAISE EXCEPTION 'demasiados_cobros: máximo 50 por operación' USING ERRCODE = '22023';
  END IF;
  IF p_monto IS NOT NULL AND (p_monto <= 0 OR cardinality(v_ids) <> 1) THEN
    RAISE EXCEPTION 'abono_invalido: el monto va a un solo cobro y tiene que ser mayor que cero'
      USING ERRCODE = '22023';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('pago_operaciones:' || p_idempotency_key::text, 0));
    SELECT o.resultado INTO v_ya FROM public.pago_operaciones o WHERE o.idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_ya || jsonb_build_object('ya_aplicada', true);
    END IF;
  END IF;

  v_rf := jsonb_populate_record(NULL::public.payments, COALESCE(p_receipt_fields, '{}'::jsonb));
  v_con_comp := p_method = 'transfer' AND p_receipt_url IS NOT NULL;

  -- v5 (A1/A2): candados del comprobante ANTES que los de las filas.
  IF v_con_comp THEN
    PERFORM public._libro_candados(p_school_id, v_rf.receipt_image_sha256,
                                   public._libro_ref(v_rf.ocr_reference, v_rf.receipt_reference_norm), p_receipt_url);
  END IF;

  PERFORM 1 FROM public.payments
   WHERE id = ANY (v_ids) AND school_id = p_school_id
   ORDER BY id
   FOR UPDATE;

  SELECT count(*),
         count(*) FILTER (WHERE status NOT IN ('pending', 'overdue')
                            AND NOT (p_monto IS NOT NULL AND status = 'partial')),
         count(DISTINCT COALESCE(child_id, user_id, unregistered_athlete_id)),
         COALESCE(sum(amount), 0)
    INTO v_found, v_bad, v_athletes, v_a_cobrar
    FROM public.payments
   WHERE id = ANY (v_ids) AND school_id = p_school_id;

  IF v_found <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'cobro_no_encontrado: alguno de los cobros no existe en esta escuela' USING ERRCODE = 'P0002';
  END IF;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'cobro_no_pagable: solo se registran cobros pendientes o atrasados' USING ERRCODE = 'P0001';
  END IF;
  IF v_athletes <> 1 THEN
    RAISE EXCEPTION 'atletas_distintos: los cobros deben ser de un mismo deportista' USING ERRCODE = 'P0001';
  END IF;

  IF p_monto IS NULL THEN
    IF p_tope IS NOT NULL AND v_a_cobrar > p_tope THEN
      RAISE EXCEPTION 'supera_tope: % supera el tope de %', v_a_cobrar, p_tope USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT * INTO v_p FROM public.payments WHERE id = v_ids[1];
    IF p_pagado_antes IS NOT NULL AND COALESCE(v_p.amount_paid, 0) <> p_pagado_antes THEN
      RAISE EXCEPTION 'cobro_cambio: el cobro cambió desde que se preparó; vuelve a revisarlo'
        USING ERRCODE = 'P0001';
    END IF;
    -- saldo = amount − amount_paid − pronto pago (applyFieldsFor de RegisterCashPaymentModal).
    v_saldo := GREATEST(COALESCE(v_p.amount, 0) - COALESCE(v_p.amount_paid, 0)
                        - COALESCE(v_p.early_payment_discount_applied, 0), 0);
    IF p_monto > v_saldo THEN
      RAISE EXCEPTION 'monto_mayor_que_saldo: el saldo es %; la plata de más se registra en la pantalla', v_saldo
        USING ERRCODE = 'P0001';
    END IF;
    IF p_tope IS NOT NULL AND p_monto > p_tope THEN
      RAISE EXCEPTION 'supera_tope: % supera el tope de % de la escuela para Mapi', p_monto, p_tope USING ERRCODE = 'P0001';
    END IF;
    v_es_abono := p_monto < v_saldo;
    v_resta    := v_saldo - p_monto;
  END IF;

  -- v5 (B1/B3/B4): ¿cuánto sube la plata con este comprobante? Contra lo que
  -- el comprobante trae y lo que le queda según el libro.
  IF v_con_comp THEN
    SELECT * INTO v_comp FROM public._registro_comprobante(p_school_id, p_receipt_url, v_rf) c;
    SELECT COALESCE(sum(CASE WHEN p_monto IS NULL
                             THEN GREATEST(p.amount - public._libro_acreditado_fila(p), 0)
                             ELSE p_monto END), 0)
      INTO v_sube
      FROM public.payments p WHERE p.id = ANY (v_ids);
    IF v_comp.valor IS NULL THEN
      -- B3: sin lectura, el comprobante vale lo que la escuela registra con él.
      v_conf     := v_sube + COALESCE(v_comp.neto, 0);
      v_conf_why := left(COALESCE('Valor registrado por la escuela (comprobante sin lectura): ' || v_nota,
                                  'Valor registrado por la escuela (comprobante sin lectura)'), 300);
      IF COALESCE(v_comp.neto, 0) > 0 AND v_nota IS NULL THEN
        RAISE EXCEPTION 'comprobante_ya_acreditado: ese comprobante ya acreditó % y no tiene valor leído; si llegó más plata, confírmalo con una nota o registra el comprobante nuevo',
          public._formato_cop(v_comp.neto) USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_sube > GREATEST(v_comp.valor - COALESCE(v_comp.neto, 0), 0) * 1.005 + 1 THEN
      IF v_nota IS NULL THEN
        RAISE EXCEPTION 'supera_comprobante: el comprobante trae % (le quedan %) y se registran %; si el resto llegó por otro medio (otra transferencia, efectivo), confírmalo con una nota',
          public._formato_cop(v_comp.valor), public._formato_cop(GREATEST(v_comp.valor - COALESCE(v_comp.neto, 0), 0)),
          public._formato_cop(v_sube) USING ERRCODE = 'P0001';
      END IF;
      v_conf     := v_comp.valor;
      v_conf_why := left(v_nota, 300);
    END IF;
  END IF;

  -- Sin saldo a favor implícito en este registro (lo de más es explícito).
  PERFORM set_config('sportmaps.sin_saldo_a_favor', 'on', true);
  -- v8 (D3): la lectura de p_receipt_fields es del navegador: para otros cobros
  -- el comprobante vale lo que este registro acredita con él (+ lo que ya
  -- tenía), salvo la nota de la escuela (queda en la fila del libro).
  IF v_con_comp THEN
    IF v_comp.valor > v_sube + COALESCE(v_comp.neto, 0) + 1 THEN
      PERFORM set_config('sportmaps.libro_tope_lectura', (v_sube + COALESCE(v_comp.neto, 0))::text, true);
      PERFORM set_config('sportmaps.libro_nota_lectura', COALESCE(v_nota, ''), true);
    END IF;
  END IF;

  FOR v_row IN
    SELECT id, amount FROM public.payments
     WHERE id = ANY (v_ids) AND school_id = p_school_id
     ORDER BY due_date, created_at, id
  LOOP
    v_i := v_i + 1;
    v_ref := CASE WHEN cardinality(v_ids) = 1 THEN p_reference_base ELSE p_reference_base || '-' || v_i END;

    -- A5 (v5): plata, archivo, lectura y huella en UNA sentencia (la del
    -- primer cobro; los demás llevan el mismo archivo y el valor confirmado).
    UPDATE public.payments SET
      status           = CASE WHEN v_es_abono THEN 'partial' ELSE 'paid' END,
      payment_method   = p_method,
      payment_channel  = p_method,
      payment_date     = p_payment_date,
      approved_by      = v_uid,
      approved_at      = now(),
      reference        = v_ref,
      amount_paid      = CASE WHEN p_monto IS NULL THEN amount ELSE COALESCE(amount_paid, 0) + p_monto END,
      requires_review  = false,
      unblocked_at     = now(),
      unblocked_by     = v_uid,
      receipt_url      = CASE WHEN p_method <> 'transfer' THEN receipt_url
                              WHEN p_monto IS NULL     THEN p_receipt_url                     -- como hoy
                              ELSE COALESCE(p_receipt_url, receipt_url) END,                  -- un abono no borra el soporte anterior
      ocr_amount                  = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_amount
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_amount END,
      ocr_currency                = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_currency
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_currency END,
      ocr_date                    = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_date
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_date END,
      ocr_bank                    = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_bank
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_bank END,
      ocr_reference               = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_reference
                                         WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_reference END,
      ocr_provider                = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_provider
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_provider END,
      ocr_destination             = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_destination
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_destination END,
      ocr_destination_name        = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_destination_name
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_destination_name END,
      ocr_origin_name             = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_origin_name
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_origin_name END,
      ocr_time                    = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_time
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_time END,
      ocr_raw_response            = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_raw_response
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_raw_response END,
      -- v8 (D1): el cobro que recibe un archivo NUEVO sin su lectura suelta
      -- también la lectura, el veredicto y el confirmado viejos (eran de otro
      -- comprobante): el trigger comprobante_vigente ya no los reconoce cuando
      -- sha/ocr_reference cambian a NULL en la misma sentencia.
      receipt_verdict             = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_verdict
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_verdict END,
      -- v7 (N11): un cobro que recibe un archivo NUEVO sin su lectura (los cobros
      -- 2..n, o el 1 sin campos) suelta la huella y la referencia que tenía: eran
      -- de OTRO comprobante (p. ej. uno rechazado) y arrastraban su grupo.
      receipt_verdict_reasons     = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_verdict_reasons
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_verdict_reasons END,
      receipt_reference_norm      = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_reference_norm
                                         WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_reference_norm END,
      receipt_image_sha256        = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_image_sha256
                                         WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_image_sha256 END,
      receipt_image_sha256_source = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_image_sha256_source
                                         WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_image_sha256_source END,
      receipt_verdict_at          = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_verdict_at
                                     WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_verdict_at END,
      -- B1/B3/B4: el valor del comprobante + la nota, en la misma sentencia.
      receipt_amount_confirmed     = CASE WHEN v_conf IS NOT NULL THEN v_conf WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_amount_confirmed END,
      receipt_amount_change_reason = CASE WHEN v_conf IS NOT NULL THEN v_conf_why WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_amount_change_reason END,
      receipt_amount_confirmed_by  = CASE WHEN v_conf IS NOT NULL THEN v_uid WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_amount_confirmed_by END,
      receipt_amount_confirmed_at  = CASE WHEN v_conf IS NOT NULL THEN now() WHEN (CASE WHEN p_method <> 'transfer' THEN receipt_url WHEN p_monto IS NULL THEN p_receipt_url ELSE COALESCE(p_receipt_url, receipt_url) END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_amount_confirmed_at END
    WHERE id = v_row.id;

    v_total    := v_total + CASE WHEN p_monto IS NULL THEN COALESCE(v_row.amount, 0) ELSE p_monto END;
    v_paid_ids := v_paid_ids || v_row.id;
  END LOOP;

  PERFORM set_config('sportmaps.sin_saldo_a_favor', '', true);
  PERFORM set_config('sportmaps.libro_tope_lectura', '', true);
  PERFORM set_config('sportmaps.libro_nota_lectura', '', true);

  -- Aviso a la familia (solo la _por: el modal de hoy avisa desde el navegador).
  IF p_avisar THEN
    SELECT COALESCE(p.parent_id,
                    (SELECT c.parent_id FROM public.children c WHERE c.id = p.child_id),
                    p.user_id)
      INTO v_dest
      FROM public.payments p WHERE p.id = v_paid_ids[1];
    IF v_dest IS NOT NULL THEN
      BEGIN
        SELECT NULLIF(btrim(s.name), '') INTO v_escuela FROM public.schools s WHERE s.id = p_school_id;
        INSERT INTO public.notifications (user_id, school_id, title, message, type, link, category)
        SELECT v_dest, p_school_id,
               CASE WHEN v_es_abono THEN '💰 Abono registrado'
                    WHEN p_method = 'cash' THEN '✅ Pago en efectivo registrado'
                    ELSE '✅ Transferencia registrada' END,
               CASE WHEN v_es_abono
                    THEN format('%s registró un abono de %s por %s. Saldo pendiente: %s.',
                                COALESCE(v_escuela, 'La escuela'), public._formato_cop(p_monto),
                                COALESCE(p.concept, 'tu cobro'), public._formato_cop(v_resta))
                    WHEN v_i = 1
                    THEN format('%s registró tu pago de %s por %s.',
                                COALESCE(v_escuela, 'La escuela'), public._formato_cop(v_total),
                                COALESCE(p.concept, 'tu cobro'))
                    ELSE format('%s registró tu pago de %s (%s cobros).',
                                COALESCE(v_escuela, 'La escuela'), public._formato_cop(v_total), v_i)
               END,
               CASE WHEN v_es_abono THEN 'payment' ELSE 'success' END,
               '/my-payments', 'payment'
          FROM public.payments p WHERE p.id = v_paid_ids[1];
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'register_manual_payments: no se pudo avisar (%): %', SQLSTATE, SQLERRM;
      END;
    END IF;
  END IF;

  -- Misma respuesta de hoy; con monto, además si fue abono y el saldo.
  v_res := jsonb_build_object('payment_ids', to_jsonb(v_paid_ids), 'count', v_i, 'total', v_total);
  IF p_monto IS NOT NULL THEN
    v_res := v_res || jsonb_build_object('es_abono', v_es_abono, 'saldo_pendiente', v_resta);
  END IF;
  IF p_idempotency_key IS NOT NULL THEN
    v_res := v_res || jsonb_build_object('ya_aplicada', false);
    INSERT INTO public.pago_operaciones (idempotency_key, tipo, canal, school_id, actor_id, payment_ids, monto, resultado)
    VALUES (p_idempotency_key, 'registrar_pago', p_canal, p_school_id, v_uid, v_paid_ids, v_total, v_res);
  END IF;
  RETURN v_res;
END;
$function$;

-- Igual que la viva: sin EXECUTE para nadie (la llaman las gemelas SECURITY DEFINER).
REVOKE ALL ON FUNCTION public.register_manual_payments_nucleo(uuid, uuid, uuid[], text, date, text, text, jsonb, numeric, numeric, boolean, numeric, uuid, text, text)
    FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_manual_payments(p_school_id uuid, p_payment_ids uuid[], p_method text, p_payment_date date, p_reference_base text, p_receipt_url text DEFAULT NULL::text, p_receipt_fields jsonb DEFAULT NULL::jsonb, p_nota_otro_medio text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT public.register_manual_payments_nucleo(
    (SELECT auth.uid()), p_school_id, p_payment_ids, p_method, p_payment_date, p_reference_base,
    p_receipt_url, p_receipt_fields,
    NULL, NULL, false, NULL, NULL, 'app', p_nota_otro_medio);
$function$;

-- Igual que la viva: authenticated y service_role.
REVOKE ALL ON FUNCTION public.register_manual_payments(uuid, uuid[], text, date, text, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_manual_payments(uuid, uuid[], text, date, text, text, jsonb, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_manual_payments_familia(p_school_id uuid, p_payment_ids uuid[], p_method text, p_payment_date date, p_reference_base text, p_receipt_url text DEFAULT NULL::text, p_receipt_fields jsonb DEFAULT NULL::jsonb, p_monto_recibido numeric DEFAULT NULL::numeric, p_ancla_child uuid DEFAULT NULL::uuid, p_nota_otro_medio text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid        uuid := auth.uid();
  v_ids        uuid[];
  v_found      integer;
  v_bad        integer;
  v_no_child   integer;
  v_fam_ok     boolean;
  v_row        record;
  v_rf         public.payments;
  v_i          integer := 0;
  v_total      numeric := 0;
  v_paid_ids   uuid[] := ARRAY[]::uuid[];
  v_ref        text;
  v_grupo      uuid;
  v_ya         integer;
  v_recibido   numeric;
  v_exc        numeric := 0;
  v_children   uuid[];
  v_n          integer;
  v_base       numeric;
  v_resto      numeric;
  v_parte      numeric;
  v_child      uuid;
  v_pay        record;
  v_seq        integer;
  v_cons       numeric := 0;
  v_reparto    jsonb := '[]'::jsonb;
  v_motivo     text := 'Pagó de más al registrar el pago: saldo a favor';
  -- v5
  v_comp       record;
  v_con_comp   boolean;
  v_nota       text := NULLIF(btrim(COALESCE(p_nota_otro_medio, '')), '');
  v_conf       numeric;
  v_conf_why   text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'no_autenticado' USING ERRCODE = '42501';
  END IF;
  IF p_school_id IS NULL THEN
    RAISE EXCEPTION 'school_id obligatorio' USING ERRCODE = '22023';
  END IF;
  IF NOT (public.is_school_admin(p_school_id) OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'sin_permiso: solo el owner o los administradores de la escuela pueden registrar pagos'
      USING ERRCODE = '42501';
  END IF;
  IF NOT public.school_is_operational(p_school_id) THEN
    RAISE EXCEPTION 'escuela_no_operativa: la cuenta de la escuela está bloqueada para esta operación'
      USING ERRCODE = '42501';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'transfer') THEN
    RAISE EXCEPTION 'metodo_invalido: debe ser cash o transfer' USING ERRCODE = '22023';
  END IF;
  IF p_reference_base IS NULL OR length(btrim(p_reference_base)) = 0 THEN
    RAISE EXCEPTION 'referencia_obligatoria' USING ERRCODE = '22023';
  END IF;
  IF v_nota IS NOT NULL AND length(v_nota) < 5 THEN
    RAISE EXCEPTION 'nota_obligatoria: escribe cómo llegó el resto (por ejemplo «dos transferencias» o «el resto en efectivo»)'
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT x ORDER BY x), ARRAY[]::uuid[]) INTO v_ids
    FROM unnest(COALESCE(p_payment_ids, ARRAY[]::uuid[])) AS x;
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'sin_cobros: selecciona al menos un cobro' USING ERRCODE = '22023';
  END IF;
  IF cardinality(v_ids) > 12 THEN
    RAISE EXCEPTION 'demasiados_cobros: máximo 12 por operación' USING ERRCODE = '22023';
  END IF;

  -- Referencia común del grupo: determinista a partir de los cobros.
  v_grupo := md5(array_to_string(v_ids, ','))::uuid;

  v_rf := jsonb_populate_record(NULL::public.payments, COALESCE(p_receipt_fields, '{}'::jsonb));
  v_con_comp := p_method = 'transfer' AND p_receipt_url IS NOT NULL;
  -- v5 (A1/A2): candados del comprobante ANTES que los de las filas.
  IF v_con_comp THEN
    PERFORM public._libro_candados(p_school_id, v_rf.receipt_image_sha256,
                                   public._libro_ref(v_rf.ocr_reference, v_rf.receipt_reference_norm), p_receipt_url);
  END IF;

  PERFORM 1 FROM public.payments
   WHERE id = ANY (v_ids) AND school_id = p_school_id
   ORDER BY id
   FOR UPDATE;

  -- Idempotencia por grupo: si ya se registró este mismo grupo, no se repite nada.
  SELECT count(*) INTO v_ya
    FROM public.payments
   WHERE id = ANY (v_ids) AND school_id = p_school_id
     AND status = 'paid'
     AND reference LIKE p_reference_base || '%';
  IF v_ya = cardinality(v_ids) THEN
    RETURN jsonb_build_object(
      'ya_registrado', true,
      'grupo_registro', v_grupo,
      'payment_ids', to_jsonb(v_ids),
      'ajustes', COALESCE((SELECT jsonb_agg(jsonb_build_object('payment_id', a.payment_id, 'monto', a.amount))
                             FROM public.payment_adjustments a
                            WHERE a.grupo_registro = v_grupo AND a.kind = 'saldo_a_favor'), '[]'::jsonb));
  END IF;

  SELECT count(*),
         count(*) FILTER (WHERE status NOT IN ('pending', 'overdue')),
         count(*) FILTER (WHERE child_id IS NULL)
    INTO v_found, v_bad, v_no_child
    FROM public.payments
   WHERE id = ANY (v_ids) AND school_id = p_school_id;

  IF v_found <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'cobro_no_encontrado: alguno de los cobros no existe en esta escuela' USING ERRCODE = 'P0002';
  END IF;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'cobro_no_pagable: solo se registran cobros pendientes o atrasados' USING ERRCODE = 'P0001';
  END IF;
  IF v_no_child > 0 THEN
    RAISE EXCEPTION 'solo_menores: este registro es para deportistas menores con hermanas vinculadas' USING ERRCODE = 'P0001';
  END IF;

  SELECT array_agg(DISTINCT child_id ORDER BY child_id) INTO v_children
    FROM public.payments WHERE id = ANY (v_ids);
  v_n := cardinality(v_children);

  -- Misma familia: mismo acudiente (children.parent_id) o mismo grupo de hermanos.
  IF v_n > 1 THEN
    SELECT (
      (SELECT count(DISTINCT c.parent_id) = 1 AND bool_and(c.parent_id IS NOT NULL)
         FROM public.children c WHERE c.id = ANY (v_children))
      OR
      (SELECT count(DISTINCT l.group_id) = 1 AND count(*) = v_n
         FROM public.school_sibling_links l
        WHERE l.school_id = p_school_id AND l.child_id = ANY (v_children))
    ) INTO v_fam_ok;
    IF NOT COALESCE(v_fam_ok, false) THEN
      RAISE EXCEPTION 'familia_distinta: los cobros deben ser de hermanas vinculadas de una misma familia'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_ancla_child IS NULL THEN
    p_ancla_child := v_children[1];
  ELSIF NOT (p_ancla_child = ANY (v_children)) THEN
    RAISE EXCEPTION 'ancla_invalida: la deportista ancla debe tener un cobro en el grupo' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(sum(amount), 0) INTO v_total FROM public.payments WHERE id = ANY (v_ids);
  v_recibido := COALESCE(p_monto_recibido, v_total);
  IF v_recibido < v_total THEN
    RAISE EXCEPTION 'recibido_menor: lo recibido es menor que lo que cubren estos cobros; registra cada cobro con su abono'
      USING ERRCODE = 'P0001';
  END IF;
  v_exc := round(v_recibido - v_total);

  -- v5 (B1/B3/B4): lo que suben los cobros contra lo que el comprobante trae.
  IF v_con_comp THEN
    SELECT * INTO v_comp FROM public._registro_comprobante(p_school_id, p_receipt_url, v_rf) c;
    IF v_comp.valor IS NULL THEN
      v_conf     := v_total + COALESCE(v_comp.neto, 0);
      v_conf_why := left(COALESCE('Valor registrado por la escuela (comprobante sin lectura): ' || v_nota,
                                  'Valor registrado por la escuela (comprobante sin lectura)'), 300);
      IF COALESCE(v_comp.neto, 0) > 0 AND v_nota IS NULL THEN
        RAISE EXCEPTION 'comprobante_ya_acreditado: ese comprobante ya acreditó % y no tiene valor leído; si llegó más plata, confírmalo con una nota o registra el comprobante nuevo',
          public._formato_cop(v_comp.neto) USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_total > GREATEST(v_comp.valor - COALESCE(v_comp.neto, 0), 0) * 1.005 + 1 THEN
      IF v_nota IS NULL THEN
        RAISE EXCEPTION 'supera_comprobante: el comprobante trae % (le quedan %) y se registran %; si el resto llegó por otro medio (otra transferencia, efectivo), confírmalo con una nota',
          public._formato_cop(v_comp.valor), public._formato_cop(GREATEST(v_comp.valor - COALESCE(v_comp.neto, 0), 0)),
          public._formato_cop(v_total) USING ERRCODE = 'P0001';
      END IF;
      v_conf     := v_comp.valor;
      v_conf_why := left(v_nota, 300);
    END IF;
  END IF;

  PERFORM set_config('sportmaps.sin_saldo_a_favor', 'on', true);
  -- v8 (D3): lectura del navegador por encima de lo recibido: tope = lo
  -- recibido (lo escribe la escuela) + lo que el comprobante ya tenía.
  IF v_con_comp THEN
    IF v_comp.valor > v_recibido + COALESCE(v_comp.neto, 0) + 1 THEN
      PERFORM set_config('sportmaps.libro_tope_lectura', (v_recibido + COALESCE(v_comp.neto, 0))::text, true);
      PERFORM set_config('sportmaps.libro_nota_lectura', COALESCE(v_nota, ''), true);
    END IF;
  END IF;

  FOR v_row IN
    SELECT id, amount FROM public.payments
     WHERE id = ANY (v_ids) AND school_id = p_school_id
     ORDER BY due_date, created_at, id
  LOOP
    v_i := v_i + 1;
    v_ref := CASE WHEN cardinality(v_ids) = 1 THEN p_reference_base ELSE p_reference_base || '-' || v_i END;

    -- A5 (v5): plata, archivo, lectura y huella en UNA sentencia.
    UPDATE public.payments SET
      status           = 'paid',
      payment_method   = p_method,
      payment_channel  = p_method,
      payment_date     = p_payment_date,
      approved_by      = v_uid,
      approved_at      = now(),
      reference        = v_ref,
      amount_paid      = amount,
      requires_review  = false,
      unblocked_at     = now(),
      unblocked_by     = v_uid,
      receipt_url      = CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END,
      ocr_amount                  = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_amount
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_amount END,
      ocr_currency                = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_currency
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_currency END,
      ocr_date                    = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_date
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_date END,
      ocr_bank                    = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_bank
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_bank END,
      ocr_reference               = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_reference
                                         WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_reference END,
      ocr_provider                = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_provider
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_provider END,
      ocr_destination             = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_destination
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_destination END,
      ocr_destination_name        = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_destination_name
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_destination_name END,
      ocr_origin_name             = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_origin_name
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_origin_name END,
      ocr_time                    = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_time
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_time END,
      ocr_raw_response            = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.ocr_raw_response
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE ocr_raw_response END,
      -- v8 (D1): el cobro que recibe un archivo NUEVO sin su lectura suelta
      -- también la lectura, el veredicto y el confirmado viejos (eran de otro
      -- comprobante): el trigger comprobante_vigente ya no los reconoce cuando
      -- sha/ocr_reference cambian a NULL en la misma sentencia.
      receipt_verdict             = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_verdict
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_verdict END,
      -- v7 (N11): un cobro que recibe un archivo NUEVO sin su lectura (los cobros
      -- 2..n, o el 1 sin campos) suelta la huella y la referencia que tenía: eran
      -- de OTRO comprobante (p. ej. uno rechazado) y arrastraban su grupo.
      receipt_verdict_reasons     = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_verdict_reasons
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_verdict_reasons END,
      receipt_reference_norm      = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_reference_norm
                                         WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_reference_norm END,
      receipt_image_sha256        = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_image_sha256
                                         WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_image_sha256 END,
      receipt_image_sha256_source = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_image_sha256_source
                                         WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_image_sha256_source END,
      receipt_verdict_at          = CASE WHEN v_i = 1 AND v_con_comp AND p_receipt_fields IS NOT NULL THEN v_rf.receipt_verdict_at
                                     WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_verdict_at END,
      receipt_amount_confirmed     = CASE WHEN v_conf IS NOT NULL THEN v_conf WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_amount_confirmed END,
      receipt_amount_change_reason = CASE WHEN v_conf IS NOT NULL THEN v_conf_why WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_amount_change_reason END,
      receipt_amount_confirmed_by  = CASE WHEN v_conf IS NOT NULL THEN v_uid WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_amount_confirmed_by END,
      receipt_amount_confirmed_at  = CASE WHEN v_conf IS NOT NULL THEN now() WHEN (CASE WHEN p_method = 'transfer' THEN p_receipt_url ELSE receipt_url END) IS DISTINCT FROM receipt_url THEN NULL ELSE receipt_amount_confirmed_at END
    WHERE id = v_row.id;

    v_paid_ids := v_paid_ids || v_row.id;
  END LOOP;

  PERFORM set_config('sportmaps.sin_saldo_a_favor', '', true);
  -- v8 (novena auditoría): el tope de la lectura vale solo para el LOOP, no para
  -- el reparto del excedente ni el consumo del saldo a favor.
  PERFORM set_config('sportmaps.libro_tope_lectura', '', true);
  PERFORM set_config('sportmaps.libro_nota_lectura', '', true);

  -- Saldo a favor: excedente EXPLÍCITO (recibido − suma), igual en efectivo y en
  -- transferencia. Reparto por deportista, en pesos enteros; el residuo va a la ancla.
  IF v_exc > 0 THEN
    v_base  := floor(v_exc / v_n);
    v_resto := v_exc - v_base * v_n;

    FOREACH v_child IN ARRAY v_children LOOP
      v_parte := v_base + CASE WHEN v_child = p_ancla_child THEN v_resto ELSE 0 END;
      CONTINUE WHEN v_parte <= 0;

      -- Primer cobro de esa deportista dentro del grupo.
      SELECT p.id, p.amount, p.school_id, p.child_id, p.unregistered_athlete_id, p.user_id, p.parent_id
        INTO v_pay
        FROM public.payments p
       WHERE p.id = ANY (v_ids) AND p.child_id = v_child
       ORDER BY p.due_date, p.created_at, p.id
       LIMIT 1;

      SELECT COALESCE(max(a.sequence), 0) + 1 INTO v_seq
        FROM public.payment_adjustments a WHERE a.payment_id = v_pay.id;

      UPDATE public.payments
         SET amount_paid = v_pay.amount + v_parte,
             updated_at  = now()
       WHERE id = v_pay.id;

      INSERT INTO public.payment_adjustments (
          school_id, payment_id, charge_batch_id, kind, origin, applies_to, sequence,
          basis, pct, amount, scope, context, reason_code, reason_text,
          amount_before, amount_after, amount_paid_at, created_by, grupo_registro)
      VALUES (
          p_school_id, v_pay.id, NULL, 'saldo_a_favor', 'saldo_a_favor', 'pago', v_seq,
          'valor', NULL, v_parte, 'linea', 'al_pagar', 'saldo_a_favor',
          left(v_motivo, 300),
          v_pay.amount, v_pay.amount, v_pay.amount + v_parte, v_uid, v_grupo);

      v_reparto := v_reparto || jsonb_build_object('child_id', v_child, 'payment_id', v_pay.id, 'monto', v_parte);

      v_cons := v_cons + public._saldo_a_favor_consumir(
          p_school_id,
          public._saldo_a_favor_dueno(v_pay.child_id, v_pay.unregistered_athlete_id, v_pay.user_id, v_pay.parent_id),
          v_uid);
    END LOOP;
  END IF;

  PERFORM set_config('sportmaps.libro_tope_lectura', '', true);
  PERFORM set_config('sportmaps.libro_nota_lectura', '', true);

  RETURN jsonb_build_object(
    'ya_registrado', false,
    'grupo_registro', v_grupo,
    'payment_ids', to_jsonb(v_paid_ids),
    'count', v_i,
    'total', v_total,
    'excedente', v_exc,
    'reparto', v_reparto,
    'consumido', v_cons);
END;
$function$;

-- Igual que la viva: authenticated y service_role.
REVOKE ALL ON FUNCTION public.register_manual_payments_familia(uuid, uuid[], text, date, text, text, jsonb, numeric, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_manual_payments_familia(uuid, uuid[], text, date, text, text, jsonb, numeric, uuid, text) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10b. v6 (N1): el bot cubre varios cobros con UN comprobante
-- ─────────────────────────────────────────────────────────────────────────────
-- v7 (N11): ver el UPDATE (sin sha/ocr_reference propios; referencia del
-- principal o NULL).
-- Copia de la viva el 11-27 (md5 2cf87b05… igual en prod y gemelo) con dos
-- cambios: (1) los cubiertos llevan también la REFERENCIA NORMALIZADA del
-- principal (receipt_reference_norm: sin índice único; el sha y ocr_reference
-- no se pueden copiar por uq_payments_school_receipt_hash /
-- uq_payments_school_ocr_reference) → el cubierto es identificable por su
-- referencia, no solo por el archivo; (2) toma los candados del comprobante
-- (llaves + grupo) antes que los de las filas, como el núcleo y el mover.
CREATE OR REPLACE FUNCTION public.wa_cubrir_cobros_con_comprobante(p_school_id uuid, p_principal_id uuid, p_cobros uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    pr      public.payments;
    v_n     integer := 0;
    v_ids   uuid[];
    v_nota  text;
BEGIN
    -- v6: candados del comprobante (llaves + grupo) ANTES que los de las filas.
    SELECT * INTO pr FROM public.payments WHERE id = p_principal_id;
    IF FOUND AND pr.school_id IS NOT DISTINCT FROM p_school_id THEN
        PERFORM public._libro_candados(pr.school_id, pr.receipt_image_sha256,
                                       public._libro_ref(pr.ocr_reference, pr.receipt_reference_norm), pr.receipt_url);
    END IF;

    SELECT * INTO pr FROM public.payments WHERE id = p_principal_id FOR UPDATE;
    IF NOT FOUND OR pr.school_id IS DISTINCT FROM p_school_id THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: cobro principal % no es de la escuela', p_principal_id USING ERRCODE = 'P0001';
    END IF;
    IF pr.status <> 'awaiting_approval' OR pr.receipt_url IS NULL THEN
        RAISE EXCEPTION 'COBRO_CAMBIO: el principal no tiene el comprobante en revisión (%)', pr.status USING ERRCODE = 'P0001';
    END IF;

    SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(COALESCE(p_cobros, '{}'::uuid[])) x WHERE x <> p_principal_id;
    IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
        RETURN 0;
    END IF;
    IF array_length(v_ids, 1) > 8 THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: demasiados cobros' USING ERRCODE = 'P0001';
    END IF;

    PERFORM 1 FROM public.payments WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;
    IF (SELECT count(*) FROM public.payments
         WHERE id = ANY (v_ids) AND school_id = p_school_id AND status IN ('pending', 'overdue'))
       <> array_length(v_ids, 1) THEN
        RAISE EXCEPTION 'COBRO_CAMBIO: algún cobro ya no está pendiente o no es de la escuela' USING ERRCODE = 'P0001';
    END IF;

    v_nota := 'Cubierto por el comprobante del cobro ' || p_principal_id::text || ' (un pago para varios cobros)';
    UPDATE public.payments
       SET status                 = 'awaiting_approval',
           receipt_url            = pr.receipt_url,
           receipt_storage_bucket = pr.receipt_storage_bucket,
           -- v6 (N1): la referencia normalizada del comprobante (sin índice
           -- único), en el formato del BFF (normalizeReference: mayúsculas, sin
           -- espacios ni guiones).
           -- v7 (N11): la del PRINCIPAL o NULL, nunca la propia (podía ser la de
           -- un comprobante rechazado y arrastraba su grupo). Regla del libro
           -- (_libro_ref: solo letras y dígitos, mayúsculas).
           receipt_reference_norm = COALESCE(public._libro_ref(pr.ocr_reference, pr.receipt_reference_norm),
                                             NULLIF(btrim(pr.receipt_reference_norm), '')),
           -- v7 (N11): el cubierto no conserva huella ni referencia OCR propias
           -- (eran de otro comprobante; el libro recuerda lo que acreditaron).
           receipt_image_sha256        = NULL,
           receipt_image_sha256_source = NULL,
           ocr_reference               = NULL,
           -- v8 (D1): y su LECTURA, veredicto y confirmado viejos (de otro
           -- comprobante). Con sha/ocr_reference en NULL en este mismo UPDATE el
           -- trigger comprobante_vigente ya no los reconoce como «del anterior».
           ocr_amount = NULL, ocr_currency = NULL, ocr_date = NULL, ocr_bank = NULL,
           ocr_provider = NULL, ocr_destination = NULL, ocr_destination_name = NULL,
           ocr_origin_name = NULL, ocr_time = NULL, ocr_raw_response = NULL,
           receipt_verdict = NULL, receipt_verdict_reasons = NULL, receipt_verdict_at = NULL,
           receipt_amount_confirmed = NULL, receipt_amount_confirmed_by = NULL,
           receipt_amount_confirmed_at = NULL, receipt_amount_change_reason = NULL,
           notes                  = left(CASE WHEN notes IS NULL OR btrim(notes) = '' THEN v_nota
                                              ELSE notes || ' · ' || v_nota END, 2000),
           updated_at             = now()
     WHERE id = ANY (v_ids);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.wa_cubrir_cobros_con_comprobante(uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wa_cubrir_cobros_con_comprobante(uuid, uuid, uuid[]) TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 10c. v7 (N11): rechazar un comprobante suelta TODAS sus llaves
-- ─────────────────────────────────────────────────────────────────────────────
-- Copia de la viva (20261008165728; md5 de pg_get_functiondef en prod el 11-28:
-- 7033b442…) con un solo cambio: receipt_reference_norm = NULL junto con el sha
-- y ocr_reference. Mismos permisos que la viva (authenticated y service_role:
-- la app y el rechazo automático del BFF).
CREATE OR REPLACE FUNCTION public.reject_payment_receipt(p_payment_id uuid, p_reason_code text, p_reason_text text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_uid     uuid := auth.uid();
    v_sistema boolean := (auth.role() = 'service_role');
    v_code    text := upper(btrim(coalesce(p_reason_code, '')));
    v_detalle text := nullif(btrim(coalesce(p_reason_text, '')), '');
    v_previo  text;
    v_p       public.payments%ROWTYPE;
    v_label   text;
    v_motivo  text;
    v_estado  text;
    v_dest    uuid;
    v_monto   text;
BEGIN
    IF v_code NOT IN ('NOT_A_RECEIPT', 'IS_TRANSACTION_LIST', 'DESTINO_NO_COINCIDE', 'MONTO_NO_COINCIDE',
                      'ILEGIBLE', 'REFERENCIA_DUPLICADA', 'FECHA_FUERA_DE_RANGO', 'OTRO', 'AUTOMATICO') THEN
        RAISE EXCEPTION 'REJECT_REASON_INVALID' USING ERRCODE = '22023',
            HINT = 'Elige un motivo de rechazo.';
    END IF;
    IF v_code IN ('OTRO', 'AUTOMATICO') AND v_detalle IS NULL THEN
        RAISE EXCEPTION 'REJECT_REASON_REQUIRED' USING ERRCODE = '22023',
            HINT = 'Escribe el motivo del rechazo.';
    END IF;
    IF v_code = 'AUTOMATICO' AND NOT v_sistema THEN
        RAISE EXCEPTION 'REJECT_REASON_INVALID' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_p FROM public.payments WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYMENT_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    -- Rechazar un pago es una decisión de administración (dueño/admin), igual
    -- que aprobarlo. El BFF entra como service_role (rechazo automático).
    IF NOT v_sistema THEN
        IF v_uid IS NULL THEN
            RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
        END IF;
        IF NOT (v_p.school_id = ANY (public.user_admin_school_ids()) OR public.is_super_admin()) THEN
            RAISE EXCEPTION 'PAYMENT_FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    END IF;

    -- Solo se rechaza un comprobante EN REVISIÓN. Un cobro pagado no se
    -- «rechaza» (si tiene factura, nota crédito).
    IF NOT (v_p.status = 'awaiting_approval'
            OR (v_p.status IN ('pending', 'overdue') AND v_p.receipt_url IS NOT NULL)) THEN
        RAISE EXCEPTION 'PAYMENT_NOT_IN_REVIEW' USING ERRCODE = '55000',
            HINT = 'Este cobro ya no tiene un comprobante en revisión.';
    END IF;

    v_label := CASE v_code
        WHEN 'NOT_A_RECEIPT'        THEN 'El archivo no es el comprobante de la transferencia (parece el código QR o los datos para pagar).'
        WHEN 'IS_TRANSACTION_LIST'  THEN 'Es una lista de movimientos, no el comprobante de un pago.'
        WHEN 'DESTINO_NO_COINCIDE'  THEN 'La cuenta de destino no es de la escuela.'
        WHEN 'MONTO_NO_COINCIDE'    THEN 'El valor del comprobante no coincide con el cobro.'
        WHEN 'ILEGIBLE'             THEN 'No se alcanza a leer el comprobante.'
        WHEN 'REFERENCIA_DUPLICADA' THEN 'Ese comprobante ya se había usado para otro pago.'
        WHEN 'FECHA_FUERA_DE_RANGO' THEN 'La fecha del comprobante no corresponde a este pago.'
        ELSE NULL
    END;
    v_motivo := left(CASE
        WHEN v_label IS NULL    THEN v_detalle
        WHEN v_detalle IS NULL  THEN v_label
        ELSE v_label || ' ' || v_detalle
    END, 500);

    -- La deuda sigue. Con abonos previos → partial. Si no, el estado que tenía
    -- ANTES de entrar el comprobante (pending u overdue, del log de estados).
    -- Sin rastro → pending, y apply_late_fees lo vuelve a marcar overdue con
    -- sus propias reglas de gracia (mismo criterio que resolve_glosa).
    SELECT l.old_status INTO v_previo
      FROM public.payment_audit_logs l
     WHERE l.payment_id = v_p.id
       AND l.new_status = 'awaiting_approval'
     ORDER BY l.created_at DESC
     LIMIT 1;
    v_estado := CASE
        WHEN coalesce(v_p.amount_paid, 0) > 0          THEN 'partial'
        WHEN v_p.status IN ('pending', 'overdue')      THEN v_p.status
        WHEN v_previo IN ('pending', 'overdue')        THEN v_previo
        ELSE 'pending'
    END;

    UPDATE public.payments
       SET status                      = v_estado,
           rejection_reason            = v_motivo,
           receipt_rejection_code      = v_code,
           receipt_rejected_at         = now(),
           receipt_rejected_by         = v_uid,
           rejected_receipt_url        = coalesce(v_p.receipt_url, v_p.rejected_receipt_url),
           receipt_url                 = NULL,
           receipt_submitted_at        = NULL,
           -- payment_date es el día en que la escuela APRUEBA; el que estampó
           -- el comprobante no es una fecha de pago. En un abono se conserva.
           payment_date                = CASE WHEN v_estado = 'partial' THEN v_p.payment_date ELSE NULL END,
           -- Liberan el hash y la referencia: el índice único de hash excluía
           -- los 'rejected' para no castigar un reintento legítimo; con el cobro
           -- vivo hay que soltarlos a mano. El comprobante queda en
           -- rejected_receipt_url y la fila completa en el audit log.
           receipt_image_sha256        = NULL,
           receipt_image_sha256_source = NULL,
           ocr_reference               = NULL,
           -- v7 (N11): también la referencia normalizada. Quedaba en el cobro y,
           -- cuando el bot o «Registrar pago» le ponían OTRO archivo, el libro
           -- la tomaba como llave de ese archivo (fusión con el comprobante
           -- rechazado: plata de más o «ya acreditado» a una transferencia buena).
           receipt_reference_norm      = NULL
     WHERE id = v_p.id;

    -- Aviso in-app (y push, por el outbox) a quien paga, con el motivo.
    v_dest := coalesce(v_p.parent_id, v_p.user_id);
    IF v_dest IS NOT NULL THEN
        v_monto := '$' || replace(to_char(round(v_p.amount), 'FM999,999,999,990'), ',', '.');
        INSERT INTO public.notifications (user_id, school_id, title, message, type, link, category)
        VALUES (
            v_dest, v_p.school_id,
            'Comprobante no aprobado',
            left(format('Tu comprobante de %s por %s no fue aprobado: %s El cobro sigue pendiente; sube el comprobante correcto desde Mis pagos o por WhatsApp.',
                   v_monto, coalesce(v_p.concept, 'el cobro'), v_motivo), 1000),
            'error', '/my-payments', 'payment'
        );
    END IF;

    RETURN jsonb_build_object(
        'payment_id',       v_p.id,
        'status',           v_estado,
        'rejection_reason', v_motivo,
        'rejection_code',   v_code
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.reject_payment_receipt(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_payment_receipt(uuid, text, text) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 11. Helpers vivos del saldo a favor que ESCRIBEN: sin EXECUTE para service_role
-- ─────────────────────────────────────────────────────────────────────────────
-- (atacante A3) Los default privileges del esquema le dieron EXECUTE a
-- service_role; el BFF no los llama (grep del 11-27: ni rpc ni SQL). Los usan
-- funciones SECURITY DEFINER (corren como el dueño).
REVOKE ALL ON FUNCTION public._saldo_a_favor_registrar(uuid, numeric, uuid, text, numeric) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._saldo_a_favor_consumir(uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
