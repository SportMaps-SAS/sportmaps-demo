-- =============================================================================
-- 20261230114731_schools_pais_moneda_zona.sql
-- Autor: Brayan Steven Lopez   Fecha: 2026-12-30   Versión anterior: 20261230114054
-- Objetivo: F0 de la expansión multipaís (docs/specs/expansion-multipais-f0-plan-migraciones.md §2).
--   La escuela gana país, moneda y zona horaria. Hoy no existen (schools solo tiene `city`) y el
--   código asume Colombia (COP, es-CO, America/Bogota) en cientos de sitios.
--
-- SIN APLICAR. Orden: M1 (esta) y después M2 (20261230114802_payment_gateway_catalog), una a la vez,
-- por UNA sola sesión y por una vía que deje rastro (CLI / apply_migration). Ensayar antes en el gemelo
-- local con ROLLBACK. Regenerar types.ts UNA vez al final del lote.
--
-- Por qué no rompe a ninguna escuela:
--   · ADD COLUMN … NOT NULL DEFAULT <constante> es solo metadatos en PG 11+: no reescribe la tabla y NO
--     dispara los triggers de schools (no hay UPDATE masivo).
--   · Toda escuela existente queda CO / COP / America/Bogota, que es lo que el código ya asume.
--   · Nada lee estas columnas todavía: el comportamiento observable no cambia.
--
-- Lo que NO hace (a propósito):
--   · No convierte las funciones SQL con CURRENT_DATE (asumen hora de Bogotá). Eso bloquea F3, no F0.
--   · No toca las ~14 tablas con `currency DEFAULT 'COP'` propia.
--   · No valida la lista de países soportados: el CHECK solo valida FORMA; activar un país es decisión de
--     producto y vive en el catálogo/BFF.
--   · No crea policies: schools ya es legible y las policies de escritura existentes cubren las columnas.
--
-- Seguridad (invariantes): I1 no aplica (sin tabla nueva); I2 y I3 sin policies nuevas; I4 la función del
-- guard fija search_path. Correr `npm run seguridad:invariantes` tras aplicar.
-- =============================================================================

BEGIN;

ALTER TABLE public.schools
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'CO',
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'COP',
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'America/Bogota';

-- CHECKs con nombre, en sentencias aparte para que sean idempotentes.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schools_country_iso2_chk'
                   AND conrelid = 'public.schools'::regclass) THEN
    ALTER TABLE public.schools
      ADD CONSTRAINT schools_country_iso2_chk CHECK (country ~ '^[A-Z]{2}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schools_currency_iso4217_chk'
                   AND conrelid = 'public.schools'::regclass) THEN
    ALTER TABLE public.schools
      ADD CONSTRAINT schools_currency_iso4217_chk CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schools_timezone_formato_chk'
                   AND conrelid = 'public.schools'::regclass) THEN
    ALTER TABLE public.schools
      ADD CONSTRAINT schools_timezone_formato_chk
      CHECK (timezone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){1,2}$');
  END IF;
END
$$;

COMMENT ON COLUMN public.schools.country IS
  'País de la escuela (ISO-3166 alfa-2). Default CO. Solo valida forma; los países soportados los define el catálogo de pasarelas / BFF.';
COMMENT ON COLUMN public.schools.currency IS
  'Moneda en la que la escuela cobra a sus familias (ISO-4217). payments NO tiene columna currency: el monto se interpreta con esta moneda, por eso no se cambia si ya hay pagos.';
COMMENT ON COLUMN public.schools.timezone IS
  'Zona horaria IANA de la escuela (por escuela, no por país: México tiene frontera norte con otro horario). Default America/Bogota.';

-- Guard: la policy "Schools: manage owner" deja al dueño hacer FOR ALL sobre su fila, así que podría
-- cambiarse la moneda a USD con cobros en pesos. Mismo patrón que fn_schools_owner_id_guard
-- (20261105212046).
--   · timezone: el dueño puede cambiarla (no afecta dinero); solo se valida que sea una zona real.
--   · country / currency: con sesión de cliente solo se cambian si la escuela NO tiene pagos, salvo
--     admin de plataforma. service_role / postgres (auth.uid() NULL) no se ven afectados.
CREATE OR REPLACE FUNCTION public.fn_schools_pais_moneda_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Zona horaria real (un CHECK no admite subconsultas ni leer pg_timezone_names).
  IF TG_OP = 'INSERT' OR NEW.timezone IS DISTINCT FROM OLD.timezone THEN
    BEGIN
      PERFORM now() AT TIME ZONE NEW.timezone;
    EXCEPTION WHEN invalid_parameter_value THEN
      RAISE EXCEPTION 'Zona horaria no válida: %', NEW.timezone USING ERRCODE = '22023';
    END;
  END IF;

  IF TG_OP = 'UPDATE'
     AND (NEW.country IS DISTINCT FROM OLD.country OR NEW.currency IS DISTINCT FROM OLD.currency)
     AND auth.uid() IS NOT NULL
     AND NOT COALESCE(public.is_platform_admin(), false)
     AND NOT COALESCE(public.is_super_admin(), false)
     AND EXISTS (SELECT 1 FROM public.payments p WHERE p.school_id = OLD.id) THEN
    RAISE EXCEPTION 'El país y la moneda no se cambian cuando la escuela ya tiene pagos'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

-- Función de trigger: nadie la llama por RPC.
REVOKE ALL ON FUNCTION public.fn_schools_pais_moneda_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_schools_pais_moneda_guard ON public.schools;
CREATE TRIGGER trg_schools_pais_moneda_guard
  BEFORE INSERT OR UPDATE OF country, currency, timezone ON public.schools
  FOR EACH ROW EXECUTE FUNCTION public.fn_schools_pais_moneda_guard();

COMMIT;

-- =============================================================================
-- VERIFICACIÓN (después de aplicar; sin escribir nada)
--   select count(*) filter (where country='CO' and currency='COP' and timezone='America/Bogota'), count(*)
--     from public.schools;                                   -- los dos números iguales
--   select tgname from pg_trigger where tgrelid='public.schools'::regclass and tgname='trg_schools_pais_moneda_guard';
-- REVERSA (migración NUEVA, no editar esta):
--   DROP TRIGGER trg_schools_pais_moneda_guard ON public.schools; DROP FUNCTION public.fn_schools_pais_moneda_guard();
--   ALTER TABLE public.schools DROP COLUMN country, DROP COLUMN currency, DROP COLUMN timezone;
-- =============================================================================
