-- 20261217100937_mcp_conector.sql
--
-- MCP de SportMaps (docs/specs/mcp-sportmaps.md §3.5): servidor OAuth 2.1 propio + consentimiento
-- POR ESCUELA. Tres tablas y un interruptor por escuela.
--
-- Diseño:
--   * Solo `service_role` (el BFF) toca estas tablas. RLS activa SIN policies y sin GRANT a
--     anon/authenticated: el frontend las lee a través del BFF, que valida el alcance en código.
--   * Los tokens se guardan SOLO como hash SHA-256 (nunca el valor).
--   * La escuela queda fijada en el grant (school_id); el cliente de IA nunca la elige.
--   * Revocar = poner revoked_at en el grant; el BFF lo mira en CADA llamada (corte inmediato).
--   * Estados con text + CHECK (no CREATE TYPE). FKs de negocio a public.profiles(id).
--   * Sin funciones nuevas: nada que exponer por RPC.
--
-- ORDEN: independiente. Aditiva (tablas nuevas + columna con DEFAULT false): no cambia nada de lo vivo.
-- Una sola sesión aplica DDL (Disk IO); types.ts se regenera una vez al final del lote.

BEGIN;

-- ── 1. Clientes registrados (registro dinámico, RFC 7591) ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mcp_clients (
    client_id     text        PRIMARY KEY CHECK (client_id ~ '^[A-Za-z0-9_-]{16,64}$'),
    client_name   text        NOT NULL CHECK (char_length(client_name) BETWEEN 1 AND 120),
    redirect_uris text[]      NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 10),
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- ── 2. Consentimiento por escuela ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mcp_grants (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id    uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    school_id     uuid        NOT NULL REFERENCES public.schools(id)  ON DELETE CASCADE,
    client_id     text        NOT NULL REFERENCES public.mcp_clients(client_id) ON DELETE CASCADE,
    scope         text        NOT NULL DEFAULT 'school:read' CHECK (scope IN ('school:read')),
    -- Versión del catálogo de herramientas que la persona vio al consentir (D10): si cambia, consiente de nuevo.
    tools_version text        NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    last_used_at  timestamptz,
    revoked_at    timestamptz,
    revoked_by    uuid        REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS mcp_grants_school_idx  ON public.mcp_grants (school_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS mcp_grants_profile_idx ON public.mcp_grants (profile_id);

-- ── 3. Códigos y tokens (solo el hash) ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mcp_tokens (
    token_hash     text        PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    kind           text        NOT NULL CHECK (kind IN ('code', 'access', 'refresh')),
    grant_id       uuid        NOT NULL REFERENCES public.mcp_grants(id) ON DELETE CASCADE,
    expires_at     timestamptz NOT NULL,
    used_at        timestamptz,
    -- Solo para code: PKCE (S256) y lo que el cliente pidió, para validarlo en el canje.
    code_challenge text,
    redirect_uri   text,
    -- Audiencia: la URL del MCP. Se valida en cada llamada.
    resource       text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT mcp_tokens_code_pkce CHECK (kind <> 'code' OR (code_challenge IS NOT NULL AND redirect_uri IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS mcp_tokens_grant_idx   ON public.mcp_tokens (grant_id);
CREATE INDEX IF NOT EXISTS mcp_tokens_expires_idx ON public.mcp_tokens (expires_at);

-- ── 4. RLS: activa, SIN policies, y sin privilegios para anon/authenticated ─────────────────────
ALTER TABLE public.mcp_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_grants  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_tokens  ENABLE ROW LEVEL SECURITY;

-- Los default privileges del esquema le dan tabla a authenticated/anon: revocar EXPLÍCITO.
REVOKE ALL ON public.mcp_clients FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mcp_grants  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mcp_tokens  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_clients TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_grants  TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_tokens  TO service_role;

-- ── 5. Interruptor por escuela (apagado por defecto; independiente de mapi_agent_enabled, D3) ───
ALTER TABLE public.school_settings
    ADD COLUMN IF NOT EXISTS mcp_enabled boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.school_settings.mcp_enabled IS
    'Conector MCP (asistentes de IA del administrador). false por defecto. Lo enciende un admin de la escuela; MCP_ENABLED=false en el BFF lo apaga para todas.';

COMMENT ON TABLE public.mcp_grants IS
    'Consentimiento del administrador para que un cliente de IA lea SU escuela (solo lectura agregada). La escuela queda fijada aquí; revoked_at corta el acceso en cada llamada.';

COMMIT;
