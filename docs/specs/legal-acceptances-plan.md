# Plan: registro de aceptación legal (`legal_acceptances`) y reaceptación bloqueante

Estado: **borrador para revisión. No hay migración escrita ni aplicada.** El SQL de la sección 4 es texto de propuesta: no está en `supabase/migrations/`. Cubre las tareas 0.2 y 0.3 de `docs/plan-v2-mcp-efipay-2026-12-16.md`. Reglas del repo que aplican: plan antes de código en migraciones, una sola sesión aplica DDL, `types.ts` se regenera una vez al final, se trabaja en `develop`.

Hasta que esto esté en producción, la política y los términos **no pueden afirmar** que se guarda IP, versión ni reaceptación (ya están quitados del texto v3.0).

---

## 1. Qué hay hoy (verificado en el código)

### 1.1 Versión duplicada
- `frontend/src/pages/PrivacyPage.tsx:31` → `const VERSION = '3.0';` (y `FECHA` en la línea 32). Se pinta en líneas 87 y 603.
- `frontend/src/pages/TermsPage.tsx:25` → `const VERSION = '3.0';`. Se pinta en líneas 78 y 435.
- Dos constantes locales, no exportadas, sin ninguna prueba que las ate. Nada más en el repo las lee.
- Las rutas: `frontend/src/App.tsx:412-415` (`/terminos-y-condiciones`, `/politica-de-privacidad`; `/terms` y `/privacy` redirigen).

### 1.2 Dónde se «acepta» hoy (solo una casilla, sin rastro)
| Sitio | Archivo y línea | Qué hace |
|---|---|---|
| Registro principal | `frontend/src/pages/RegisterPage.tsx:83` (zod `acceptTerms`), `:1013-1022` (casilla y enlaces), `:397` (`signUp(...)`) | La casilla solo valida en el cliente; no se guarda |
| Registro deportista | `frontend/src/components/pages/AthleteRegister.tsx:41-42`, `:321`, `:341` | Dos casillas (`acceptTerms`, `acceptPrivacy`), solo cliente |
| Registro entrenador | `frontend/src/components/pages/CoachRegister.tsx:42-43`, `:390`, `:410` | Ídem |
| Registro escuela | `frontend/src/components/pages/SchoolRegister.tsx` | Tiene aceptación (aparece en el barrido); verificar líneas al implementar |
| Modales de auth | `frontend/src/components/explore/AuthModal.tsx:97`, `EnrollmentAuthModal.tsx:114` | Llaman `signUp` del contexto; **verificar si tienen casilla** |
| Registros directos a Supabase | `JoinPlanPage.tsx:112`, `JoinSchoolPublicPage.tsx:326`, `JoinTeamPage.tsx:166` | Llaman `supabase.auth.signUp` sin pasar por `AuthContext.signUp`; **verificar casilla** |
| Google | `frontend/src/contexts/AuthContext.tsx:533-539` (`signInWithGoogle`) | **No hay casilla**: la persona entra a una cuenta nueva sin aceptar nada |

El `signUp` central está en `AuthContext.tsx:469-505` y arma el `data` con `buildSignupMetadata(...)` (línea 479). El `signIn` está en `:508`. El `AuthProvider` envuelve la app en `App.tsx:360`.

### 1.3 BFF
- El IP real detrás de Cloudflare + Render ya tiene helper: `storeClientIp` en `bff/src/middlewares/storeRateLimit.ts:32` (usa `CF-Connecting-IP` y cae a `req.ip`). Reutilizarlo; no inventar otro.
- **Trampa:** `requireAuth` (`bff/src/middlewares/authMiddleware.ts:84`) arma `req.user` **junto con la membresía de escuela** (`school_members` activa, líneas ~205-222). Una persona recién registrada (atleta, acudiente) puede no tener membresía y recibiría 403. El endpoint de aceptación debe usar `requireBasicAuth` (`:62`, validar que solo comprueba el JWT) o una variante que no exija escuela. Además `app.use('/api/v1', requireOperationalSchool)` (`bff/src/index.ts:377`) hay que revisar que deje pasar al que no tiene escuela; la salida más segura es montar el router **fuera de `/api/v1`**, como `favoritosRoutes` (`index.ts:473`, `/api/favoritos`).
- Existe `security_audit_log` (migración `20260415000001_security_hardening_phase2.sql:202`) pero su `action` es un CHECK cerrado y mezcla otros fines; **no** se reutiliza para aceptaciones (otra retención, otra consulta, otra RLS).

---

## 2. Diseño en una frase

Tabla **append-only** `legal_acceptances`, que escribe solo el BFF con `service_role` y lee cada usuario la suya. La versión vigente vive en **un solo módulo por lado** (frontend y BFF) atados por una prueba. Se registra al crear la cuenta y, cuando sube la versión, un **modal bloqueante** en el siguiente inicio de sesión que registra la nueva fila.

Decisión de fondo: **no se hace backfill** marcando a los usuarios existentes como si hubieran aceptado la v3.0. Eso sería fabricar evidencia. Todos reaceptan una vez (sección 7, radio).

---

## 3. Modelo de datos

Tabla `public.legal_acceptances`

| Columna | Tipo | Reglas |
|---|---|---|
| `id` | `uuid` | PK, `default gen_random_uuid()` |
| `user_id` | `uuid NOT NULL` | FK a `public.profiles(id)` (regla del repo: no a `auth.users`). Ver decisión D1 sobre `ON DELETE` |
| `document` | `text NOT NULL` | CHECK `IN ('terms','privacy')` (text + CHECK, no `CREATE TYPE`) |
| `version` | `text NOT NULL` | CHECK formato `^[0-9]+\.[0-9]+$` (hoy `'3.0'`) |
| `accepted_at` | `timestamptz NOT NULL` | `default now()` |
| `channel` | `text NOT NULL` | CHECK `IN ('signup','signup_google','reaccept_login','invitation','support')` |
| `ip` | `inet` | Nullable. IP real vía `storeClientIp` |
| `user_agent` | `text` | Nullable, CHECK `char_length <= 400` |
| `school_id` | `uuid` | Nullable, FK a `public.schools(id)` `ON DELETE SET NULL`. Contexto en que aceptó (importa para el Anexo A: quien acepta por la escuela debe ser owner/admin). **Verificar nombre de tabla** |
| `as_guardian` | `boolean NOT NULL default false` | `true` si la persona declaró aceptar además como representante legal de menores a su cargo (Política §6) |
| `meta` | `jsonb NOT NULL default '{}'` | CHECK `jsonb_typeof(meta) = 'object'` y tamaño acotado. Para app version, plataforma (web/Capacitor) |

Restricciones e índices
- `UNIQUE (user_id, document, version)`: idempotencia. Reintentos y doble clic no duplican. La primera aceptación de esa versión es la evidencia; las siguientes se ignoran (`ON CONFLICT DO NOTHING`).
- Índice `legal_acceptances_user_doc_idx` en `(user_id, document, accepted_at DESC)`: cubre la consulta del login. El UNIQUE ya cubre `(user_id, document, version)`; aun así se deja el segundo porque la consulta del gate pide «versiones aceptadas del usuario» y ordena por fecha. Si se quiere un solo índice, basta el UNIQUE (decisión menor D4).
- Sin índice por `ip`.

Append-only: trigger `BEFORE UPDATE` que lanza excepción (la evidencia no se edita). `DELETE` solo por cascada/soporte con `service_role`.

### Decisiones abiertas (para ti y el abogado)
- **D1 – borrado de usuario.** Hay «borrado total de usuario» en el producto. Opciones: (a) `ON DELETE CASCADE` (se va con la cuenta; coherente con el derecho de supresión, pierdes la prueba), (b) `ON DELETE SET NULL` con `user_id` nullable y un `user_ref` hash para conservar la prueba anonimizada, (c) `RESTRICT` (rompería el borrado total: **no**). Se propone **(a)** en el SQL; confirmar con el abogado si conviene conservar prueba por el plazo de prescripción de reclamos.
- **D2 – retención de IP.** La IP es dato personal. Proponer conservarla mientras la cuenta exista, y que el abogado fije si se anula a los N años.
- **D3 – qué se guarda del texto.** Solo la versión (`'3.0'`). Si el abogado quiere poder demostrar el texto exacto, guardar el hash del texto o archivar cada versión en `docs/legal/versiones/` (fuera de alcance aquí).
- **D4 – índice duplicado** (ver arriba).

---

## 4. SQL propuesto (solo texto; NO es un archivo de migración)

Cuando se apruebe: `npm run migrations:new -- legal_acceptances`, pegar esto en el `.sql` generado, commitear junto a `supabase/migrations_ledger.json`, ensayar con ROLLBACK en el gemelo local y aplicar por CLI/`apply_migration` (no por el SQL editor). `types.ts` se regenera una sola vez al final del lote.

```sql
-- legal_acceptances: evidencia auditable de aceptación de Términos y Política.
-- Escribe SOLO el BFF (service_role). Cada usuario lee SOLO las suyas.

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

-- Append-only: la evidencia no se edita.
CREATE OR REPLACE FUNCTION public.legal_acceptances_no_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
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
```

### 4.1 RLS línea por línea
| Línea | Qué hace | Por qué |
|---|---|---|
| `ENABLE ROW LEVEL SECURITY` | La tabla deja de ser legible por defecto para quien no tenga policy | Sin esto, el GRANT SELECT daría todas las filas |
| `FOR SELECT` | La policy solo aplica a lecturas | No existe policy de escritura, así que `INSERT/UPDATE/DELETE` desde cliente fallan por RLS y además no hay GRANT |
| `TO authenticated` | No alcanza a `anon` | Una policy sin `TO` aplica a `public`; `anon` no tiene sentido aquí |
| `USING (user_id = (SELECT auth.uid()))` | Solo tus filas; `auth.uid()` **envuelto** en `SELECT` | Pelado se evalúa por fila (regla del repo; `migrations:check` lo rechaza desde `20261118163548`) |
| (sin policy `ALL`) | No hay `FOR ALL` | Evita la trampa I3 (`FOR ALL` sin `WITH CHECK`) |
| (sin `user_school_ids()`) | Ninguna policy usa helpers de escuela | Evita I2: padres y atletas entrarían a escribir |
| `service_role` | Salta RLS | Es el único escritor (BFF); el gate vive en el código del endpoint |

No hay helper en la policy, por tanto no hay `GRANT EXECUTE` que pedir para RLS. No hay RPC en esta fase, así que no hay `SECURITY DEFINER` nuevo con `EXECUTE` por decidir.

### 4.2 Invariantes `invariantes_seguridad()`
| | Cómo se cumple |
|---|---|
| **I1** (tabla privada legible sin sesión) | Sin policy para `anon`, sin `GRANT` a `anon`, sin `USING(true)` |
| **I2** (escritura con `user_school_ids()`) | No hay policy de escritura; el único escritor es `service_role` |
| **I3** (`FOR ALL` sin `WITH CHECK`) | No hay `FOR ALL` |
| **I4** (`SECURITY DEFINER` sin `search_path`) | La única función es `SECURITY INVOKER` con `SET search_path = pg_catalog, public, pg_temp` |

Verificación posterior a aplicar: `npm run seguridad:invariantes` y `select policyname, roles, qual, with_check from pg_policies where tablename = 'legal_acceptances'` (una sola fila, SELECT, `authenticated`). Prueba definitiva: `set local role anon; select count(*) from public.legal_acceptances;` debe fallar con 42501.

---

## 5. Constante de versión compartida

Problema: la versión está duplicada (1.1). Propuesta:

1. **Frontend:** `frontend/src/lib/legalVersions.ts` (nuevo)
   ```ts
   export const LEGAL_DOCS = ['terms', 'privacy'] as const;
   export type LegalDoc = typeof LEGAL_DOCS[number];
   export const LEGAL_VERSIONS: Record<LegalDoc, string> = { terms: '3.0', privacy: '3.0' };
   export const LEGAL_FECHAS:   Record<LegalDoc, string> = { terms: '16 de diciembre de 2026', privacy: '16 de diciembre de 2026' };
   ```
   `TermsPage.tsx:25` y `PrivacyPage.tsx:31-32` importan de ahí y borran sus `const VERSION`/`FECHA`. Se pueden versionar por separado (los dos documentos no siempre cambian juntos).
2. **BFF:** `bff/src/config/legal-versions.ts` (nuevo) con la misma tabla. El BFF **valida** que la versión recibida coincide con la vigente: no acepta versiones arbitrarias del cliente.
3. **Prueba de paridad:** un test de vitest (en el BFF o en la raíz) que lee ambos archivos y falla si difieren. Así «subir de versión» = editar los dos archivos + el texto, y el CI avisa si falta uno.
4. Subir de versión (p. ej. `3.1`) **fuerza** la reaceptación de ese documento. Un cambio solo tipográfico no debe subir versión (regla editorial para el abogado: sube versión solo si cambia finalidades, proveedores, derechos o cláusulas).

---

## 6. BFF: endpoint para registrar

Sin RPC (menos objetos en el catálogo, que es lo que más quema Disk IO). El BFF hace el insert con `service_role`.

`POST /api/legal/acceptances` (router nuevo `bff/src/routes/legal-acceptances.routes.ts`, montado junto a `favoritos`, `bff/src/index.ts` cerca de la línea 473, con `generalLimiter`)

- Auth: `requireBasicAuth` (JWT válido, **sin** exigir escuela). `user_id` sale **siempre** de `req.user.id`, nunca del body.
- Body (zod estricto):
  `{ documents: ('terms'|'privacy')[] (1–2, sin repetidos), versions: { terms?: string, privacy?: string }, channel: 'signup'|'signup_google'|'reaccept_login'|'invitation', as_guardian?: boolean, school_id?: uuid, meta?: { app?: string, platform?: string } }`
- Reglas:
  1. Cada versión debe ser **igual a la vigente** del BFF; si no, `409 { error: 'version_desactualizada', vigentes }` (el cliente recarga y vuelve a mostrar).
  2. `channel = 'signup_google'` solo si el proveedor del usuario es Google (verificar `app_metadata.provider`); `signup`/`reaccept_login` no restringen.
  3. `school_id`, si viene, debe corresponder a una membresía activa del usuario (consulta con `.eq('profile_id', userId).eq('school_id', id)`), si no se descarta con 400.
  4. IP = `storeClientIp(req)`; user agent = `req.headers['user-agent']` truncado a 400; ambos solo del servidor.
  5. Insert de las dos filas en **una sola sentencia** `upsert(rows, { onConflict: 'user_id,document,version', ignoreDuplicates: true })` (atómico, idempotente, sin N+1).
  6. Respuesta `200 { aceptadas: [...], pendientes: [] }`; nunca eco de IP.
- Rate limit propio bajo (p. ej. 10/min por usuario); es un endpoint de baja frecuencia.
- `GET /api/legal/acceptances/status` es opcional: el frontend puede leer sus filas directo con el cliente de Supabase gracias a la policy `select_own` (menos código y sin pasar por el BFF). Se propone **leer directo** (`supabase.from('legal_acceptances').select('document,version')`) y escribir por BFF.

**Registro con confirmación por correo:** `supabase.auth.signUp` puede no devolver sesión, y entonces no hay JWT para llamar al BFF en ese momento. Solución en dos tiempos:
- En el `signUp` se agrega a la metadata `legal: { terms: '3.0', privacy: '3.0', accepted_at, as_guardian }` (vía `buildSignupMetadata`, llamado en `AuthContext.tsx:479`). Es **declarativo del cliente**, no es la evidencia.
- En la primera sesión, el hook `useLegalGate` (sección 7) ve que no hay fila, y si `user.user_metadata.legal` coincide con la versión vigente y la cuenta tiene menos de 7 días, llama al endpoint con `channel: 'signup'`; la IP/UA quedan del **primer inicio de sesión**, no de la pantalla de registro. Si no coincide, muestra el modal. Dejar esto dicho al abogado: la IP es la de la primera sesión.
- Si hay sesión inmediata (sin confirmación de correo), el registro llama al endpoint en el acto.

---

## 7. Frontend: reaceptación bloqueante en login

### 7.1 Componentes nuevos
- `frontend/src/lib/legalVersions.ts` (sección 5).
- `frontend/src/hooks/useLegalAcceptanceStatus.ts`: con `user` del `useAuth()`, lee `legal_acceptances` (propias), compara contra `LEGAL_VERSIONS` y devuelve `{ pendientes: LegalDoc[], loading }`. Cache en `sessionStorage` por `userId+versión` para no consultar en cada navegación (una consulta por sesión; con el índice, costo despreciable en IO).
- `frontend/src/components/legal/ReaceptacionLegalGate.tsx`: modal bloqueante (`Dialog` sin cierre por clic fuera ni Esc), texto «Actualizamos nuestros Términos y la Política de Privacidad (versión X)», enlaces a `/terminos-y-condiciones` y `/politica-de-privacidad` (nueva pestaña), una casilla por documento pendiente, casilla adicional «Declaro además que actúo como representante legal de los menores que registre» si la persona tiene hijos/escuela, botón «Aceptar y continuar» (llama al endpoint) y «Cerrar sesión» como única salida.

### 7.2 Puntos del frontend a tocar (archivo y línea reales al día de hoy)
| Cambio | Archivo : línea |
|---|---|
| Montar `<ReaceptacionLegalGate />` dentro de `AuthProvider` y `BrowserRouter` | `frontend/src/App.tsx` ~`:360-372` (junto a `<IdleTimer />`, `<UpdateBanner />`) |
| Exceptuar las rutas legales y públicas para que se pueda **leer** antes de aceptar | Dentro del Gate: no bloquear si la ruta es `/terminos-y-condiciones`, `/politica-de-privacidad` (`App.tsx:412-415`) |
| Importar versión/fecha compartida | `TermsPage.tsx:25`, `PrivacyPage.tsx:31-32` (y sus usos `:78`, `:87`, `:435`, `:603`) |
| Agregar `legal` a la metadata de registro | `AuthContext.tsx:469-482` (+ `buildSignupMetadata`) |
| Llamar al endpoint tras el registro con sesión | `RegisterPage.tsx:397` (después de `signUp`) y los registros de la tabla 1.2 |
| Casilla faltante en Google | `AuthContext.tsx:533` (`signInWithGoogle`): no hay casilla; **el modal cubre este caso** (primera sesión sin fila) y, además, texto de aviso bajo el botón de Google en `LoginPage.tsx`/`RegisterPage.tsx` («Al continuar aceptas…») |
| Registros directos a Supabase sin pasar por el contexto | `JoinPlanPage.tsx:112`, `JoinSchoolPublicPage.tsx:326`, `JoinTeamPage.tsx:166`: añadir la misma metadata `legal` y casilla si no la tienen |
| Casillas existentes de escuela/atleta/entrenador | `AthleteRegister.tsx:321,341`, `CoachRegister.tsx:390,410`, `SchoolRegister.tsx` (verificar): guardar que se marcaron y de qué versión (`LEGAL_VERSIONS`), no solo `true` |

### 7.3 Reglas de comportamiento
- **Feature flag** `VITE_LEGAL_REACCEPT_ENABLED` (apagado por defecto): se puede desplegar el código, medir y encender. Hay que apagarlo para publicar la v3.0 sin ver el modal antes de que el endpoint exista en prod.
- **No bloquear sin red:** el modo offline (`OFFLINE_ENABLED`, `AuthContext.tsx:427`) arranca desde copia local; si no se puede consultar ni escribir, no bloquear la sesión sino reintentar (anotar riesgo: una sesión offline larga no verá el modal).
- **Orden** frente a otros bloqueos (elección de rol `needsRoleChoice`, onboarding): el modal legal va **primero** (nada se hace sin aceptar). Verificar que no compite con `WelcomeModal`/`InvitationBanner`.
- **Un login = un modal**, no uno por pestaña: la aceptación en una pestaña invalida el cache de las demás (evento `storage`).
- **App nativa (Capacitor/PWA instalada):** versiones viejas del cliente no traen el modal. En esta fase el bloqueo es **solo de cliente**; el control en servidor (rechazar acciones sensibles sin aceptación vigente) se deja como fase 2 y requiere decisión de producto.

---

## 8. Menores y acudientes

- La Política dice que los menores **no tienen cuenta propia** (PrivacyPage.tsx ~línea 107). La aceptación la hace el adulto; `as_guardian = true` deja constancia de que además declaró actuar como representante legal.
- Si existe una cuenta de menor (hay notas de cuentas propias de menores que se pasan al acudiente, `feedback_menores_bajo_acudiente`), **no se le muestra el modal**: se redirige al flujo de acudiente. No guardar aceptaciones hechas por un menor como válidas; excluirlas en el gate (usar la fecha de nacimiento de `profiles`/`date_of_birth`, `supabase/migrations/20260217000001_schema_refactored.sql:149`) y registrar el caso para producto.
- La aceptación de los Términos **no sustituye** la autorización del representante legal que la escuela debe obtener al matricular (Anexo A.3 y A.7): para eso es la plantilla `docs/legal/plantilla-autorizacion-acudientes.md`. Tampoco prueba que una escuela tenga esa autorización: eso es de la escuela, por contrato.
- El Anexo A obliga a la **escuela como Cliente**: la persona que acepta al crear la escuela debería ser owner/admin. Para el personal invitado (entrenadores, staff) la aceptación es como **usuario**, no como representante de la escuela. Por eso se guarda `school_id` y el rol se puede consultar con `school_members` al auditar; no se guarda el rol dentro de la fila (cambia con el tiempo).

---

## 9. Pruebas

SQL (ensayo en el gemelo local con `ROLLBACK`, no en la base viva)
1. `anon` no lee: `set local role anon; select count(*) from public.legal_acceptances;` debe dar 42501.
2. `authenticated` con `sub = A` ve solo sus filas; con `sub = B` ve cero de A (simulando `request.jwt.claims`).
3. `authenticated` no puede `INSERT`, `UPDATE`, `DELETE` (42501).
4. `service_role` inserta; segundo insert igual con `ON CONFLICT DO NOTHING` no duplica; `UPDATE` falla por el trigger.
5. CHECK: `document='x'`, `version='3'`, `channel='x'`, `meta` no objeto, `user_agent` de 401 caracteres, todos fallan.
6. `npm run migrations:check` y `npm run seguridad:invariantes` limpios.

BFF (vitest)
7. Sin token: 401. Token válido sin escuela: 200 (no 403).
8. `user_id` del body se ignora; se escribe `req.user.id`.
9. Versión vieja → 409; versión desconocida o documento repetido → 400; idempotencia (dos POST iguales = 2 filas, no 4).
10. IP sale de `CF-Connecting-IP`, con `req.ip` de respaldo (reutilizar casos de `storeRateLimit.test.ts`).
11. `school_id` ajeno al usuario → rechazado.
12. Paridad de versiones frontend/BFF.

Frontend (vitest + Testing Library)
13. Gate: sin filas → muestra modal y no deja navegar; con filas vigentes → no renderiza; versión subida → solo pide el documento cambiado.
14. Exento en `/terminos-y-condiciones` y `/politica-de-privacidad`.
15. Offline: no bloquea.
16. Botón deshabilitado hasta marcar las casillas; error del endpoint deja el modal abierto.
17. Registro: `signUp` incluye la metadata `legal` con la versión vigente.

Manual / QA real (no solo unitarias)
18. Escuela nueva con correo, con Google, entrenador por invitación, acudiente por enlace de escuela (`JoinSchoolPublicPage`), atleta por `JoinPlanPage`: en todos queda una fila por documento.
19. Subir `LEGAL_VERSIONS.terms` a `3.1` en una rama de prueba: solo pide Términos.

---

## 10. Riesgos y radio

| Riesgo | Detalle | Mitigación |
|---|---|---|
| **Todos los usuarios existentes verán el modal** | No hay filas previas; es el 100 % de las cuentas activas, incluidas escuelas en horario de operación (ej. un entrenador tomando asistencia en cancha) | Flag apagado → encender en una escuela piloto → luego todos; anunciar por correo/WhatsApp antes; modal ligero que se resuelve en un clic; no bloquear en horario crítico si el abogado lo permite |
| Entrenadores/staff en dispositivos compartidos o kioscos | El bloqueo puede frenar la toma de asistencia | Verificar kioscos y flujos sin cuenta (ADMS, bridge, bot de WhatsApp: no pasan por este modal) |
| Usuarios que nunca vuelven a iniciar sesión | Sin evidencia de aceptación v3.0 | Es esperable; la política dice que cambios sustanciales se avisan por aviso/correo. Decidir con el abogado si basta |
| Falsa evidencia | Backfill marcando todo como aceptado | **Descartado** (sección 2) |
| Registro con confirmación por correo | La IP guardada es la de la primera sesión, no la del formulario | Documentarlo y dejar la metadata `legal` como respaldo declarativo |
| Escritura masiva el día del lanzamiento | Pico de inserts | Insert de 2 filas por usuario, una sola vez; despreciable para Disk IO, pero encender por tandas |
| Fuga de IP | Dato personal en una tabla | RLS solo-propias, sin policy de admin; consulta de soporte por `service_role` y con registro; D2 de retención |
| Borrado de usuario | `ON DELETE CASCADE` borra la prueba | Decisión D1 |
| Menor con cuenta propia ve el modal | Aceptación inválida | Gate lo excluye (sección 8) |
| `requireAuth` exige escuela | Atleta/acudiente nuevo recibiría 403 | Usar `requireBasicAuth` y montar fuera de `/api/v1` (sección 1.3) |
| App instalada con versión vieja | No ve el modal | Fase 1 solo cliente; fase 2 control en servidor |
| Texto de la Política | Hoy no afirma IP/versión/reaceptación | Cuando 0.2 y 0.3 estén **en producción**, afirmarlo en v3.x (sube versión y reabre el modal, planificarlo en el mismo despliegue) |

Radio de la migración en sí: tabla nueva sin dependientes; no toca policies existentes ni funciones de RLS; una sola sentencia DDL de tabla + una función de trigger → una recarga de esquema de PostgREST. Aplicar en una sola sesión, sin migraciones en paralelo, y no usar `list_tables`/`get_advisors` para verificar (usar `pg_policies` filtrando por nombre).

---

## 11. Orden de trabajo propuesto (una rama, todo de corrido, revisión al final)

1. Aprobar este plan y las decisiones D1–D4.
2. `legalVersions.ts` (front y BFF) + prueba de paridad + refactor de las dos páginas. Sin riesgo.
3. Migración (ensayo local con ROLLBACK, luego aplicar una sola vez) + `seguridad:invariantes`.
4. Endpoint BFF + tests.
5. Hook, modal y montaje en `App.tsx`, con flag apagado.
6. Metadata `legal` en los registros de la tabla 1.2.
7. QA real con las cuentas de prueba; encender el flag en piloto.
8. Publicar v3.0 (cuando 0.1 esté listo) y afirmar el registro en la Política v3.x.
