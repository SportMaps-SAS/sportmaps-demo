-- =============================================================================
-- 20261230114802_payment_gateway_catalog.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-30   Versión anterior: 20261230114731
-- Objetivo: F0 de la expansión multipaís (docs/specs/expansion-multipais-f0-plan-migraciones.md §3).
--   Catálogo de pasarelas como DATOS: qué pasarela sirve en qué país y moneda, qué métodos ofrece,
--   cómo se conecta la escuela y qué llaves pide. Base del asistente de conexión autoservicio (F6).
--
-- SIN APLICAR. Va DESPUÉS de M1 (20261230114731_schools_pais_moneda_zona), la RPC la lee. Una sola
-- sesión aplica; ensayar antes en el gemelo local con ROLLBACK; types.ts una vez al final del lote.
--
-- Decisiones:
--   · text + CHECK, nunca enum nuevo. El enum payment_provider NO se toca en F0 (cada valor nuevo entra
--     con su ADD VALUE al cablear el adaptador, como se hizo con Bold).
--   · El catálogo NO guarda secretos: solo describe qué llaves pide cada pasarela (nombre y etiqueta).
--     Las llaves siguen en payment_provider_secrets (cifradas, sin policies).
--   · `estado = 'disponible'` significa «una escuela puede conectarla hoy», no «existe». Un trigger impide
--     marcar disponible una pasarela que el enum payment_provider no pueda guardar.
--   · La semilla incluye SOLO lo verificado (docs/specs/expansion-mexico.md, expansion-peru.md y la spec
--     maestra §3). dLocal Go, PayPal, PayU, PlacetoPay, Kushki, Flow, Conekta, Tilopay y VEXPay NO se
--     siembran: sus países y monedas se verifican en F0 y entran con una migración de datos posterior.
--
-- Seguridad (invariantes):
--   I1: la policy es USING (true) pero TO authenticated, anon sin GRANT ni lectura, datos no privados.
--   I2/I3: ninguna policy de escritura ni FOR ALL.  I4: toda función fija search_path.
--   Correr `npm run seguridad:invariantes` tras aplicar.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.payment_gateway_catalog (
  provider          text PRIMARY KEY
                    CONSTRAINT pgc_provider_formato_chk CHECK (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  display_name      text NOT NULL,
  countries         text[] NOT NULL
                    CONSTRAINT pgc_countries_chk CHECK (
                      cardinality(countries) > 0 AND countries::text ~ '^\{[A-Z]{2}(,[A-Z]{2})*\}$'),
  currencies        text[] NOT NULL
                    CONSTRAINT pgc_currencies_chk CHECK (
                      cardinality(currencies) > 0 AND currencies::text ~ '^\{[A-Z]{3}(,[A-Z]{3})*\}$'),
  methods           text[] NOT NULL DEFAULT '{}',
  -- [{"key":"public_key","label":"Llave pública","secret":false}, ...]  SOLO descripción, nunca valores.
  required_keys     jsonb NOT NULL DEFAULT '[]'::jsonb
                    CONSTRAINT pgc_required_keys_chk CHECK (jsonb_typeof(required_keys) = 'array'),
  connect_method    text NOT NULL
                    CONSTRAINT pgc_connect_method_chk CHECK (connect_method IN ('oauth', 'manual')),
  estado            text NOT NULL DEFAULT 'a_pedido'
                    CONSTRAINT pgc_estado_chk CHECK (estado IN ('disponible', 'a_pedido')),
  sandbox_supported boolean NOT NULL DEFAULT true,
  notas             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.payment_gateway_catalog IS
  'Catálogo de pasarelas: país, moneda, métodos, método de conexión y llaves que pide. No guarda secretos. Lo edita service_role / migraciones.';

-- updated_at
CREATE OR REPLACE FUNCTION public.fn_pgc_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pgc_set_updated_at() FROM PUBLIC, anon, authenticated;

-- Coherencia con el enum: no se puede publicar como «disponible» una pasarela que
-- school_payment_providers.provider (enum payment_provider) no pueda guardar.
CREATE OR REPLACE FUNCTION public.fn_pgc_disponible_exige_enum()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.estado = 'disponible' THEN
    BEGIN
      PERFORM NEW.provider::public.payment_provider;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'La pasarela % no está en el enum payment_provider: agrega el valor (ADD VALUE) antes de marcarla disponible', NEW.provider
        USING ERRCODE = '23514';
    END;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_pgc_disponible_exige_enum() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_pgc_updated_at ON public.payment_gateway_catalog;
CREATE TRIGGER trg_pgc_updated_at
  BEFORE UPDATE ON public.payment_gateway_catalog
  FOR EACH ROW EXECUTE FUNCTION public.fn_pgc_set_updated_at();

DROP TRIGGER IF EXISTS trg_pgc_disponible_exige_enum ON public.payment_gateway_catalog;
CREATE TRIGGER trg_pgc_disponible_exige_enum
  BEFORE INSERT OR UPDATE OF estado, provider ON public.payment_gateway_catalog
  FOR EACH ROW EXECUTE FUNCTION public.fn_pgc_disponible_exige_enum();

-- RLS: lectura para cualquier sesión, escritura para nadie de cliente.
ALTER TABLE public.payment_gateway_catalog ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pgc_select_autenticados ON public.payment_gateway_catalog;
CREATE POLICY pgc_select_autenticados ON public.payment_gateway_catalog
  FOR SELECT TO authenticated USING (true);

-- Los default privileges no alcanzan: revocar explícito de anon y authenticated.
REVOKE ALL ON public.payment_gateway_catalog FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payment_gateway_catalog TO authenticated;

-- RPC: pasarelas que le corresponden a UNA escuela (su país y su moneda).
CREATE OR REPLACE FUNCTION public.payment_gateways_for_school(p_school_id uuid)
RETURNS SETOF public.payment_gateway_catalog
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Alcance atado a ESE id, no «¿es admin de alguna escuela?».
  IF NOT (
       p_school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])
       OR COALESCE(public.is_platform_admin(), false)
     ) THEN
    RAISE EXCEPTION 'Sin permisos sobre esta escuela' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT c.*
    FROM public.payment_gateway_catalog c
    JOIN public.schools s ON s.id = p_school_id
   WHERE s.country  = ANY (c.countries)
     AND s.currency = ANY (c.currencies)
   ORDER BY (c.estado = 'disponible') DESC, c.display_name;
END;
$$;

REVOKE ALL ON FUNCTION public.payment_gateways_for_school(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payment_gateways_for_school(uuid) TO authenticated;

-- Semilla (solo lo verificado). Idempotente.
INSERT INTO public.payment_gateway_catalog
  (provider, display_name, countries, currencies, methods, required_keys, connect_method, estado, notas)
VALUES
  ('wompi', 'Wompi', '{CO}', '{COP}',
   '{card,pse,nequi,bancolombia,daviplata,qr}',
   '[{"key":"public_key","label":"Llave pública","secret":false},
     {"key":"private_key","label":"Llave privada","secret":true},
     {"key":"integrity_secret","label":"Secreto de integridad","secret":true},
     {"key":"events_secret","label":"Secreto de eventos","secret":true}]'::jsonb,
   'manual', 'disponible', 'Ya cableada.'),
  ('mercadopago', 'Mercado Pago', '{CO,AR,BR,CL,MX,PE,UY}', '{COP,ARS,BRL,CLP,MXN,PEN,UYU}',
   '{card,pse,nequi,efecty,pix,spei,oxxo,yape}',
   '[]'::jsonb,
   'oauth', 'disponible',
   'Ya cableada. Conexión por OAuth; también existe el camino de llaves manuales. Los métodos por país dependen del sitio de Mercado Pago.'),
  ('bold', 'Bold', '{CO}', '{COP}',
   '{card,pse,bancolombia,nequi}',
   '[{"key":"api_key","label":"Llave de identidad","secret":true},
     {"key":"secret_key","label":"Llave secreta","secret":true}]'::jsonb,
   'manual', 'a_pedido', 'Pasa a disponible al cerrar F2 (Bold F3-F5).'),
  ('efipay', 'Efipay', '{CO}', '{COP}',
   '{card,pse}',
   '[{"key":"api_token","label":"Token de API","secret":true},
     {"key":"webhook_token","label":"Token de webhooks","secret":true},
     {"key":"office","label":"Sucursal","secret":false}]'::jsonb,
   'manual', 'a_pedido', 'Cliente y sandbox E0 listos, sin cablear.'),
  ('stripe', 'Stripe', '{MX,ES,US}', '{MXN,EUR,USD}',
   '{card,spei,oxxo,sepa}',
   '[]'::jsonb,
   'oauth', 'a_pedido',
   'Conexión por Stripe Connect. Países y monedas a confirmar contra la documentación oficial en F0; no opera en Perú.')
ON CONFLICT (provider) DO NOTHING;

COMMIT;

-- =============================================================================
-- VERIFICACIÓN (después de aplicar; solo lectura)
--   select provider, estado, countries from public.payment_gateway_catalog order by provider;
--   select policyname, roles, cmd from pg_policies where tablename='payment_gateway_catalog';
--   select proacl, proconfig from pg_proc where proname='payment_gateways_for_school';
--   set local role anon; select count(*) from public.payment_gateway_catalog;   -- debe dar 42501
-- REVERSA (migración NUEVA, no editar esta):
--   DROP FUNCTION public.payment_gateways_for_school(uuid);
--   DROP TABLE public.payment_gateway_catalog;
--   DROP FUNCTION public.fn_pgc_set_updated_at(); DROP FUNCTION public.fn_pgc_disponible_exige_enum();
-- =============================================================================
