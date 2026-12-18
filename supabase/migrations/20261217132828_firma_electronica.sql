-- =============================================================================
-- 20261217132828_firma_electronica.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-17   Versión anterior: 20261217100937
-- Spec: docs/specs/documentos-y-firmas.md §9 (v0.2) y
--       docs/specs/documentos-y-firmas-datos-y-auditoria.md §3.2 a §3.12.
--
-- Objetivo: firma electrónica simple de documentos por enlace de un solo uso.
--   Una escuela crea una plantilla de texto, genera una solicitud para un
--   deportista (el documento queda CONGELADO con su hash), cada firmante recibe
--   su enlace, verifica un código (OTP obligatorio) y firma. Cuando firman todos,
--   el BFF sella el PDF final y su hash entra a una cadena de eventos inmutable.
--
-- Qué crea
--   · Bucket privado `school-documents` (10 MB, solo PDF y PNG) SIN policies:
--     ningún cliente lo lee ni lo escribe; todo pasa por el BFF (service_role)
--     y las lecturas salen por URL firmada corta.
--   · 5 tablas: document_templates, signature_requests, signature_signers,
--     signature_otp_challenges, signature_events.
--   · Funciones `firma_*__interno`: SOLO service_role. El BFF valida quién llama
--     (administración de ESA escuela, o el portador del token) y la función
--     hace cada paso en una transacción con un solo ganador.
--
-- Decisiones de seguridad (difieren a propósito de la spec §3.6, más cerradas)
--   · RLS activa y SIN NINGUNA policy en las 5 tablas, y REVOKE ALL a anon y
--     authenticated: ni la escuela ni la familia consultan estas tablas desde
--     el navegador. Menos superficie que policies de lectura; el panel de la
--     escuela lee por el BFF. Si más adelante la familia firma con su sesión,
--     se agrega una vista sin columnas sensibles en una migración nueva.
--   · Tokens y códigos SOLO como hash (SHA-256). Nunca en claro, tampoco en eventos.
--   · signature_events es append-only para TODOS los roles, service_role
--     incluido: los permisos no bastan (service_role se los salta), por eso
--     hay trigger que rechaza UPDATE, DELETE y TRUNCATE.
--   · El sujeto (child_id / user_id / unregistered_athlete_id) va SIN llave
--     foránea y con el nombre copiado: la evidencia de una firma debe
--     sobrevivir al borrado de la ficha. Las escuelas con solicitudes no se
--     pueden borrar en cascada (RESTRICT): hay que decidir antes qué se conserva.
--   · Ninguna función es ejecutable por anon ni authenticated.
--
-- No toca nada existente: ni athlete_documents, ni identity-documents, ni
-- ninguna policy o función viva. Radio sobre la operación actual: cero.
--
-- REVERSA (solo si no hay solicitudes reales; si las hay, NO se borra evidencia):
--   DROP FUNCTION de las firma_* de abajo; DROP TABLE signature_events,
--   signature_otp_challenges, signature_signers, signature_requests,
--   document_templates; DELETE FROM storage.buckets WHERE id='school-documents'
--   (con el bucket vacío).
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ─── 1. Bucket privado, con límites desde el primer día ──────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('school-documents', 'school-documents', false, 10485760, ARRAY['application/pdf', 'image/png'])
ON CONFLICT (id) DO NOTHING;

-- ─── 2. Plantillas (versiones inmutables) ────────────────────────────────────
CREATE TABLE public.document_templates (
    id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id                 uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
    doc_key                   text NOT NULL CHECK (doc_key ~ '^[a-z][a-z0-9_]{1,39}$'),
    version                   int  NOT NULL CHECK (version >= 1),
    title                     text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
    body_text                 text NOT NULL CHECK (char_length(body_text) BETWEEN 20 AND 60000),
    variables                 text[] NOT NULL DEFAULT '{}',
    statement_text            text NOT NULL CHECK (char_length(statement_text) BETWEEN 10 AND 2000),
    body_sha256               text NOT NULL CHECK (body_sha256 ~ '^[0-9a-f]{64}$'),
    statement_sha256          text NOT NULL CHECK (statement_sha256 ~ '^[0-9a-f]{64}$'),
    requires_signer           text NOT NULL CHECK (requires_signer IN ('guardian', 'athlete', 'both')),
    requires_drawn_signature  boolean NOT NULL DEFAULT true,
    requires_doc_number       boolean NOT NULL DEFAULT false,
    status                    text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_by                uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at                timestamptz NOT NULL DEFAULT now(),
    UNIQUE (school_id, doc_key, version)
);
CREATE INDEX document_templates_school_idx ON public.document_templates (school_id) WHERE status = 'active';

COMMENT ON TABLE public.document_templates IS
  'Plantillas de documentos para firmar. Cada edición es una versión NUEVA; una versión no se edita (solo se archiva).';

-- ─── 3. Solicitudes (con el documento congelado) ─────────────────────────────
CREATE TABLE public.signature_requests (
    id                        uuid PRIMARY KEY,
    school_id                 uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
    template_id               uuid NOT NULL REFERENCES public.document_templates(id) ON DELETE RESTRICT,
    template_version          int  NOT NULL,
    template_sha256           text NOT NULL,
    -- Sujeto: SIN llave foránea a propósito (la evidencia sobrevive a la ficha).
    child_id                  uuid,
    user_id                   uuid,
    unregistered_athlete_id   uuid,
    subject_name              text NOT NULL CHECK (char_length(subject_name) BETWEEN 2 AND 200),
    subject_is_minor          boolean NOT NULL,
    snapshot_path             text NOT NULL,
    snapshot_sha256           text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
    -- El texto ya armado con los datos reales: de aquí se vuelve a renderizar el PDF final.
    rendered_text             text NOT NULL CHECK (char_length(rendered_text) BETWEEN 20 AND 70000),
    status                    text NOT NULL DEFAULT 'pending'
                              CHECK (status IN ('pending', 'viewed', 'signed', 'declined', 'expired', 'cancelled')),
    expires_at                timestamptz NOT NULL,
    final_pdf_path            text,
    final_pdf_sha256          text CHECK (final_pdf_sha256 IS NULL OR final_pdf_sha256 ~ '^[0-9a-f]{64}$'),
    created_by                uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at                timestamptz NOT NULL DEFAULT now(),
    completed_at              timestamptz,
    sealed_at                 timestamptz,
    cancelled_by              uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    cancel_reason             text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
    CONSTRAINT signature_requests_subject_xor CHECK (
        ((child_id IS NOT NULL)::int + (user_id IS NOT NULL)::int + (unregistered_athlete_id IS NOT NULL)::int) = 1),
    CONSTRAINT signature_requests_sellado_solo_firmada CHECK (final_pdf_sha256 IS NULL OR status = 'signed'),
    CONSTRAINT signature_requests_sellado_completo CHECK ((final_pdf_sha256 IS NULL) = (final_pdf_path IS NULL))
);
CREATE INDEX signature_requests_school_idx ON public.signature_requests (school_id, created_at DESC);
CREATE INDEX signature_requests_vivas_idx ON public.signature_requests (school_id, expires_at)
    WHERE status IN ('pending', 'viewed');
CREATE UNIQUE INDEX signature_requests_final_sha_idx ON public.signature_requests (final_pdf_sha256)
    WHERE final_pdf_sha256 IS NOT NULL;

-- ─── 4. Firmantes (un renglón por firmante; aquí vive el token) ──────────────
CREATE TABLE public.signature_signers (
    id                        uuid PRIMARY KEY,
    request_id                uuid NOT NULL REFERENCES public.signature_requests(id) ON DELETE RESTRICT,
    school_id                 uuid NOT NULL,
    signer_role               text NOT NULL CHECK (signer_role IN ('guardian', 'athlete')),
    signer_profile_id         uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    full_name                 text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 200),
    relationship              text CHECK (relationship IS NULL OR char_length(relationship) <= 60),
    doc_type                  text CHECK (doc_type IS NULL OR char_length(doc_type) <= 10),
    doc_number_enc            text,           -- cifrado por el BFF (AES-256-GCM), base64
    doc_number_last4          text CHECK (doc_number_last4 IS NULL OR doc_number_last4 ~ '^[0-9A-Za-z]{1,4}$'),
    contact_channel           text NOT NULL CHECK (contact_channel IN ('whatsapp', 'email', 'assisted')),
    contact_email             text CHECK (contact_email IS NULL OR char_length(contact_email) <= 254),
    contact_phone             text CHECK (contact_phone IS NULL OR contact_phone ~ '^[0-9]{8,15}$'),
    assisted_by               uuid REFERENCES public.signature_signers(id) ON DELETE RESTRICT,
    token_hash                text UNIQUE CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
    token_expires_at          timestamptz,
    status                    text NOT NULL DEFAULT 'pending'
                              CHECK (status IN ('pending', 'viewed', 'verified', 'signed', 'declined', 'revoked')),
    otp_codes_exhausted       int NOT NULL DEFAULT 0,
    verified_at               timestamptz,
    verified_channel          text CHECK (verified_channel IS NULL OR verified_channel IN ('whatsapp', 'email')),
    signed_at                 timestamptz,
    declined_at               timestamptz,
    decline_reason            text CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 500),
    accepted_statement_sha256 text,
    signature_image_path      text,
    signature_image_sha256    text,
    evidence                  jsonb,
    copy_token_hash           text UNIQUE CHECK (copy_token_hash IS NULL OR copy_token_hash ~ '^[0-9a-f]{64}$'),
    copy_expires_at           timestamptz,
    created_at                timestamptz NOT NULL DEFAULT now(),
    UNIQUE (request_id, signer_role),
    CONSTRAINT signature_signers_acudiente_con_parentesco CHECK (signer_role <> 'guardian' OR relationship IS NOT NULL),
    CONSTRAINT signature_signers_asistido_es_deportista CHECK (
        (contact_channel = 'assisted') = (assisted_by IS NOT NULL)
        AND (assisted_by IS NULL OR signer_role = 'athlete')),
    CONSTRAINT signature_signers_contacto_del_canal CHECK (
        (contact_channel <> 'email'    OR contact_email IS NOT NULL) AND
        (contact_channel <> 'whatsapp' OR contact_phone IS NOT NULL)),
    CONSTRAINT signature_signers_asistido_sin_token CHECK (contact_channel <> 'assisted' OR token_hash IS NULL)
);
CREATE INDEX signature_signers_request_idx ON public.signature_signers (request_id);

-- ─── 5. Códigos de un solo uso ───────────────────────────────────────────────
CREATE TABLE public.signature_otp_challenges (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    signer_id    uuid NOT NULL REFERENCES public.signature_signers(id) ON DELETE CASCADE,
    channel      text NOT NULL CHECK (channel IN ('email', 'whatsapp')),
    code_hash    text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
    expires_at   timestamptz NOT NULL,
    attempts     int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    consumed_at  timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    ip           inet
);
CREATE INDEX signature_otp_challenges_signer_idx ON public.signature_otp_challenges (signer_id, created_at DESC);

-- ─── 6. Eventos: append-only y encadenados por hash ──────────────────────────
CREATE TABLE public.signature_events (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id   uuid NOT NULL,          -- sin FK: la evidencia no depende de nada
    school_id    uuid NOT NULL,
    signer_id    uuid,
    seq          int  NOT NULL,          -- orden dentro de la solicitud; lo pone el trigger
    event        text NOT NULL CHECK (event IN ('created', 'sent', 'resent', 'opened', 'otp_sent', 'otp_ok', 'otp_fail',
                     'signed', 'declined', 'expired', 'cancelled', 'link_revoked', 'sealed', 'copy_sent')),
    at           timestamptz NOT NULL DEFAULT now(),
    ip           inet,
    user_agent   text,
    detail       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
    prev_hash    text,
    event_hash   text NOT NULL,
    UNIQUE (request_id, seq)
);

-- Hash canónico de un evento. Usa sha256() nativa (pg_catalog): no depende de pgcrypto.
CREATE FUNCTION public.firma_hash_evento(
    p_prev text, p_request uuid, p_signer uuid, p_seq int, p_event text,
    p_at timestamptz, p_ip inet, p_ua text, p_detail jsonb
) RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT encode(sha256(convert_to(
        coalesce(p_prev, '') || '|' || p_request::text || '|' || coalesce(p_signer::text, '') || '|' || p_seq::text
        || '|' || p_event || '|' || to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        || '|' || coalesce(host(p_ip), '') || '|' || coalesce(p_ua, '') || '|' || p_detail::text,
        'UTF8')), 'hex');
$$;

CREATE FUNCTION public.firma_eventos_encadenar() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_prev text;
    v_seq  int;
BEGIN
    -- Serializa los eventos de UNA solicitud: la cadena no se bifurca.
    PERFORM pg_advisory_xact_lock(hashtextextended('firma:' || NEW.request_id::text, 0));
    SELECT e.event_hash, e.seq INTO v_prev, v_seq
      FROM public.signature_events e
     WHERE e.request_id = NEW.request_id
     ORDER BY e.seq DESC
     LIMIT 1;
    NEW.seq        := coalesce(v_seq, 0) + 1;
    NEW.at         := clock_timestamp();      -- hora del servidor; el cliente no la elige
    NEW.user_agent := left(NEW.user_agent, 400);
    NEW.prev_hash  := v_prev;
    NEW.event_hash := public.firma_hash_evento(v_prev, NEW.request_id, NEW.signer_id, NEW.seq, NEW.event,
                                               NEW.at, NEW.ip, NEW.user_agent, NEW.detail);
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.firma_eventos_inmutable() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'signature_events es de solo inserción (%).', TG_OP USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER signature_events_encadenar BEFORE INSERT ON public.signature_events
    FOR EACH ROW EXECUTE FUNCTION public.firma_eventos_encadenar();
CREATE TRIGGER signature_events_inmutable BEFORE UPDATE OR DELETE ON public.signature_events
    FOR EACH ROW EXECUTE FUNCTION public.firma_eventos_inmutable();
CREATE TRIGGER signature_events_sin_truncate BEFORE TRUNCATE ON public.signature_events
    FOR EACH STATEMENT EXECUTE FUNCTION public.firma_eventos_inmutable();

-- Una versión de plantilla no se edita: solo se archiva o se reactiva.
CREATE FUNCTION public.firma_plantilla_inmutable() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    -- created_by queda fuera: se pone en NULL cuando se borra ese perfil (ON DELETE SET NULL).
    IF (to_jsonb(NEW) - 'status' - 'created_by') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'created_by') THEN
        RAISE EXCEPTION 'Una versión de plantilla no se edita: crea una versión nueva.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER document_templates_inmutable BEFORE UPDATE ON public.document_templates
    FOR EACH ROW EXECUTE FUNCTION public.firma_plantilla_inmutable();

-- El documento congelado y el sellado no se reescriben.
CREATE FUNCTION public.firma_solicitud_congelada() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF NEW.snapshot_path IS DISTINCT FROM OLD.snapshot_path
       OR NEW.snapshot_sha256 IS DISTINCT FROM OLD.snapshot_sha256
       OR NEW.rendered_text IS DISTINCT FROM OLD.rendered_text
       OR NEW.template_id IS DISTINCT FROM OLD.template_id
       OR NEW.template_sha256 IS DISTINCT FROM OLD.template_sha256
       OR NEW.school_id IS DISTINCT FROM OLD.school_id
       OR NEW.subject_is_minor IS DISTINCT FROM OLD.subject_is_minor THEN
        RAISE EXCEPTION 'El documento congelado de una solicitud no se cambia.' USING ERRCODE = '42501';
    END IF;
    IF OLD.final_pdf_sha256 IS NOT NULL AND (NEW.final_pdf_sha256 IS DISTINCT FROM OLD.final_pdf_sha256
       OR NEW.final_pdf_path IS DISTINCT FROM OLD.final_pdf_path OR NEW.status IS DISTINCT FROM OLD.status) THEN
        RAISE EXCEPTION 'Una solicitud sellada no se cambia.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER signature_requests_congelada BEFORE UPDATE ON public.signature_requests
    FOR EACH ROW EXECUTE FUNCTION public.firma_solicitud_congelada();

-- ─── 7. RLS: activa, sin policies; nadie desde el navegador ──────────────────
ALTER TABLE public.document_templates       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signature_requests       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signature_signers        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signature_otp_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signature_events         ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.document_templates, public.signature_requests, public.signature_signers,
              public.signature_otp_challenges, public.signature_events FROM PUBLIC, anon, authenticated;

-- ─── 8. Funciones internas (solo service_role) ───────────────────────────────

-- ¿La cadena de eventos de la solicitud está íntegra?
CREATE FUNCTION public.firma_cadena_ok__interno(p_request uuid) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    r       record;
    v_prev  text := NULL;
    v_seq   int  := 0;
BEGIN
    FOR r IN SELECT * FROM public.signature_events e WHERE e.request_id = p_request ORDER BY e.seq LOOP
        v_seq := v_seq + 1;
        IF r.seq <> v_seq OR r.prev_hash IS DISTINCT FROM v_prev
           OR r.event_hash <> public.firma_hash_evento(v_prev, r.request_id, r.signer_id, r.seq, r.event,
                                                       r.at, r.ip, r.user_agent, r.detail) THEN
            RETURN false;
        END IF;
        v_prev := r.event_hash;
    END LOOP;
    RETURN v_seq > 0;
END;
$$;

-- Crea la solicitud y sus firmantes en una sola transacción.
-- p: { id, school_id, template_id, subject_kind ('child'|'profile'|'unregistered'), subject_id, subject_name,
--      subject_is_minor, snapshot_path, snapshot_sha256, rendered_text, expires_at, created_by,
--      signers: [{ id, role, full_name, relationship, profile_id, contact_channel, contact_email,
--                  contact_phone, token_hash, assisted_by }] }
CREATE FUNCTION public.firma_crear_solicitud__interno(p jsonb) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_school    uuid := (p->>'school_id')::uuid;
    v_id        uuid := (p->>'id')::uuid;
    v_minor     boolean := (p->>'subject_is_minor')::boolean;
    v_kind      text := p->>'subject_kind';
    v_subject   uuid := (p->>'subject_id')::uuid;
    v_expires   timestamptz := coalesce((p->>'expires_at')::timestamptz, now() + interval '7 days');
    t           public.document_templates%ROWTYPE;
    s           jsonb;
    v_roles     text[];
    v_esperados text[];
BEGIN
    IF v_school IS NULL OR v_id IS NULL OR v_subject IS NULL OR v_minor IS NULL
       OR v_kind NOT IN ('child', 'profile', 'unregistered') THEN
        RAISE EXCEPTION 'Solicitud incompleta.' USING ERRCODE = '22023';
    END IF;
    IF v_expires <= now() OR v_expires > now() + interval '30 days' THEN
        RAISE EXCEPTION 'Vencimiento fuera de rango.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO t FROM public.document_templates
     WHERE id = (p->>'template_id')::uuid AND school_id = v_school AND status = 'active';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'La plantilla no existe, no es de esta escuela o está archivada.' USING ERRCODE = '22023';
    END IF;

    -- Quién debe firmar. Un menor NUNCA firma solo: siempre su acudiente; si la
    -- plantilla pide a ambos, el menor firma asistido en la sesión del acudiente.
    IF v_minor THEN
        v_esperados := CASE WHEN t.requires_signer = 'both' THEN ARRAY['athlete', 'guardian'] ELSE ARRAY['guardian'] END;
    ELSE
        v_esperados := ARRAY['athlete'];
    END IF;
    SELECT array_agg(x->>'role' ORDER BY x->>'role') INTO v_roles FROM jsonb_array_elements(p->'signers') x;
    IF v_roles IS DISTINCT FROM v_esperados THEN
        RAISE EXCEPTION 'Los firmantes no corresponden: se esperaba % y llegó %.', v_esperados, v_roles USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.signature_requests (id, school_id, template_id, template_version, template_sha256,
        child_id, user_id, unregistered_athlete_id, subject_name, subject_is_minor,
        snapshot_path, snapshot_sha256, rendered_text, expires_at, created_by)
    VALUES (v_id, v_school, t.id, t.version, t.body_sha256,
        CASE WHEN v_kind = 'child' THEN v_subject END,
        CASE WHEN v_kind = 'profile' THEN v_subject END,
        CASE WHEN v_kind = 'unregistered' THEN v_subject END,
        p->>'subject_name', v_minor, p->>'snapshot_path', p->>'snapshot_sha256', p->>'rendered_text', v_expires,
        nullif(p->>'created_by', '')::uuid);

    -- Primero quien firma por enlace; después el asistido (lo referencia).
    FOR s IN SELECT x FROM jsonb_array_elements(p->'signers') x ORDER BY (x->>'assisted_by') IS NOT NULL LOOP
        IF (s->>'assisted_by') IS NOT NULL AND NOT (v_minor AND s->>'role' = 'athlete') THEN
            RAISE EXCEPTION 'Solo el deportista menor firma asistido.' USING ERRCODE = '22023';
        END IF;
        IF (s->>'assisted_by') IS NULL AND (s->>'token_hash') IS NULL THEN
            RAISE EXCEPTION 'Firmante sin enlace.' USING ERRCODE = '22023';
        END IF;
        INSERT INTO public.signature_signers (id, request_id, school_id, signer_role, signer_profile_id, full_name,
            relationship, contact_channel, contact_email, contact_phone, assisted_by, token_hash, token_expires_at)
        VALUES ((s->>'id')::uuid, v_id, v_school, s->>'role', nullif(s->>'profile_id', '')::uuid, s->>'full_name',
            nullif(s->>'relationship', ''),
            CASE WHEN (s->>'assisted_by') IS NOT NULL THEN 'assisted' ELSE s->>'contact_channel' END,
            nullif(lower(s->>'contact_email'), ''), nullif(s->>'contact_phone', ''),
            nullif(s->>'assisted_by', '')::uuid, s->>'token_hash',
            CASE WHEN (s->>'assisted_by') IS NULL THEN v_expires END);
    END LOOP;

    INSERT INTO public.signature_events (request_id, school_id, event, detail)
    VALUES (v_id, v_school, 'created', jsonb_build_object(
        'template_id', t.id, 'template_version', t.version, 'snapshot_sha256', p->>'snapshot_sha256',
        'firmantes', v_esperados, 'creada_por', p->>'created_by'));

    RETURN jsonb_build_object('id', v_id, 'expires_at', v_expires);
END;
$$;

-- Renglón del firmante dueño de un token, solo si el enlace y la solicitud siguen vivos.
CREATE FUNCTION public.firma_firmante_vivo__interno(p_token_hash text) RETURNS public.signature_signers
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT s.*
      FROM public.signature_signers s
      JOIN public.signature_requests r ON r.id = s.request_id
     WHERE s.token_hash = p_token_hash
       AND s.status IN ('pending', 'viewed', 'verified')
       AND s.token_expires_at > now()
       AND r.status IN ('pending', 'viewed')
       AND r.expires_at > now();
$$;

-- Abre el enlace: devuelve lo que la página necesita. Contactos completos solo
-- para el BFF, que los enmascara antes de responder.
CREATE FUNCTION public.firma_abrir__interno(p_token_hash text, p_ip inet, p_ua text) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    s  public.signature_signers%ROWTYPE;
    r  public.signature_requests%ROWTYPE;
    t  public.document_templates%ROWTYPE;
    v_asistido text;
BEGIN
    s := public.firma_firmante_vivo__interno(p_token_hash);
    IF s.id IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO r FROM public.signature_requests WHERE id = s.request_id;
    SELECT * INTO t FROM public.document_templates WHERE id = r.template_id;
    SELECT a.full_name INTO v_asistido FROM public.signature_signers a WHERE a.assisted_by = s.id;

    IF s.status = 'pending' THEN
        UPDATE public.signature_signers SET status = 'viewed' WHERE id = s.id AND status = 'pending';
        UPDATE public.signature_requests SET status = 'viewed' WHERE id = r.id AND status = 'pending';
        INSERT INTO public.signature_events (request_id, school_id, signer_id, event, ip, user_agent)
        VALUES (r.id, r.school_id, s.id, 'opened', p_ip, p_ua);
    END IF;

    RETURN jsonb_build_object(
        'request_id', r.id, 'signer_id', s.id, 'school_id', r.school_id,
        'school_name', (SELECT sc.name FROM public.schools sc WHERE sc.id = r.school_id),
        'title', t.title, 'statement_text', t.statement_text, 'statement_sha256', t.statement_sha256,
        'requires_drawn_signature', t.requires_drawn_signature, 'requires_doc_number', t.requires_doc_number,
        'snapshot_path', r.snapshot_path, 'snapshot_sha256', r.snapshot_sha256,
        'rendered_text', r.rendered_text,
        'subject_name', r.subject_name, 'subject_is_minor', r.subject_is_minor,
        'signer_name', s.full_name, 'signer_role', s.signer_role,
        'contact_channel', s.contact_channel, 'contact_email', s.contact_email, 'contact_phone', s.contact_phone,
        'verified', (s.status = 'verified' AND s.verified_at > now() - interval '15 minutes'),
        'assisted_name', v_asistido, 'expires_at', r.expires_at);
END;
$$;

-- Emite un código. Máximo 3 por hora por firmante; el anterior queda consumido.
CREATE FUNCTION public.firma_otp_emitir__interno(p_token_hash text, p_channel text, p_code_hash text, p_ip inet)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    s public.signature_signers%ROWTYPE;
    v_destino text;
    v_n int;
BEGIN
    SELECT x.* INTO s FROM public.signature_signers x
     WHERE x.id = (public.firma_firmante_vivo__interno(p_token_hash)).id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'enlace'); END IF;

    v_destino := CASE p_channel WHEN 'email' THEN s.contact_email WHEN 'whatsapp' THEN s.contact_phone END;
    IF v_destino IS NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', 'canal'); END IF;

    SELECT count(*) INTO v_n FROM public.signature_otp_challenges c
     WHERE c.signer_id = s.id AND c.created_at > now() - interval '1 hour';
    IF v_n >= 3 THEN RETURN jsonb_build_object('ok', false, 'motivo', 'limite'); END IF;

    UPDATE public.signature_otp_challenges SET consumed_at = now()
     WHERE signer_id = s.id AND consumed_at IS NULL;
    INSERT INTO public.signature_otp_challenges (signer_id, channel, code_hash, expires_at, ip)
    VALUES (s.id, p_channel, p_code_hash, now() + interval '10 minutes', p_ip);
    INSERT INTO public.signature_events (request_id, school_id, signer_id, event, ip, detail)
    VALUES (s.request_id, s.school_id, s.id, 'otp_sent', p_ip, jsonb_build_object('canal', p_channel));

    RETURN jsonb_build_object('ok', true, 'destino', v_destino, 'signer_id', s.id, 'nombre', s.full_name);
END;
$$;

-- Verifica un código. 5 intentos por código; al tercer código agotado se revoca
-- el enlace de ESE firmante (no la solicitud). Nunca dice por qué falló.
CREATE FUNCTION public.firma_otp_verificar__interno(p_token_hash text, p_code_hash text, p_ip inet, p_ua text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    s public.signature_signers%ROWTYPE;
    c public.signature_otp_challenges%ROWTYPE;
    v_agotados int;
BEGIN
    SELECT x.* INTO s FROM public.signature_signers x
     WHERE x.id = (public.firma_firmante_vivo__interno(p_token_hash)).id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;

    -- Un solo UPDATE cuenta el intento: peticiones en paralelo no pasan de 5.
    UPDATE public.signature_otp_challenges ch SET attempts = ch.attempts + 1
     WHERE ch.id = (SELECT c2.id FROM public.signature_otp_challenges c2
                     WHERE c2.signer_id = s.id AND c2.consumed_at IS NULL
                     ORDER BY c2.created_at DESC LIMIT 1)
       AND ch.consumed_at IS NULL AND ch.expires_at > now() AND ch.attempts < 5
    RETURNING ch.* INTO c;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;

    IF c.code_hash = p_code_hash THEN
        UPDATE public.signature_otp_challenges SET consumed_at = now() WHERE id = c.id;
        UPDATE public.signature_signers
           SET status = 'verified', verified_at = now(), verified_channel = c.channel WHERE id = s.id;
        INSERT INTO public.signature_events (request_id, school_id, signer_id, event, ip, user_agent, detail)
        VALUES (s.request_id, s.school_id, s.id, 'otp_ok', p_ip, p_ua, jsonb_build_object('canal', c.channel));
        RETURN jsonb_build_object('ok', true, 'signer_id', s.id);
    END IF;

    INSERT INTO public.signature_events (request_id, school_id, signer_id, event, ip, user_agent, detail)
    VALUES (s.request_id, s.school_id, s.id, 'otp_fail', p_ip, p_ua, jsonb_build_object('intento', c.attempts));

    IF c.attempts >= 5 THEN
        UPDATE public.signature_otp_challenges SET consumed_at = now() WHERE id = c.id;
        UPDATE public.signature_signers SET otp_codes_exhausted = otp_codes_exhausted + 1
         WHERE id = s.id RETURNING otp_codes_exhausted INTO v_agotados;
        IF v_agotados >= 3 THEN
            UPDATE public.signature_signers SET status = 'revoked', token_hash = NULL WHERE id = s.id;
            INSERT INTO public.signature_events (request_id, school_id, signer_id, event, ip, detail)
            VALUES (s.request_id, s.school_id, s.id, 'link_revoked', p_ip, jsonb_build_object('motivo', 'codigos_agotados'));
        END IF;
    END IF;
    RETURN jsonb_build_object('ok', false);
END;
$$;

-- Firma. Exige código verificado hace menos de 15 minutos, comprobado en el
-- mismo UPDATE que firma. p: { statement_sha256, signature_image_path,
-- signature_image_sha256, assisted_image_path, assisted_image_sha256, doc_type,
-- doc_number_enc, doc_number_last4, ip, user_agent }
CREATE FUNCTION public.firma_completar__interno(p_token_hash text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    s   public.signature_signers%ROWTYPE;
    r   public.signature_requests%ROWTYPE;
    t   public.document_templates%ROWTYPE;
    a   public.signature_signers%ROWTYPE;
    v_ip inet := nullif(p->>'ip', '')::inet;
    v_ua text := p->>'user_agent';
    v_faltan int;
BEGIN
    s := public.firma_firmante_vivo__interno(p_token_hash);
    IF s.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', 'enlace'); END IF;

    -- Candado de la solicitud ANTES de tocar al firmante: todos (firmar, rechazar,
    -- cancelar, otro firmante) pasan por aquí en el mismo orden.
    SELECT * INTO r FROM public.signature_requests WHERE id = s.request_id FOR UPDATE;
    IF r.status NOT IN ('pending', 'viewed') OR r.expires_at <= now() THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'enlace');
    END IF;
    SELECT * INTO t FROM public.document_templates WHERE id = r.template_id;

    IF (p->>'statement_sha256') IS DISTINCT FROM t.statement_sha256 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'declaracion');
    END IF;
    IF t.requires_drawn_signature AND (p->>'signature_image_path') IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'falta_firma');
    END IF;
    IF t.requires_doc_number AND ((p->>'doc_number_enc') IS NULL OR (p->>'doc_number_last4') IS NULL) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'falta_documento');
    END IF;
    SELECT * INTO a FROM public.signature_signers WHERE assisted_by = s.id AND status <> 'signed';
    IF a.id IS NOT NULL AND t.requires_drawn_signature AND (p->>'assisted_image_path') IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'falta_firma_menor');
    END IF;

    UPDATE public.signature_signers x
       SET status = 'signed', signed_at = now(), token_hash = NULL,
           accepted_statement_sha256 = t.statement_sha256,
           signature_image_path = p->>'signature_image_path', signature_image_sha256 = p->>'signature_image_sha256',
           doc_type = nullif(p->>'doc_type', ''), doc_number_enc = p->>'doc_number_enc',
           doc_number_last4 = p->>'doc_number_last4',
           evidence = jsonb_build_object('method', 'link_otp', 'otp_channel', x.verified_channel,
               'verified_at', x.verified_at, 'snapshot_sha256', r.snapshot_sha256,
               'template_sha256', r.template_sha256, 'template_version', r.template_version,
               'accepted_statement_sha256', t.statement_sha256,
               'signature_image_sha256', p->>'signature_image_sha256', 'ip', host(v_ip), 'user_agent', left(v_ua, 400))
     WHERE x.id = s.id AND x.status = 'verified'
       AND x.verified_at > now() - interval '15 minutes' AND x.token_expires_at > now()
    RETURNING x.* INTO s;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'verificacion'); END IF;

    INSERT INTO public.signature_events (request_id, school_id, signer_id, event, ip, user_agent, detail)
    VALUES (r.id, r.school_id, s.id, 'signed', v_ip, v_ua, jsonb_build_object(
        'metodo', 'link_otp', 'canal', s.verified_channel, 'declaracion_sha256', t.statement_sha256,
        'firma_sha256', p->>'signature_image_sha256'));

    IF a.id IS NOT NULL THEN
        UPDATE public.signature_signers
           SET status = 'signed', signed_at = now(), accepted_statement_sha256 = t.statement_sha256,
               signature_image_path = p->>'assisted_image_path', signature_image_sha256 = p->>'assisted_image_sha256',
               evidence = jsonb_build_object('method', 'assisted', 'assisted_by', s.id,
                   'snapshot_sha256', r.snapshot_sha256, 'signature_image_sha256', p->>'assisted_image_sha256',
                   'ip', host(v_ip), 'user_agent', left(v_ua, 400))
         WHERE id = a.id;
        INSERT INTO public.signature_events (request_id, school_id, signer_id, event, ip, user_agent, detail)
        VALUES (r.id, r.school_id, a.id, 'signed', v_ip, v_ua, jsonb_build_object(
            'metodo', 'assisted', 'asistido_por', s.id, 'firma_sha256', p->>'assisted_image_sha256'));
    END IF;

    SELECT count(*) INTO v_faltan FROM public.signature_signers WHERE request_id = r.id AND status <> 'signed';
    IF v_faltan = 0 THEN
        UPDATE public.signature_requests SET status = 'signed', completed_at = now() WHERE id = r.id;
    END IF;
    RETURN jsonb_build_object('ok', true, 'request_id', r.id, 'signer_id', s.id, 'sellar', v_faltan = 0);
END;
$$;

-- Rechaza. También exige código verificado: un enlace reenviado no tumba la solicitud.
CREATE FUNCTION public.firma_rechazar__interno(p_token_hash text, p_reason text, p_ip inet, p_ua text) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    s public.signature_signers%ROWTYPE;
    r public.signature_requests%ROWTYPE;
BEGIN
    s := public.firma_firmante_vivo__interno(p_token_hash);
    IF s.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
    SELECT * INTO r FROM public.signature_requests WHERE id = s.request_id FOR UPDATE;
    IF r.status NOT IN ('pending', 'viewed') THEN RETURN jsonb_build_object('ok', false); END IF;

    UPDATE public.signature_signers
       SET status = 'declined', declined_at = now(), decline_reason = left(nullif(btrim(p_reason), ''), 500), token_hash = NULL
     WHERE id = s.id AND status = 'verified' AND verified_at > now() - interval '15 minutes';
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;

    UPDATE public.signature_signers SET token_hash = NULL WHERE request_id = r.id AND token_hash IS NOT NULL;
    UPDATE public.signature_requests SET status = 'declined', completed_at = now() WHERE id = r.id;
    INSERT INTO public.signature_events (request_id, school_id, signer_id, event, ip, user_agent, detail)
    VALUES (r.id, r.school_id, s.id, 'declined', p_ip, p_ua, jsonb_build_object('con_motivo', nullif(btrim(p_reason), '') IS NOT NULL));
    RETURN jsonb_build_object('ok', true, 'request_id', r.id);
END;
$$;

-- La escuela cancela una solicitud pendiente. El BFF ya validó que p_actor administra p_school.
CREATE FUNCTION public.firma_cancelar__interno(p_request uuid, p_school uuid, p_actor uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    r public.signature_requests%ROWTYPE;
BEGIN
    SELECT * INTO r FROM public.signature_requests WHERE id = p_request AND school_id = p_school FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'no_existe'); END IF;
    IF r.status NOT IN ('pending', 'viewed') THEN RETURN jsonb_build_object('ok', false, 'motivo', 'estado'); END IF;
    UPDATE public.signature_signers SET token_hash = NULL WHERE request_id = r.id AND token_hash IS NOT NULL;
    UPDATE public.signature_requests
       SET status = 'cancelled', completed_at = now(), cancelled_by = p_actor, cancel_reason = left(nullif(btrim(p_reason), ''), 500)
     WHERE id = r.id;
    INSERT INTO public.signature_events (request_id, school_id, event, detail)
    VALUES (r.id, r.school_id, 'cancelled', jsonb_build_object('por', p_actor));
    RETURN jsonb_build_object('ok', true);
END;
$$;

-- Reenvía el enlace de un firmante: token nuevo, el anterior deja de existir.
CREATE FUNCTION public.firma_reenviar__interno(p_signer uuid, p_school uuid, p_token_hash text, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    s public.signature_signers%ROWTYPE;
    r public.signature_requests%ROWTYPE;
BEGIN
    SELECT x.* INTO s FROM public.signature_signers x WHERE x.id = p_signer AND x.school_id = p_school;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'no_existe'); END IF;
    SELECT * INTO r FROM public.signature_requests WHERE id = s.request_id FOR UPDATE;
    IF r.status NOT IN ('pending', 'viewed') OR r.expires_at <= now() THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'estado');
    END IF;
    UPDATE public.signature_signers
       SET token_hash = p_token_hash, token_expires_at = r.expires_at, otp_codes_exhausted = 0, verified_at = NULL,
           status = CASE WHEN status IN ('revoked', 'verified') THEN 'viewed' ELSE status END
     WHERE id = s.id AND contact_channel <> 'assisted' AND status IN ('pending', 'viewed', 'verified', 'revoked');
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'estado'); END IF;
    UPDATE public.signature_otp_challenges SET consumed_at = now() WHERE signer_id = s.id AND consumed_at IS NULL;
    INSERT INTO public.signature_events (request_id, school_id, signer_id, event, detail)
    VALUES (r.id, r.school_id, s.id, 'resent', jsonb_build_object('por', p_actor));
    RETURN jsonb_build_object('ok', true, 'request_id', r.id, 'expires_at', r.expires_at);
END;
$$;

-- Sella: guarda ruta y hash del PDF final. Idempotente. No sella con la cadena rota.
CREATE FUNCTION public.firma_sellar__interno(p_request uuid, p_final_path text, p_final_sha256 text) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    r public.signature_requests%ROWTYPE;
BEGIN
    SELECT * INTO r FROM public.signature_requests WHERE id = p_request FOR UPDATE;
    IF NOT FOUND OR r.status <> 'signed' THEN RETURN jsonb_build_object('ok', false, 'motivo', 'estado'); END IF;
    IF r.final_pdf_sha256 IS NOT NULL THEN
        RETURN jsonb_build_object('ok', true, 'ya_sellada', true, 'final_pdf_sha256', r.final_pdf_sha256);
    END IF;
    IF EXISTS (SELECT 1 FROM public.signature_signers WHERE request_id = r.id AND status <> 'signed') THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'faltan_firmas');
    END IF;
    IF NOT public.firma_cadena_ok__interno(r.id) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'cadena_rota');
    END IF;
    UPDATE public.signature_requests
       SET final_pdf_path = p_final_path, final_pdf_sha256 = p_final_sha256, sealed_at = now() WHERE id = r.id;
    INSERT INTO public.signature_events (request_id, school_id, event, detail)
    VALUES (r.id, r.school_id, 'sealed', jsonb_build_object('final_pdf_sha256', p_final_sha256, 'snapshot_sha256', r.snapshot_sha256));
    RETURN jsonb_build_object('ok', true, 'ya_sellada', false, 'final_pdf_sha256', p_final_sha256);
END;
$$;

-- Verificación pública: solo dice si un hash coincide con un PDF sellado y cuándo.
CREATE FUNCTION public.firma_verificar_hash__interno(p_sha256 text) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT coalesce(
        (SELECT jsonb_build_object('coincide', true, 'sellado_en', r.sealed_at)
           FROM public.signature_requests r WHERE r.final_pdf_sha256 = lower(p_sha256)),
        jsonb_build_object('coincide', false));
$$;

-- Marca como vencidas las solicitudes pendientes de una escuela (un UPDATE por lote).
CREATE FUNCTION public.firma_vencer__interno(p_school uuid) RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_n int := 0;
    r record;
BEGIN
    FOR r IN UPDATE public.signature_requests SET status = 'expired', completed_at = now()
              WHERE school_id = p_school AND status IN ('pending', 'viewed') AND expires_at <= now()
              RETURNING id, school_id LOOP
        UPDATE public.signature_signers SET token_hash = NULL WHERE request_id = r.id AND token_hash IS NOT NULL;
        INSERT INTO public.signature_events (request_id, school_id, event) VALUES (r.id, r.school_id, 'expired');
        v_n := v_n + 1;
    END LOOP;
    RETURN v_n;
END;
$$;

-- ─── 9. Permisos de las funciones: nadie salvo service_role ──────────────────
REVOKE ALL ON FUNCTION public.firma_hash_evento(text, uuid, uuid, int, text, timestamptz, inet, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_eventos_encadenar() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_eventos_inmutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_plantilla_inmutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_solicitud_congelada() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_cadena_ok__interno(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_crear_solicitud__interno(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_firmante_vivo__interno(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_abrir__interno(text, inet, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_otp_emitir__interno(text, text, text, inet) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_otp_verificar__interno(text, text, inet, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_completar__interno(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_rechazar__interno(text, text, inet, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_cancelar__interno(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_reenviar__interno(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_sellar__interno(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_verificar_hash__interno(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.firma_vencer__interno(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.firma_cadena_ok__interno(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_crear_solicitud__interno(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_abrir__interno(text, inet, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_otp_emitir__interno(text, text, text, inet) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_otp_verificar__interno(text, text, inet, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_completar__interno(text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_rechazar__interno(text, text, inet, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_cancelar__interno(uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_reenviar__interno(uuid, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_sellar__interno(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_verificar_hash__interno(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.firma_vencer__interno(uuid) TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.document_templates, public.signature_requests, public.signature_signers TO service_role;
GRANT SELECT, INSERT ON public.signature_events TO service_role;
GRANT SELECT ON public.signature_otp_challenges TO service_role;

COMMIT;
