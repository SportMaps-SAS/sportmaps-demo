# Expansión multipaís — F0: plan de migración

Estado: **BORRADOR para aprobar. No hay migraciones escritas ni aplicadas.** Fecha: 2026-12-30.
Spec madre: `docs/specs/expansion-multipais.md` (§4.1 base multipaís, §4.2 catálogo de pasarelas, §5 F0, §6 reglas).
Hermanos: `docs/specs/pasarela-bold-plan-de-migraciones.md` (formato y precedente del enum), `docs/specs/i18n-ingles-portugues.md`.
Regla del repo (`CLAUDE.md`): plan aprobado ANTES de escribir migraciones; policies y funciones se revisan línea por línea antes de aplicar.

Todo lo de abajo salió de leer archivos del repo. No se consultó la base viva (presupuesto de Disk IO). Lo que solo la base puede confirmar va marcado **[VERIFICAR]**.

## 1. Resumen ejecutivo

| # | Migración (slug) | Qué hace | Riesgo |
|---|---|---|---|
| **M1** | `schools_pais_moneda_zona` | `schools` gana `country`, `currency`, `timezone` (default `CO`/`COP`/`America/Bogota`), CHECKs y un guard que impide que el dueño los cambie solo | Bajo. Aditiva, default constante, sin `UPDATE` de filas |
| **M2** | `payment_gateway_catalog` | Tabla de catálogo (`text + CHECK`), RLS de solo lectura para `authenticated`, semilla, trigger de coherencia con el enum y una RPC de lectura por escuela | Bajo. Tabla nueva, nadie la usa todavía |

Decisión sobre el enum (sección 4): **se mantiene `payment_provider` como enum** y F0 **no toca ningún valor**. Cada valor nuevo (`stripe`, `dlocal`, `paypal`, `efipay`) entra con su propia migración standalone, al inicio de la fase que cablea su adaptador (F2 y F4).

El resto de F0 es **inventario y diseño sin código**: la sección 5 (dinero/fecha fijos en el código) y su gate.

## 2. Migración M1 — país, moneda y zona horaria en la escuela

### 2.1 Verificación de que las columnas no existen

- `supabase/migrations/20260217000001_schema_refactored.sql` (`CREATE TABLE IF NOT EXISTS public.schools`, ~línea 190): la tabla nace con `city`, `address`, `phone`… y **sin** `country`, `currency` ni `timezone`.
- Búsqueda en todo `supabase/migrations/` de `ALTER TABLE … schools … country|currency|timezone` y de `ADD COLUMN … country|timezone`: **cero coincidencias**. La palabra `country` solo aparece en `20260816195545_catalogo_deportes_una_sola_fuente.sql` (nombres de modalidades de ciclismo/hípica) y en un comentario de `20261126162436_ficha_jugador_f1_modelo.sql`.
- `frontend/src/integrations/supabase/types.ts`: la tabla `schools` empieza en la línea 35469 y **no** tiene `country`, `currency` ni `timezone`. El archivo no contiene ninguna columna `country`; `timezone` solo existe en `user_devices` (línea 43730, `string | null`, del dispositivo, no de la escuela); `currency` existe en otras tablas (sección 2.5), no en `schools`.
- `supabase/migrations/20260803153549_fecha_de_negocio_en_hora_colombia.sql` lo confirma por escrito: «`schools` no tiene columna de zona horaria (verificado). Todas las escuelas son colombianas hoy».

Conclusión: se crean tres columnas nuevas, sin colisión. `schools.payment_mode` (de `20260714000004_school_payment_providers_connect.sql`) ya existe y es otra cosa; no se toca.

### 2.2 Diseño

```sql
-- BORRADOR (no escribir hasta aprobar este plan)
ALTER TABLE public.schools
  ADD COLUMN IF NOT EXISTS country  text NOT NULL DEFAULT 'CO'
    CONSTRAINT schools_country_iso2_chk  CHECK (country  ~ '^[A-Z]{2}$'),
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'COP'
    CONSTRAINT schools_currency_iso4217_chk CHECK (currency ~ '^[A-Z]{3}$'),
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'America/Bogota'
    CONSTRAINT schools_timezone_formato_chk CHECK (timezone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){1,2}$');
```

Decisiones:

1. **Sin `UPDATE` de backfill.** En Postgres 11+ `ADD COLUMN … NOT NULL DEFAULT <constante>` es solo metadatos: no reescribe la tabla y las filas existentes leen el default. Así no se escribe ni una fila de `schools` (hay triggers en la tabla: `on_school_created`, `trg_generate_school_slug`, `schools_create_default_subscription`, `trg_enforce_branding_via_rpc`, `trg_schools_school_type_venue_guard`, `trg_schools_sport_from_signup`; un `UPDATE` masivo los dispararía todos). Se difiere de `payment_mode`, que sí hizo `UPDATE` (`20260714000004`), porque ahí el default era `'unset'` y había que cambiarlo.
2. **Por qué no rompe a ninguna escuela actual.** Toda escuela existente queda `CO`/`COP`/`America/Bogota`, que es lo que el código ya asume (`bff/src/utils/businessDate.ts:35` `DEFAULT_BUSINESS_TZ = 'America/Bogota'`; la base corre con `TimeZone = America/Bogota` desde `20260803153549`). Nada lee las columnas todavía, así que el comportamiento observable es idéntico. Un `INSERT` existente que no nombra las columnas toma el default. En `types.ts` los campos salen opcionales en `Insert`/`Update` (tienen default), así que el TypeScript actual compila sin cambios.
3. **Formato en la base, whitelist en la aplicación.** El CHECK solo valida forma (`CO`, `COP`, `America/Bogota`). La lista de países soportados (los 12 de la spec §3) vive en el BFF/catálogo, porque activar un país es una decisión de producto y no debería exigir una migración cada vez. **Pregunta abierta Q1**: si prefieres lista cerrada en la base (más estricta, pero un `DROP/ADD CONSTRAINT` por cada país nuevo).
4. **La zona horaria no se puede validar con CHECK contra `pg_timezone_names`** (un CHECK no admite subconsultas, y leer esa vista es lento). Se valida en el trigger del guard con `PERFORM now() AT TIME ZONE NEW.timezone` dentro de un bloque `BEGIN … EXCEPTION WHEN invalid_parameter_value`: es barato y rechaza `Mars/Olympus`.
5. **Guard contra cambios por el dueño.** Hoy la policy `"Schools: manage owner"` (`20261105212046_schools_manage_owner_with_check.sql`) deja al dueño hacer `FOR ALL` sobre su fila, así que podría cambiarse `currency` a `USD` con cobros en pesos. Misma solución que ya usa el repo para `owner_id` (`fn_schools_owner_id_guard`, mismo archivo): trigger `BEFORE UPDATE OF country, currency, timezone` con función `SECURITY DEFINER`, `SET search_path = pg_catalog, public, pg_temp`, `REVOKE ALL … FROM PUBLIC, anon, authenticated` (función de trigger, nadie la llama por RPC). Regla del guard:
   - `service_role` / `postgres` (`auth.uid() IS NULL`) y `is_platform_admin()` / `is_super_admin()`: pasan.
   - `timezone`: el dueño sí puede cambiarla (no afecta dinero), solo se valida que sea real.
   - `country` y `currency`: el dueño solo puede cambiarlas si la escuela **no tiene pagos** (`NOT EXISTS (SELECT 1 FROM public.payments WHERE school_id = OLD.id)`; `payments.school_id` está indexada en `idx_transactions_school`, `20260217000001_schema_refactored.sql:1044`). Con pagos, 42501.
   - Motivo de fondo: `payments` **no tiene columna `currency`** (en `types.ts` solo aparece `ocr_currency` en esa tabla): el monto se interpreta con la moneda de la escuela. Cambiarla después de cobrar reetiqueta toda la historia.
6. **Sin policies nuevas.** `schools` ya tiene `SELECT USING (true)` público (`20260225000043_unified_integrity_fix.sql:127`, `20260225000040…:145`) y las policies de escritura existentes cubren las columnas nuevas. País, moneda y zona no son datos privados y las páginas públicas de la escuela las necesitan. **[VERIFICAR]** que no haya `GRANT` por columna a `anon` sobre `schools` que obligue a agregar las nuevas (en `20261105213601_anon_sin_escritura_en_tablas_de_planes.sql` solo se le revoca escritura a `anon`).

### 2.3 Invariantes de seguridad (revisión mental)

| | Resultado |
|---|---|
| **I1** tabla privada legible sin sesión | No aplica: no hay tabla nueva; `schools` ya es pública por diseño y las columnas no son privadas |
| **I2** policy de escritura con `user_school_ids()` | No se crea ninguna policy; el guard usa `auth.uid()`/`is_platform_admin()`, no `user_school_ids()` |
| **I3** `FOR ALL` sin `WITH CHECK` | No se crea ninguna policy. La existente ya tiene `WITH CHECK` (`20261105212046`) |
| **I4** `SECURITY DEFINER` sin `search_path` | La función del guard lo lleva fijado |

Correr `npm run seguridad:invariantes` tras aplicar (CLAUDE.md).

### 2.4 Lo que M1 NO hace (a propósito)

- No convierte las funciones SQL que usan `CURRENT_DATE` (56 migraciones, según `20260803153549`). Hoy «hoy» significa Bogotá por la zona de la base. Para una escuela de México (UTC-6) el «día de negocio» de los jobs SQL quedaría en hora Bogotá. Esto **no bloquea F0** (todas las escuelas siguen en CO) pero sí F3: requiere una función `school_today(p_school_id uuid)` y migrar los RPC/jobs de cobro y mora. Riesgo R4.
- `20261105162611_reservas_f1_rpc_disponibilidad.sql:358` devuelve `'timezone','America/Bogota'` fijo en el RPC de disponibilidad: debe leer `schools.timezone` cuando F3 toque Reservas.

### 2.5 Otras tablas con `currency` propia (fuera de M1, pero relacionadas)

En `types.ts` hay columnas `currency` (no `ocr_currency`) en unas 14 tablas **[VERIFICAR el conteo exacto]**, entre ellas `athlete_payments` (2799), `billing_events` (6345), `electronic_invoices` (11847), `event_delegation_payments` (14676), `offering_plans` (23827), `school_certificate_templates` (31315), `service_listings` (35735), `subscription_plans` (37904), `vendor_payouts` (44113), `wellness_appointments` (45197). Varias nacen con `DEFAULT 'COP'`: `20260417000003_unified_marketplace_payments.sql:116,150`, `20260511000022_shipping_tables_columns_fix.sql:241` (`invoices`), `20261006094145_profesionales_f0_seguridad_agenda.sql:54`.
F0 no las toca. Pero el default `'COP'` significa que un INSERT de una escuela mexicana que no pase moneda quedaría etiquetado `COP`: los caminos de inserción (BFF y RPC) deben pasar `schools.currency` explícito cuando F3 los toque. Riesgo R3.

## 3. Migración M2 — catálogo `payment_gateway_catalog`

### 3.1 Estado actual (para no duplicar)

- `school_payment_providers` ya tiene `connect_method text CHECK (connect_method IN ('oauth','manual'))` y `connect_status` (`20260714000004_school_payment_providers_connect.sql:21-29`). El catálogo reutiliza el mismo vocabulario `oauth|manual` para el «método de conexión».
- `payment_provider_secrets` (cifrado, sin policies, `REVOKE ALL FROM anon, authenticated`, mismo archivo líneas 51-65) sigue siendo el lugar de las llaves. **El catálogo no guarda secretos, solo la descripción de qué llaves pide cada pasarela** (nombres y etiquetas, nunca valores).
- El formulario hoy está atado: `bff/src/routes/payment-providers.routes.ts` usa `z.discriminatedUnion('provider', …)` con `wompi` y `mercadopago` (líneas ~32-61) y el literal `p.provider === 'wompi'` para decidir `connect_status` (línea ~191). El catálogo es lo que permitirá, en una fase posterior, armarlo desde datos.

### 3.2 Diseño de la tabla

```sql
-- BORRADOR
CREATE TABLE IF NOT EXISTS public.payment_gateway_catalog (
  provider        text PRIMARY KEY
                  CONSTRAINT pgc_provider_formato_chk CHECK (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  display_name    text NOT NULL,
  countries       text[] NOT NULL
                  CONSTRAINT pgc_countries_chk CHECK (cardinality(countries) > 0
                    AND countries::text ~ '^\{[A-Z]{2}(,[A-Z]{2})*\}$'),
  currencies      text[] NOT NULL
                  CONSTRAINT pgc_currencies_chk CHECK (cardinality(currencies) > 0
                    AND currencies::text ~ '^\{[A-Z]{3}(,[A-Z]{3})*\}$'),
  methods         text[] NOT NULL DEFAULT '{}',          -- card, pse, oxxo, pix, boleto, ...
  required_keys   jsonb  NOT NULL DEFAULT '[]'::jsonb
                  CONSTRAINT pgc_required_keys_chk CHECK (jsonb_typeof(required_keys) = 'array'),
                  -- [{"key":"public_key","label":"Llave pública","secret":false}, ...]  SOLO descripción
  connect_method  text NOT NULL
                  CONSTRAINT pgc_connect_method_chk CHECK (connect_method IN ('oauth','manual')),
  estado          text NOT NULL DEFAULT 'a_pedido'
                  CONSTRAINT pgc_estado_chk CHECK (estado IN ('disponible','a_pedido')),
  sandbox_supported boolean NOT NULL DEFAULT true,
  notas           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
```

Notas de diseño:

- **`text + CHECK`, nunca enum** (regla de `CLAUDE.md`, mismo dolor de `payments.status`). `provider` es la clave natural; coincide en texto con los valores del enum `payment_provider` (`wompi`, `mercadopago`, `bold`) para poder cruzar sin casts.
- Los CHECK sobre arreglos usan el cast a texto (estable, no inmutable): Postgres lo admite en CHECK. **[VERIFICAR en el gemelo]** que `countries::text ~ …` pase con `ROLLBACK`; si no, se pasa a tabla hija `payment_gateway_catalog_countries(provider, country, currency)` (más normalizada y consultable por país, y probablemente lo mejor si la RPC filtra por país+moneda; **decisión Q2**).
- **Estado `disponible` significa «una escuela puede conectarla hoy»**, no «existe». Por eso `bold` se siembra `a_pedido` hasta cerrar F2 (Bold F3-F5 pendientes según la spec §2), y `stripe`/`dlocal`/`paypal` también hasta F4. Pasar a `disponible` es un `UPDATE` del catálogo (migración de datos de una línea), no un cambio de código.
- **Coherencia catálogo↔enum**: trigger `BEFORE INSERT OR UPDATE` que rechaza `estado = 'disponible'` si `provider` no está en `enum_range(NULL::public.payment_provider)` (`provider::public.payment_provider` dentro de `BEGIN … EXCEPTION WHEN invalid_text_representation`). Así es imposible publicar una pasarela conectable a la que `school_payment_providers.provider` (enum) no pueda guardar. Las `a_pedido` no necesitan valor de enum. Función con `SECURITY INVOKER` y `search_path` fijo.
- **Semilla** (`INSERT … ON CONFLICT (provider) DO NOTHING`, en la misma migración), tomada de la spec §3:

| provider | países | estado inicial | conexión | nota |
|---|---|---|---|---|
| `wompi` | CO | disponible | manual | ya cableado |
| `mercadopago` | CO, AR, BR, CL, MX, PE, UY | disponible | oauth | ya cableado; `connect_method` real hoy es `oauth` (el endpoint de llaves manuales también existe: `payment-providers.routes.ts` guarda `p_connect_method: 'manual'`) |
| `bold` | CO | a_pedido | manual | pasa a disponible al cerrar F2 |
| `efipay` | CO | a_pedido | manual | cliente puro y sandbox E0, sin cablear (spec §2); disponible tras F2 |
| `stripe` | MX, ES, US (+Europa) | a_pedido | oauth (Connect) | F4 |
| `dlocal` | BO, EC, PY, UY, PE y más | a_pedido | manual **[VERIFICAR si hay OAuth]** | lista de países y monedas **[VERIFICAR contra dLocal Go]**, es entregable de F0 |
| `paypal` | ~12 países | a_pedido | manual **[VERIFICAR PayPal Commerce]** | USD; **[VERIFICAR]** |
| `payu`, `placetopay`, `kushki`, `flow`, `conekta`, `tilopay`, `vexpay` | por completar | a_pedido | manual | la lista «a pedido» de la spec §3; países **[VERIFICAR]** antes de sembrar |

  Regla: **no se siembran países/monedas que no estén verificados**; es preferible sembrar solo lo confirmado y dejar el resto sin fila hasta que termine la verificación de F0.

### 3.3 RLS y permisos

- `ALTER TABLE … ENABLE ROW LEVEL SECURITY`.
- **Una sola policy**: `CREATE POLICY pgc_select_autenticados ON public.payment_gateway_catalog FOR SELECT TO authenticated USING (true);`. Es una policy de lectura sobre datos no sensibles (qué pasarela sirve en qué país y qué campos pide), que el asistente de conexión necesita para cualquier dueño de escuela.
  - No lleva `auth.uid()` porque no depende de quién consulta; si se quiere endurecer a «solo quien administra alguna escuela», la forma correcta es `USING (cardinality((SELECT public.user_admin_school_ids())::uuid[]) > 0)` (helper envuelto en `SELECT` y con `::uuid[]`, regla de `CLAUDE.md`). **Decisión Q3**: lectura abierta a `authenticated` (recomendada: simple y no hay nada privado) o restringida a admins de escuela.
  - **Sin lectura para `anon`** en F0: `REVOKE ALL ON public.payment_gateway_catalog FROM anon;`. La «página pública por país» es F6; si hace falta antes, se hace por una vista o RPC con columnas publicables y no abriendo la tabla (trampa 4 de `CLAUDE.md`).
- **Sin policies de escritura**: ningún rol de cliente escribe el catálogo. `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON … FROM anon, authenticated` explícito (los default privileges no alcanzan; trampa 3). Lo edita `service_role`/migraciones.
- **Sin self-recursion**: la policy no hace `SELECT FROM payment_gateway_catalog`; no hay ninguna otra.
- Trigger de `updated_at`: función simple con `SET search_path = pg_catalog, public, pg_temp`.

### 3.4 RPC de lectura por escuela (opcional pero recomendada)

`public.payment_gateways_for_school(p_school_id uuid)` → filas del catálogo cuyo `countries` contenga `schools.country` y cuyo `currencies` contenga `schools.currency`.

- `LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp`.
- **Valida el alcance adentro** y lo ata a ese id: `p_school_id = ANY ((SELECT public.user_admin_school_ids())::uuid[])` (o `is_platform_admin()`), si no, 42501. No es «¿es admin de alguna escuela?».
- `REVOKE ALL … FROM PUBLIC, anon; GRANT EXECUTE … TO authenticated;` (plantilla de `docs/migrations-workflow.md` §2). Sin `anon`: no hay pantalla pública que la llame.
- Alternativa: no crearla y filtrar en el BFF con `service_role`. Se recomienda la RPC porque deja la regla «solo ves las pasarelas de tu país y tu moneda» en un solo lugar (spec §4.4). **Decisión Q4**.

### 3.5 Invariantes de seguridad (revisión mental)

| | Resultado |
|---|---|
| **I1** | La tabla tiene `USING (true)`, pero la policy es `TO authenticated`, `anon` no tiene `GRANT` ni lectura, y los datos no son privados. No cumple la definición de I1 (que exige alcance a `anon`/`public` **y** `GRANT` a `anon`) |
| **I2** | Ninguna policy de escritura |
| **I3** | Ningún `FOR ALL` |
| **I4** | Todas las funciones (`updated_at`, coherencia con enum, RPC) llevan `SET search_path = pg_catalog, public, pg_temp` |

Más: `GRANT EXECUTE` explícito en la RPC; funciones de trigger con `REVOKE ALL FROM PUBLIC, anon, authenticated`.

## 4. Decisión: enum `payment_provider` vs `text + CHECK`

### 4.1 Evidencia (lectura de archivos)

**Definición.** `supabase/migrations/20260504000001_payment_provider_generic.sql:29` crea el enum con `('wompi','mercadopago')`; `20261119145807_payment_provider_bold.sql:14` le agrega `'bold'`. En `types.ts:58734`: `payment_provider: "wompi" | "mercadopago" | "bold"`.

**Dónde se usa.**

| Superficie | Evidencia | Cantidad |
|---|---|---|
| Migraciones que mencionan `payment_provider` | `grep` en `supabase/migrations/` | **39 archivos, 195 menciones** |
| Tablas con columna del enum (`types.ts`) | `payments`, `payment_links`, `payment_splits`, `payment_tokens`, `payment_consents`, `orders`, `pending_card_saves`, `refunds`, `session_bookings`, `vendor_payouts`, `biomech_captures`, más `provider` en `school_payment_providers` y `vendor_payment_providers`, `recurring_*`, `marketplace_transactions` | **~14 tablas [VERIFICAR lista exacta contra la base]**. Varias son del tipo `string` (p. ej. `athlete_payments`, `school_subscriptions`, `payments_cobro…`), no del enum |
| Referencias al tipo en `types.ts` | `Database["public"]["Enums"]["payment_provider"]` | **58 apariciones** (Row/Insert/Update + argumentos/retornos de funciones) |
| Funciones con el enum en su firma | `record_recurring_attempt`, `save_payment_token`, `register_card_save_intent`, `consume_card_save_intent`, `upsert_school_provider`, `upsert_vendor_provider`, `claim_due_recurring_subscriptions`, `resolve_payment_provider` (retorna el enum), `get_payment_providers_for_school/vendor`, `book_session_with_credit` | **≥ 10 firmas**; sus `REVOKE/GRANT` están escritos **por firma** (`20260812180437_cerrar_a_anon_las_funciones_de_service_role.sql:72-85,200-201`; `20261003230013…:478-479`) |
| Casts `::public.payment_provider` | `20260504000002_payment_provider_rpcs.sql` (4), `20261003230007_tienda_v2_motor_orden.sql` (2), `20261013170543_tienda_cupones_por_empresa.sql` (2) y otros | 18 coincidencias del patrón en 5 archivos (más variables `v_provider public.payment_provider` en 4 migraciones) |
| BFF | `grep payment_provider\|PaymentProvider` en `bff/src` | **185 menciones en 29 archivos** (54 solo en el snapshot `pagos-escuela.caracterizacion.test.ts.snap`) |
| Frontend | mismo grep, sin `types.ts` | **28 menciones en 14 archivos** |

Hechos clave para el costo:
- El tipo TS del BFF **ya está desfasado**: `export type PaymentProvider = 'wompi' | 'mercadopago'` en `bff/src/services/payment-provider.resolver.ts:~23` (no incluye `bold`; en `bff/src` el literal `'bold'` solo aparece en `ocr.service.ts`).
- `payments` es la tabla de dinero: 3.616 filas el 2026-08-13 según `20260813180537_payment_provider_deja_de_mentir.sql` (hoy más), con `trg_audit_payments` AFTER INSERT/UPDATE/DELETE FOR EACH ROW sin acotar por columna (mismo archivo): una conversión de tipo reescribe la tabla y dispara auditoría por fila. Esa migración ya tuvo que partir su backfill en tandas de 500 para no abrir una transacción larga.
- Hay índices únicos con el enum: `idx_payments_provider_ref (payment_provider, provider_reference)` y equivalentes en `payment_links`, `orders`, `payment_tokens`, etc. (`20260504000001…:52,66,96,206`); `UNIQUE (school_id, provider)` en `school_payment_providers`; `uq_spp_external_user (provider, external_user_id)` (`20260714000004:68`). Todos se reconstruyen.
- `payments.payment_provider` ya admite `NULL` y no tiene default (`20260813180537`), pero **otras 9 tablas siguen con `DEFAULT 'wompi'`** (comentario de ese archivo, «ALCANCE»).

### 4.2 Opciones

| | A. Enum → `text + CHECK` | B. Mantener enum, `ADD VALUE` por pasarela | C. Híbrida (recomendada) |
|---|---|---|---|
| Qué es | `ALTER COLUMN … TYPE text` en ~14 tablas, recrear ≥10 funciones, índices y GRANTs, CHECK `provider IN (…)` o FK al catálogo | `ALTER TYPE … ADD VALUE IF NOT EXISTS 'stripe'` etc., cada una standalone | B + el **catálogo en `text + CHECK`** (M2) + trigger de coherencia |
| Radio de impacto | **Alto.** Reescribe `payments` (tabla de dinero con triggers de auditoría), recrea índices únicos, hace `DROP FUNCTION` + `CREATE` de ≥10 firmas y rehace sus GRANT por firma; un DDL por tabla dispara recarga del esquema de PostgREST; hay que regenerar `types.ts` por completo | **Bajo.** Una sentencia, sin tocar filas ni funciones. Precedente aplicado el 2026-11-19 sin incidentes (`pasarela-bold-plan-de-migraciones.md` §1-2) | Bajo (igual que B) |
| Presupuesto de Disk IO | Alto: reescritura de tablas + recarga de esquema + catálogo de 814 funciones al recrear firmas (regla de `CLAUDE.md`) | Mínimo | Mínimo |
| Reversible | Sí, pero con otra ronda del mismo costo | **No**: Postgres no borra valores de enum. Un valor sin uso no estorba (lo dijo la migración de Bold) | Igual que B |
| Costo por pasarela nueva | Cero DDL | 1 migración standalone («DEPLOY FIRST»: `ADD VALUE` no se puede usar en la misma transacción) | Igual que B, pero **el catálogo y la UI no esperan al enum**: solo la conexión real lo necesita |
| Riesgo de romper cobros | Medio-alto (cambia el tipo de columnas que leen webhooks y cobros recurrentes) | Casi nulo | Casi nulo |

### 4.3 Recomendación

**Opción C: mantener el enum; F0 no agrega valores; el catálogo nace en `text + CHECK`.**

Razones:
1. El único dolor real del enum es operativo («cada pasarela nueva exige `ADD VALUE`»). Cuesta una migración de una línea, ya probada con Bold, y se hace **solo cuando una pasarela se cablea de verdad** (F2: `efipay`; F4: `stripe`, `dlocal`, `paypal`). Las pasarelas `a_pedido` no necesitan valor, porque viven en el catálogo.
2. Convertir el enum tocaría la tabla de dinero y ≥10 RPC con GRANT por firma, en una base única con Disk IO limitado, **para ahorrar una línea de SQL por pasarela**. El lado del riesgo no compensa.
3. El trigger de coherencia (sección 3.2) cierra el hueco que justificaba migrar: el catálogo nunca puede declarar «disponible» una pasarela que el enum no soporte.
4. Gatillo para reabrir la decisión: si el enum pasa de ~10 valores, o si se decide una fase de limpieza dedicada de `payments`. Entonces se hace como proyecto propio, por tablas pequeñas primero y `payments` en tandas, nunca dentro de F0.

Lo que sí se corrige sin migración (anotado para F2): el tipo `PaymentProvider` del BFF debe incluir `bold` y el resto; las 9 tablas con `DEFAULT 'wompi'` son una «segunda pasada» ya anunciada en `20260813180537` y es independiente de F0.

## 5. Inventario: dinero y fecha fijos en el código

Conteo real hecho con `grep` el 2026-12-30, **excluyendo** `*.test.*`, `*.snap` y `integrations/supabase/types.ts`. La spec §2 dice «~67 `COP` y ~400 `es-CO`»: los números reales son **mayores**.

### 5.1 Totales

| Patrón | BFF (`bff/src`) | Frontend (`frontend/src`) | Total |
|---|---|---|---|
| Literal `'COP'` / `"COP"` | **48** en 35 archivos | **110** en 79 archivos | **158** |
| Literal `es-CO` | **111** | **445** en 268 archivos | **556** |
| `toLocaleString/DateString/TimeString(` (cualquier locale) | 91 | 394 | 485 |
| `Intl.NumberFormat(` | 32 | 76 | 108 |
| `America/Bogota` fijo | 110 | (incluido en 159 totales entre BFF y frontend, 100 archivos) | ~159 |
| Tests con `'COP'` (BFF) | 51 | — | fuera de la migración, se ajustan al pasar |

Funciones de formato de pesos **duplicadas** (todas distintas, todas atadas a COP): `frontend/src/lib/utils.ts:8` (`formatCurrency`, usada por unos 133 archivos junto con `formatCOP`), `components/reservar/reservarLogic.ts:63`, `components/reservas/reservasApi.ts:357`, `features/herramientas/toolFields.tsx:14` (`cop`), `features/recepcion/config.ts:219`, `lib/api/referidos.ts:185` (`fmtCOP`), `lib/clinical/agenda-extra.ts:90`, `lib/prorationUtils.ts:145`, `lib/store/inventory.ts:333`, `lib/moraSaas.ts:51`, `config/saas-plans.ts:772` (`formatCop(cents)`). Del lado de fechas ya existe un precedente bueno: `bff/src/utils/businessDate.ts` (`DEFAULT_BUSINESS_TZ`, `todayInZone(timeZone)`, `formatDateInZone(d, timeZone)`).

### 5.2 Por área (para planear oleadas)

| Área | `'COP'` | `es-CO` |
|---|---|---|
| Frontend `pages/` | 42 | 205 |
| Frontend `components/` | 28 | 193 |
| Frontend `features/` | 16 | 7 |
| Frontend `hooks/` | 8 | 4 |
| Frontend `lib/` | 16 | 34 |
| Frontend `config/` | 0 | 2 |
| BFF `routes/` | 13 | 15 |
| BFF `services/` | 27 | 84 |
| BFF `jobs/` | 6 | 8 |
| BFF `utils/` | 2 | 4 |

### 5.3 Excepciones legítimas (se quedan en COP; van a la lista de excepciones del gate con su motivo)

- **Cobro de SportMaps a sus propias escuelas (SaaS):** `frontend/src/config/saas-plans.ts`, `lib/moraSaas.ts`, `bff/src/services/saasInvoicing.service.ts`, `saasInvoicePdf.service.ts`, `plataforma-wa-avisos.service.ts`. SportMaps factura en pesos mientras no se decida otra cosa (**Q6**).
- **Pasarelas que solo operan en COP:** `bff/src/services/wompi.service.ts` (5), `bff/src/routes/wompi.ts` (2), `bff/src/services/efipay.service.ts` (1), y el futuro adaptador de Bold. El `'COP'` ahí es una restricción del proveedor, no un supuesto nuestro.
- **Fiscal Colombia (Factus/DIAN):** `bff/src/services/invoicing.service.ts` (2), `electronic_invoices`.
- **Mocks:** `bff/src/services/shipping/mock-provider.ts` (2).

### 5.4 Oleadas propuestas

| Ola | Cuándo | Qué | Por qué en ese orden |
|---|---|---|---|
| **0** | F0/F1, sin tocar llamadas | Crear la función única, el gate y el archivo base de excepciones con las 158 + 556 coincidencias actuales | El gate impide que la deuda crezca desde el día uno |
| **1** | F1 | Lo que ve la familia al pagar: `components/payment/*`, `pages/{MyPayments,AthletePayments,PaymentConfirmation,CobroPublico,ParentCheckout,JoinPlan,JoinSchoolPublic,Shop}Page`, `lib/{paymentAmountError,payments/*,receipt-generator,planChanges,prorationUtils}`, BFF `services/{pagos-escuela.core,estado-cuenta-enlace*,cobro-enlace-publico,mercadopago.service,reservation-payments,paymentFailureEmail}`, `routes/{mercadopago,enrollments,billing-events}`, `jobs/{payment-lifecycle-emails,whatsapp-payment-outcome,acuerdos-de-pago-recordatorios}` | Es donde un símbolo o decimal equivocado cuesta dinero o confianza |
| **2** | F1-F3 | Lo que ve la escuela: finanzas, cobros, reportes, `pages/PaymentsAutomation`, `PaymentReminders`, `lib/api/{payment-reminders,schools}`, BFF `services/{whatsapp-*,receipt-approval,ocr}` y `jobs/{receipt-review-alerts,whatsapp-queue,glosa-notifications}` | Depende de la Ola 1 |
| **3** | F3 | Marketplace/tienda/eventos/organizador/vendor/entrenador/mapas: `pages/{events,organizer,vendor,trainer}/*`, `components/{marketplace,events,organizer,tournaments,teams}`, `hooks/useExplorarGlobal`, `lib/store/*`, `features/herramientas/*` | Tienen su propia moneda por tabla (sección 2.5), requieren decidir moneda del vendedor |
| **4** | F1 en paralelo, por módulo | **Fechas**: `es-CO` y `toLocale*String` (≈485) + `America/Bogota` (≈159) → `formatDate/formatDateTime` con `timeZone` de la escuela | Las fechas dependen de la preferencia de idioma de la persona (F1), no solo de la escuela |

Cada ola es un PR de sustitución mecánica, con el gate bajando el archivo de excepciones (la deuda solo encoge).

### 5.5 Propuesta de función única (sin tocar código todavía)

**Frontend** `frontend/src/lib/regional/format.ts` y **BFF** `bff/src/utils/regional.ts` (que extiende `businessDate.ts`):

```ts
type ContextoRegional = { country: string; currency: string; timezone: string };
const REGIONAL_POR_DEFECTO: ContextoRegional = { country: 'CO', currency: 'COP', timezone: 'America/Bogota' };

formatMoney(monto: number, ctx: ContextoRegional, opts?: { idioma?: string; compacto?: boolean }): string
formatDate(valor: Date | string, ctx: ContextoRegional, opts?: { idioma?: string; estilo?: 'corta'|'larga' }): string
formatDateTime(valor: Date | string, ctx: ContextoRegional, opts?: { idioma?: string }): string
```

Reglas:
1. **La moneda y la zona salen de la escuela; el idioma sale de la persona** (spec §4.1: «el idioma de la persona no cambia la moneda de la escuela»). `Intl.NumberFormat(idioma, { style: 'currency', currency: ctx.currency })`.
2. `REGIONAL_POR_DEFECTO` es el **único** lugar del código donde pueden convivir `'COP'` y `'America/Bogota'` literales (junto con las excepciones del gate). Se usa cuando aún no se conoce la escuela.
3. Decimales: COP, CLP y PYG sin decimales (como hoy: `minimumFractionDigits: 0` en `lib/utils.ts:8`); las demás con los decimales por defecto de la moneda. **[VERIFICAR]** la unidad de almacenamiento (pesos enteros vs centavos): `saas-plans.formatCop(cents)` recibe centavos, mientras que los cobros de escuela parecen venir en unidades; hay que confirmar columna por columna antes de cambiar ninguna llamada.
4. Frontend: hook `useContextoRegional()` que lee `country/currency/timezone` de la escuela activa **[VERIFICAR qué contexto de escuela usa hoy cada página: `useSchoolContext` o equivalente]**. BFF: `getContextoRegional(schoolId)` con caché por petición (los jobs que corren cada minuto **no** deben hacer una consulta por fila: leer el lote con `.in('id', ids)`, regla de Disk IO de `CLAUDE.md`).
5. Los alias `formatCOP`, `formatCop`, `fmtCOP`, `cop` y `formatCurrency` se convierten en envoltorios delgados y deprecados que llaman a `formatMoney` con el contexto por defecto, para migrar por oleadas sin un cambio gigante.

### 5.6 Gate propuesto (impedir volver a escribir `COP`/`es-CO`)

- Script `scripts/verificar-formato-regional.mjs` (el repo ya tiene gates en Node en `scripts/`: `migrations.mjs`, `invariantes-seguridad.mjs`, `verificar-nombres-sin-declarar.mjs`), con `npm run verificar:formato`.
- Busca en `frontend/src` y `bff/src` (excluye `*.test.*`, `*.snap`, `types.ts`): literal `'COP'`/`"COP"`, `es-CO`, `America/Bogota`, y `new Intl.NumberFormat(` / `toLocale*String(` con locale literal.
- **Ratchet**: `scripts/formato-regional-excepciones.json` lista archivo → cantidad permitida (y motivo para las legítimas de 5.3). El script falla si alguna cuenta **sube** o aparece un archivo nuevo, y avisa cuando baja para que se actualice el archivo. Mismo patrón que `tools/estructura-excepciones.json` del repo de QA (solo encoge). El archivo base se genera con las 158 + 556 de hoy.
- Cableado: paso nuevo en `.husky/pre-commit` (junto a `migrations:check`) y en `.github/workflows/ci.yml` (hoy corre `node scripts/migrations.mjs check` en la línea 44). **No** se usa ESLint: el CI actual no bloquea por ESLint (`ci.yml:64`, `|| echo "⚠️ …No bloquea"`).
- Cuando el contador llegue a cero en un área, el archivo de excepciones deja solo las legítimas de 5.3.

## 6. Orden de aplicación, quién aplica, pruebas y reversa

### 6.1 Orden

1. **M1** `schools_pais_moneda_zona` (sola).
2. **M2** `payment_gateway_catalog` (depende de que exista `schools.country`/`currency` solo si se crea la RPC de 3.4).
3. Sin migración de enum en F0 (sección 4).
4. Cada paso: aplicar → verificar (6.4) → siguiente. No se aplican juntas aunque no dependan: DDL sobre `schools` obliga a PostgREST a recargar el esquema y conviene medir una a la vez.

Cuándo aplicar: en horario de poco tráfico; hay `ALTER TABLE` sobre `schools`, que es la tabla más referenciada. El `ADD COLUMN` toma `ACCESS EXCLUSIVE` un instante, sin reescritura. No hay restricción de franja horaria como la de `20260803153549` porque M1 no cambia el día de negocio de nada.

### 6.2 Quién aplica

**Una sola sesión** (regla de `CLAUDE.md`: nunca migraciones en paralelo; cada DDL recarga el esquema de PostgREST). Vía que deja rastro: CLI de Supabase (`supabase db query --remote -f <archivo> --yes`, como se hizo con Bold) o `apply_migration`, **no** el SQL editor. Antes de aplicar, `npm run migrations:new -- <slug>` para reservar versión y commitear `.sql` + `supabase/migrations_ledger.json` juntos (`docs/migrations-workflow.md` §2 y §4). Nota: el `git status` actual ya trae `supabase/migrations_ledger.json` modificado y dos migraciones sin trackear de otra sesión (`20261229120353…`, `20261229175313…`): hay que **comitear solo lo propio** (índice temporal) y confirmar el head del ledger antes de reservar versión.

### 6.3 Pruebas con ROLLBACK en el gemelo local (antes de la base viva)

Usando el gemelo (`npm run qa:twin:up`, `qa:twin:status`, `qa:sql`; el memo del proyecto pide levantar Docker y ensayar con `ROLLBACK`):

1. Cargar M1 dentro de `BEGIN; … ROLLBACK;` y comprobar:
   - Las filas existentes tienen `CO/COP/America/Bogota` (`SELECT count(*) … WHERE country <> 'CO'` = 0).
   - `INSERT` sin las columnas funciona; con `country='co'`, `currency='cop'` o `timezone='Mars/Olympus'` falla.
   - Guard: simular sesión de dueño (`set_config('request.jwt.claims', json_build_object('sub','<uuid>')::text, true)` con `set local role authenticated`): cambiar `timezone` pasa; cambiar `currency` falla 42501 si la escuela tiene `payments` y pasa si no; como `service_role` pasa. (Plantilla de simulación de sesión en `CLAUDE.md`).
2. M2 en `BEGIN; … ROLLBACK;`: `INSERT` de un `provider` inválido falla; `estado='disponible'` para `stripe` falla por el trigger (no está en el enum); como `authenticated` se puede leer y no escribir; como `anon` da 42501; la RPC con un `school_id` ajeno da 42501.
3. Probar los CHECK de arreglos (`countries::text ~ …`); si el gemelo los rechaza, pasar a tabla hija (Q2).
4. Correr el gate de migraciones: `npm run migrations:check`. Correr `npm run seguridad:invariantes` en el gemelo.
5. Medir en el gemelo el tiempo del `ADD COLUMN` sobre `schools` y que ningún trigger de `schools` se dispare (no debería: no hay `UPDATE`).

### 6.4 Verificación en la base viva (después de cada migración)

Solo consultas puntuales por nombre (nada de `list_tables`, `get_advisors` ni listado de funciones):

```sql
select column_name, data_type, column_default, is_nullable
  from information_schema.columns
 where table_schema='public' and table_name='schools'
   and column_name in ('country','currency','timezone');
select count(*) filter (where country='CO' and currency='COP' and timezone='America/Bogota') as ok, count(*) as total from public.schools;
select policyname, roles, cmd, qual from pg_policies where tablename='payment_gateway_catalog';
set local role anon; select count(*) from public.payment_gateway_catalog;   -- debe dar 42501
select prosrc, proacl, proconfig from pg_proc where proname in ('fn_schools_geo_guard','payment_gateways_for_school');
```

### 6.5 `types.ts`

La spec §6 dice «regenerar una sola vez al final del lote». Esta tabla de F0 son dos migraciones, y el árbol de trabajo tiene cambios ajenos. Precedente de Bold: «edición mínima a mano, no regeneración completa (arrastraría 2 semanas de cambios ajenos)» (`pasarela-bold-plan-de-migraciones.md` línea 6). **Recomendación**: editar a mano solo `schools` (Row/Insert/Update: tres campos) y agregar el bloque `payment_gateway_catalog` (+ la función), **una sola vez**, después de aplicar y verificar M2; no regenerar completo salvo que el lote se junte con otras migraciones. **Decisión Q5.**

### 6.6 Reversa

| Migración | Reversa | Cuándo se usa |
|---|---|---|
| M1 | Nueva migración (las aplicadas son inmutables): `DROP TRIGGER … ; DROP FUNCTION … ; ALTER TABLE public.schools DROP COLUMN country, DROP COLUMN currency, DROP COLUMN timezone;`. Segura mientras ningún código lea las columnas. Una vez que F1+ las lean, la reversa exige revertir primero el código | Sin dependientes, trivial |
| M2 | `DROP TABLE public.payment_gateway_catalog CASCADE;` + `DROP FUNCTION` de la RPC y de los triggers | Sin dependientes, trivial |
| Enum | No hay reversa limpia, pero F0 no lo toca | — |

Guardar el SQL de reversa **dentro del comentario de cada migración**, como hacen las migraciones del repo. Por la inmutabilidad, la reversa es una migración nueva posterior, nunca editar la original.

## 7. Riesgos

| # | Riesgo | Mitigación |
|---|---|---|
| R1 | `country`/`currency` quedan con el default `CO/COP` en una escuela que en realidad es de otro país, y nadie lo nota | El onboarding de F6 debe pedir el país; mientras tanto el guard impide que el dueño lo cambie con pagos, y el soporte lo corrige por `service_role`. Reportar escuelas candidatas fuera de CO (ciudades) antes de F3 **[VERIFICAR con datos]** |
| R2 | El guard bloquea a un dueño legítimo que se equivocó de país antes de cobrar | Permitido si no hay `payments`. Con pagos, flujo de soporte con admin de plataforma |
| R3 | `DEFAULT 'COP'` en ~14 tablas (sección 2.5) etiqueta mal una escuela no colombiana | Los insert deben pasar `schools.currency`; agregar a la lista de verificación de F3 |
| R4 | Jobs y RPC SQL asumen «hoy = Bogotá» (`CURRENT_DATE` en 56 migraciones; `20260803153549`) | Función `school_today()` y migración de jobs de cobro/mora antes de abrir la primera escuela fuera de la hora de Bogotá. **Bloquea F3** |
| R5 | Cambiar el tipo `PaymentProvider` en el BFF sin cobertura: 185 menciones, 54 en un snapshot de caracterización | Respetar «pruebas de caracterización de Wompi y MP antes de tocar el núcleo» (spec §6) |
| R6 | El gate de formato rompe el flujo de quien sume un `'COP'` legítimo | El archivo de excepciones tiene motivo y se revisa en el PR |
| R7 | `UPDATE` masivo accidental en `schools` por un backfill futuro dispara 6 triggers | M1 no hace backfill; si en F3 hay que corregir países, hacerlo en tandas de 500 como `20260813180537` |
| R8 | Cada pasarela nueva sigue exigiendo una migración `ADD VALUE` (irreversible) | Aceptado: una línea, standalone; se reabre el debate si el enum supera ~10 valores |
| R9 | Los datos de cobertura de dLocal/Stripe/PayPal sin verificar contaminan el catálogo | No sembrar lo no verificado (3.2) |
| R10 | Mercado Pago de dev apunta a PRODUCCIÓN (spec §6) | Ninguna prueba de F0 hace cobros; el catálogo solo describe |
| R11 | Disk IO: dos DDL sobre `schools` más recarga de esquema | Una sola sesión, una a la vez, sin consultas de sondeo; medir el IO tras cada una |

## 8. Preguntas abiertas

1. **Q1** País en la base: ¿solo forma (`^[A-Z]{2}$`, recomendado) o lista cerrada de los 12 países de la spec?
2. **Q2** Catálogo: ¿arreglos `countries/currencies` en la misma fila (más simple) o tabla hija por país+moneda (más fácil de consultar y de validar)?
3. **Q3** Lectura del catálogo: ¿abierta a cualquier `authenticated` (recomendado) o solo admins de escuela? ¿Hace falta lectura pública (`anon`) antes de F6?
4. **Q4** ¿Se crea la RPC `payment_gateways_for_school` en F0 o se filtra en el BFF?
5. **Q5** `types.ts`: ¿edición mínima a mano (precedente de Bold) o regeneración completa al final del lote?
6. **Q6** SportMaps cobra su SaaS en COP a todas las escuelas, ¿o en la moneda de la escuela? Define si `saas-plans.ts` entra en la migración de formato.
7. **Q7** Unidad de almacenamiento de montos (pesos vs centavos) por tabla. **[VERIFICAR]** antes de la Ola 1.
8. **Q8** ¿Quién aprueba el país de salida (México o Perú, decisión pendiente 1 de la spec)? Define el orden real de las olas 1-3.
9. **Q9** `efipay` en la semilla: ¿`a_pedido` hasta cerrar F2 (propuesto) o `disponible` apenas se cablee?
10. **Q10** ¿Los jobs del BFF deben resolver el contexto regional por escuela en lote? (sí por la regla de N+1; confirmar dónde viven los jobs que hoy formatean por fila: `bff/src/jobs/*`).

## 9. Entregables de F0 que no son migración

- Verificación de cobertura de dLocal Go, Stripe y PayPal (países, aceptan escuelas deportivas, OAuth, comisiones) — alimenta la semilla de M2.
- Archivo base de excepciones y `scripts/verificar-formato-regional.mjs` (sección 5.6).
- Este plan aprobado → recién ahí `npm run migrations:new -- schools_pais_moneda_zona` y `-- payment_gateway_catalog`.
