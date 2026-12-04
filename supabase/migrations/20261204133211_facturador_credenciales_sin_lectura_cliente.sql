-- =============================================================================
-- 20261204133211_facturador_credenciales_sin_lectura_cliente.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-04   Versión anterior: 20261204133152
-- Objetivo: electronic_invoice_providers (20260708000001:220,263) tiene la policy
--   FOR ALL einv_providers_owner (can_manage_finances) y
--   GRANT SELECT, INSERT, UPDATE, DELETE a authenticated. La columna
--   `credentials` (jsonb con client_id, client_secret, username, password y
--   base_url del PAC) es por tanto LEGIBLE y ESCRIBIBLE por PostgREST por
--   cualquier owner/admin de la escuela con su JWT:
--     · lectura: un token de admin (o un XSS en el panel) exfiltra los secretos
--       del facturador electrónico;
--     · escritura: un INSERT/UPDATE directo salta validarBaseUrlFactus() del BFF
--       (credentials.base_url controlable => el BFF enviaría usuario/clave del
--       PAC a un host del atacante).
--   El producto ya decidió que `credentials` NUNCA se devuelve (comentario en
--   bff/src/routes/invoicing.routes.ts: "credentials NO"); esta migración lo
--   hace cumplir en la base.
--
-- Verificado con Grep antes de escribir:
--   · frontend/src: NINGÚN `.from('electronic_invoice_providers')` (solo aparece
--     en integrations/supabase/types.ts). El frontend habla con el BFF.
--   · bff/src: todas las lecturas/escrituras (invoicing.routes.ts,
--     invoicing.service.ts, factura-pagador.service.ts, invoice-provider.resolver.ts)
--     usan el cliente `supabase` de config/supabase = service_role (bypassa
--     privilegios y RLS). No hay lectura con cliente de usuario.
--
-- Qué hace (privilegios de COLUMNA; en PostgreSQL un REVOKE de columna no
--   quita un GRANT de tabla, por eso se revoca a nivel tabla y se reconceden
--   las columnas permitidas):
--   1. REVOKE ALL a anon y PUBLIC (defensa; la policy ya es TO authenticated).
--   2. REVOKE ALL (tabla) a authenticated.
--   3. GRANT SELECT sobre TODAS las columnas salvo `credentials` (lista leída de
--      information_schema, no fija, para no perder columnas que existan en la
--      base y no en el repo). Incluye owner_type/owner_id, que la policy necesita.
--   4. GRANT INSERT y UPDATE sobre las mismas columnas (sin `credentials`) y
--      DELETE de fila; la policy FOR ALL con WITH CHECK sigue siendo el control
--      de fila. Así el cliente no puede ni leer ni escribir secretos; los
--      escribe el BFF (service_role). Si se prefiere cerrar TAMBIÉN el resto de
--      escrituras directas (config, enabled), basta revocar INSERT/UPDATE/DELETE:
--      el BFF no depende de ellas.
--   service_role conserva GRANT ALL (20260708000001:268).
-- Efecto colateral conocido: `select=*` (o `select credentials`) con JWT de
--   usuario sobre esta tabla ahora da 42501 (permission denied). Hay que pedir
--   columnas explícitas, como ya hace el BFF. Columnas añadidas en el futuro no
--   quedan legibles por authenticated hasta que se les haga GRANT (default seguro).
--
-- Riesgo / radio: bajo. Ningún consumidor del cliente de usuario encontrado. Si
--   alguna pantalla no versionada hiciera `select('*')` sobre la tabla, daría
--   42501: revisar antes de aplicar con
--   `grep -rn "electronic_invoice_providers" frontend/src` (hoy solo types.ts).
-- Cómo probar (sesión simulada como admin de escuela):
--   set local role authenticated; select id, provider, enabled from
--     public.electronic_invoice_providers;        -- OK (filtrado por policy)
--   select credentials from public.electronic_invoice_providers;  -- 42501
--   update public.electronic_invoice_providers set credentials='{}'; -- 42501
--   y has_column_privilege('authenticated','public.electronic_invoice_providers',
--     'credentials','SELECT') => false; la ruta GET /invoicing/providers del BFF
--   sigue devolviendo la lista.
-- Rollback: migración NUEVA con GRANT SELECT, INSERT, UPDATE, DELETE ON
--   public.electronic_invoice_providers TO authenticated (vuelve a abrir los
--   secretos: no recomendable).
-- =============================================================================

BEGIN;

DO $mig$
DECLARE
    v_cols text;
BEGIN
    IF to_regclass('public.electronic_invoice_providers') IS NULL THEN
        RAISE NOTICE 'electronic_invoice_providers no existe en este ambiente: nada que hacer';
        RETURN;
    END IF;

    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
      INTO v_cols
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name   = 'electronic_invoice_providers'
       AND column_name <> 'credentials';

    EXECUTE 'REVOKE ALL ON public.electronic_invoice_providers FROM anon, PUBLIC';
    EXECUTE 'REVOKE ALL ON public.electronic_invoice_providers FROM authenticated';
    EXECUTE format('GRANT SELECT (%s) ON public.electronic_invoice_providers TO authenticated', v_cols);
    EXECUTE format('GRANT INSERT (%s) ON public.electronic_invoice_providers TO authenticated', v_cols);
    EXECUTE format('GRANT UPDATE (%s) ON public.electronic_invoice_providers TO authenticated', v_cols);
    EXECUTE 'GRANT DELETE ON public.electronic_invoice_providers TO authenticated';
END
$mig$;

COMMIT;
