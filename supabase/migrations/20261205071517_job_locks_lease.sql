-- ============================================================================
-- Cerrojo con vencimiento (lease) para trabajos del BFF.
--
-- POR QUÉ
--   Los tres BFF (dev, stg, prod) comparten UNA base. El barrido de
--   facturación electrónica tarda minutos y llama al PAC por fuera, así que un
--   advisory lock de transacción (como el de run_saas_billing_cycle) no sirve:
--   cada llamada de PostgREST es su propia transacción y el lock se suelta al
--   instante. Tampoco uno de sesión: el pooler cambia la conexión entre
--   llamadas. Hoy el cerrojo es un booleano EN MEMORIA, que solo protege dentro
--   de un proceso: en un despliegue de Render (instancia vieja + nueva) o con
--   un BFF de pruebas con los crons encendidos, dos barridos recorren los mismos
--   pendientes. La única red era la idempotencia por reference_code del PAC.
--
-- QUÉ
--   Tabla `job_locks` + 3 RPC (adquirir / renovar / soltar). El cerrojo vence
--   solo (expires_at): si el proceso muere, a los TTL segundos se libera sin
--   intervención. Solo `service_role` (el BFF) puede usarlo.
--
-- RADIO: una tabla nueva y tres funciones nuevas. No toca objetos existentes,
-- ni RLS de otras tablas, ni datos.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.job_locks (
    job_key     text        PRIMARY KEY,
    holder      text        NOT NULL,
    acquired_at timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    CONSTRAINT job_locks_key_no_vacia CHECK (length(btrim(job_key)) > 0),
    CONSTRAINT job_locks_holder_no_vacio CHECK (length(btrim(holder)) > 0)
);

COMMENT ON TABLE public.job_locks IS
    'Cerrojos con vencimiento de trabajos del BFF. Solo service_role (vía RPC). Una fila por trabajo; la fila vencida la puede tomar cualquiera.';

-- RLS activada y SIN policies: nadie con sesión (authenticated/anon) lee ni
-- escribe. service_role la salta; el BFF solo la toca por las RPC de abajo.
ALTER TABLE public.job_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.job_locks FROM PUBLIC, anon, authenticated;

-- ─── Adquirir ───────────────────────────────────────────────────────────────
-- true  = el cerrojo es de `p_holder` (nuevo, o vencido de otro, o ya suyo).
-- false = lo tiene otro vigente: quien llama debe omitir la pasada.
-- Un solo INSERT … ON CONFLICT DO UPDATE … WHERE es atómico: dos llamadas
-- simultáneas se serializan sobre la fila y solo una cumple la condición.
CREATE OR REPLACE FUNCTION public.try_acquire_job_lock(
    p_key         text,
    p_holder      text,
    p_ttl_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_ok boolean;
BEGIN
    IF p_key IS NULL OR btrim(p_key) = '' OR p_holder IS NULL OR btrim(p_holder) = '' THEN
        RAISE EXCEPTION 'job_lock: clave y holder son obligatorios' USING ERRCODE = '22023';
    END IF;
    -- Tope para que un TTL mal puesto no deje un cerrojo "eterno".
    IF p_ttl_seconds IS NULL OR p_ttl_seconds < 1 OR p_ttl_seconds > 3600 THEN
        RAISE EXCEPTION 'job_lock: ttl fuera de rango (1..3600 s)' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.job_locks AS l (job_key, holder, acquired_at, expires_at)
    VALUES (p_key, p_holder, now(), now() + make_interval(secs => p_ttl_seconds))
    ON CONFLICT (job_key) DO UPDATE
        SET holder      = EXCLUDED.holder,
            acquired_at = CASE WHEN l.holder = EXCLUDED.holder THEN l.acquired_at ELSE now() END,
            expires_at  = EXCLUDED.expires_at
      WHERE l.expires_at < now()
         OR l.holder = EXCLUDED.holder
    RETURNING true INTO v_ok;

    RETURN COALESCE(v_ok, false);
END;
$$;

-- ─── Renovar ────────────────────────────────────────────────────────────────
-- Extiende el vencimiento SOLO si el cerrojo sigue siendo de `p_holder` y no
-- venció. false = se perdió (venció y lo tomó otro): quien llama debe detenerse.
CREATE OR REPLACE FUNCTION public.renew_job_lock(
    p_key         text,
    p_holder      text,
    p_ttl_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_n integer;
BEGIN
    IF p_ttl_seconds IS NULL OR p_ttl_seconds < 1 OR p_ttl_seconds > 3600 THEN
        RAISE EXCEPTION 'job_lock: ttl fuera de rango (1..3600 s)' USING ERRCODE = '22023';
    END IF;

    UPDATE public.job_locks
       SET expires_at = now() + make_interval(secs => p_ttl_seconds)
     WHERE job_key = p_key
       AND holder = p_holder
       AND expires_at >= now();
    GET DIAGNOSTICS v_n = ROW_COUNT;

    RETURN v_n = 1;
END;
$$;

-- ─── Soltar ─────────────────────────────────────────────────────────────────
-- Borra solo si es de `p_holder`: un proceso lento que ya perdió el cerrojo no
-- puede soltar el de quien lo tomó después.
CREATE OR REPLACE FUNCTION public.release_job_lock(
    p_key    text,
    p_holder text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_n integer;
BEGIN
    DELETE FROM public.job_locks
     WHERE job_key = p_key
       AND holder = p_holder;
    GET DIAGNOSTICS v_n = ROW_COUNT;

    RETURN v_n = 1;
END;
$$;

-- ─── Permisos ───────────────────────────────────────────────────────────────
-- Las funciones nacen sin EXECUTE salvo para el dueño y service_role, pero los
-- default privileges del esquema pueden dar EXECUTE a authenticated: se revoca
-- EXPLÍCITO de PUBLIC, anon y authenticated, y se concede solo a service_role.
REVOKE ALL ON FUNCTION public.try_acquire_job_lock(text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.renew_job_lock(text, text, integer)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_job_lock(text, text)              FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.try_acquire_job_lock(text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.renew_job_lock(text, text, integer)       TO service_role;
GRANT EXECUTE ON FUNCTION public.release_job_lock(text, text)              TO service_role;

COMMIT;
