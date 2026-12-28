-- =============================================================================
-- 20261218110210_legal_acceptances.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-18   Versión anterior: 20261217154354
-- Objetivo: tarea 0.2 del plan V2 (docs/specs/legal-acceptances-plan.md). Evidencia
--   auditable de aceptación de Términos y Política: quién, qué documento, qué
--   versión, cuándo, por qué canal, desde qué IP. Hoy las casillas de registro solo
--   validan en pantalla y no guardan nada.
--
--   Escribe SOLO el BFF (service_role) vía POST /api/legal/acceptances.
--   Cada usuario lee SOLO las suyas. Append-only: la evidencia no se edita.
--
--   Sin RPC a propósito: cada función nueva engorda el catálogo (lo que más quema
--   Disk IO). La única función es la del trigger, que nadie llama por RPC.
--
--   Cambio frente al SQL del plan §4: el trigger append-only deja pasar UN caso, el
--   que hace el propio FK `school_id ... ON DELETE SET NULL` al borrar una escuela
--   (school_id de no nulo a nulo, todo lo demás idéntico). Sin esa excepción,
--   borrar una escuela con aceptaciones fallaría con 42501.
-- =============================================================================
-- Recordatorios (CLAUDE.md):
--   · Inmutable: una vez commiteada no se edita ni se borra. Un fix va en una
--     migración NUEVA con timestamp posterior.
--   · Toda CREATE FUNCTION lleva SET search_path = pg_catalog, public, pg_temp.
--   · Las funciones nuevas nacen SIN EXECUTE (salvo dueño y service_role).
--   · Estados/enums en tablas nuevas: text + CHECK, no CREATE TYPE.
--   · Policies de RLS: auth.uid() ENVUELTO en (SELECT ...); nunca SELECT sobre la
--     misma tabla en el USING; sin FOR ALL sin WITH CHECK.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.legal_acceptances (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  document    text        NOT NULL,
  version     text        NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  channel     text        NOT NULL,
  ip          inet,
  user_agent  text,
  school_id   uuid        REFERENCES public.schools(id) ON DELETE SET NULL,
  as_guardian boolean     NOT NULL DEFAULT false,
  meta        jsonb       NOT NULL DEFAULT '{}'::jsonb,

  CONSTRAINT legal_acceptances_document_chk
    CHECK (document IN ('terms', 'privacy')),
  CONSTRAINT legal_acceptances_version_chk
    CHECK (version ~ '^[0-9]+\.[0-9]+$'),
  CONSTRAINT legal_acceptances_channel_chk
    CHECK (channel IN ('signup', 'signup_google', 'reaccept_login', 'invitation', 'support')),
  CONSTRAINT legal_acceptances_user_agent_len_chk
    CHECK (user_agent IS NULL OR char_length(user_agent) <= 400),
  CONSTRAINT legal_acceptances_meta_chk
    CHECK (jsonb_typeof(meta) = 'object' AND pg_column_size(meta) <= 2048),
  CONSTRAINT legal_acceptances_user_doc_version_uq
    UNIQUE (user_id, document, version)
);

COMMENT ON TABLE public.legal_acceptances IS
  'Evidencia de aceptación de Términos/Política por versión. Append-only. Escribe solo service_role (BFF).';

CREATE INDEX IF NOT EXISTS legal_acceptances_user_doc_idx
  ON public.legal_acceptances (user_id, document, accepted_at DESC);

-- Append-only: la evidencia no se edita. Única excepción: el SET NULL del FK de school_id.
CREATE OR REPLACE FUNCTION public.legal_acceptances_no_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.school_id IS NOT NULL
     AND NEW.school_id IS NULL
     AND (to_jsonb(NEW) - 'school_id') = (to_jsonb(OLD) - 'school_id') THEN
    RETURN NEW;  -- ON DELETE SET NULL al borrar la escuela
  END IF;
  RAISE EXCEPTION 'legal_acceptances es append-only (no se permite UPDATE)'
    USING ERRCODE = '42501';
END;
$$;

-- Función de trigger: nadie la llama por RPC. Revocar explícitamente de authenticated y anon
-- (los default privileges del esquema le dan EXECUTE a authenticated).
REVOKE ALL ON FUNCTION public.legal_acceptances_no_update() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER legal_acceptances_no_update_trg
  BEFORE UPDATE ON public.legal_acceptances
  FOR EACH ROW EXECUTE FUNCTION public.legal_acceptances_no_update();

-- RLS
ALTER TABLE public.legal_acceptances ENABLE ROW LEVEL SECURITY;

-- Única policy: el usuario lee SOLO las suyas. Sin INSERT/UPDATE/DELETE para clientes.
CREATE POLICY legal_acceptances_select_own
  ON public.legal_acceptances
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- GRANTs a nivel de tabla: lo mínimo.
REVOKE ALL ON public.legal_acceptances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.legal_acceptances TO authenticated;
GRANT ALL    ON public.legal_acceptances TO service_role;

COMMIT;
