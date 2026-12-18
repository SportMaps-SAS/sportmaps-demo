# Documentos y firmas (ROADMAP #30) — diseño de datos y auditoría técnica

**Versión:** 0.2 · **Estado:** borrador para revisión · **Fecha:** 2026-12-17 (v0.1: 2026-10-23) · **Alcance:** solo datos, seguridad y pruebas. No hay migraciones escritas ni nada aplicado (regla del repo: plan antes de código).
**Fuentes medidas en la base viva el 2026-10-23** (consultas puntuales, sin barridos de catálogo, para respetar la regla de Disk IO).

> **Cambios de la v0.2 (2026-12-17).** Se incorporó el borrador «Diseño técnico MVP: firma electrónica propia» con dos decisiones tomadas: **varios firmantes por solicitud** y **OTP obligatorio en la firma por enlace**. Cambia el modelo de firma (§3.2 desde `document_templates`, §3.3, §3.5, §3.6, §3.7, §3.8, §3.10 a §3.14): el token y el OTP salen de `signature_requests` y pasan a dos tablas nuevas, `signature_signers` y `signature_otp_challenges`; `signature_events` se encadena por hash; la solicitud guarda el documento congelado y el PDF final. La auditoría de lo existente (§1 y §2) es del 2026-10-23 y **no se volvió a medir**.

> Corrección a un supuesto del encargo: `is_school_admin()` **sí** incluye `school_admin` en la base viva (`owner`, `admin`, `school_admin`, estado `active`). La nota vieja de `project_coach_permissions_audit` ya no aplica a esta función. Lo que sí es cierto: **no incluye a `coach` ni a `staff`**, y `is_super_admin()` va aparte.

---

## 1. Estado vivo (hechos medidos)

| Pieza | Estado |
|---|---|
| `athlete_documents` | 1.009 filas, **1 sola escuela** (Monster), **0 verificadas**. RLS activa, no forzada. `anon` sin privilegios; `authenticated` con SELECT/INSERT/DELETE a nivel de tabla (lo frena la policy). |
| Columnas | `id, school_id, child_id, user_id, unregistered_athlete_id, document_type, storage_path, uploaded_by, uploaded_at, verified, verified_by, verified_at, notes`. Sin estado, sin motivo de rechazo, sin vencimiento, sin mime/tamaño/hash. |
| CHECK de tipo | Cerrado a 10 llaves: `athlete_photo, eps_certificate, guardian_id_front/back, athlete_id_front/back, guardian_signature, athlete_signature, good_standing_certificate, other`. |
| CHECK de sujeto | XOR exacto entre `child_id`, `user_id`, `unregistered_athlete_id`. |
| Policy | Una sola: `school_staff_manage_athlete_documents`, `FOR ALL`, rol `{public}`, `USING = WITH CHECK = is_school_admin(school_id) OR is_super_admin()`. Escritura directa del administrador, sin rastro. |
| Índices | `school_id`, parciales por sujeto y `UNIQUE(storage_path)`. **No hay único por (sujeto, tipo)**: se puede subir el mismo tipo muchas veces. |
| FKs | `child_id`, `user_id`, `unregistered_athlete_id` y `school_id` con **`ON DELETE CASCADE`**. `uploaded_by` y `verified_by` → `profiles` sin acción. |
| Triggers | Ninguno. No hay historial. |
| Bucket `identity-documents` | Privado, **`file_size_limit = NULL` y `allowed_mime_types = NULL`**. Archivos medidos en `unregistered_athletes/`: máximo 5 MB, 9 tipos MIME incluyendo `text/plain` y `application/octet-stream`. |
| Objetos en el bucket | 1.080: `unregistered_athletes/` 1.010 (**1 sin fila** en `athlete_documents`) y `children/` 70 (**70 sin fila**, son los que suben las familias con el diálogo de 2 tipos). |
| Vinculación | `migrate_unregistered_athlete_to_profile` **sí** mueve `athlete_documents` (cambia `unregistered_athlete_id` por `child_id` o `user_id`). `accept_invitation_pro` y `claim_orphan_children` **no** tocan documentos, y no lo necesitan: los documentos cuelgan del `unregistered_athlete_id`, no del menor. |
| Plantilla de referencia | `payment_public_tokens` guarda el token **en claro** (`token text`); `payment_consents` guarda `ip_address inet` y `user_agent`. Sirven de patrón de evidencia, no de patrón de token. |

---

## 2. Auditoría de lo existente

Severidad: 🔴 alta · 🟠 media · 🟡 baja.

### A1 🔴 Las policies de escritura del bucket solo atan el segmento 2 al `auth.uid()`
`identity_docs_authenticated_insert/update/delete` y `identity_docs_owner_read` validan únicamente `(storage.foldername(name))[2] = auth.uid()`. Cualquier usuario autenticado puede escribir, **reemplazar y borrar** archivos en `<cualquier-carpeta>/<su-uid>/...`, de cualquier tipo y tamaño, porque el bucket no tiene límites. Consecuencias: (a) un archivo ya revisado por la escuela puede ser borrado por la familia que lo subió (no hay inmutabilidad); (b) se puede llenar el almacenamiento (Disk IO y costo) con archivos grandes; (c) se pueden guardar ejecutables o texto en un bucket que se presume de identidad.

### A2 🔴 Lo que sube la familia no existe para la base
Las 70 cargas de familias (`children/<uid>/<child>/docs/identity-… | eps-…`) no tienen fila: no hay estado, ni revisión, ni lista de pendientes, y el tipo se infiere por el **prefijo del nombre del archivo**. La escuela no puede verificar lo que no está en una tabla. Además la ruta mezcla el `uid` del acudiente: si el acudiente cambia (padres separados, ver #28), el anterior sigue leyendo por `identity_docs_owner_read` aunque ya no sea responsable del menor.

### A3 🔴 La familia no puede ver los documentos que la escuela cargó por ella
Tras vincular, la fila pasa a `child_id`/`user_id`, pero el archivo sigue en `unregistered_athletes/<id-de-la-ficha>/…`. No existe ninguna policy de lectura de storage para la familia en esa ruta, y `athlete_documents` solo se lee por administrador. Hoy una «Mis documentos» de la familia saldría vacía para los 1.009 documentos de Monster.

### A4 🟠 Verificación sin auditoría y sin estados
`verified boolean` más `verified_by/at` los puede reescribir el administrador con la policy `ALL`, junto con `storage_path`, `document_type` y el sujeto. No hay «rechazado», «vencido» ni motivo. No queda quién verificó **qué versión** del archivo. Un `UPDATE` directo cambia el archivo apuntado y deja `verified = true`.

### A5 🟠 Borrado en cascada sin retención y sin limpieza de archivos
Borrar un menor, un usuario, una ficha o una escuela borra las filas, pero **no los objetos** de storage (queda archivo huérfano con datos personales: ya hay 1). Tampoco hay `deleted_at`, ni retención, ni quién borró. El `DELETE` de storage para administradores (`identity_docs_unregistered_admin_delete`) es duro e irreversible.

### A6 🟠 Funciones auxiliares ejecutables por `anon` y con `search_path` incompleto
Medido: `is_school_admin` (`SECURITY DEFINER`, **VOLATILE**, `search_path=public`), `user_school_ids` (`search_path=public`), `is_parent_of_child`, `user_staff_school_ids`, `is_super_admin` tienen `EXECUTE` para `anon`. `is_school_admin` y `user_school_ids` no fijan `pg_catalog, pg_temp`. Al ser VOLATILE y llamarse sin `(SELECT …)`, la policy se evalúa **por fila** (ver `project_rls_helpers_not_wrapped`). Tener `anon` con EXECUTE es ruido de linter y, en `is_school_admin`, una huella innecesaria.

### A7 🟠 Tipos fijos en un CHECK
Cambiar o agregar un tipo exige una migración. No hay catálogo por escuela, ni obligatoriedad, ni a quién aplica (deportista o acudiente), ni vencimiento (el EPS vence). Es el bloqueo funcional del #30.

### A8 🟡 Nombres de archivo con datos personales
Las rutas existentes miden 113–168 caracteres y arrastran el nombre original de Drive (nombre de la persona). El diálogo de familia usa `identity-<timestamp>-<file.name>`: nombre elegido por el usuario. Los identificadores en la ruta son UUID (no adivinables), pero los **nombres** terminan en logs, URLs firmadas y correos.

### A9 🟡 Policies de lectura con conversión a `uuid` sobre texto de la ruta
`identity_docs_children_staff_read` y `identity_docs_unregistered_staff_read` hacen `::uuid` sobre segmentos de la ruta dentro de un `EXISTS`. PostgreSQL no garantiza el orden de evaluación de los `AND`: un objeto con un segmento que no es UUID puede lanzar `22P02` en una consulta de listado del administrador en vez de devolver 0 filas. Hoy no ha pasado porque las rutas son del sistema; con rutas nuevas elegidas por el usuario sí puede pasar.

### A10 🟡 Datos sensibles sin consentimiento versionado
Documento de identidad y certificado de salud de menores son datos sensibles (Ley 1581). Hoy no se guarda qué texto de tratamiento aceptó la familia ni cuándo (decisión 4 del #30).

**Lo que sí está bien (para no regresar):** el bucket es privado; el lector administrador exige fila en `athlete_documents` (`School can view athlete documents via DB`); `anon` no tiene SELECT/INSERT; la policy de la tabla tiene `WITH CHECK` (no es I3); el coach **no** lee documentos (correcto: el coach no necesita la cédula de nadie).

---

## 3. Diseño propuesto

### 3.1 Principios
1. **La tabla es la fuente de verdad; el almacenamiento es contenido.** Todo archivo tiene fila, estado y dueño de negocio.
2. **Nada se escribe directo.** Escritura solo por RPC `SECURITY DEFINER` transaccional (regla: creación multi-fila = RPC).
3. **Auditoría append-only** por trigger, no por buena voluntad del cliente.
4. **Bucket nuevo `school-documents`** con límites desde el día uno. El bucket `identity-documents` queda de **solo lectura legada** para los 1.080 objetos existentes (no se mueve nada).
5. **El único helper de «a quién cuido» es una función** (`user_guardian_child_ids()`), para que #28 (acudientes múltiples) cambie un solo lugar.
6. **Estados y tipos con `text + CHECK`**, nunca `CREATE TYPE`. FKs de negocio a `public.profiles(id)`.

### 3.2 Tablas

#### `school_document_requirements` (catálogo por escuela)
```
id uuid PK default gen_random_uuid()
school_id uuid NOT NULL → schools(id) ON DELETE CASCADE
doc_key text NOT NULL CHECK (doc_key ~ '^[a-z][a-z0-9_]{1,39}$')
label text NOT NULL
applies_to text NOT NULL CHECK (applies_to IN ('athlete','guardian'))
subject_scope text NOT NULL DEFAULT 'any' CHECK (subject_scope IN ('minor','adult','any'))
required boolean NOT NULL DEFAULT true
requires_signature boolean NOT NULL DEFAULT false
accepted_mime text[] NOT NULL DEFAULT '{application/pdf,image/jpeg,image/png,image/webp,image/heic}'
max_mb int NOT NULL DEFAULT 10 CHECK (max_mb BETWEEN 1 AND 25)
valid_months int NULL CHECK (valid_months BETWEEN 1 AND 60)   -- EPS: 12
sort_order int NOT NULL DEFAULT 100
active boolean NOT NULL DEFAULT true
created_by uuid → profiles(id), created_at, updated_at
UNIQUE (school_id, doc_key)
```
- **Defaults:** función `seed_school_document_requirements(p_school)` idempotente (mismo patrón que `seed_school_match_criteria`) que siembra las 10 llaves actuales. Monster queda con las 7 obligatorias de su formulario y `other` opcional. Las llaves siembran con el mismo texto de `DOCUMENT_TYPE_LABELS`.
- **No hay llaves globales en tabla aparte.** Evita un join y permite que cada escuela renombre.

#### `athlete_documents` (ampliación aditiva, sin tocar filas)
Columnas nuevas, todas nullable o con `DEFAULT` para que el `ALTER` sea instantáneo y no reescriba la tabla:
```
requirement_id uuid NULL → school_document_requirements(id)
status text NOT NULL DEFAULT 'uploaded'
   CHECK (status IN ('uploaded','verified','rejected','expired','replaced','deleted'))
rejected_reason text NULL
expires_at date NULL
replaced_by uuid NULL → athlete_documents(id)
mime text NULL, size_bytes bigint NULL, sha256 text NULL
source text NOT NULL DEFAULT 'admin' CHECK (source IN ('admin','family','import','whatsapp','signature'))
deleted_at timestamptz NULL, deleted_by uuid NULL → profiles(id)
retention_until date NULL
```
- **El CHECK de `document_type` se reemplaza** por formato (`^[a-z][a-z0-9_]{1,39}$`) y la validez la da el catálogo: la RPC exige que exista un requisito activo de esa escuela con esa llave. Migración en dos pasos para no bloquear: añadir el CHECK de formato `NOT VALID`, `VALIDATE`, y luego `DROP` del viejo.
- **«Pendiente» no es una fila.** Es un requisito sin documento vigente; se calcula (3.4). Así no se siembran filas vacías por deportista.
- **Único vigente por sujeto y tipo** (tres índices parciales, uno por sujeto):
  `UNIQUE (child_id, document_type) WHERE child_id IS NOT NULL AND status IN ('uploaded','verified') AND document_type <> 'other'` y gemelos para `user_id` y `unregistered_athlete_id`. Un reemplazo marca el anterior `replaced` en la misma transacción.
- El XOR de sujeto se mantiene.

#### `athlete_document_events` (auditoría, append-only)
```
id bigint identity PK
document_id uuid NOT NULL           -- sin FK: sobrevive al borrado
school_id uuid NOT NULL
event text NOT NULL CHECK (event IN ('uploaded','replaced','verified','rejected','expired','soft_deleted','restored','viewed'))
actor_id uuid NULL → profiles(id)
at timestamptz NOT NULL DEFAULT now()
detail jsonb NOT NULL DEFAULT '{}'   -- estado anterior/nuevo, motivo, sha256 del archivo verificado
```
- Lo escribe un **trigger `AFTER INSERT OR UPDATE OR DELETE` en `athlete_documents`** (`SECURITY DEFINER`, `search_path` fijo), de modo que hasta un `UPDATE` hecho por el administrador deja huella.
- `REVOKE INSERT, UPDATE, DELETE` a todos los roles de la API; solo el trigger escribe. Trigger `BEFORE UPDATE OR DELETE` que lanza error como defensa en profundidad.
- `viewed` se registra solo cuando la **escuela** abre un documento sensible (no cuando la familia ve el suyo), en lotes desde el BFF, no una escritura por vista desde el navegador.

#### Bloqueo de columnas de contenido
`BEFORE UPDATE` en `athlete_documents`: si cambian `storage_path`, `document_type`, `school_id` o el sujeto con `status IN ('verified')`, error. Un cambio de contenido es un **documento nuevo** que reemplaza al anterior.

#### `document_templates` (versiones inmutables)
```
id uuid PK, school_id uuid NOT NULL → schools(id), doc_key text NOT NULL,
version int NOT NULL, title text NOT NULL,
body_text text NOT NULL           -- texto exacto con campos {{…}} de lista cerrada
variables text[] NOT NULL DEFAULT '{}'   -- campos que usa; validados contra la lista cerrada
statement_text text NOT NULL      -- declaración que se acepta al firmar («Leí y acepto…»)
storage_path text NULL            -- PDF base opcional en school-documents
body_sha256 text NOT NULL, statement_sha256 text NOT NULL,
requires_signer text NOT NULL CHECK (requires_signer IN ('guardian','athlete','both')),
requires_drawn_signature boolean NOT NULL DEFAULT true,
status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
created_by uuid → profiles(id), created_at timestamptz NOT NULL DEFAULT now()
UNIQUE (school_id, doc_key, version)
```
- Editar una plantilla **crea una versión nueva**. Una versión `active` o `archived` no se edita (trigger `BEFORE UPDATE` que solo deja cambiar `status`).
- **Campos de lista cerrada** (`athlete_name`, `guardian_name`, `school_name`, `date`, `plan_name`…): la RPC rechaza cualquier `{{campo}}` fuera de la lista. El valor se inserta como **texto plano**; `body_text` no es HTML. Eso quita la inyección en variables de raíz, y por eso **no** se usa HTML a PDF (además exigiría un navegador en el BFF, donde la memoria ya es el límite).
- `status` reemplaza al `active boolean` de la v0.1.

#### `signature_requests` (la solicitud y su documento congelado)
```
id uuid PK, school_id uuid NOT NULL → schools(id),
template_id uuid NOT NULL → document_templates(id), template_version int NOT NULL,
template_sha256 text NOT NULL,
child_id / user_id / unregistered_athlete_id (XOR, mismo CHECK que athlete_documents),
subject_is_minor boolean NOT NULL,          -- fijado al crear; decide los firmantes exigidos
snapshot_path text NOT NULL,                -- PDF congelado en school-documents
snapshot_sha256 text NOT NULL,
status text NOT NULL DEFAULT 'pending'
   CHECK (status IN ('pending','viewed','signed','declined','expired','cancelled')),
expires_at timestamptz NOT NULL,            -- por defecto now() + 7 días
final_pdf_path text NULL, final_pdf_sha256 text NULL,
signed_document_id uuid NULL → athlete_documents(id),
created_by uuid → profiles(id), created_at timestamptz NOT NULL DEFAULT now(),
completed_at timestamptz NULL, cancelled_by uuid NULL → profiles(id), cancel_reason text NULL
```
- **Ya no guarda token, OTP ni firmante**: eso vive por firmante (abajo). `revoked` de la v0.1 pasa a llamarse `cancelled` (lo hace la escuela); `revoked` queda para el enlace de un firmante.
- **Congelado:** al crear, el BFF arma el texto con los datos reales, lo renderiza con `pdfkit`, lo sube y registra ruta y hash. Lo que se firma no cambia aunque la plantilla tenga versiones nuevas.
- `signed` solo cuando **todos** los firmantes exigidos están en `signed`. `declined` si cualquiera rechaza.
- CHECK: `final_pdf_sha256 IS NOT NULL` si y solo si `status = 'signed'` y el sellado terminó (ver 3.10, ventana entre firmar y sellar).
- Índice único parcial `UNIQUE (final_pdf_sha256) WHERE final_pdf_sha256 IS NOT NULL`: es la búsqueda de la verificación pública.

#### `signature_signers` (un renglón por firmante) — NUEVA en v0.2
```
id uuid PK, request_id uuid NOT NULL → signature_requests(id) ON DELETE RESTRICT,
school_id uuid NOT NULL,                    -- duplicado a propósito: RLS sin join
signer_role text NOT NULL CHECK (signer_role IN ('guardian','athlete')),
signer_profile_id uuid NULL → profiles(id), -- si tiene cuenta
full_name text NOT NULL,
relationship text NULL,                     -- parentesco declarado; obligatorio si guardian
doc_type text NULL, doc_number_enc bytea NULL, doc_number_last4 text NULL,
contact_channel text NOT NULL CHECK (contact_channel IN ('whatsapp','email','in_app')),
contact_email text NULL, contact_phone text NULL,
assisted_by uuid NULL → signature_signers(id),   -- firma del menor en la sesión del acudiente
token_hash text NULL UNIQUE,                -- SHA-256 del token; el token NO se guarda
token_expires_at timestamptz NULL,
status text NOT NULL DEFAULT 'pending'
   CHECK (status IN ('pending','viewed','verified','signed','declined','revoked')),
otp_codes_exhausted int NOT NULL DEFAULT 0, -- a los 3 el enlace pasa a revoked
verified_at timestamptz NULL, verified_channel text NULL,
signed_at timestamptz NULL, declined_at timestamptz NULL, decline_reason text NULL,
accepted_statement_sha256 text NULL,
signature_image_path text NULL, signature_image_sha256 text NULL,
evidence jsonb NULL,                        -- ver 3.3
created_at timestamptz NOT NULL DEFAULT now()
UNIQUE (request_id, signer_role)            -- un firmante por calidad; se relaja con #28
```
- **El token nunca se persiste en claro** (a diferencia de `payment_public_tokens.token`, que queda como deuda de seguridad aparte). Se entrega **una sola vez** al crear o reenviar. 32 bytes de `crypto.randomBytes` (256 bits), formato base64url. Un token pertenece a **un** firmante de **una** solicitud.
- Consulta por `token_hash` con índice único: tiempo constante frente al token; no hace falta comparación segura adicional.
- `token_hash` es nulo en dos casos: firmante con `contact_channel = 'in_app'` (firma con su sesión) y firma asistida del menor (`assisted_by` no nulo, sin enlace ni OTP propios). CHECK: `assisted_by IS NOT NULL` exige `signer_role = 'athlete'` y solicitud de menor.
- **Reenviar** = nuevo `token_hash` y nuevo vencimiento sobre el mismo renglón; el token anterior deja de existir.
- **Número de documento** (solo si se decide pedirlo, decisión 6 de 3.14): lo cifra el **BFF** con AES-256-GCM y una llave de entorno (`SIGNATURE_DOC_KEY`), no la base; la base guarda el `bytea` y los últimos 4 dígitos para mostrar `****1234`. Así un volcado de la base no lo expone.
- CHECK: `signer_role = 'guardian'` exige `relationship`; `contact_channel = 'email'` exige `contact_email`.

#### `signature_otp_challenges` — NUEVA en v0.2
```
id uuid PK, signer_id uuid NOT NULL → signature_signers(id),
channel text NOT NULL CHECK (channel IN ('email','whatsapp')),
code_hash text NOT NULL,                    -- SHA-256(código || signer_id)
expires_at timestamptz NOT NULL,            -- now() + 10 minutos
attempts int NOT NULL DEFAULT 0 CHECK (attempts <= 5),
consumed_at timestamptz NULL, created_at timestamptz NOT NULL DEFAULT now(),
ip inet NULL
```
- Sin `sms`: no hay proveedor. `whatsapp` es **requisito de salida** (decidido el 2026-12-17) y depende de que Meta apruebe la plantilla de autenticación. El reto se emite por el canal del enlace (`signature_signers.contact_channel`); si la ficha tiene los dos contactos, el firmante puede pedirlo por el otro.
- El envío por WhatsApp va por la **cola existente** (`whatsapp-queue.job`) con prioridad alta, no por una llamada directa: reutiliza reintentos y rastreo. El código viaja como parámetro de la plantilla y **no se guarda en la cola en claro** más allá del envío; el cuerpo del mensaje se excluye del rastreo y de los registros.
- **Sin GRANT para `anon` ni `authenticated`** y sin policies: solo el rol de servicio, por RPC.
- El código se genera en el BFF con `crypto.randomInt(0, 1_000_000)` (el de reservas usa `Math.random()`; deuda anotada, no se copia).
- Un solo reto vigente por firmante: emitir uno nuevo consume el anterior.

#### `signature_events` (append-only, encadenada)
```
id bigint identity PK, request_id uuid NOT NULL, school_id uuid NOT NULL,
signer_id uuid NULL,                        -- nulo en eventos de la solicitud
event text NOT NULL CHECK (event IN ('created','sent','resent','opened','otp_sent','otp_ok','otp_fail',
   'signed','declined','expired','cancelled','link_revoked','sealed','copy_sent')),
at timestamptz NOT NULL DEFAULT now(),      -- hora del servidor, UTC
ip inet NULL, user_agent text NULL, detail jsonb NOT NULL DEFAULT '{}',
prev_hash text NULL,                        -- nulo solo en el primer evento de la solicitud
event_hash text NOT NULL
```
Mismas reglas que `athlete_document_events`. El `ip` lo pone el **BFF** (ver nota de Cloudflare abajo), no el cliente.

- **Cadena por solicitud.** Un trigger `BEFORE INSERT` (`SECURITY DEFINER`, `search_path` fijo) toma `pg_advisory_xact_lock(hashtextextended(request_id::text, 0))`, lee el `event_hash` del último evento de esa solicitud y calcula
  `event_hash = encode(pg_catalog.sha256(convert_to(coalesce(prev_hash,'') || canónico, 'UTF8')), 'hex')`,
  donde *canónico* es `request_id | signer_id | event | at (UTC, ISO) | ip | user_agent | detail::text`. Se usa `pg_catalog.sha256`, que es nativa: no depende de `pgcrypto` ni de su esquema.
- **Comprobación:** `signature_chain_ok(p_request)` recalcula la cadena y devuelve si está íntegra. La usan el panel de evidencia y el sellado (no se sella una solicitud con la cadena rota).
- **Inmutable de verdad:** además de no tener policies ni GRANT de escritura, lleva un trigger `BEFORE UPDATE OR DELETE` que lanza error **también para el rol de servicio**. Los permisos solos no alcanzan: `service_role` se los salta.
- El evento `sealed` guarda en `detail` el `final_pdf_sha256`: el hash del PDF final queda dentro de la cadena.
- `detail` **nunca** lleva el token, el código ni el número de documento.
- La cadena prueba que nadie quitó ni cambió eventos intermedios; **no** sustituye a un sello de tiempo de un tercero.

> Nota de IP: detrás de Cloudflare, `req.ip` ya costó 20 h de caída (`project_render_cloudflare_req_ip`). Para la evidencia el BFF usa el helper que ya existe, `storeClientIp` (`bff/src/middlewares/storeRateLimit.ts`, toma `CF-Connecting-IP`), guarda también `X-Forwarded-For` en `detail`, y nunca confía en una IP enviada por el navegador.

### 3.3 Dos formas de firmar, mismo modelo de evidencia
- **Firma aparte** (el requisito tiene `requires_signature`, p. ej. `guardian_signature`): la persona, **con su sesión iniciada**, dibuja en pantalla; el BFF recibe el PNG, lo sube al bucket nuevo, crea la fila en `athlete_documents` (`source='signature'`) y guarda la evidencia en el evento. Sin OTP: la cuenta ya la identifica.
- **Firmar el documento** (plantilla): un enlace de un solo uso **por firmante**. La persona lee el documento congelado, **verifica un código (OTP obligatorio)**, acepta y firma. Cuando firman todos, el BFF sella el PDF final.
- **Firmar el documento con sesión** (`contact_channel = 'in_app'`): mismo modelo, sin enlace ni OTP; la RPC exige `signer_profile_id = auth.uid()`.

**Sesión de firma (enlace).** Tras `otp_ok` el BFF emite una cookie `HttpOnly`, `Secure`, `SameSite=Strict` con un valor firmado (HMAC) que ata `signer_id` y `token_hash`, válida 15 minutos. Es comodidad del BFF, no la defensa: la defensa es que `signature_complete__interno` exige `verified_at > now() - interval '15 minutes'` **dentro del mismo `UPDATE`** que firma.

**Sellado (solo `pdfkit`, ya instalado; no se agrega `pdf-lib`).** Como el documento se genera desde texto, el PDF final se **vuelve a renderizar completo**: documento congelado + un bloque por firmante (nombre, calidad, fecha y hora, método, firma dibujada si la hay) + página de **certificado de evidencias**. El certificado cita `snapshot_sha256`, así que el vínculo con lo que el firmante vio queda en el propio PDF. Luego se calcula `final_pdf_sha256`, se guarda y se registra `sealed`. Si la plantilla trae un PDF base de la escuela (`storage_path`), ese PDF **no se modifica**: el certificado se genera como constancia aparte que cita su hash (opción «constancia aparte» del análisis legal §2.3).

**Certificado de evidencias:** id de la solicitud, `snapshot_sha256`, línea de tiempo por firmante (enviado, visto, código verificado, firmado) en hora de Bogotá y UTC, IP y agente por evento, versión y texto exacto de la declaración aceptada, canal de verificación, datos enmascarados del firmante (`****1234`, correo y teléfono parciales) y el último `event_hash` de la cadena.

`evidence` (jsonb, por firmante) guarda: `accepted_statement_sha256`, `snapshot_sha256`, `template_sha256`, `template_version`, `signature_image_sha256`, `signed_at`, `ip`, `user_agent`, `signer_role`, `signer_profile_id` (si hay sesión), `method` (`link_otp` | `in_app` | `assisted`), `otp_channel`, `otp_destination_masked`, `assisted_by`, `consent_version`.

### 3.4 Estados y lectura set-based
```
(sin fila)  →  uploaded  →  verified  →  expired
                  │  ↘ rejected → (nueva carga) → uploaded
                  └─ replaced   (por una carga nueva del mismo tipo)
cualquier estado → deleted (borrado lógico, con motivo)
```
- **Lista de pendientes de un deportista:** una RPC `list_subject_document_checklist(p_subject_kind, p_subject_id)` que une requisitos activos de la escuela del sujeto con el documento vigente (`status IN ('uploaded','verified','rejected','expired')`). Una consulta, sin N+1.
- **Hueco por escuela:** `list_school_document_gaps(p_school, p_limit, p_after)` con paginación por llave (keyset), agregada en SQL (`count(*) FILTER`). Nunca se pide «todos los deportistas y luego sus documentos» desde el cliente.
- **Vista para coaches** `v_document_checklist_staff`: solo `doc_key`, `status` y booleano «vigente», **sin ruta ni nombre de archivo**, con `security_invoker`. RLS filtra filas, no columnas (trampa 4 del CLAUDE.md), por eso es una vista.

### 3.5 RPC (todas `SECURITY DEFINER`, `SET search_path = pg_catalog, public, pg_temp`, `REVOKE ALL … FROM PUBLIC, anon`, `GRANT EXECUTE` explícito a `authenticated` salvo las marcadas `service_role`)

| RPC | Quién | Qué hace, en una transacción |
|---|---|---|
| `seed_school_document_requirements(p_school)` | administración (`user_admin_school_ids`) | Siembra las 10 llaves si faltan. Idempotente. |
| `upsert_document_requirement(p_school, p jsonb)` | administración | Crea/edita un requisito. Valida mime y `max_mb`. No permite borrar uno con documentos vigentes: lo desactiva. |
| `get_document_upload_target(p_subject_kind, p_subject_id, p_requirement)` | staff de la escuela o familia del sujeto | Valida pertenencia, reserva un `doc_id` y devuelve la **ruta generada por el servidor**. El cliente no inventa la ruta. |
| `register_athlete_document(p_doc_id, p_sha256, p_mime, p_size)` | quien reservó | Toma `pg_advisory_xact_lock(hashtextextended(sujeto||doc_key,0))`, verifica que el objeto exista con ese tamaño, marca el anterior `replaced`, inserta el nuevo `uploaded`, escribe evento. |
| `review_athlete_document(p_doc, p_decision, p_reason)` | administración | `UPDATE … WHERE status='uploaded' RETURNING`: un solo ganador. `verified` guarda `sha256` en el evento; `rejected` exige motivo. |
| `soft_delete_athlete_document(p_doc, p_reason)` | administración; la familia solo si es suyo y está `uploaded` o `rejected` | Pone `deleted_at`; la limpieza de archivo la hace un job por lote. |
| `upsert_document_template(p_school, p jsonb)` | administración | Crea una versión nueva; valida los campos contra la lista cerrada; calcula los hash. |
| `create_signature_request(p jsonb)` | staff/administración, vía BFF | En **una transacción**: valida la escuela y el sujeto, deriva los firmantes exigidos (menor ⇒ acudiente obligatorio), inserta la solicitud y sus firmantes, registra `created`. Recibe del BFF los `token_hash` y la ruta y hash del congelado; los tokens en claro nunca llegan a la base. |
| `resend_signature_link(p_signer, p_token_hash)` | staff/administración, vía BFF | Reemplaza `token_hash` y vencimiento si el firmante está `pending`, `viewed`, `verified` o `revoked`; registra `resent`. |
| `cancel_signature_request(p_id, p_reason)` | administración | `UPDATE … SET status='cancelled' WHERE status IN ('pending','viewed')`; anula los `token_hash` de sus firmantes; registra `cancelled`. |
| `signature_open__interno(p_token_hash, …)` | `service_role` (BFF) | Devuelve título, ruta del congelado, nombre de pila del firmante y destino del código **enmascarado**; registra `opened`. No devuelve documento de identidad ni contacto completo. |
| `signature_otp_issue__interno(p_token_hash, p_code_hash, p_ip)` | `service_role` (BFF) | Rechaza si hubo 3 envíos en la última hora; consume el reto anterior; inserta el nuevo; registra `otp_sent`. |
| `signature_otp_verify__interno(p_token_hash, p_code_hash, p_ip)` | `service_role` (BFF) | `UPDATE … SET attempts = attempts + 1 WHERE consumed_at IS NULL AND expires_at > now() AND attempts < 5 RETURNING`; si el hash coincide, consume el reto y pone `verified_at`. Devuelve solo verdadero o falso. Al agotar un código suma `otp_codes_exhausted`; al tercero, `status='revoked'`. |
| `signature_decline__interno(p_token_hash, p_reason, …)` | `service_role` (BFF) | Marca al firmante y a la solicitud `declined` y anula los enlaces de los demás. |
| `signature_seal__interno(p_request, p_final_path, p_final_sha256)` | `service_role` (BFF) | Exige solicitud `signed`, sin sellar y con `signature_chain_ok`; guarda ruta y hash; crea el documento en `athlete_documents`; registra `sealed`. Idempotente. |
| `signature_verify_hash__interno(p_sha256)` | `service_role` (BFF) | Devuelve solo `{coincide, sellado_en}`. Nada de escuela, nombres ni rutas. |
| `sign_request_in_app__interno(p_signer, p_profile, p jsonb)` | `service_role` (BFF, con el JWT del usuario ya validado) | Firma con sesión: exige `signer_profile_id = p_profile` y `contact_channel='in_app'`. Sin OTP. |
| `signature_chain_ok(p_request)` | administración | Recalcula la cadena de eventos. |
| `signature_complete__interno(p_token_hash, p jsonb)` | `service_role` (BFF) | `UPDATE signature_signers SET status='signed' WHERE token_hash=… AND status='verified' AND verified_at > now() - interval '15 minutes' AND token_expires_at > now() RETURNING`: un solo ganador. Anula el `token_hash`, guarda evidencia, registra `signed`. Si con `p` viene la firma asistida del menor, firma también ese renglón. Luego, con la solicitud bloqueada (`FOR UPDATE`), si no queda ningún firmante sin firmar la pasa a `signed` y devuelve `sellar = true` para que el BFF selle. |

- **`anon` no ejecuta ninguna RPC del módulo.** El enlace público pasa por el BFF, que usa las variantes `__interno` con `service_role` (mismo patrón que `create_school_join_qr__interno`). Así el límite de tasa y la IP viven en un solo sitio.
- **Límite de intentos (fijado en v0.2):** 5 intentos por código, 10 minutos de vigencia, 3 envíos por hora por firmante; el BFF suma un límite por IP. Un código agotado muere; al tercer código agotado se revoca el **enlace de ese firmante** (no la solicitud) y la escuela lo reenvía. La v0.1 revocaba la solicitud entera al quinto fallo: con varios firmantes eso dejaría que un tercero tumbe la firma de los demás.
- **Respuestas genéricas:** las rutas públicas responden igual ante token inexistente, vencido, usado o revocado, y ante código errado, vencido o agotado.
- **Verificación pública:** el navegador calcula el SHA-256 del PDF y envía solo el hash; el archivo no sale del dispositivo. Límite por IP en el BFF.

### 3.6 Policies línea por línea

Helper nuevo: **`user_guardian_child_ids()`** — `SECURITY DEFINER`, `STABLE`, `search_path` fijo, devuelve los `children.id` cuyo `parent_id = auth.uid()`. Se usa envuelto `(SELECT …)` para que Postgres lo evalúe una vez por consulta. Cuando #28 agregue `child_guardians`, solo cambia el cuerpo.

**`athlete_documents`** (RLS ya activa; se agrega `FORCE ROW LEVEL SECURITY`)
```
SELECT  (SELECT is_platform_admin())
     OR school_id = ANY ((SELECT user_admin_school_ids())::uuid[])
     OR child_id  = ANY ((SELECT user_guardian_child_ids())::uuid[])
     OR user_id   = (SELECT auth.uid())
INSERT/UPDATE/DELETE: sin policy  +  REVOKE INSERT,UPDATE,DELETE FROM authenticated
```
- Se **elimina** `school_staff_manage_athlete_documents` en una migración posterior, cuando el front use las RPC (la transición evita romper la pantalla actual de administración).
- Los coaches y `staff` **no** leen la tabla; usan la vista booleana.
- No hay `USING (true)` ni «by_token» (trampa 5): los tokens viven en `signature_requests` y solo los resuelve una RPC.

**`school_document_requirements`**
```
SELECT: school_id = ANY(user_school_ids) OR plataforma     -- la familia ve qué se le pide
INSERT/UPDATE/DELETE: sin policy (solo RPC de administración)
```

**`athlete_document_events`, `signature_events`**
```
SELECT: plataforma OR school_id = ANY(user_admin_school_ids)
INSERT/UPDATE/DELETE: sin policy; solo trigger o RPC
```

**`document_templates`**
```
SELECT: plataforma OR school_id = ANY(user_admin_school_ids)   -- la familia NO lee plantillas: lee su documento congelado por URL firmada
INSERT/UPDATE: sin policy (RPC de administración que crea versión nueva)
```

**`signature_requests`**
```
SELECT: plataforma OR school_id = ANY(user_admin_school_ids)
        OR id IN (SELECT request_id FROM signature_signers WHERE signer_profile_id = auth.uid())   -- vía helper, ver nota
INSERT/UPDATE/DELETE: sin policy
```
La rama de la familia va por un helper `user_signature_request_ids()` (`SECURITY DEFINER`, `STABLE`, `search_path` fijo, usado envuelto en `(SELECT …)::uuid[]`), no por un subselect directo: así `signature_requests` y `signature_signers` no se consultan entre sí desde sus policies. Como lo usa una policy, lleva `GRANT EXECUTE … TO authenticated`.

**`signature_signers`**
```
SELECT: plataforma OR school_id = ANY(user_admin_school_ids)
        OR signer_profile_id = (SELECT auth.uid())
INSERT/UPDATE/DELETE: sin policy
```
RLS filtra filas, no columnas: la familia y el panel leen por las vistas `v_signature_signers_familia` y `v_signature_signers_escuela` (`security_invoker`), que **omiten** `token_hash`, `doc_number_enc`, `contact_email` y `contact_phone` completos (exponen el enmascarado). Se revoca el `SELECT` de esas columnas sobre la tabla base a `authenticated`.

**`signature_otp_challenges`**
```
RLS activa y forzada, sin ninguna policy. REVOKE ALL FROM PUBLIC, anon, authenticated.
```

### 3.7 Storage

**Bucket nuevo `school-documents`** (privado, `file_size_limit = 10485760`, `allowed_mime_types = {application/pdf,image/jpeg,image/png,image/webp,image/heic}`).

Ruta **generada por el servidor y sin datos personales:**
`<school_id>/docs/<child|user|unregistered>/<subject_id>/<doc_id>.<ext>`

Función `storage_doc_path_ok(name text)` — `SECURITY DEFINER`, `STABLE`, que valida la forma con una expresión regular **antes** de cualquier conversión a `uuid` (cierra A9) y devuelve el sujeto. Policies sobre `storage.objects` para ese bucket:
```
SELECT : bucket_id='school-documents' AND storage_doc_can_read(name)   -- admin de la escuela del primer segmento
                                                                       -- o familia del sujeto
INSERT : bucket_id='school-documents' AND storage_doc_can_write(name)  -- solo la ruta que get_document_upload_target reservó
UPDATE : ninguna      (los objetos son inmutables)
DELETE : ninguna para API; la limpieza la hace un job con service_role
```
El nombre original se conserva solo en una columna `original_filename` saneada (sin ruta), no en la ruta.

**Archivos de firma (v0.2).** Segunda forma de ruta, también generada por el servidor y aceptada por `storage_doc_path_ok`:
`<school_id>/firmas/<request_id>/snapshot.pdf | final.pdf | firma-<signer_id>.png`
- Los escribe **solo el BFF** con el rol de servicio; ninguna policy de `INSERT` los alcanza.
- Lectura siempre por **URL firmada de 5 minutos** que emite el BFF tras validar: administración de la escuela, firmante con sesión, o firmante con su enlace vigente (para ver el congelado). La **copia del firmante** es un enlace propio de descarga con vencimiento (por defecto 7 días; token guardado como hash en el evento `copy_sent`) que el BFF canjea por una URL firmada corta: nunca se envía por correo una URL firmada larga del almacenamiento.
- **Sustituto de WORM.** El almacenamiento de Supabase no ofrece bloqueo de objetos ni versionado. Lo suple: bucket sin policies de `UPDATE` ni `DELETE`, escritura solo del BFF sin `upsert`, y los hash guardados en la base y dentro de la cadena. Un reemplazo hecho con el rol de servicio no se impide, pero **se detecta**: el hash deja de coincidir. Un job semanal por lote recalcula el hash de una muestra de PDF finales y reporta diferencias.
- La firma dibujada llega como PNG, se valida por contenido y se reprocesa con `sharp` (ya instalado); nunca se acepta SVG.

**Bucket legado `identity-documents` — endurecimiento F0 (no necesita decisiones):**
1. `file_size_limit = 10485760` y lista blanca de MIME. Los 1.010 objetos medidos caben (máximo 5 MB); hay 2 tipos fuera de la lista (`text/plain` y `octet-stream`, los `.bin` de DOCX): se migran con su tipo real o se dejan en una lista de excepciones, **sin tocar los archivos**.
2. Las policies `identity_docs_authenticated_insert/update/delete` y `identity_docs_owner_read` se restringen a `(storage.foldername(name))[1] = 'children'` y a profundidad exacta. Se quita `UPDATE` y `DELETE` a la familia.
3. Lectura de la familia sobre `unregistered_athletes/…` no se abre: las URL firmadas las emite el BFF con `service_role` **después** de validar la RPC. Esto cierra A3 sin crear más policies sobre un bucket que no queremos ampliar.

### 3.8 Índices y costo de Disk IO
- `athlete_documents (school_id, status) WHERE status = 'uploaded'` — cola de revisión.
- `athlete_documents (school_id, document_type)` — cobertura por tipo.
- Únicos parciales por sujeto y tipo (3.2).
- `school_document_requirements (school_id) WHERE active`.
- `signature_requests (school_id, status, expires_at) WHERE status IN ('pending','viewed')` — job de vencimiento. `UNIQUE (final_pdf_sha256) WHERE final_pdf_sha256 IS NOT NULL` — verificación pública.
- `signature_signers (request_id)`, `UNIQUE (token_hash)`, `(signer_profile_id) WHERE signer_profile_id IS NOT NULL`.
- `signature_otp_challenges (signer_id, created_at DESC)` — reto vigente y conteo de envíos por hora. Un job diario borra por lote los retos de más de 30 días (no son evidencia: la evidencia es el evento).
- `*_events (document_id, at)` y `(request_id, at)`.
- **Reglas de costo** (el plan Pro no las relaja, ver CLAUDE.md): ningún endpoint arma la lista de pendientes con una consulta por deportista; todas las listas son una consulta con `LIMIT` y llave; los jobs son idempotentes y por lote (`.in('id', ids)`); el vencimiento es **un** `UPDATE … WHERE status='verified' AND expires_at < current_date` en lotes de 500; los avisos usan el despachador de notificaciones existente; no se lee `storage.objects` como índice (el índice es `athlete_documents`); no se llama a `list_tables`, `get_advisors` ni se lista el catálogo de funciones.
- Las 1.009 filas de Monster son poco volumen: el riesgo de IO está en los **jobs**, no en la tabla.

### 3.9 Migración de los 1.009 documentos de Monster (sin tocarlos)
1. **Aditiva.** Las columnas nuevas son nullable o con `DEFAULT`; `ALTER TABLE` instantáneo. Cero movimiento de archivos.
2. **Sembrado.** `seed_school_document_requirements(Monster)` crea el catálogo; luego un solo `UPDATE` por lotes de 500 asigna `requirement_id` por coincidencia exacta de `document_type`, `source='import'`, `status='uploaded'`. Nada se marca `verified`.
3. **Rutas.** Se quedan en `identity-documents/unregistered_athletes/…`. La lectura de la escuela sigue por `School can view athlete documents via DB`; la de la familia, por URL firmada del BFF.
4. **70 archivos de `children/`.** Un script de **inventario de solo lectura** lista los archivos sin fila con el tipo inferido del prefijo (`identity-` → `athlete_id_front` o `guardian_id_front`, `eps-` → `eps_certificate`). Se muestran a la administración para confirmar antes de crear filas `source='family'`, `status='uploaded'`. No se autoverifica.
5. **1 objeto huérfano** en `unregistered_athletes/`: se reporta, no se borra (las eliminaciones las maneja el usuario).
6. **Reversa:** las columnas se pueden `DROP` sin tocar datos; el CHECK viejo se restaura con el mismo texto (queda en el comentario de la migración).
7. `types.ts` se regenera **una sola vez**, al terminar el lote de migraciones. Una sola sesión aplica.

### 3.10 Concurrencia y carreras
- **Dos cargas simultáneas del mismo tipo:** `pg_advisory_xact_lock` por (sujeto, llave) + índice único parcial. La segunda espera, ve el vigente y lo reemplaza; no quedan dos vigentes.
- **Dos administradores revisan a la vez:** `UPDATE … WHERE status='uploaded' RETURNING`; el segundo recibe 0 filas y un error claro, sin pisar el motivo del primero.
- **Doble firma / doble clic:** `UPDATE … SET status='signed' … WHERE status IN ('pending','viewed') RETURNING`; un solo ganador, el otro recibe «ya firmada» (mismo patrón que el cerrojo anti doble clic de cobros).
- **Vencimiento mientras alguien firma:** la comprobación de `expires_at > now()` va **dentro del mismo `UPDATE`**, no en una lectura previa.
- **Dos firmantes terminan a la vez:** cada uno gana su propio `UPDATE` sobre su renglón; el paso «¿ya firmaron todos?» toma la solicitud con `SELECT … FOR UPDATE`, así que solo uno ve «todos firmaron» y solo uno recibe `sellar = true`.
- **Uno firma mientras otro rechaza o la escuela cancela:** todos pasan por el mismo `FOR UPDATE` de la solicitud y revalidan su estado después de tomarlo; gana el primero y el otro recibe la respuesta genérica.
- **Códigos en paralelo:** el conteo de intentos es un `UPDATE … WHERE attempts < 5 RETURNING`; veinte peticiones simultáneas no consiguen más de 5 comprobaciones.
- **Firmada pero sin sellar:** si el BFF cae entre firmar y sellar, la solicitud queda `signed` con `final_pdf_sha256` nulo. `signature_seal__interno` es idempotente y un job por lote reintenta el sellado de las que lleven más de 5 minutos así (una consulta con `.in('id', ids)`, sin N+1).
- **Eventos concurrentes de la misma solicitud:** el cerrojo consultivo del trigger los serializa; la cadena no se bifurca.
- **Reemplazo y borrado a la vez:** el borrado exige `status` actual; un reemplazo concurrente lo deja en `replaced` y el borrado falla limpio.
- **Subida a storage sin fila:** si el cliente sube el archivo pero no llama `register_athlete_document`, el objeto queda sin fila. Un job por lote (diario) lista objetos del bucket nuevo con más de 24 h sin fila **y los reporta**; el borrado queda a decisión del usuario.

### 3.11 Invariantes nuevos para `invariantes_seguridad()`
Se suman a I1–I4 de la migración `20260814195349`:

| | Qué prohíbe | Crit. |
|---|---|---|
| **I8** | Tabla del módulo (`athlete_documents`, `athlete_document_events`, `document_templates`, `school_document_requirements`, `signature_requests`, `signature_signers`, `signature_otp_challenges`, `signature_events`, `document_consents`) con cualquier GRANT a `anon` | CRÍTICA |
| **I9** | Bucket de documentos (`identity-documents`, `school-documents`) público, o **sin** `file_size_limit` o **sin** `allowed_mime_types` | ALTA |
| **I10** | Policy sobre `storage.objects` de esos buckets que condicione solo por `auth.uid()` sin atar un segmento de la ruta a escuela o sujeto | ALTA |
| **I11** | Tabla `*_events` con `UPDATE` o `DELETE` para `authenticated` o `anon` (append-only roto) | ALTA |
| **I12** | `signature_signers` o `signature_requests` con una columna que pueda guardar el token en claro (`token` en vez de `token_hash`), o `signature_otp_challenges` con el código en claro (`code` en vez de `code_hash`) | CRÍTICA |
| **I13** | RPC del módulo `SECURITY DEFINER` con `EXECUTE` para `anon` | ALTA |
| **I14** | Documento `verified` sin `verified_by`, sin `verified_at` o sin evento `verified` | MEDIA |
| **I15** | `athlete_documents` con policy de escritura directa para `authenticated` después del corte a RPC | ALTA |
| **I16** | `signature_otp_challenges` con cualquier GRANT o policy para `authenticated` o `anon` | CRÍTICA |
| **I17** | `signature_events` o `athlete_document_events` sin el trigger que rechaza `UPDATE` y `DELETE` (append-only que depende solo de permisos) | ALTA |
| **I18** | Solicitud `signed` con algún firmante exigido que no esté `signed`, o solicitud de menor sin firmante `guardian` | ALTA |
| **I19** | `authenticated` con `SELECT` sobre `signature_signers.token_hash` o `doc_number_enc` | ALTA |

Cada uno se afirma contra la base viva con `npm run seguridad:invariantes` (sale con código 1 si hay CRÍTICAS) después de aplicar cada migración.

### 3.12 Pruebas negativas obligatorias (sesiones simuladas)
Patrón ya usado en el repo: `set_config('request.jwt.claims', …)` + `set local role authenticated` dentro de una transacción que termina en `RAISE EXCEPTION` para revertir. Cada caso debe **fallar** como se indica; usuarios reales de Besser/Dynasty/Monster, nunca producción de otra escuela.

| # | Caso | Esperado |
|---|---|---|
| N1 | Padre de **otra escuela** hace `SELECT` en `athlete_documents` | 0 filas |
| N2 | Padre intenta `register_athlete_document` sobre un hijo ajeno | `42501` |
| N3 | Padre intenta `review_athlete_document` sobre su propio documento | `42501` |
| N4 | Padre intenta `INSERT`, `UPDATE` y `DELETE` directos en `athlete_documents` | permiso denegado |
| N5 | `anon` hace `SELECT` y llama cualquier RPC del módulo | denegado |
| N6 | **Coach** lee `athlete_documents` | 0 filas; solo ve la vista booleana, sin `storage_path` |
| N7 | **Staff** (no administración) llama `review_athlete_document` | `42501` |
| N8 | Administrador de **otra** escuela llama `review`/`soft_delete`/`create_signature_request` | `42501` |
| N9 | Subir a `school-documents` con la ruta de **otra escuela** | rechazado por policy |
| N10 | Subir un `.exe`, un `text/plain` y un archivo de 11 MB | rechazado por el bucket |
| N11 | `UPDATE` directo de `storage_path` por administración sobre un documento `verified` | bloqueado por trigger |
| N12 | Reusar un token ya firmado; token vencido; token revocado; token de otra solicitud | segunda firma rechazada en todos |
| N13 | Usar el enlace del acudiente para firmar el renglón del deportista adulto y al revés | rechazado: cada token firma solo su renglón |
| N14 | `UPDATE` y `DELETE` sobre `athlete_document_events` y `signature_events` por cualquier rol | denegado |
| N15 | `requirement_id` de otra escuela en `register_athlete_document` | `22023` |
| N16 | Dos cargas del mismo (sujeto, tipo) en paralelo | queda **un** vigente y el otro `replaced` |
| N17 | Dos `review` simultáneos | un ganador, el otro 0 filas con error claro |
| N18 | Borrar un menor | filas borradas por cascada; **se reporta** el archivo huérfano (A5); el job nunca borra solo |
| N19 | Ruta con un segmento que no es UUID en una consulta de listado de administración | 0 filas, sin `22P02` (cierra A9) |
| N20 | Padre antiguo tras cambiar el acudiente del hijo | ya no lee (depende de #28; hoy queda registrado como riesgo A2) |
| N21 | `signature_complete__interno` sin `otp_ok` previo | rechazado, respuesta genérica |
| N22 | Firmar 16 minutos después del `otp_ok` | rechazado; pide otro código |
| N23 | Sexto intento sobre el mismo código, siendo el correcto | falso |
| N24 | Cuarto envío de código en una hora; 20 verificaciones en paralelo; intentos repartidos entre varias IP | rechazado; como mucho 5 comprobaciones por código; el tope por firmante no se supera |
| N25 | Tercer código agotado | el enlace de ese firmante queda `revoked`; el del otro firmante sigue vigente |
| N26 | Dos firmantes: firma solo uno | solicitud sigue `pending`/`viewed`, sin PDF final |
| N27 | Dos firmantes terminan en paralelo | solicitud `signed` una vez, un solo sellado, un solo evento `sealed` |
| N28 | Uno rechaza | solicitud `declined`; el enlace del otro responde genérico |
| N29 | Crear una solicitud de un menor sin acudiente, o completarla solo con el renglón `athlete` | `22023` al crear; nunca pasa a `signed` |
| N30 | Firma asistida del menor sin que el acudiente esté verificado | rechazado |
| N31 | Editar la plantilla después de enviar | nueva versión; `snapshot_sha256` de la solicitud no cambia |
| N32 | `UPDATE` y `DELETE` sobre `signature_events` con **`service_role`** | error del trigger |
| N33 | Alterar un evento con el trigger deshabilitado en el gemelo local | `signature_chain_ok` devuelve falso y el sellado se niega |
| N34 | Cambiar un byte del PDF final y verificarlo | «no coincide» |
| N35 | Verificación pública de un hash válido | solo `coincide` y fecha; sin escuela, nombres ni rutas |
| N36 | Nombre del deportista `<script>alert(1)</script>`, con tildes, ñ y 120 caracteres | sale como texto en el PDF y en el panel; el PDF no se rompe |
| N37 | Plantilla con `{{campo_inexistente}}` | `22023` |
| N38 | `authenticated` hace `SELECT token_hash` o `doc_number_enc` sobre `signature_signers`, o cualquier cosa sobre `signature_otp_challenges` | permiso denegado |
| N39 | Administrador de otra escuela: `cancel`, `resend`, ver evidencia, descargar el PDF final | `42501` |
| N40 | Enlace de copia vencido; enlace de copia usado para pedir otro archivo | rechazado |
| N41 | BFF cae entre firmar y sellar | el job sella después; un solo `sealed` |
| N42 | Revisar los registros del BFF tras un flujo completo | ningún token, código ni documento completo |
| N43 | Código por WhatsApp a un número real: llega, sirve una vez, y no aparece en el rastreo de plantillas ni en la cola después del envío | recibido y limpio |
| N44 | Plantilla de autenticación pausada o rechazada por Meta | el firmante con correo puede pedir el código por correo; el que no, recibe un mensaje claro y la escuela ve el motivo; nada queda a medias |
| N45 | Firmante con enlace por WhatsApp pide el código por correo sin tener correo en la ficha | rechazado, respuesta genérica |

Además: pruebas de **regresión positiva** (administración de Monster ve y descarga sus 1.009; el acudiente ve lo suyo por URL firmada; el flujo `UploadChildDocumentsDialog` actual sigue funcionando hasta el corte) y la corrida de `npm run seguridad:invariantes`.

### 3.13 Fases (cada una se cierra con su número «antes y después»)

| Fase | Contenido | Necesita decisión | Medida |
|---|---|---|---|
| **F0 · Endurecer lo vivo** | Límites y lista blanca del bucket `identity-documents`, policies de storage acotadas, inventario de los 70 y del huérfano, invariantes I9–I10 | No | Hoy: bucket sin límites, 3 policies de escritura sueltas. Después: 0 |
| **F1 · Datos** | `school_document_requirements`, columnas nuevas, `athlete_document_events`, bucket `school-documents`, RPC de carga, revisión y borrado, helper de acudientes, vista para coaches | Decisión 3 (quién configura) | Documentos con fila: 1.009 → 1.079 |
| **F2 · Pantallas** | La familia sube todo desde la app; checklist y bandeja «Por revisar» de la administración; corte de la policy `ALL` | No | % de deportistas con checklist completo por escuela |
| **F3a · Firmas: base** | **Plantilla de autenticación sometida a Meta el primer día.** `document_templates`, `signature_requests`, `signature_signers`, `signature_otp_challenges`, `signature_events` encadenada, rutas de firma en el bucket, invariantes I12 e I16 a I19 | **Decisiones 4, 6 y 7** | Tablas con sus pruebas N32, N33, N37, N38 en verde |
| **F3b · Firmas: flujo** | BFF público `/firma/<token>`, OTP por correo y por WhatsApp, sesión de 15 min, aceptar y rechazar, varios firmantes, sellado y certificado | Aprobación de Meta | Firmas con evidencia / firmas sin evidencia |
| **F3c · Firmas: operación** | Panel (quién falta, reenviar, cancelar), firma con sesión, copia al firmante | No | Solicitudes completadas / enviadas; días hasta completar |
| **F3d · Firmas: endurecimiento** | Límites de tasa, cabeceras y CSRF, registros limpios, verificación pública, job de resellado y de muestra de hash | No | N21 a N42 en verde; invariantes sin críticas |
| **F4 · Aviso y vencimiento** | Recordatorios por WhatsApp/correo con el despachador, vencimiento del EPS, informe de pendientes | No | Días promedio hasta tener el expediente completo |

F0 y F1 pueden empezar sin esperar las decisiones del #30. F3 depende de F1: el PDF sellado termina en `athlete_documents` y en `school-documents`. Las migraciones de F3a salen en **un solo lote**, las aplica una sola sesión y `types.ts` se regenera una vez al final.

### 3.14 Decisiones que cambian columnas
1. ~~**Validez de la firma.**~~ **DECIDIDO 2026-12-17:** OTP obligatorio en el enlace, sin OTP con sesión. El `otp_required` de la v0.1 desaparece; los retos viven en `signature_otp_challenges`.
2. ~~**Quién firma por un menor.**~~ **DECIDIDO 2026-12-17:** el acudiente siempre; varios firmantes por solicitud en `signature_signers`; la firma del menor es asistida (`assisted_by`).
3. **Quién configura los requisitos:** el diseño ya es configurable por la administración; si se decide «fijo», solo se oculta la pantalla.
4. **Consentimiento de datos sensibles:** tabla `document_consents(profile_id NULL, signer_id NULL, school_id, sujeto XOR, version, text_sha256, accepted_at, ip, user_agent)`, append-only, y `register_athlete_document` falla sin consentimiento vigente. Nombre único en las tres specs (la v0.1 de este documento la llamaba `data_processing_consents`). **No** se reutiliza `legal_acceptances`: esa registra lo aceptado ante SportMaps como Responsable de la cuenta; aquí la Responsable es la escuela. Falta el texto legal.
5. **Retención:** `retention_until` está previsto; falta saber cuántos años guarda cada escuela y quién borra. La evidencia de firma (`signature_*` y el PDF final) se conserva aunque se suprima el resto, por el plazo que fije el abogado; por eso `signature_signers.request_id` es `ON DELETE RESTRICT` y las solicitudes **no** se borran en cascada con el menor ni con la escuela (se anonimiza el contacto, no se borra el renglón). **A VALIDAR CON ABOGADO.**
6. **Número de documento del firmante:** si se pide, se usan `doc_type`, `doc_number_enc` y `doc_number_last4`; si no, las tres columnas no se crean.
7. ~~**OTP por WhatsApp.**~~ **DECIDIDO 2026-12-17:** es requisito de salida. Bloqueo externo: la aprobación de la plantilla de autenticación por Meta. Sale del **canal de la plataforma** (decidido el mismo día): una plantilla, una aprobación. No cambia columnas de firma: `channel` ya lo admite. Lo construido y sus diferencias con este documento están en «Estado de la construcción» de `documentos-y-firmas.md`, que manda sobre lo de aquí.
8. **Varios acudientes por menor (#28):** hoy `UNIQUE (request_id, signer_role)`. Con `child_guardians` se cambia por un único que incluya al firmante.

### 3.15 Riesgos y límites de esta auditoría
- **No se verificó** el contenido de los archivos (ni antivirus), ni los límites efectivos del plan de Supabase para URLs firmadas, ni cómo se comporta `storage.foldername` con rutas no UUID bajo carga. Todo esto se prueba en F0.
- **Código del front y del BFF no se auditó** en esta pasada (solo los dos componentes citados). El BFF de firma pública es nuevo y es la superficie de mayor riesgo del módulo: necesita su propia revisión de límites de tasa, CSRF y subida de imágenes.
- **Memoria del BFF al sellar:** renderizar PDF con firmas en imagen consume memoria en Render, que ya es el límite conocido. Medir en F3b con un documento de 10 páginas y dos firmas antes de abrirlo a todas las escuelas; sellar de a uno (cola), nunca en paralelo.
- **Enlace y código por el mismo WhatsApp prueban que quien firma tiene ese teléfono, no que sea el acudiente.** Quien recibe el enlace recibe también el código: el OTP frena el reenvío del enlace a otra persona, pero no un teléfono mal digitado en la ficha, que sigue siendo el riesgo principal (amenaza 3 del análisis legal).
- **Dependencia externa:** la salida de F3 queda atada a una aprobación de Meta cuyo plazo no controlamos, y Meta puede pausar una plantilla después. Por eso el respaldo por correo se construye igual (N44).
- **La cadena de hashes la calcula la misma base que guarda los eventos.** Detecta manipulación parcial; no protege contra alguien con control total de la base que la recalcule entera. Para eso existiría el sello de tiempo de un tercero, que queda fuera.
- **El cifrado del número de documento depende de una sola llave de entorno** en Render. Perderla es perder el dato; rotarla exige recifrar. Documentar el procedimiento antes de F3a si la decisión 6 es «sí».
- `payment_public_tokens.token` en claro es una deuda de seguridad **separada** que este diseño no arregla; conviene abrirla como ítem aparte.
- #28 (acudientes múltiples) y este módulo comparten `user_guardian_child_ids()`; se construyen en el mismo orden que el helper, o el segundo hereda el modelo de un acudiente por hijo.
- Una sola sesión aplica migraciones y se regenera `types.ts` una sola vez al final, como pide el CLAUDE.md.
