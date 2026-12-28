-- =============================================================================
-- 20261204124558_factura_precarga_confirmacion.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-04   Versión anterior: 20261201141749
-- Objetivo: precargar los datos de factura electrónica de los pagadores (desde
-- lo que la escuela ya tiene: formularios, documentos) y que cada pagador solo
-- CONFIRME o corrija — por app, bot o enlace — en vez de escribir todo desde cero.
-- Spec: docs/specs/factura-electronica-precarga-y-confirmacion.md
--
-- Qué agrega sobre 20261006104251 (payer_billing_profiles):
--   · preference 'por_confirmar': datos precargados que el pagador no ha
--     confirmado. La emisión ESPERA hasta deadline_at; al vencer usa los datos
--     si están completos (o consumidor final si la escuela lo activó).
--   · source 'importacion', columnas deadline_at y precarga_origen.
--   · factura_pagador_precargar(escuela, filas, plazo, origen)  [service_role]
--     NUNCA pisa a quien ya respondió (quiere / no_quiere). Solo acepta pagadores
--     que tienen cobros en ESA escuela (un admin no puede escribirle a terceros).
--   · factura_pagador_confirmar(dueño, fuente)  [service_role, núcleo]
--   · factura_pagador_confirmar_mio()           [authenticated, identidad = auth.uid()]
--   · factura_pagador_confirmar_por_token(token) [service_role, /p/<token>]
--   · factura_pagador_por_token: además devuelve porConfirmar, faltan y un
--     nombre enmascarado (sigue sin exponer documento ni correo completos).
--
-- Seguridad: todas SECURITY DEFINER con search_path fijo; REVOKE explícito a
-- PUBLIC/anon/authenticated (trampa 3) y GRANT solo a quien corresponde. Sin
-- policies nuevas: la tabla sigue sin escritura directa.
-- =============================================================================

BEGIN;

-- ── 1. Tabla ────────────────────────────────────────────────────────────────
ALTER TABLE public.payer_billing_profiles
    DROP CONSTRAINT IF EXISTS payer_billing_profiles_preference_check,
    ADD CONSTRAINT payer_billing_profiles_preference_check
        CHECK (preference IN ('quiere', 'no_quiere', 'sin_respuesta', 'por_confirmar'));

ALTER TABLE public.payer_billing_profiles
    DROP CONSTRAINT IF EXISTS payer_billing_profiles_source_check,
    ADD CONSTRAINT payer_billing_profiles_source_check
        CHECK (source IN ('app', 'enlace_publico', 'whatsapp', 'escuela', 'importacion'));

ALTER TABLE public.payer_billing_profiles
    ADD COLUMN IF NOT EXISTS deadline_at     timestamptz,
    ADD COLUMN IF NOT EXISTS precarga_origen text CHECK (char_length(precarga_origen) <= 120),
    -- Cuándo se le mandó (o se descartó para siempre) el aviso por WhatsApp
    -- «confirma tus datos». NULL = falta avisarle. Lo escribe el BFF (service_role).
    ADD COLUMN IF NOT EXISTS aviso_factura_at timestamptz,
    ADD COLUMN IF NOT EXISTS aviso_factura_resultado text CHECK (char_length(aviso_factura_resultado) <= 60);

-- El job de avisos lee solo las pendientes: índice parcial chico.
CREATE INDEX IF NOT EXISTS idx_payer_billing_profiles_aviso_pendiente
    ON public.payer_billing_profiles (created_at)
    WHERE preference = 'por_confirmar' AND aviso_factura_at IS NULL;

-- Paso nuevo del bot: «la escuela tiene estos datos, ¿los confirmas?».
-- Se reescribe el CHECK con TODOS los pasos vivos (factura + venta).
ALTER TABLE public.whatsapp_conversation_flows
    DROP CONSTRAINT IF EXISTS whatsapp_conversation_flows_step_check,
    ADD CONSTRAINT whatsapp_conversation_flows_step_check CHECK (step IN (
        'preguntar_quiere', 'elegir_canal', 'tipo_documento', 'numero', 'nombre', 'correo', 'confirmar',
        'confirmar_precarga',
        'venta_elegir_item', 'venta_elegir_variante', 'venta_personalizar', 'venta_elegir_atleta',
        'venta_confirmar', 'venta_esperando_pago'));

COMMENT ON COLUMN public.payer_billing_profiles.deadline_at IS
    'Solo con preference=por_confirmar: hasta cuándo la emisión espera la confirmación. '
    'Vencido: se factura con lo precargado si está completo; si no, consumidor final (si la escuela lo activó).';

-- ── 2. Qué falta para poder facturar a nombre propio ────────────────────────
CREATE OR REPLACE FUNCTION public.factura_pagador_faltan(p_tipo text, p_numero text, p_nombre text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT array_remove(ARRAY[
        CASE WHEN p_tipo IS NULL OR p_numero IS NULL THEN 'documento' END,
        CASE WHEN p_nombre IS NULL OR char_length(btrim(p_nombre)) < 3 THEN 'nombre' END
    ], NULL);
$$;
REVOKE ALL ON FUNCTION public.factura_pagador_faltan(text, text, text) FROM PUBLIC, anon, authenticated;

-- ── 3. Precargar (importación de la escuela) ────────────────────────────────
-- p_filas: [{profile_id | phone10, tipo, numero, nombre, correo, direccion, ciudad, depto}]
-- Devuelve {ok, insertadas, actualizadas, respetadas, ajenas, invalidas, doc_descartado}.
CREATE OR REPLACE FUNCTION public.factura_pagador_precargar(
    p_school_id uuid,
    p_filas     jsonb,
    p_deadline  timestamptz,
    p_origen    text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    f         jsonb;
    v_pid     uuid;
    v_tel     text;
    v_tipo    text;
    v_numero  text;
    v_nombre  text;
    v_correo  text;
    v_dir     text;
    v_ciudad  text;
    v_depto   text;
    v_pref    text;
    v_ins int := 0; v_upd int := 0; v_resp int := 0; v_ajena int := 0; v_inv int := 0; v_docx int := 0;
BEGIN
    IF p_school_id IS NULL OR jsonb_typeof(p_filas) <> 'array' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'parametros_invalidos');
    END IF;
    IF p_deadline IS NULL OR p_deadline < now() OR p_deadline > now() + interval '90 days' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'plazo_invalido');
    END IF;

    FOR f IN SELECT * FROM jsonb_array_elements(p_filas) LOOP
        v_pid    := NULL;
        v_tel    := NULL;
        BEGIN
            v_pid := nullif(f->>'profile_id', '')::uuid;
        EXCEPTION WHEN invalid_text_representation THEN
            v_inv := v_inv + 1; CONTINUE;
        END;
        IF v_pid IS NULL THEN
            v_tel := right(regexp_replace(coalesce(f->>'phone10', ''), '[^0-9]', '', 'g'), 10);
            IF v_tel !~ '^3[0-9]{9}$' THEN v_inv := v_inv + 1; CONTINUE; END IF;
        END IF;

        -- Alcance: el pagador tiene que tener cobros en ESTA escuela.
        IF v_pid IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.payments p
             WHERE p.school_id = p_school_id AND (p.parent_id = v_pid OR p.user_id = v_pid)
        ) THEN
            v_ajena := v_ajena + 1; CONTINUE;
        END IF;

        v_tipo   := upper(nullif(btrim(coalesce(f->>'tipo', '')), ''));
        v_numero := upper(regexp_replace(coalesce(f->>'numero', ''), '[[:space:].,''-]', '', 'g'));
        v_nombre := nullif(regexp_replace(btrim(coalesce(f->>'nombre', '')), '[[:space:]]+', ' ', 'g'), '');
        v_correo := lower(nullif(btrim(coalesce(f->>'correo', '')), ''));
        v_dir    := left(nullif(btrim(coalesce(f->>'direccion', '')), ''), 200);
        v_ciudad := nullif(btrim(coalesce(f->>'ciudad', '')), '');
        v_depto  := left(nullif(btrim(coalesce(f->>'depto', '')), ''), 100);

        IF v_numero = '' THEN v_numero := NULL; END IF;
        IF v_tipo IS NOT NULL AND v_tipo NOT IN ('CC', 'CE', 'NIT', 'PASAPORTE', 'TI', 'RC') THEN v_tipo := NULL; END IF;
        -- Un documento que no pasa la validación de siempre no se guarda: se le
        -- pedirá al pagador (mejor preguntar que quemar un número de la DIAN).
        IF v_tipo IS NOT NULL AND v_numero IS NOT NULL
           AND public.factura_pagador_error_de_datos(v_tipo, v_numero, coalesce(v_nombre, 'xxx'), NULL, NULL) IS NOT NULL THEN
            v_tipo := NULL; v_numero := NULL; v_docx := v_docx + 1;
        END IF;
        IF v_tipo IS NULL OR v_numero IS NULL THEN v_tipo := NULL; v_numero := NULL; END IF;
        IF v_nombre IS NOT NULL AND (char_length(v_nombre) < 3 OR char_length(v_nombre) > 200) THEN v_nombre := NULL; END IF;
        IF v_correo IS NOT NULL AND (char_length(v_correo) > 254
           OR v_correo !~* '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$') THEN v_correo := NULL; END IF;
        IF v_ciudad ~ '^[0-9]{4}$' THEN v_ciudad := '0' || v_ciudad; END IF;
        IF v_ciudad IS NOT NULL AND v_ciudad !~ '^[0-9]{5}$' THEN v_ciudad := NULL; END IF;

        IF v_pid IS NOT NULL THEN
            SELECT b.preference INTO v_pref FROM public.payer_billing_profiles b WHERE b.profile_id = v_pid FOR UPDATE;
        ELSE
            SELECT b.preference INTO v_pref FROM public.payer_billing_profiles b
             WHERE b.profile_id IS NULL AND b.school_id = p_school_id AND b.phone10 = v_tel FOR UPDATE;
        END IF;

        IF v_pref IN ('quiere', 'no_quiere') THEN
            v_resp := v_resp + 1;
        ELSIF v_pref IS NOT NULL THEN
            UPDATE public.payer_billing_profiles b SET
                preference      = 'por_confirmar',
                document_type   = coalesce(v_tipo,   b.document_type),
                document_number = CASE WHEN v_tipo IS NOT NULL THEN v_numero ELSE b.document_number END,
                legal_name      = coalesce(v_nombre, b.legal_name),
                invoice_email   = coalesce(v_correo, b.invoice_email),
                address         = coalesce(v_dir,    b.address),
                city_dane       = coalesce(v_ciudad, b.city_dane),
                department      = coalesce(v_depto,  b.department),
                source          = 'importacion',
                deadline_at     = p_deadline,
                precarga_origen = left(p_origen, 120),
                updated_at      = now()
             WHERE (v_pid IS NOT NULL AND b.profile_id = v_pid)
                OR (v_pid IS NULL AND b.profile_id IS NULL AND b.school_id = p_school_id AND b.phone10 = v_tel);
            v_upd := v_upd + 1;
        ELSE
            INSERT INTO public.payer_billing_profiles
                (profile_id, school_id, phone10, preference, document_type, document_number, legal_name,
                 invoice_email, address, city_dane, department, source, deadline_at, precarga_origen)
            VALUES (v_pid, CASE WHEN v_pid IS NULL THEN p_school_id END, v_tel, 'por_confirmar',
                    v_tipo, v_numero, v_nombre, v_correo, v_dir, v_ciudad, v_depto,
                    'importacion', p_deadline, left(p_origen, 120));
            v_ins := v_ins + 1;
        END IF;
        v_pref := NULL;
    END LOOP;

    RETURN jsonb_build_object('ok', true, 'insertadas', v_ins, 'actualizadas', v_upd,
        'respetadas', v_resp, 'ajenas', v_ajena, 'invalidas', v_inv, 'doc_descartado', v_docx);
END;
$$;
REVOKE ALL ON FUNCTION public.factura_pagador_precargar(uuid, jsonb, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.factura_pagador_precargar(uuid, jsonb, timestamptz, text) TO service_role;

-- ── 4. Confirmar (núcleo) ───────────────────────────────────────────────────
-- por_confirmar + completo → quiere. Ya 'quiere' → ok (idempotente).
-- Incompleto → {ok:false, error:'faltan_datos', faltan:[...]}: el canal pide eso.
CREATE OR REPLACE FUNCTION public.factura_pagador_confirmar(
    p_profile_id uuid,
    p_school_id  uuid,
    p_phone10    text,
    p_fuente     text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_tel  text := right(regexp_replace(coalesce(p_phone10, ''), '[^0-9]', '', 'g'), 10);
    v_fila public.payer_billing_profiles%ROWTYPE;
    v_faltan text[];
    v_err  text;
BEGIN
    IF p_fuente NOT IN ('app', 'enlace_publico', 'whatsapp', 'escuela') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'fuente_invalida');
    END IF;
    IF p_profile_id IS NOT NULL THEN
        SELECT * INTO v_fila FROM public.payer_billing_profiles b WHERE b.profile_id = p_profile_id FOR UPDATE;
    ELSIF p_school_id IS NOT NULL AND v_tel ~ '^3[0-9]{9}$' THEN
        SELECT * INTO v_fila FROM public.payer_billing_profiles b
         WHERE b.profile_id IS NULL AND b.school_id = p_school_id AND b.phone10 = v_tel FOR UPDATE;
    ELSE
        RETURN jsonb_build_object('ok', false, 'error', 'sin_pagador');
    END IF;

    IF v_fila.id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'faltan_datos', 'faltan', to_jsonb(ARRAY['documento', 'nombre']));
    END IF;
    IF v_fila.preference = 'quiere' THEN
        RETURN jsonb_build_object('ok', true, 'id', v_fila.id);
    END IF;

    v_faltan := public.factura_pagador_faltan(v_fila.document_type, v_fila.document_number, v_fila.legal_name);
    IF cardinality(v_faltan) > 0 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'faltan_datos', 'faltan', to_jsonb(v_faltan));
    END IF;
    v_err := public.factura_pagador_error_de_datos(v_fila.document_type, v_fila.document_number,
                                                   v_fila.legal_name, v_fila.invoice_email, v_fila.city_dane);
    IF v_err IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', v_err);
    END IF;

    UPDATE public.payer_billing_profiles
       SET preference = 'quiere', source = p_fuente, answered_at = now(), deadline_at = NULL, updated_at = now()
     WHERE id = v_fila.id;
    RETURN jsonb_build_object('ok', true, 'id', v_fila.id);
END;
$$;
REVOKE ALL ON FUNCTION public.factura_pagador_confirmar(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.factura_pagador_confirmar(uuid, uuid, text, text) TO service_role;

-- ── 5. Confirmar lo propio desde la app ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.factura_pagador_confirmar_mio()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_uid uuid := (SELECT auth.uid());
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
    END IF;
    RETURN public.factura_pagador_confirmar(v_uid, NULL, NULL, 'app');
END;
$$;
REVOKE ALL ON FUNCTION public.factura_pagador_confirmar_mio() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.factura_pagador_confirmar_mio() TO authenticated;

-- ── 6. Confirmar por token (/p/<token>) ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.factura_pagador_confirmar_por_token(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_pago uuid := public.factura_pagador_cobro_del_token(p_token);
    v_d_perfil  uuid;
    v_d_escuela uuid;
    v_d_tel     text;
BEGIN
    IF v_pago IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'token_invalido');
    END IF;
    SELECT d.profile_id, d.school_id, d.phone10 INTO v_d_perfil, v_d_escuela, v_d_tel
      FROM public.factura_pagador_de_cobro(v_pago) d;
    IF v_d_perfil IS NULL AND v_d_tel IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'sin_pagador');
    END IF;
    RETURN public.factura_pagador_confirmar(v_d_perfil, v_d_escuela, v_d_tel, 'enlace_publico');
END;
$$;
REVOKE ALL ON FUNCTION public.factura_pagador_confirmar_por_token(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.factura_pagador_confirmar_por_token(text) TO service_role;

-- ── 7. Leer por token: + porConfirmar, faltan, nombre enmascarado ───────────
CREATE OR REPLACE FUNCTION public.factura_pagador_por_token(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_pago   uuid := public.factura_pagador_cobro_del_token(p_token);
    v_d_perfil  uuid;
    v_d_escuela uuid;
    v_d_tel     text;
    v_fila   public.payer_billing_profiles%ROWTYPE;
    v_perfil_tipo text;
    v_perfil_doc  text;
    v_doc    text;
    v_tipo   text;
    v_nombre text;
BEGIN
    IF v_pago IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'token_invalido');
    END IF;
    SELECT d.profile_id, d.school_id, d.phone10 INTO v_d_perfil, v_d_escuela, v_d_tel
      FROM public.factura_pagador_de_cobro(v_pago) d;
    IF v_d_perfil IS NULL AND v_d_tel IS NULL THEN
        RETURN jsonb_build_object('ok', true, 'pagador', false);
    END IF;

    IF v_d_perfil IS NOT NULL THEN
        SELECT * INTO v_fila FROM public.payer_billing_profiles b WHERE b.profile_id = v_d_perfil;
        SELECT pr.document_type, pr.document_number INTO v_perfil_tipo, v_perfil_doc
          FROM public.profiles pr WHERE pr.id = v_d_perfil;
    ELSE
        SELECT * INTO v_fila FROM public.payer_billing_profiles b
         WHERE b.profile_id IS NULL AND b.school_id = v_d_escuela AND b.phone10 = v_d_tel;
    END IF;

    v_tipo := coalesce(v_fila.document_type, v_perfil_tipo);
    v_doc  := coalesce(v_fila.document_number, nullif(regexp_replace(coalesce(v_perfil_doc, ''), '[[:space:]]', '', 'g'), ''));
    -- «Sandra L. C. B.»: suficiente para reconocerse, no para leer el nombre completo de otro.
    SELECT string_agg(CASE WHEN o = 1 THEN w ELSE left(w, 1) || '.' END, ' ' ORDER BY o)
      INTO v_nombre
      FROM unnest(regexp_split_to_array(btrim(coalesce(v_fila.legal_name, '')), '\s+')) WITH ORDINALITY AS t(w, o)
     WHERE w <> '';

    RETURN jsonb_build_object(
        'ok', true,
        'pagador', true,
        'preferencia', coalesce(v_fila.preference, 'sin_respuesta'),
        'porConfirmar', v_fila.preference = 'por_confirmar',
        'faltan', CASE WHEN v_fila.preference = 'por_confirmar'
            THEN to_jsonb(public.factura_pagador_faltan(v_fila.document_type, v_fila.document_number, v_fila.legal_name))
            ELSE '[]'::jsonb END,
        'nombreEnmascarado', v_nombre,
        'tieneDireccion', v_fila.address IS NOT NULL,
        'tieneDatos', v_doc IS NOT NULL,
        'tipoDocumento', CASE WHEN v_doc IS NOT NULL THEN v_tipo END,
        'documentoTermina', CASE WHEN v_doc IS NOT NULL THEN right(v_doc, 4) END,
        'correoEnmascarado', CASE WHEN v_fila.invoice_email IS NOT NULL
            THEN left(v_fila.invoice_email, 2) || '•••@' || split_part(v_fila.invoice_email, '@', 2) END
    );
END;
$$;
REVOKE ALL ON FUNCTION public.factura_pagador_por_token(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.factura_pagador_por_token(text) TO service_role;

COMMIT;
