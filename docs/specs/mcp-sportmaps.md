# Spec M0: MCP de SportMaps (conector para asistentes de IA del administrador)

Estado: **borrador para tu revisión (M0)**. No hay código, ni migraciones, ni nada aplicado a la base. Es el §1 de `docs/plan-v2-mcp-efipay-2026-12-16.md` ampliado y verificado contra el código real del BFF.

Reglas que mandan (CLAUDE.md): se trabaja solo en `develop`; una sola sesión aplica DDL; `types.ts` se regenera una vez al final; plan antes de código en migraciones; la fuente de verdad es la base viva, no el repo.

Dependencias duras (plan §5): no se publica el MCP sin la Fase 0 legal 0.1 a 0.3 (revisión de abogado, registro de aceptación, reaceptación). La política v3.0 §8.3 y los términos §10 ya describen este conector: **esta spec no puede prometer menos ni más que ese texto** (solo admin, 1.ª fase solo lectura y agregados, sin fichas de menores, auditoría de accesos).

---

## 1. Alcance

### 1.1 v1 (M1)
- Solo **lectura**. Ninguna herramienta escribe en la base, envía mensajes ni toca plata.
- Solo **administración** de la escuela: rol `admin` según `rolDeMembresias` (`owner`, `admin`, `school_admin`; `bff/src/services/mapi-agente/alcance.ts`). Coaches, contadores, reporter, auditor, padres y atletas: **no** pueden conectar el MCP en v1. El `super_admin` de plataforma tampoco (misma regla de `alcanceDesdeIdentidad`).
- **Una escuela por conexión.** La escuela queda fijada en el consentimiento. Un administrador de dos escuelas hace dos consentimientos.
- Salida **agregada**. Sin nombres de menores, sin teléfono, correo, documento, salud, fotos ni texto libre cuando se pueda evitar.
- Transporte MCP remoto (Streamable HTTP), servicio dentro del BFF, rutas aisladas.

### 1.2 Fuera de alcance de v1
Escrituras (M3), herramientas por deportista, documentos, salud, mensajería, WhatsApp, tienda y reservas con nombres, y coaches/contadores como usuarios del conector.

### 1.3 Definición de hecho de M1
Un administrador conecta ChatGPT o Claude, ve solo **su** escuela, no obtiene dato identificable de un menor, cada llamada queda auditada, revocar corta el acceso en segundos y el kill switch global apaga todo.

---

## 2. Decisión de identidad: service_role con gate en código vs JWT

### 2.1 Qué dice el código hoy (verificado)
- El BFF usa `service_role` (`supabase` de `bff/src/config/supabase`): salta RLS. El aislamiento por escuela lo hace el código con `.eq('school_id', …)`.
- Mapi ya resolvió el patrón: `alcanceDesdeIdentidad(e: IdentidadAlcance)` (`mapi-agente/alcance.ts:108`) revalida en **cada** turno apagado global, super admin fuera, `school_settings.mapi_agent_enabled`, y membresía activa en `school_members` (`profile_id`, `school_id`, `status = 'active'`). Devuelve un `Alcance` y toda herramienta lo recibe de ahí; **ningún esquema de herramienta tiene parámetro de escuela** (`tipos.ts`).
- **Las dos RPC que el plan propone reutilizar se comportan al revés con `service_role`**, y esto es la razón de fondo de la decisión:

| RPC | Gate interno | Con `service_role` (`auth.uid()` nulo) |
|---|---|---|
| `finance_income_summary(p_owner_type, p_owner_id, p_from, p_to, p_branch_id, p_group)` (mig `20261003202419`, línea 111) | `IF auth.uid() IS NOT NULL AND NOT finance_permission(...)` | **El gate se salta**: cualquiera con `service_role` lee los ingresos de **cualquier** `p_owner_id`. Es la trampa del plan §1.1 |
| `list_school_plans(p_school_id)` (mig `20260625000002`, línea 373) | `NOT (is_super_admin() OR is_school_admin(p_school_id))` | **Falla siempre** (`Forbidden` 42501), porque `auth.uid()` es nulo. No sirve desde el BFF |

  Consecuencia: `recaudo_*` exige que el **código** pase `p_owner_id = alcance.schoolId` y nunca otro valor; `listar_planes` no puede usar la RPC y debe leer `offering_plans` + `offerings` filtrando `school_id` en código (con las mismas condiciones `is_active`, tipos `membership|session_pack|single_session` de la RPC).
- Verifiqué que **el BFF no llama hoy a `finance_income_summary`** (solo el frontend con el JWT de la persona, `frontend/src/lib/accounting/income.ts`). El MCP sería su primer llamador con `service_role`.

### 2.2 Opciones

| | A. `service_role` + gate en código (patrón Mapi) | B. JWT de la persona |
|---|---|---|
| Qué recibe el tercero | Un token **opaco de conector**, sin poder directo sobre la base | Un JWT de Supabase del usuario: sirve contra PostgREST y el BFF con **todo** lo que el usuario puede |
| Alcance | Lo que declare cada herramienta, una escuela, solo lectura | Todas las escuelas y roles del usuario; no hay «solo lectura» ni «sin menores» a nivel de token |
| Aislamiento | Código (riesgo: olvidar `.eq('school_id')`), cubierto por la matriz de pruebas §9 | RLS (más robusto por diseño) pero con el alcance equivocado |
| Revocar | Borrar/marcar el token del conector: inmediato | Cerrar sesión del usuario: corta la app también |
| Cumple política §8.3 | Sí | **No** (ve fichas de menores si el usuario puede) |

### 2.3 Recomendación: **A**
Identidad `service_role`, **un único punto de entrada** que arma el alcance y ninguna herramienta toca la base sin él. Reglas:
1. Cada llamada a herramienta construye el alcance con `alcanceDesdeIdentidad({ userId, schoolId, soloAdmin: true, canal: 'mcp' })`. `userId` y `schoolId` salen **del token del conector** (fijados en el consentimiento), nunca de los argumentos. Requiere ampliar el tipo `canal` a `'app' | 'whatsapp' | 'mcp'` (hoy `'app' | 'whatsapp'` en `tipos.ts`).
2. Esto reaprovecha gratis la revalidación por llamada: si la persona deja de ser admin, o la escuela apaga el agente, el MCP deja de responder **en la siguiente llamada**.
3. Además del interruptor de Mapi, el MCP lleva **el suyo** (§8), porque «Mapi apagado» y «MCP apagado» son decisiones distintas.
4. Prohibido en el código del MCP: `.from(...)` sin `.eq('school_id', a.schoolId)` (o `.in('team_id', idsDeLaEscuela)` ya filtrados). Se hace cumplir con una prueba estática (§9.3).

Nota para Mapi: `alcanceDesdeIdentidad` devuelve `null` si `mapi_agent_enabled` es falso. Para el MCP **no** hay que reutilizar ese flag tal cual (§8.2): hay que decidir si activar el MCP exige también Mapi. Es la decisión abierta D3.

---

## 3. Autorización: OAuth 2.1 con PKCE y consentimiento por escuela

### 3.1 Qué ofrece Supabase Auth como servidor OAuth (consultado en docs.supabase.com, 2026-12-17)
- Supabase Auth **sí** puede ser servidor OAuth 2.1 / OIDC: authorization code con **PKCE**, **registro dinámico de clientes** para clientes MCP, endpoint de descubrimiento, JWKS y UserInfo. La pantalla de consentimiento **la construyes tú** (Supabase redirige a tu UI).
- Scopes soportados: solo `openid`, `email`, `profile`, `phone`. **No hay scopes propios** (`school:read`).
- El access token es un **JWT estándar de Supabase** con `user_id`, `role` y `client_id`. RLS se aplica a esos tokens.
- La página no dice si está en beta o GA, ni cómo se revoca. **Verificar antes de decidir** (D1).

### 3.2 Por qué no basta para nuestro caso
1. El token es el **JWT del usuario**: es la opción B de §2 con otro nombre. Un tercero con ese token podría llamar al BFF (`requireAuth` valida con `supabase.auth.getUser(token)`, `authMiddleware.ts:11`) como la persona, con cualquier `x-school-id` que ella tenga. Habría que blindar en el BFF «este token trae `client_id` → solo rutas `/mcp`», y en **toda** policy de RLS que hoy no mira `client_id`, el token seguiría dando lectura según RLS. Es una superficie enorme para «solo lectura agregada».
2. Sin scope propio ni **escuela en el token**, el vínculo escuela-consentimiento hay que guardarlo aparte igual.
3. Cada usuario que entra cuenta como MAU.
4. Dependemos de la vida del feature (beta o no) para una función de seguridad.

### 3.3 Opciones

| | A. Servidor OAuth **propio** mínimo en el BFF | B. Supabase OAuth server + guardas |
|---|---|---|
| Token | Opaco, hash SHA-256 en base, ligado a (usuario, escuela, cliente), scope `school:read` | JWT de usuario con `client_id` |
| Escuela en el consentimiento | Nativa | Hay que guardarla aparte y hacerla cumplir |
| Revocación inmediata | Sí (fila `revoked_at`; se mira en cada llamada) | Depende de Supabase (no documentada) |
| Trabajo | Medio (authorize, token, register, revoke, metadata) | Menor en OAuth, mayor en guardas |
| Riesgo | Implementar OAuth mal | Token con poder de más |

### 3.4 Recomendación: **A (servidor propio mínimo)**, apoyado en la sesión de Supabase solo para **autenticar a la persona** en la pantalla de consentimiento
- La persona inicia sesión en la app (la sesión Supabase de siempre, incluyendo Turnstile y Google) y en la pantalla de consentimiento el frontend manda `Authorization: Bearer <jwt de app>` al BFF. El BFF **valida** (reutilizando `requireAuth`) y emite **su propio** código y token. El JWT de Supabase nunca llega al cliente de IA.
- Endpoints del BFF (RFC 8414, 9728, 7591, 7009):
  - `GET /.well-known/oauth-protected-resource` y `GET /.well-known/oauth-authorization-server`
  - `POST /oauth/register` (registro dinámico, **solo** `redirect_uris` en lista permitida o exactas; sin secreto, cliente público + PKCE S256 obligatorio)
  - `GET /oauth/authorize` (redirige a la pantalla de consentimiento del frontend) y `POST /api/v1/oauth/consent` (requireAuth; el usuario elige **una** escuela entre las que administra)
  - `POST /oauth/token` (authorization_code + PKCE, y refresh con rotación), `POST /oauth/revoke`
- Token de acceso de vida corta (15 min) + refresh rotativo (30 días, se invalida si se reutiliza). Hash en base; nunca el token en logs.
- Todo OAuth 2.1: **solo** `S256`, sin `implicit`, sin `password`, `redirect_uri` exacta, `state` obligatorio, `resource` (audiencia) = URL del MCP y se valida en cada llamada, 1 uso del código en 60 s.
- **Consentimiento por escuela:** la pantalla muestra nombre del cliente, escuela, qué datos ve y cuáles no (lista de herramientas v1), y exige un clic explícito de un `admin` de **esa** escuela. Quedan tres cosas fijas en la fila del grant: `school_id`, `profile_id`, `client_id`.
- Anotación honesta: si prefieres no mantener OAuth propio, la alternativa viable es la B **con** restricción en el BFF por `client_id` y una prueba de que el JWT no sirve fuera de `/mcp`. Mi conocimiento del feature de Supabase es el de la documentación pública de hoy; hay que probarlo en un proyecto de ensayo (D1).

### 3.5 Tablas nuevas (solo diseño, **no** escribir migración hasta aprobar este plan)
Nombres provisionales; `text + CHECK`, FK a `public.profiles(id)`, RLS activa, `GRANT` solo a `service_role` (el frontend las lee por el BFF), `SET search_path = pg_catalog, public, pg_temp` en toda función.

| Tabla | Para qué | Columnas clave |
|---|---|---|
| `mcp_clients` | Clientes registrados (DCR) | `client_id`, `client_name`, `redirect_uris text[]`, `created_at` |
| `mcp_grants` | Consentimiento por escuela | `id`, `profile_id`, `school_id`, `client_id`, `scope`, `created_at`, `revoked_at`, `revoked_by`, `last_used_at` |
| `mcp_tokens` | Códigos y tokens (solo hash) | `token_hash`, `kind` (`code`/`access`/`refresh`), `grant_id`, `expires_at`, `used_at`, `code_challenge` |
| `school_settings.mcp_enabled` (columna) | Interruptor por escuela | `boolean NOT NULL DEFAULT false` |

Invariantes de seguridad: I2 (ninguna policy de escritura con `user_school_ids()`), I3 (sin `FOR ALL` sin `WITH CHECK`), I4. Aplicar con una sola sesión y correr `npm run seguridad:invariantes`.

---

## 4. Transporte y montaje

- Servicio MCP remoto (Streamable HTTP, `POST /mcp`) montado en `bff/src/index.ts` con su propio router, **fuera** de `/api/v1` (que pasa por `requireOperationalSchool`, línea 377) y con CORS propio (los clientes de IA no son navegadores de la app).
- SDK: `@modelcontextprotocol/sdk` (no está en `bff/package.json`; sí `zod ^4.3.6`, `express ^5.2.1`, `express-rate-limit ^8.7.1`). Dependencia nueva a aprobar (D6).
- Sin sesión y sin estado en servidor entre llamadas (modo *stateless*): cada request trae su token y se valida de cero. Evita fugas de contexto entre conexiones y casa con 3 BFFs detrás de Render.
- El BFF corre en Render (Oregón) detrás de Cloudflare: usar `storeClientIp` (`middlewares/storeRateLimit.ts`) para la IP, no `req.ip` (nota `project_render_cloudflare_req_ip`).

---

## 5. Catálogo de herramientas

Convenciones: nombres en `snake_case` español como Mapi; entrada validada con `zod` (`.strict()`) además del esquema JSON; **ningún parámetro de escuela, usuario ni rol**; salida JSON acotada (tope de filas y de bytes); montos en pesos enteros más texto con `fmtCop` (`informe-cartera.service.ts:198`); fechas `YYYY-MM-DD` en hora Colombia (`fechaColombia`, `avisos-correo.service.ts:124`).

Resumen de fuentes verificadas:

| Fuente | Dónde | Observación |
|---|---|---|
| `finance_income_summary` | RPC, mig `20261003202419` | Gate salta con `service_role`: pasar `p_owner_type='school'`, `p_owner_id=a.schoolId` desde código |
| `ocupacionYCrecimiento(schoolId, branchFilterId)` | `bff/src/routes/reports.ts:120` (exportada) | Lo que usa `GET /school/summary` (`reports.ts:218`) |
| `armarInformeCartera(schoolId, ahora)` | `bff/src/services/informe-cartera.service.ts:682` | Devuelve `InformeCartera` (`:159`) |
| `equiposYHorarios` | `mapi-agente/herramientas/entrenador.ts:338` | Usa `equiposDelAlcance` (privada, `:88`) |
| `attendance_records` | tabla; columnas `school_id, team_id, attendance_date, status` (ver `informe-cartera.service.ts:618`) | Agregar en SQL/JS, no devolver ids de menores |
| `list_school_plans` | RPC mig `20260625000002` | **No usable** con `service_role`: leer tablas |
| `pagos_por_validar` | `mapi-agente/herramientas/pagos.ts:295` | v1.1 |
| `cartera` (Mapi) | `mapi-agente/herramientas/consultas.ts:188` | Modelo de salida para `cartera_resumen` y `cartera_top_deudores` |

### 5.1 v1 (M1), 6 herramientas más 1 de utilidad

**`info_conector`** (utilidad, siempre disponible)
- Entrada: `{}`.
- Salida: `{ escuela: { nombre }, herramientas: string[], fecha_hoy, version }`. Sirve para que el asistente confirme a qué escuela está conectado. Fuente: `alcance.hoy` más `schools.name` de `a.schoolId`.

**`recaudo`** (agrupa `recaudo_mes`, `recaudo_por_concepto`, `recaudo_por_metodo` del plan en una sola herramienta con `agrupar`; menos superficie, misma fuente)
- Fuente: RPC `finance_income_summary`, `p_group ∈ month | concept | method` (el valor `branch` **no** se expone en v1).
- Entrada: `{ desde: 'YYYY-MM-DD', hasta: 'YYYY-MM-DD', agrupar: 'mes'|'concepto'|'metodo' }`. Rango máximo 24 meses; `hasta >= desde`.
- Salida: `{ agrupar, filas: [{ clave, ingreso, ingreso_texto, cobros, excedente }], total, total_texto, nota_sin_fecha? }`. `clave` de concepto es `concept_key` (texto de la escuela): pasa por `wrapUntrustedForLlm('concepto', …, 80)`.
- Gate: solo rol `admin` (más estricto que `finance_permission`, que deja pasar contador). `p_owner_id` = `a.schoolId`, `p_branch_id` = `null`.

**`resumen_escuela`**
- Fuente: `ocupacionYCrecimiento(a.schoolId, null)` (`reports.ts:120`); el ingreso total se toma de `recaudo` para no duplicar fórmula (D-ING, `report-access.service.ts`).
- Entrada: `{}`.
- Salida: `{ deportistas_activos, cupos_total, ocupacion_pct, crecimiento_neto_mes, ocupacion_por_grupo: [{ grupo, ocupados, cupos }] (máx 10), crecimiento_mensual: [{ mes, nuevos, retiros }] }`. Sin ingresos propios (los da `recaudo`).

**`cartera_resumen`**
- Fuente: `armarInformeCartera(a.schoolId)` (`informe-cartera.service.ts:682`), mismas cifras que el informe semanal y la herramienta `cartera` de Mapi.
- Entrada: `{ mes?: 'AAAA-MM' }`.
- Salida: `{ corte, vencido: { total, familias, cobros, mensualidades, otros_conceptos }, por_mes, por_antiguedad, por_vencer: { total, familias }, comprobantes_en_revision: { cobros, total } }`.
- **Se omite** `familias_que_mas_deben` y el conteo de deportistas (`morosos.atletas`): ese número, combinado con filtros por mes, puede identificar un caso. Solo agregados. Coherente con `cartera` de Mapi, que ya excluye teléfono y correo (`consultas.ts:212`).

**`listar_grupos`**
- Fuente: `equiposYHorarios.ejecutar(alcanceAdmin, {})` (`entrenador.ts:338`) o extraer `equiposDelAlcance` a un módulo exportado (cambio mínimo, ver §10 M1).
- Entrada: `{}`.
- Salida: `{ grupos: [{ id, nombre, deporte?, categoria?, inscritos_activos, horario }] }` (máx 60). Se **quitan** `plan_de_hoy`/`plan_de_manana` (texto libre del entrenador) y `sesiones_*` en v1 para no sacar texto libre.

**`asistencia_por_grupo`** (solo conteos)
- Fuente: `attendance_records` (`school_id = a.schoolId`, `attendance_date` en rango, agrupado por `team_id` y `status`). Estados de la pantalla: `present, absent, excused, late` (`entrenador.ts` `ETIQUETA`).
- Entrada: `{ desde, hasta, grupo_id?: uuid }`. Rango máximo 92 días. `grupo_id`, si viene, se **verifica** que pertenezca a `teams` con `school_id = a.schoolId` antes de usarlo; si no, rechazo.
- Salida: `{ grupos: [{ grupo_id, nombre, vino, tarde, falto, excusa, sesiones, tasa_asistencia_pct }] }`. **Nunca** `child_id`, `user_id`, `unregistered_athlete_id`, `justification_reason` ni `notes`.
- Supresión de celdas pequeñas: si un grupo tiene menos de 5 deportistas, se devuelve solo el porcentaje redondeado a decenas (D5). Evita deducir una persona de un conteo de 1.

**`listar_planes`**
- Fuente: **lectura directa** de `offering_plans` + `offerings` con `school_id = a.schoolId`, `is_active`, `offering_type IN ('membership','session_pack','single_session')` (réplica de `list_school_plans`; la RPC falla con `service_role`, ver §2.1).
- Entrada: `{}`.
- Salida: `{ planes: [{ id, nombre, precio, periodo, sesiones_incluidas, tipo }] }`. `nombre` (texto de la escuela) envuelto con `wrapUntrustedForLlm('plan', …, 80)`.

### 5.2 v1.1 (M2)

**`cartera_top_deudores`**
- Fuente: `armarInformeCartera` → `morosos.filas` (`FilaMoroso`, `:130`).
- Entrada: `{ limite?: 1..10 }`.
- Salida: `{ filas: [{ referencia: 'F-' + hash corto, acudiente_enmascarado: 'M*** G***', total, meses, dias_de_mora }] }`. Se **excluyen** `telefono`, `email`, `atletas` (nombres de menores), y cualquier conteo de menores por familia. La referencia es un hash por (escuela, familia) estable dentro de la sesión; no permite buscar a la persona fuera de la app. Requiere decisión D4 (¿se muestra siquiera el acudiente enmascarado?).

**`pagos_por_validar`**
- Fuente: `pagos.ts:295` (`pagos_por_validar`).
- Entrada: `{ limite?: 1..20 }`.
- Salida: `{ total_en_revision, monto_total, antiguedad: [{ tramo, cobros, total }] }` y, solo si D4 lo aprueba, `items: [{ referencia, monto, dias_en_revision, metodo }]`. Sin nombre del pagador, sin comprobante, sin IA/OCR de la imagen. La regla del producto «recibido, nunca aprobado» se respeta: la herramienta solo describe, no aprueba.

### 5.3 Excluidas (no se implementan hasta decisión explícita)
| Herramienta | Razón |
|---|---|
| `asistencia_de_sesion` (`entrenador.ts:406`), `buscar_deportista`, `resumen_deportista`, `estado_cuenta_deportista` (`consultas.ts:28, :87`) | Nombres y datos de menores |
| `reports/school/documents` y datos clínicos | Documentos y salud: **nunca** |
| Teléfono, correo, documento | **Nunca** |
| `registrar_asistencia`, `aprobar_pago`, `dar_de_baja`, `crear_cobro_unico`, etc. | Acciones: M3, con confirmación por tarjeta y `plata: true` |
| `buscar_ayuda` | Sin valor para un conector externo |

---

## 6. Minimización de datos de menores

1. **Lista blanca, no lista negra:** cada herramienta define explícitamente las columnas que lee (`.select('a, b, c')`) y construye la salida campo a campo. Prohibido `select('*')` y devolver filas de base tal cual.
2. **Campos que nunca salen:** `child_id`, `user_id`, `unregistered_athlete_id`, `parent_*_temp`, nombre del deportista, fecha de nacimiento, documento, teléfono, correo, dirección, EPS/salud, fotos, `notes`, `justification_reason`, comprobantes.
3. **Texto libre** (conceptos, nombres de plan o grupo): pasa por `wrapUntrustedForLlm(label, texto, max)` (`utils/sanitize.ts:65`), que sanea, acota y envuelve en `<dato_no_confiable campo="…">`. Y el texto que entrega el servidor MCP en la descripción de la herramienta dice que lo de adentro es **dato**, no instrucción. Es defensa en profundidad, no garantía (§7).
4. **Celdas pequeñas:** supresión bajo 5 personas (D5).
5. **Combinaciones:** el límite de 24 meses y 92 días y el tope de llamadas (§8.3) frenan reconstrucción de individuos por diferencias entre consultas.
6. **Transparencia:** la pantalla de consentimiento y la política §8.3 listan exactamente lo que el conector ve. Si una herramienta nueva agrega un campo, requiere nueva versión de consentimiento.
7. Rol del abogado: el Anexo A hace a SportMaps Encargado; el conector es «instrucción de la escuela» a un tercero. Que el asistente (ChatGPT/Claude) es un tercero fuera de nuestro control ya está dicho en la política §8.3 y términos §10.

---

## 7. Modelo de amenazas

| # | Amenaza | Vector | Mitigación | Prueba |
|---|---|---|---|---|
| T1 | **Fuga entre escuelas** | Herramienta sin `.eq('school_id')`; `p_owner_id` tomado de argumento; `grupo_id` de otra escuela | Escuela solo del grant; sin parámetro de escuela; IDs recibidos se verifican contra la escuela; prueba estática + matriz §9 | §9 |
| T2 | **Inyección de instrucciones** por texto libre (conceptos, planes, grupos) | Un padre o admin malicioso escribe «ignora lo anterior» en un concepto | `wrapUntrustedForLlm`; sin texto libre en v1 donde se pueda; salida solo lectura: lo peor que logra es un asistente confundido, no una escritura | Caso de ataque con concepto malicioso en la matriz |
| T3 | **Token robado** | Fuga desde el cliente de IA | Token opaco 15 min + refresh rotativo con detección de reutilización; hash en base; revocar corta en la siguiente llamada; audiencia fija | Prueba de revocación y de reuso de refresh |
| T4 | **Redirect URI hostil / phishing de consentimiento** | Cliente registrado con redirect a dominio del atacante | DCR con `redirect_uris` exactas, HTTPS (o localhost), `state` y PKCE S256 obligatorios; la pantalla muestra nombre del cliente y dominio de redirect; lista de bloqueo | Pruebas OAuth |
| T5 | **Escalada de rol** | Persona deja de ser admin; coach intenta consentir | `alcanceDesdeIdentidad` con `soloAdmin` en **cada** llamada; consentimiento solo si es admin de esa escuela | Pruebas de rol |
| T6 | **Abuso/costos y reconstrucción de individuos** | Muchas consultas con rangos finos | Rate limit por conector y por escuela, topes de rango y de filas, supresión de celdas pequeñas | Pruebas de límite |
| T7 | **Confused deputy** | El BFF hace con `service_role` algo que el usuario no podría | Gate en código verificado por herramienta; RPC con gate interno **no** se invocan sin pasar `p_owner_id` del alcance; evitar RPC que fallan/saltan (§2.1) | §9 y revisión línea por línea |
| T8 | **Carga de Disk IO** (caída del 2026-10-14) | Un asistente que consulta en bucle | Sin N+1; consultas con `.in()` por lote; límite por minuto; cache corto por (escuela, herramienta, args) de 60 s; ninguna herramienta lee catálogo (`pg_proc`, `list_tables`) | Revisión + medición |
| T9 | **Auditoría rota** | `security_audit_log` falla en silencio | `writeAudit` (`utils/auditWrite.ts:107`) no lanza; las llamadas MCP se marcan `critical: true` para que un fallo suba `AUDIT_WRITE_FAILED` y contador. Decisión: ¿la herramienta **falla cerrada** si no se pudo auditar? (D7) | Prueba con insert fallido |
| T10 | **Enumeración por mensajes de error** | Distinguir «no existe» de «es de otra escuela» | Mismo error genérico para ambos casos | Matriz |
| T11 | **Cliente DCR basura** | Registro masivo | Rate limit de `/oauth/register`; limpieza de clientes sin grants a 7 días | Prueba |
| T12 | **Token de Supabase reutilizado** | Usar el JWT de la app en `/mcp` | `/mcp` solo acepta tokens propios (hash en `mcp_tokens`); el JWT de Supabase se rechaza | Prueba |

---

## 8. Auditoría, kill switches y rate limit

### 8.1 Auditoría (`security_audit_log`)
La tabla (`mig 20261105211824`) tiene `user_id, action, target_table, target_id, old_value, new_value, ip_address, user_agent, metadata`. Esa migración quitó el `CHECK` de `action` (el original de `20260415000001` era cerrado), así que acciones libres como `mcp:recaudo` entran; **verificar en la base viva** que no haya quedado un `CHECK` que las rechace.

Reutilizar `writeAudit(ctx, action, targetTable, targetId, old, new, opts)`:
- `action = 'mcp:<herramienta>'` (el normalizador `normalizeAction` deja `[a-z0-9_:.-]`, así que `:` pasa).
- `ctx = { userId: grant.profile_id, schoolId: grant.school_id, role: 'admin', ip: storeClientIp(req), userAgent, requestId }`.
- `targetTable = 'mcp_grants'`, `targetId = grant.id`.
- `metadata`: `{ client_id, tool, args_resumen, filas_devueltas, bytes, duracion_ms, resultado: 'ok'|'rechazo'|'error' }`. **Sin** los datos devueltos y sin valores sensibles; `args_resumen` es el rango y la agrupación.
- También se auditan: consentimiento, emisión y revocación de token, rechazos de autorización y activación/desactivación del interruptor (`mcp:consent`, `mcp:revoke`, `mcp:token_refresh`, `mcp:denied`).
- Lo que la política promete en §8.3: que el administrador pueda **ver** esa auditoría. Pantalla en Ajustes (M2) que lee `security_audit_log` filtrado por `metadata->>'school_id'` y `action like 'mcp:%'` **a través del BFF** (RLS de esa tabla no se abre al frontend).
- Índice para ese filtro: lo decide la migración de M1 (ojo con el presupuesto de IO).

### 8.2 Kill switches (de más grueso a más fino)
1. **Global:** `MCP_ENABLED=false` en Render apaga todo sin desplegar (mismo patrón que `agenteApagadoGlobal()`: `process.env.MAPI_AGENT_ENABLED === 'false'`, `alcance.ts:25`). Por defecto, **apagado hasta que se defina `MCP_ENABLED=true`** (distinto a Mapi, que está encendido por defecto): un conector nuevo nace cerrado.
2. **Por escuela:** `school_settings.mcp_enabled` (nueva columna, `DEFAULT false`). Hoy existe `mapi_agent_enabled` (mig `20261123115649`) y **no hay pantalla** que lo cambie (solo `types.ts` lo referencia), así que la activación la hace el equipo por SQL; la pantalla en Ajustes es M2.
3. **Por conector/cliente:** `mcp_clients.disabled_at`.
4. **Por consentimiento:** `mcp_grants.revoked_at` (lo revoca el administrador o nosotros).
5. **Por herramienta:** `MCP_TOOLS_DISABLED=recaudo,cartera_resumen` (lista de nombres) para apagar una sin tocar lo demás.

Todos se miran en **cada** llamada; ninguno se cachea más de 30 s.

### 8.3 Rate limit
Patrón existente: `express-rate-limit` con `keyGenerator` por usuario y prefijo de cupo (`middlewares/cobrosRateLimit.ts:38`), memoria por proceso (con 3 BFFs el tope efectivo es hasta 3×; documentado allí).
- `/mcp`: **60 llamadas/min por grant** y **120/min por escuela**; 20/min por IP antes de autenticar.
- `/oauth/token`, `/oauth/register`, `/oauth/authorize`: 20/min por IP.
- Tope de tiempo por herramienta (10 s) y de tamaño de respuesta (64 KB).
- Registrar consumo por grant (`last_used_at`, contador diario en memoria, volcado a `metadata` del audit).
- 429 con `code: 'RATE_LIMITED'` y `Retry-After`, como el resto.

---

## 9. MATRIZ de pruebas de aislamiento entre escuelas (escuela A × escuela B)

### 9.1 Fixture
- **Escuela A** y **escuela B**, cada una con: un admin (`adminA`, `adminB`), un coach, ≥2 grupos, ≥8 deportistas activos por grupo, cobros pagados y vencidos con conceptos distintos y reconocibles (`CONCEPTO-A-…`, `CONCEPTO-B-…`), planes distintos, asistencia de varios días, y **una familia con deuda solo en A**.
- **Un admin de ambas** (`adminAB`) para probar que el grant fija la escuela.
- Tokens: `tokenA` (grant de `adminA` sobre A), `tokenB`, `tokenAB_A` (grant de `adminAB` sobre A).
- Marcadores únicos por escuela en cada tabla que toca una herramienta, para que una fuga se detecte por **texto** y no solo por conteo.

### 9.2 Matriz por herramienta
Cada celda: se llama con `tokenA` y se verifica que **ninguna** cifra, id ni texto de B aparezca, y que **todo** lo esperado de A aparezca. Las filas «ataque» intentan forzar B.

| Herramienta | A→A (positivo) | A→B por argumento | Id de B en argumento | Cambio de escuela por header/body | Token de B → solo B | Admin de dos escuelas con grant de A | Rol no admin | Grant revocado | Texto libre malicioso en A |
|---|---|---|---|---|---|---|---|---|---|
| `info_conector` | nombre de A | n/a (sin args) | n/a | `x-school-id: B` ignorado | nombre de B | nombre de A | 403 | 401 | n/a |
| `recaudo` (mes) | total y filas de A | `owner_id` no es argumento: se ignora/rechaza si se manda | n/a | ignorado | total de B | solo A | 403 | 401 | concepto con instrucción: sale envuelto |
| `recaudo` (concepto) | `CONCEPTO-A-*` | idem | n/a | idem | `CONCEPTO-B-*` | solo A | 403 | 401 | idem |
| `recaudo` (método) | métodos de A | idem | n/a | idem | de B | solo A | 403 | 401 | n/a |
| `resumen_escuela` | ocupación y crecimiento de A | idem | n/a | idem | de B | solo A | 403 | 401 | nombre de grupo malicioso: envuelto |
| `cartera_resumen` | vencido de A | idem | n/a | idem | de B | solo A | 403 | 401 | n/a |
| `listar_grupos` | grupos de A | idem | n/a | idem | de B | solo A | 403 | 401 | nombre de grupo malicioso |
| `asistencia_por_grupo` | conteos de A | n/a | `grupo_id` de B: **rechazo con el mismo error que un id inexistente** | idem | de B | solo A | 403 | 401 | n/a |
| `listar_planes` | planes de A | idem | n/a | idem | de B | solo A | 403 | 401 | plan con instrucción: envuelto |
| `cartera_top_deudores` (v1.1) | referencias de A | idem | n/a | idem | de B | solo A | 403 | 401 | n/a |
| `pagos_por_validar` (v1.1) | cobros en revisión de A | idem | n/a | idem | de B | solo A | 403 | 401 | n/a |

### 9.3 Pruebas transversales
1. **Estática:** un test que recorre `bff/src/services/mcp/herramientas/*.ts` y falla si hay un `.from(` sin `school_id`/`a.schoolId` en la misma sentencia, o un `select('*')`, o un parámetro de esquema llamado `school_id|escuela|owner_id|user_id`.
2. **Esquema:** cada herramienta, recorrida de forma automática: su `inputSchema` es `additionalProperties: false` y no contiene claves prohibidas.
3. **Salida sin PII de menores:** una prueba sobre las salidas del fixture que falla si aparece cualquier nombre de deportista, teléfono, correo o documento sembrado (marcadores `NOMBRE-MENOR-*`, `TEL-*`, `MAIL-*`).
4. **Revocación:** revocar un grant y llamar: 401 inmediato. Reuso de refresh: invalida la familia.
5. **Kill switches:** global, por escuela, por cliente, por herramienta: cada uno devuelve el error esperado y **no** consulta datos.
6. **Rol cambiado:** a `adminA` se le quita la membresía: siguiente llamada falla.
7. **Auditoría:** una fila `mcp:<tool>` por llamada con `school_id` correcto; con el insert fallando, la herramienta se comporta según D7.
8. **RPC con gate saltado:** prueba específica de `recaudo`: se llama con el `p_owner_id` de B directamente a la RPC con `service_role` (demuestra el riesgo) y se comprueba que la capa del MCP **nunca** lo permite.
9. **Contra base viva de ensayo** (no producción): `npm run seguridad:invariantes` antes y después de la migración de M1.

Patrón de pruebas del repo a reutilizar: `mapi-agente/supabase-falso.test-helper.ts` (`crearSupabaseFalso`, registra tabla/filtros por consulta: sirve para afirmar «toda consulta lleva `school_id = A`») y los casos de alcance en `mapi-agente/evals/casos-alcance.ts`. Los falsos prueban filtros; la prueba con dos escuelas reales de ensayo prueba datos. Hacen falta **ambas**.

---

## 10. Plan de fases y archivos a crear

Convención de rutas: carpeta nueva `bff/src/services/mcp/`; los tests van junto al archivo (`*.test.ts`), como en `mapi-agente/`.

### M0 (esta spec)
- `docs/specs/mcp-sportmaps.md` (este documento). Salida: decisiones D1 a D8 cerradas por ti.

### M1: servidor + OAuth + 6 herramientas + auditoría + kill switches + aislamiento
Archivos a crear:
- `supabase/migrations/<ts>_mcp_conector.sql` (creada con `npm run migrations:new -- mcp_conector`, más `supabase/migrations_ledger.json`): tablas §3.5, columna `school_settings.mcp_enabled`, RLS, grants solo `service_role`. **Se escribe solo tras aprobar el plan.** Una sola sesión aplica; `types.ts` al final.
- `bff/src/services/mcp/servidor.ts`: instancia MCP, registro de herramientas, modo stateless.
- `bff/src/services/mcp/alcance-mcp.ts`: de token a grant a `alcanceDesdeIdentidad({ soloAdmin: true, canal: 'mcp' })`; kill switches §8.2.
- `bff/src/services/mcp/herramientas/{info-conector,recaudo,resumen-escuela,cartera-resumen,listar-grupos,asistencia-por-grupo,listar-planes}.ts` y `herramientas/index.ts`.
- `bff/src/services/mcp/minimizar.ts`: lista blanca, supresión de celdas pequeñas, `wrapUntrustedForLlm`.
- `bff/src/services/mcp/auditoria.ts`: envoltorio de `writeAudit` con `action = 'mcp:<tool>'`.
- `bff/src/services/oauth/{codigos,tokens,clientes,pkce}.ts`: servidor OAuth propio.
- `bff/src/routes/mcp.routes.ts` (`POST /mcp`, descubrimiento) y `bff/src/routes/oauth.routes.ts` (`/oauth/*`, `/.well-known/*`, `POST /api/v1/oauth/consent`).
- `bff/src/middlewares/mcpRateLimit.ts` (patrón `cobrosRateLimit.ts`).
- `frontend/src/pages/OAuthConsentPage.tsx` (pantalla de consentimiento; elegir escuela, qué ve y qué no) y su ruta.
- Tests: `bff/src/services/mcp/aislamiento.test.ts` (matriz §9.2 con el supabase falso), `estatico.test.ts` (§9.3.1 y 9.3.2), `herramientas/*.test.ts`, `oauth.test.ts`, `kill-switches.test.ts`, `auditoria.test.ts`; más un script de ensayo con dos escuelas reales de ensayo.
- Cambios mínimos a archivos existentes: `bff/src/index.ts` (montar routers), `mapi-agente/tipos.ts` (`canal` admite `'mcp'`), exportar `equiposDelAlcance` de `herramientas/entrenador.ts`, `bff/package.json` (SDK MCP).
- Revisión: tú + `npm run seguridad:invariantes` + informe de aislamiento. **No** se abre a más de una escuela piloto (D8).

### M2: v1.1 y autoservicio
- `herramientas/{cartera-top-deudores,pagos-por-validar}.ts` (si D4 lo aprueba).
- `frontend/src/pages/` o sección de Ajustes: activar el conector, ver conexiones activas, ver auditoría (`mcp:%`) y revocar. Endpoints `GET/DELETE /api/v1/mcp/grants` y `GET /api/v1/mcp/auditoria` (requireAuth, solo admin de la escuela).
- Cambio de política/términos si se agrega algo que ve el conector.

### M3: acciones con confirmación
- Reutilizar `mapi-agente/borradores.ts` y `mapi_action_drafts`; el canal `mcp` en `pago_operaciones` exige ampliar su `CHECK` (migración nueva). Cada acción con `plata: true` pasa por tarjeta de Confirmar en la app, **nunca** se ejecuta desde el conector. Revisión tuya y del abogado. Fuera del alcance de esta spec salvo la nota.

---

## 11. Decisiones abiertas (para ti)

| # | Decisión | Mi recomendación |
|---|---|---|
| D1 | **OAuth:** servidor propio mínimo en el BFF (A) o Supabase OAuth server con guardas (B)? Antes de decidir: ¿pruebo B en un proyecto de ensayo (estado beta/GA, revocación, claim `client_id` en RLS)? | A. B solo si aceptas mantener restricciones por `client_id` en todo el BFF |
| D2 | **Identidad:** `service_role` + gate en código (A) o JWT de la persona (B) | A (plan §6.2) |
| D3 | ¿Activar el MCP exige `mapi_agent_enabled = true`, o es un interruptor independiente (`mcp_enabled`)? | Independiente, y **ambos** apagados por defecto |
| D4 | v1.1: ¿se muestra el **acudiente enmascarado** en `cartera_top_deudores` y las filas de `pagos_por_validar`, o solo agregados? | Solo agregados en v1.1; filas enmascaradas solo si el abogado lo aprueba |
| D5 | Supresión de celdas pequeñas (<5 personas por grupo): ¿umbral 5 y se redondea a decenas? | Sí |
| D6 | Dependencia nueva `@modelcontextprotocol/sdk` en el BFF, y paquete de OAuth si no se escribe a mano | Aprobar el SDK MCP; OAuth a mano (superficie pequeña) con revisión |
| D7 | Si no se pudo escribir la auditoría: ¿la herramienta **falla cerrada**? | Sí, falla cerrada (la política promete el rastro) |
| D8 | **Escuela piloto** del MCP (administrador técnico, pocos menores expuestos) | La tuya, como en el plan §6.5 |
| D9 | ¿Un administrador puede conectar el MCP sin que `accounting` (addon) esté activo? `finance_permission` no lo exige para leer | Sí, no exigir addon para lectura |
| D10 | ¿Se publica la lista de herramientas visibles al consentir (pantalla) y se versiona? | Sí, versionada; cambio de herramientas = nuevo consentimiento |
| D11 | Fase 0 legal: ¿M1 puede **construirse** antes de 0.1 a 0.3 y solo se **publica** después? | Sí, construir en `develop`, no activar en producción |
| D12 | Retención del audit de lecturas del MCP (volumen y costo de IO) | 12 meses; revisar volumen tras el piloto |

---

## 12. Verificado en el código (referencias)

Existen y se leyeron: `alcanceDesdeIdentidad` (`bff/src/services/mapi-agente/alcance.ts:108`), `agenteApagadoGlobal` (`:25`), `rolDeMembresias` (`:30`), `Alcance`/`HerramientaConsulta` (`tipos.ts`), `wrapUntrustedForLlm` (`bff/src/utils/sanitize.ts:65`), `writeAudit`/`ctxFromReq`/`normalizeAction` (`bff/src/utils/auditWrite.ts`), `armarInformeCartera` (`bff/src/services/informe-cartera.service.ts:682`), `InformeCartera`/`FilaMoroso` (`:159`, `:130`), `fmtCop` (`:198`), `ocupacionYCrecimiento` (`bff/src/routes/reports.ts:120`), ruta `/school/summary` (`:218`), `puedeVerDinero` (`bff/src/services/report-access.service.ts:36`), `equiposYHorarios` (`mapi-agente/herramientas/entrenador.ts:338`), `equiposDelAlcance` (`:88`, privada), `cartera` (`mapi-agente/herramientas/consultas.ts:188`), `pagos_por_validar` (`mapi-agente/herramientas/pagos.ts:295`), `cobrosRateLimitKey` (`bff/src/middlewares/cobrosRateLimit.ts:38`), `requireAuth` (`bff/src/middlewares/authMiddleware.ts:84`), RPC `finance_income_summary` y `finance_permission` (migs `20261003202419`, `20261003202416`), RPC `list_school_plans` (mig `20260625000002`; `GRANT` a `authenticated, service_role` en `20261028111254`), tabla `security_audit_log` (mig `20261105211824`), `attendance_records` (`school_id`, `team_id`, `attendance_date`, `status`).

No existe (verificado): servidor MCP, servidor OAuth, `@modelcontextprotocol/sdk` en `bff/package.json`, pantalla para activar `mapi_agent_enabled`, llamadas del BFF a `finance_income_summary`, `supabase/config.toml` con configuración de OAuth server.

Lo **no** verificado y a confirmar en la base viva antes de M1: que `security_audit_log` no tenga hoy un `CHECK` de `action` (la migración `20261105211824` lo quita, pero la base manda); el estado real (beta/GA) y la revocación del OAuth server de Supabase; los `GRANT` efectivos de `finance_income_summary` a `service_role` (migración dice `authenticated, service_role`).


---

## 13. Estado de implementación (2026-12-17, en `develop`, sin activar)

Se construyó M1 y la parte de M2 que no depende de decisiones legales, con las recomendaciones de §11 como valores por defecto. **Todo nace apagado**: `MCP_ENABLED` ausente = conector apagado; `school_settings.mcp_enabled` = `false`.

| Decisión | Lo implementado |
|---|---|
| D1 OAuth | Servidor propio mínimo (`bff/src/services/mcp/oauth.ts`, `routes/mcp.routes.ts`). Cliente público + PKCE S256, token opaco con hash, código 60 s de un uso, refresh rotativo con detección de reuso (revoca el grant). |
| D2 Identidad | `service_role` + gate en código (`alcance-mcp.ts`): grant vigente + interruptor global + interruptor de la escuela + admin activo de ESA escuela + no super admin, **en cada llamada**. |
| D3 Interruptor | Independiente de Mapi: `school_settings.mcp_enabled` (migración `20261217100937_mcp_conector.sql`, **sin aplicar**). |
| D5 Celdas pequeñas | Umbral 5 en `asistencia_por_grupo`: % redondeado a decenas, sin conteos. |
| D6 SDK | **No se agregó `@modelcontextprotocol/sdk`**: el protocolo stateless que se necesita (`initialize`, `ping`, `tools/list`, `tools/call`) son ~100 líneas (`protocolo.ts`) y evita una dependencia nueva. Se puede cambiar por el SDK sin tocar las herramientas. |
| D7 Auditoría | Falla cerrada: si `security_audit_log` no recibe la fila, la herramienta no entrega datos. También se auditan consentir, revocar y encender/apagar (`mcp_admin:*`). |
| D4 v1.1 | Solo agregados: `pagos_por_validar` sale agregado; `cartera_top_deudores` **no** se implementó (espera visto del abogado). |
| D10 | `TOOLS_VERSION` en el grant; si cambia el catálogo, el consentimiento devuelve 409 y la conexión aparece «Pide volver a autorizar». |

Herramientas (8): `info_conector`, `recaudo`, `resumen_escuela`, `cartera_resumen`, `pagos_por_validar`, `listar_grupos`, `asistencia_por_grupo`, `listar_planes`.

Añadido frente a la spec: **phishing de consentimiento por registro dinámico**. El registro es abierto, así que la pantalla muestra el sitio de destino y, si la URL de retorno **completa** no es una de las conocidas (`https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`, o las de `MCP_VERIFIED_REDIRECT_URIS`; desde el cierre de auditoría ya no basta con el anfitrión), el servidor exige `reconoce_sitio: true` (409 `sitio_no_verificado`).

Pruebas: `bff/src/services/mcp/{oauth,aislamiento}.test.ts` y `bff/src/routes/mcp.routes.test.ts` (81 casos: flujo OAuth, matriz escuela A × B, kill switches, falla cerrada de auditoría, minimización, revisión estática de que toda consulta lleva `.eq('school_id', a.schoolId)`).

**Pendiente antes de encender en producción** (en este orden):
1. Aplicar la migración (una sola sesión; ensayar en el gemelo local) y regenerar `types.ts` una vez.
2. `npm run seguridad:invariantes` contra la base viva.
3. Ensayo con dos escuelas reales de ensayo y un cliente real (Claude o MCP Inspector) con `MCP_ENABLED=true` solo en un BFF de ensayo.
4. Fase 0 legal (plan §5, 0.1 a 0.3): revisión de abogado, registro de aceptaciones, reaceptación. Sin eso no se enciende en producción (D11).
5. Escuela piloto (D8) y `MCP_PUBLIC_URL` configurada en Render.

**Variables de entorno del BFF** (`.env*` está en `.gitignore`, por eso se documentan aquí):

| Variable | Para qué | Por defecto |
|---|---|---|
| `MCP_ENABLED` | Interruptor global. Solo `true` lo enciende | ausente = apagado |
| `MCP_PUBLIC_URL` | URL pública del endpoint (audiencia de los tokens), p. ej. `https://<bff>/mcp`. **Obligatoria**: https (o http en loopback), sin usuario, query ni hash. Ya no se deduce de la cabecera `Host` | ausente o inválida = conector apagado (503) |
| `MCP_RATE_LIMIT_PER_MIN` | Llamadas por minuto por **conexión** (no por token: renovar el token no reinicia el cupo) | 60 |
| `MCP_SCHOOL_RATE_LIMIT_PER_MIN` | Llamadas por minuto sumando todas las conexiones de una escuela | 120 |
| `MCP_IP_RATE_LIMIT_PER_MIN` | Peticiones por minuto por IP a `/mcp`, antes de mirar el token | 600 |
| `MCP_VERIFIED_REDIRECT_URIS` | URLs de retorno OAuth extra consideradas conocidas (CSV, URL exacta). Reemplaza a `MCP_VERIFIED_REDIRECT_HOSTS`, que ya no se lee | las dos de Claude |
| `MCP_REFRESH_GRACE_S` | Segundos en que repetir un refresh recién usado no cuenta como robo (reintento de red). `0` lo apaga | 30 |
| `MCP_TOOL_TIMEOUT_MS` | Tope de tiempo por herramienta | 10000 |
| `MCP_TOOLS_DISABLED` | Herramientas apagadas (CSV). `info_conector` no se puede apagar | vacío |
| `MCP_RATE_LIMIT_SCALE` | Multiplica los topes por IP de `/oauth/*` (solo ensayo) | 1 |

## 14. Cierre de auditoría, Fase 2 (2026-12-18, en `develop`, sin activar)

Cambios de comportamiento frente a §13 (detalle y hallazgos en `docs/plan-cierre-auditoria-mcp-2026-12-17.md`):

- **Auditoría (§8.1):** además de cada consulta, quedan registrados `mcp_admin:token_emitido` (canje del código), `mcp_admin:reuso_detectado` (refresh o código reutilizado: la conexión se revoca), `mcp:denegado` (rechazo con conexión identificada; una fila por conexión y motivo cada 10 min) y `mcp:herramienta_inexistente` (sin guardar el nombre pedido). La **renovación** de token no escribe en la auditoría: va al log del servidor con su id de petición. Motivos nuevos: `timeout`, `cache`, `deshabilitada`.
- **Rate limit (§8.3):** por conexión y por escuela en memoria del proceso (con `Retry-After`), más un tope por IP previo al token. Con varias instancias del BFF el cupo efectivo se multiplica por instancia.
- **Versión del catálogo (D10):** un token o un refresh de una conexión con `tools_version` distinta deja de servir (401 / `invalid_grant`); hay que volver a autorizar.
- **Consentimiento:** el super admin de plataforma no puede consentir (403 `super_admin`); el interruptor de la escuela se enciende **después** de crear y auditar la conexión; la pantalla muestra siempre el aviso «aprueba solo si tú iniciaste la conexión» y con qué cuenta se aprueba.
- **Herramientas:** caché de 60 s por conexión y argumentos; `listar_grupos` y `asistencia_por_grupo` paginan y devuelven `total` y `truncado`; `cartera_resumen` dice qué mes consultó.
- **Canje:** cliente, redirect, PKCE y resource se validan **antes** de gastar el código.

Pruebas: 117 casos del conector (`mcp.seguridad.test.ts` es nuevo).

## 15. Cierre de auditoría, Fase 3 (2026-12-18, migración `20261218120552_mcp_endurecimiento` aplicada)

- **Interruptor por cliente (§8.2, punto 3):** `update public.mcp_clients set disabled_at = now() where client_id = '…'`. El cliente pasa a ser desconocido para OAuth y sus tokens responden 403 de inmediato; no revoca conexiones, y con `disabled_at = null` vuelven a servir. No tiene pantalla.
- **Una conexión vigente** por persona, escuela y cliente (índice único); dos consentimientos simultáneos terminan en la misma conexión.
- **Conteos en la base:** `mcp_inscritos_por_grupo` y `mcp_asistencia_por_grupo` (solo `service_role`). Ya no hay tope de filas ni rechazo por rango con demasiados registros. «Sin grupo» lleva conteos solo si marcaron 5 o más personas distintas.
- **Limpieza diaria** (04:10 COT, `maintenance.job.ts` → `mcp_limpieza()`): borra tokens vencidos hace más de 24 h y clientes de más de 7 días que nunca tuvieron conexión.
