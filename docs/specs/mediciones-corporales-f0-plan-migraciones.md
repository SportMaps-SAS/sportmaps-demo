# Mediciones corporales — F0: plan de migración (para aprobar)

**Estado:** plan para revisar, 2026-12-10. **No se ha escrito ni aplicado nada.** Las reglas del repo piden plan antes de
código en migraciones, y que una sola sesión aplique.
**Spec madre:** `mediciones-corporales-basculas-y-wearables.md` (§4 modelo, §9 decisiones `D-MED-1…6`).
**Verificado en la base viva el 2026-12-10** (solo lectura: columnas, constraints, índices, triggers, policies, privilegios, funciones).

## 1. Lo que se midió (y cambia el plan)

| # | Hallazgo | Consecuencia |
|---|---|---|
| H1 | `body_metrics`: 3 filas, 2 personas, 1 escuela («Pibe Valderrama», entrenador personal); 2 filas con `school_id` nulo; 1 la registró otra persona (el entrenador) | Radio mínimo. Ver §4 |
| H2 | **`anon` tiene SELECT/INSERT/UPDATE/DELETE** sobre `body_metrics` (grant de tabla). Hoy no se filtra nada porque las policies comparan con `auth.uid()` y para `anon` es NULL, pero **el privilegio está abierto** y es dato de salud | `REVOKE` explícito de `anon` (regla del repo: `anon` sin privilegio salvo flujo público demostrado) |
| H3 | Las 7 policies son `roles {public}` con `auth.uid()` sin envolver | Se reemplazan por `TO authenticated` con `(SELECT auth.uid())` |
| H4 | **El BFF usa `service_role`**: `athlete/training.ts` y `trainer/clients.ts` leen y escriben `body_metrics` saltándose RLS. Solo `ChildProgressPage.tsx` lee con la sesión del usuario | **El consentimiento no se puede garantizar solo con RLS.** Hay que aplicarlo también en el BFF (§5, W1). Es el riesgo real |
| H5 | `PUT /trainer/clients/:id/body-metrics/:metricId` hace `update(req.body)` quitando 4 campos: se pueden cambiar `source`, `client_type`, etc. y no comprueba que la fila sea de `:clientId` | Lista blanca de columnas y filtro por `client_id` (W1) |
| H6 | `POST /trainer/...` guarda `measured_at: new Date().toISOString()` en una columna **date** (Postgres lo trunca; sin hora real) | Se corrige con `measured_ts` (W1) |
| H7 | Una fila tiene `height_cm = 1.70` (metros escritos en una columna de cm) | Un CHECK de rango 50–250 no puede validar esa fila: va `NOT VALID` y se corrige la fila aparte, **con tu OK** (no se edita sola) |
| H8 | `source` solo admite `trainer` / `self`; `client_type` admite `registered` / `child` / `unregistered` pero **no hay FK** (`client_id` apunta a `profiles` o `children` según el tipo) | Se amplía `source`; la integridad de `client_id` se valida en las RPC |
| H9 | El «borrado» de cuenta **anonimiza `profiles` y banea el login**, pero no toca las tablas de negocio (`account-deletion.job.ts`): hoy el peso de una persona que pidió borrar su cuenta **sobreviviría** | Dato de salud → el job debe borrar físicamente sus mediciones (W3). Requisito de F0 |
| H10 | `user_staff_school_ids()` devuelve `uuid[]` y tiene `EXECUTE` para `anon` | Se usa envuelta `= ANY ((SELECT public.user_staff_school_ids())::uuid[])`; no se le toca el grant (no es de este plan) |
| H11 | `profiles` y `children` tienen `date_of_birth` | La RPC de consentimiento decide si quien pide es menor: un menor **no** otorga el consentimiento de sí mismo |

## 2. Qué incluye la migración (una sola, para recargar PostgREST una vez)

Una sola migración con `BEGIN/COMMIT`, creada con `npm run migrations:new -- mediciones_f0_consentimiento_y_rls`, con su
`migrations_ledger.json` en el mismo commit. Aplicarla con una sola sesión, por `npx supabase db query --remote --yes -f`
(nunca `db push`), y al final registrar la versión en `schema_migrations`.

### 2.1 Columnas nuevas en `body_metrics` (aditivas; `ChildProgressPage` no se rompe)

```sql
ALTER TABLE public.body_metrics
  ADD COLUMN IF NOT EXISTS measured_ts timestamptz,
  ADD COLUMN IF NOT EXISTS confidence  numeric(3,2),
  ADD COLUMN IF NOT EXISTS condition   text,
  ADD COLUMN IF NOT EXISTS voided_at   timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by   uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS external_id text;

ALTER TABLE public.body_metrics DROP CONSTRAINT body_metrics_source_check;
ALTER TABLE public.body_metrics ADD CONSTRAINT body_metrics_source_check CHECK (source IN
  ('self','trainer','scale_photo','health_connect','apple_health','device_api','import'));
ALTER TABLE public.body_metrics
  ADD CONSTRAINT body_metrics_condition_check  CHECK (condition IS NULL OR condition IN ('ayunas','post_entreno','otro')),
  ADD CONSTRAINT body_metrics_confidence_check CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  -- NOT VALID: la fila con estatura 1.70 (H7) no pasaría; se corrige aparte y luego se valida.
  ADD CONSTRAINT body_metrics_weight_range  CHECK (weight_kg    IS NULL OR weight_kg    BETWEEN 10 AND 300) NOT VALID,
  ADD CONSTRAINT body_metrics_height_range  CHECK (height_cm    IS NULL OR height_cm    BETWEEN 50 AND 250) NOT VALID,
  ADD CONSTRAINT body_metrics_fat_range     CHECK (body_fat_pct IS NULL OR body_fat_pct BETWEEN 2  AND 70)  NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_body_metrics_external
  ON public.body_metrics (client_id, source, external_id) WHERE external_id IS NOT NULL;
```

`NOT VALID` aplica el rango a las filas **nuevas** y editadas desde ya, sin validar las viejas. `VALIDATE CONSTRAINT` se corre
en un paso posterior, cuando la fila H7 esté corregida.

### 2.2 `body_metric_consents` y sus RPC

```sql
CREATE TABLE public.body_metric_consents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type   text NOT NULL CHECK (subject_type IN ('registered','child')),
  subject_id     uuid NOT NULL,                        -- profiles.id o children.id según subject_type
  school_id      uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  grantor_id     uuid NOT NULL REFERENCES public.profiles(id),
  scope          text[] NOT NULL CHECK (cardinality(scope) > 0 AND scope <@ ARRAY['peso','composicion','recuperacion']),
  policy_version text NOT NULL,
  granted_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz,
  revoked_by     uuid REFERENCES public.profiles(id)
);
CREATE UNIQUE INDEX uniq_body_consent_vigente
  ON public.body_metric_consents (subject_id, school_id) WHERE revoked_at IS NULL;
ALTER TABLE public.body_metric_consents ENABLE ROW LEVEL SECURITY;
```

- **Sin escritura directa:** `REVOKE ALL … FROM anon, authenticated` y solo `GRANT SELECT … TO authenticated`.
  Policy de lectura `TO authenticated`: quien otorgó, el propio adulto y el acudiente del menor.
- **`otorgar_consentimiento_cuerpo(p_subject_type, p_subject_id, p_school_id, p_scope text[], p_policy_version text)`** —
  `SECURITY DEFINER`, `SET search_path = pg_catalog, public, pg_temp`, `GRANT EXECUTE … TO authenticated`, y el gate **adentro**
  (regla del repo: una RPC con un id de escuela/usuario valida el alcance atado a *ese* id):
  1. `registered`: quien llama **es** el sujeto y es **mayor de 18** por `profiles.date_of_birth`; si es menor, rechaza con
     «Pídele a tu acudiente que lo autorice» (menores bajo su acudiente).
  2. `child`: quien llama es `children.parent_id` de ese hijo.
  3. La escuela existe y el sujeto tiene una inscripción **activa** en ella (`enrollments`), o es cliente del entrenador
     personal de esa escuela.
  4. Un consentimiento vigente se **reemplaza** (revoca el anterior y crea el nuevo en la misma transacción).
- **`revocar_consentimiento_cuerpo(p_subject_id, p_school_id)`** — mismo gate (el titular o su acudiente), `revoked_at = now()`.
  Revocar **no borra** lo medido; solo corta el acceso del staff.
- **`body_consent_vigente(p_subject uuid, p_school uuid, p_scope text)`** — helper **que usa una policy** → `SECURITY DEFINER STABLE`,
  `search_path` fijo y **sí** `GRANT EXECUTE … TO authenticated` (si no, 42501 en toda consulta). Sin grant a `anon`.

### 2.3 Policies de `body_metrics` (reemplazo de las 7 actuales)

Todas `TO authenticated` y con `(SELECT auth.uid())`. Se borran las 7 y se crean (en la misma transacción, para no dejar la
tabla sin policies ni con policies mezcladas: **son permisivas y se suman con OR**):

| Policy | Comando | Condición |
|---|---|---|
| `body_metrics_select_own` | SELECT | `client_id = (SELECT auth.uid())` |
| `body_metrics_select_parent` | SELECT | `client_type = 'child' AND client_id IN (SELECT id FROM children WHERE parent_id = (SELECT auth.uid()))` |
| `body_metrics_select_staff` | SELECT | `school_id = ANY ((SELECT public.user_staff_school_ids())::uuid[]) AND (SELECT public.body_consent_vigente(client_id, school_id, 'peso'))` |
| `body_metrics_select_pt` | SELECT | entrenador personal (como hoy, con `get_personal_trainer_school_id` envuelto) **y** consentimiento vigente |
| `body_metrics_insert_own` | INSERT | `client_id = (SELECT auth.uid()) AND recorded_by = (SELECT auth.uid()) AND source IN ('self','scale_photo','health_connect','apple_health')` |
| `body_metrics_insert_parent` | INSERT | `client_type='child'`, hijo de `auth.uid()`, `recorded_by = auth.uid()` (**hoy no existe**: el BFF lo hace con `service_role`) |
| `body_metrics_insert_staff` | INSERT | `source='trainer'`, `school_id` en el alcance staff y consentimiento vigente |
| `body_metrics_update_own` / `_delete_own` | UPDATE / DELETE | `recorded_by = (SELECT auth.uid())` y, en UPDATE, `WITH CHECK` igual (no se puede mover la fila a otra persona) |

Nada usa `user_school_ids()` (incluye padres y atletas). Un `FOR ALL` sin `WITH CHECK` no aparece. Se corre `npm run
migrations:check` (rechaza policies sin envolver desde `20261118163548`).

### 2.4 Privilegios

```sql
REVOKE ALL ON public.body_metrics          FROM anon;
REVOKE ALL ON public.body_metric_consents  FROM anon, authenticated;
GRANT  SELECT ON public.body_metric_consents TO authenticated;
```

## 3. Orden de aplicación

1. **Ahora (sin tocar la base):** aprobar este plan y las decisiones de §6.
2. **Código, antes de la migración** (para que la migración no deje el BFF abriendo datos): W1 (gate de consentimiento y lista
   blanca en `trainer/clients.ts`), W2 (`training.ts`), W3 (job de borrado). Con pruebas. En develop.
3. **Migración** (una sesión, en horario tranquilo, ver el límite de Disk IO del repo): aplicar el archivo y registrarlo.
4. **Verificación** (§4).
5. Corregir la fila de estatura 1.70 **con tu OK** y correr `VALIDATE CONSTRAINT` de los tres rangos.
6. Regenerar `types.ts` **una sola vez**, al final.

## 4. Radio y verificación

**Radio (medido):** 3 filas, 2 personas, 1 escuela de entrenador personal (más 2 filas sin escuela, solo del propio
deportista). Al aplicar, el entrenador **deja de ver** la fila de esa escuela hasta que la persona dé su consentimiento
(no se hace backfill: el consentimiento tiene que ser expreso). No hay escuelas de equipo con datos que perder.

**Verificación (simulando sesiones, como pide `CLAUDE.md`):**
```sql
select set_config('request.jwt.claims', json_build_object('sub','<uuid>')::text, true);
set local role authenticated;  select count(*) from public.body_metrics;     -- cada rol: dueño, acudiente, staff sin consentimiento, staff con consentimiento, otra escuela
set local role anon;           select count(*) from public.body_metrics;     -- debe dar 42501
```
- Casos: (a) deportista ve lo suyo; (b) acudiente ve el hijo; (c) staff **sin** consentimiento = 0 filas; (d) staff **con**
  consentimiento = solo su escuela; (e) staff de otra escuela = 0; (f) `anon` = 42501; (g) un menor con cuenta propia no
  puede otorgar consentimiento; (h) revocar corta el acceso de inmediato; (i) un `UPDATE` no puede cambiar `client_id`.
- `npm run seguridad:invariantes` sin críticos, y `select policyname, roles, qual, with_check from pg_policies where
  tablename in ('body_metrics','body_metric_consents')` para confirmar que **no quedó ninguna policy vieja** (trampa nº 1).
- Probar las 3 pantallas que leen la tabla: `ChildProgressPage`, `/training/body-metrics`, `/trainer/clients/:id/body-metrics`.

## 5. Cambios de código que acompañan (sin migración)

| # | Dónde | Qué |
|---|---|---|
| **W1** | `bff/src/routes/trainer/clients.ts` (rutas de `body-metrics`) | Antes de leer o escribir: comprobar `body_consent_vigente` del cliente en `req.schoolId`; si no hay, responder 403 con mensaje claro («El deportista aún no autoriza compartir sus mediciones»). `PUT`: lista blanca de columnas (peso, estatura, % grasa, masa muscular, perímetros, notas, condición) y filtrar también por `client_id = :clientId`. `POST`: `measured_at` como fecha (`YYYY-MM-DD`) y `measured_ts` con la hora real |
| **W2** | `bff/src/routes/athlete/training.ts` | `POST` acepta `measured_ts`, `condition`; valida rangos antes de insertar; el `GET` excluye `voided_at IS NOT NULL`. El peso que usa el cálculo de calorías (línea ~828) toma la última pesada **no anulada** |
| **W3** | `bff/src/jobs/account-deletion.job.ts` | Al anonimizar a un usuario, **borrar físicamente** sus filas de `body_metrics` (como `client_id` y las de sus hijos si pidió borrar la cuenta del acudiente), y las de `body_metric_consents` como sujeto o grantor. Con prueba. Es un dato de salud: no puede sobrevivir al borrado |
| **W4** | RPC `otorgar_/revocar_consentimiento_cuerpo` y una pantalla mínima | El texto del consentimiento y `policy_version` salen de la política de privacidad actualizada (requisito legal de F0). La pantalla completa «Mi cuerpo» es F1 |
| **W5** | `ficha-tecnica-global.md` | Corregir D9 según `D-MED-1`: el peso y la estatura se leen de `body_metrics` |

## 6. Decisiones que necesito de ti antes de escribir la migración

| # | Decisión | Recomendación |
|---|---|---|
| **P1** | Corregir la fila con estatura `1.70` (¿es 170 cm?) para poder validar el rango | Sí, a `170`, **si confirmas que es de un caso de prueba o que son 170 cm**; si no se conoce, se deja la fila como está y el rango queda `NOT VALID` |
| **P2** | ¿El staff pierde el acceso a las 3 filas actuales hasta que haya consentimiento? | Sí (no hay backfill de consentimientos: tienen que ser expresos) |
| **P3** | Edad de corte para dar consentimiento por uno mismo | **18** (por `date_of_birth`); menores van por su acudiente |
| **P4** | Alcance del consentimiento por escuela | Tres ámbitos (`peso`, `composicion`, `recuperacion`); F0 solo usa `peso` y `composicion` |
| **P5** | Texto legal del consentimiento y actualización de la política de privacidad | **Lo redacta Claude como borrador; lo aprueba el asesor legal** antes de abrir F1. La migración puede aplicarse antes, pero ninguna pantalla pide consentimientos sin ese texto |

## 7. Reversa

- La migración es aditiva salvo el reemplazo de las policies y el `REVOKE` de `anon`. **Reversa:** una migración nueva (nunca se
  edita la aplicada) que recrea las 7 policies originales y el grant a `anon` (los textos exactos quedan en la sección 2.3 de
  la migración original y en este plan). No se espera usarla: `anon` no tiene un flujo público sobre esta tabla.
- Las columnas nuevas son `NULL`-ables y no rompen a ningún lector.
- Si W1/W2 no están desplegados cuando se aplica la migración, el BFF **sigue funcionando** (usa `service_role`), solo sin el
  gate de consentimiento: por eso el código va **primero** (paso 2 del orden).

## 8. Qué no se hace sin tu aprobación

- Escribir la migración (esperar tu «apruebo» a §6).
- Aplicarla a la base compartida.
- Corregir filas de datos reales (P1).
- Pedir consentimientos a usuarios (P5).
