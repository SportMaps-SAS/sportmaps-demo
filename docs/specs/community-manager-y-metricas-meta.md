# Spec: rol Community Manager (solo Comunicación) y métricas de Meta en SportMaps

Estado: **plan para aprobar (2026-12-02)**. Nada construido. Primera escuela: Monster's Volley
(CM: Luisa Fernanda Albarracín). Nada de Monster en el código: todo por `school_id`.

Extiende y concreta dos planes previos, no los reemplaza:
- Parte 3 del spec de ofertas del bot (pegado el 2026-11-25): rol `community_manager`.
- `docs/plan-anuncios-atribucion-multiescuela-2026-11-06.md`: Fase 2 (Marketing API), D3, D4, D5.

## 0. Qué pidió Brayan (2026-12-02)

> «Solo comunicaciones, y construir con la API de Meta que desde SportMaps tenga las métricas de todo Meta y
> las de las campañas.»

Dos piezas:
1. **Rol CM**: entra a SportMaps y ve **solo Comunicación**. Nada de cobros, comprobantes, finanzas,
   contabilidad, datos médicos ni fichas de deportistas. No otorga permisos.
2. **Métricas de Meta dentro de SportMaps**: anuncios pagados (gasto, alcance, clics, conversaciones,
   costo por conversación), Instagram y Facebook orgánico (seguidores, alcance, publicaciones), WhatsApp
   (lo que ya tenemos) y las campañas de WhatsApp de SportMaps, en un solo tablero.

## 1. Lo que hay hoy (verificado en el código 2026-12-02)

| Hecho | Dónde |
|---|---|
| Todas las rutas de WhatsApp del BFF usan UN gate: `administraEstaEscuela` → owner/admin/school_admin. Un `staff` recibe 403 en todo WhatsApp. | `bff/src/routes/whatsapp-admin.routes.ts:73` (importado por anuncios, campañas, buzón, métricas…) |
| `school_members.role` CHECK: owner, admin, school_admin, coach, staff, parent, athlete, viewer, reporter, super_admin, accountant | `20261003202416` |
| Precedente de rol restringido: `accountant` sacado de `staff_school_ids()` / `user_staff_school_ids()` en la MISMA transacción del CHECK | `20261003202416:42-85` |
| `bot_ofertas*`: lee staff, escribe admin | `20261125105009` |
| Anuncios a familias (`announcements`): escribe owner/admin/coach | `20260226000048:89` |
| Token de Meta cifrado AES-256-GCM en el BFF (columna `*_encrypted`) — reutilizable | `20260618100000` |
| Marketing API / Insights de Meta: **nada construido** | — |
| Atribución por anuncio (`whatsapp_atribucion`, `wa_embudo_anuncios`, destino por anuncio, reglas de texto) | spec `whatsapp-anuncios-atribucion.md` |

## 2. Pieza 1 — Rol `community_manager`

### 2.1 Qué ve (decisión: «solo comunicaciones»)

| Pantalla | CM | Nota |
|---|---|---|
| WhatsApp › Conversaciones (buzón) | ✅ lee y responde | Los mensajes que son comprobante se muestran como «📎 Comprobante (lo revisa la escuela)», sin imagen ni monto |
| WhatsApp › Plantillas | ✅ crea y edita | |
| WhatsApp › Campañas | ✅ arma, programa y **envía** | Ver D-CM3: hoy «Aprobar y enviar» exige admin |
| WhatsApp › Anuncios (destino por anuncio, reglas, catálogo) | ✅ edita | |
| WhatsApp › Métricas + **Métricas de Meta** (nuevo, Pieza 2) | ✅ | Sin recaudo en pesos (ver D-CM4) |
| WhatsApp › Horarios del bot | ✅ | |
| Ofertas del bot / convocatorias / bloqueos (panel futuro) | ✅ edita | Abrir escritura de `bot_ofertas*` al CM |
| Anuncios a familias (`/announcements`) | ✅ publica | |
| Plantillas de Mensajes (`/message-templates`) | ❌ | son las plantillas de los recordatorios de PAGO (`payment_message_templates`), van con Recordatorios |
| WhatsApp › Bandeja de comprobantes | ❌ | plata |
| WhatsApp › Precios del bot | ❌ (ver D-CM2) | son valores de cobro |
| WhatsApp › Seguimiento / Clases de cortesía | ❌ (ver D-CM5) | estados de pago y datos de menores |
| WhatsApp › Resumen (mensajes facturables / costo Meta) | ❌ | costo del canal = plata de la escuela |
| WhatsApp › Configuración (número, token) | ❌ | |
| Recordatorios de pago | ❌ | aunque estén en el menú «Comunicación» |
| Atletas › Convocatorias (marcar estado de inscripción) | ❌ | «solo comunicaciones»; lo marca la escuela |
| Todo lo demás (cobros, finanzas, deportistas, asistencia, configuración de escuela, usuarios) | ❌ | |

### 2.2 Base de datos (una migración, una sola sesión, plan antes de escribir)

`npm run migrations:new -- rol_community_manager`. En la **misma transacción**:
1. CHECK de `school_members.role` + `'community_manager'`.
2. **Sacar al CM de `staff_school_ids()` y `user_staff_school_ids()`** (cuerpos idénticos, lista
   `NOT IN ('parent','athlete','accountant','community_manager')`). Sin esto obtiene escritura operativa
   en decenas de policies (cobros incluidos). Es el N1 del contador.
3. Revisar las 9 funciones con `NOT IN ('parent','athlete')` sin `accountant` y sumarle el CM a la lista.
4. Helper nuevo `comms_school_ids()` → owner/admin/school_admin/super_admin/community_manager (+ owner por
   `schools.owner_id`). `SECURITY DEFINER`, `SET search_path = pg_catalog, public, pg_temp`,
   `GRANT EXECUTE … TO authenticated` (lo usan policies). Envuelto en policies:
   `school_id = ANY ((SELECT public.comms_school_ids())::uuid[])`.
5. Policies **adicionales** (permisivas, se suman) de las tablas de comunicación con `comms_school_ids()`:
   `bot_ofertas`, `bot_oferta_sesiones`, `bot_oferta_bloqueos`, `bot_ofertas_ajustes`, tablas de campañas,
   `whatsapp_anuncio_*`, `announcements` (INSERT), `school_settings` (SELECT) — FOR SELECT/INSERT/UPDATE/DELETE
   separadas, con `WITH CHECK` (I3). Nada con `FOR ALL`.
6. `user_school_ids()`: el CM **es** miembro → lee lo que lee cualquier miembro. Antes de aplicar, listar
   las tablas sensibles cuya lectura usa `user_school_ids()` (children, school_athletes, payments,
   medical…) y decidir: sacar al CM de `user_school_ids()` también (recomendado, como el contador no lo
   está) o cerrarlas una por una.
6b. RPC que solo dejaban pasar a admin y la CM necesita (hallado al construir el BFF): `wa_campana_aprobar`
   (la CM aprueba si `campanas_cm_requiere_aprobacion` = false) y `wa_embudo_anuncios` (la CM entra; la RPC
   misma devuelve `monto` NULL y `pagos_por_motivo` sin montos: D-CM4 vale aunque llame la RPC directo).
7. Prueba de radio: `set local role authenticated` + claims de un CM de prueba →
   `select count(*)` de `payments`, `children`, `school_athletes`, `expenses`, `electronic_invoices`,
   `athlete_medical*` = 0; las de comunicación > 0. Y otra escuela = 0.
8. `npm run seguridad:invariantes` en verde.

### 2.3 BFF

- Nuevo gate `puedeComunicar(userId, schoolId)` = `administraEstaEscuela` ∪ miembro activo con rol
  `community_manager`. **No** se agrega el CM a `administraEstaEscuela` (eso le abre todo).
- Por ruta: conversaciones (listar/responder/tomar/devolver), plantillas, campañas, anuncios, métricas,
  horarios, métricas de Meta → `puedeComunicar`. Comprobantes, precios, seguimiento, cortesías,
  configuración, resumen de costos → siguen con `administraEstaEscuela`.
- En el payload del buzón, si el caller es CM: los mensajes con comprobante van sin URL de imagen ni datos
  de pago; nada de `payments` enriquecido.
- Tests: CM → 403 en cada ruta de plata (lista explícita) y 200 en las de comunicación; CM de escuela A →
  403 en escuela B.

### 2.4 Frontend

- `navigation.ts`: árbol propio `community_manager` con un solo grupo «Comunicación» (WhatsApp, Anuncios a
  familias; «Métricas de Meta» es una pestaña dentro de WhatsApp). Entrada al iniciar sesión: `/whatsapp`.
- `WhatsAppPage`: pestañas visibles según rol (tabla 2.1). Ocultar no es seguridad: el BFF ya responde 403.
- `ProtectedRoute` / `roleContexts`: el CM no entra a rutas de escuela fuera de su lista.

### 2.5 Invitación

Por el flujo existente de invitar staff (no crear el usuario a mano), con el rol nuevo en la lista de roles
invitables **solo para quien es admin** (invitar es otorgar permisos). Correo de Luisa (confirmado por
Brayan 2026-12-02): **`luisafer.albarracin@gmail.com`** (con punto). Supabase Auth compara el correo
exacto: si ella se registra con la variante sin punto, la invitación no se cruza.

## 3. Pieza 2 — Métricas de Meta en SportMaps

### 3.1 Qué se ve (pestaña «Métricas de Meta» en Comunicación)

| Bloque | Métricas | Fuente |
|---|---|---|
| Anuncios pagados | por campaña / conjunto / anuncio y por día: gasto, alcance, impresiones, frecuencia, clics, CTR, **conversaciones de mensajería iniciadas**, costo por conversación | Marketing API · Ads Insights (`ads_read`) |
| Embudo SportMaps por anuncio | conversaciones → interesados → inscritos a convocatoria/clase → pagaron (conteo) | `wa_embudo_anuncios` (ya existe) + `ad_id` |
| Instagram (orgánico) | seguidores y su variación, alcance, vistas (`views`, reemplazó a `impressions`), interacciones, visitas al perfil, top publicaciones/reels | Instagram Graph API · insights (`instagram_manage_insights`, `pages_read_engagement`) |
| Facebook Página (orgánico) | seguidores, alcance, interacciones de publicaciones | Page Insights (`read_insights` / `pages_read_engagement`) — **verificar permiso exacto** |
| WhatsApp | conversaciones nuevas, con/sin marca de anuncio, primera respuesta, campañas enviadas/entregadas/leídas/respondidas | ya en SportMaps |
| Comparativo | costo por conversación y por inscrito entre campañas; mejor anuncio de la semana | cruce de las anteriores |

Rango: hoy, 7 d, 30 d, mes, personalizado. Todo en hora de Bogotá.

### 3.2 Conexión (una vez por escuela)

- Botón «Conectar Meta» (lo hace un **admin** de la escuela, no la CM: otorga acceso a datos de la escuela).
- **Facebook Login for Business** de la app de SportMaps → la escuela elige su cuenta publicitaria, su
  Página y su Instagram. Token del usuario de sistema / largo plazo, **cifrado** con el mismo AES-256-GCM
  del canal de WhatsApp. Nunca en repo ni en archivos.
- Tabla `meta_conexion` (`school_id`, `ad_account_id`, `page_id`, `ig_user_id`, `token_encrypted`,
  `scopes`, `estado` text+CHECK, `vence_en`, `ultimo_sync`, `ultimo_error`). RLS: lee `comms_school_ids()`
  **sin** la columna del token (vista con columnas publicables, trampa 4); escribe solo el BFF con
  `service_role`.
- Desconectar = borrar token + marcar estado. Aviso en pantalla si el token vence o Meta lo revoca.

### 3.3 Sincronización (Disk IO: obligatorio)

- **Un job diario** (madrugada Bogotá) por escuela conectada; nunca por minuto. Más un botón «Actualizar
  ahora» con límite (1 cada 30 min por escuela).
- Trae los últimos 3 días (Meta corrige cifras con atraso) y hace **upsert en lote** (un insert por tabla y
  por escuela, nunca una consulta por fila).
- Tablas: `meta_ads_diario` (escuela, fecha, campaign/adset/ad id y nombre, gasto, alcance, impresiones,
  clics, conversaciones), `meta_organico_diario` (escuela, fecha, canal `instagram|facebook`, métrica,
  valor), `meta_publicaciones` (top N por periodo). `UNIQUE` por (escuela, fecha, nivel, id).
- Alimenta también `whatsapp_anuncio_catalogo` (nombres de anuncio sin CSV) — cierra la Fase 1 punto 3.
- Respetar rate limits de la Marketing API (pedido asíncrono para rangos largos).
- RPC de lectura agregada (`meta_metricas_panel(p_school_id, p_desde, p_hasta)`) con alcance validado
  adentro contra `comms_school_ids()` y `GRANT EXECUTE … TO authenticated`.

### 3.4 Lo que depende de Meta (camino crítico, arranca YA en paralelo)

| Paso | Quién | Nota |
|---|---|---|
| Verificación del negocio (Business Verification) de SportMaps en Meta | SportMaps | requisito para acceso completo |
| App Review de `ads_read`, `instagram_basic`, `instagram_manage_insights`, `pages_read_engagement` (+ permiso de insights de Página a confirmar) | SportMaps | screencast del login y del tablero mostrando gasto, impresiones, clics y alcance. Pedir **solo** lo que se usa (permisos de más = rechazo) |
| Nivel de acceso de la Marketing API | SportMaps | Meta renombró Standard → **Limited** y Advanced → **Full Access**; Full pide 500 llamadas en 15 días |
| Mientras tanto | Monster | darle a un admin de Monster un rol en la app (modo desarrollo) para probar con sus cuentas reales antes de la aprobación; **verificar** que alcance para cuentas de terceros |
| Monster da acceso en su Business Manager a la cuenta publicitaria, la Página y el IG | Monster | |

Si la revisión se demora: la Fase 1 del plan de anuncios (gasto por CSV) sigue siendo el respaldo.

## 4. Fases de entrega

| Fase | Qué | Depende de |
|---|---|---|
| **A — Rol CM** | migración 2.2, gate BFF 2.3, menú 2.4, invitación de Luisa 2.5, pruebas de RLS y BFF, corrección del manual del CM | aprobar este spec |
| **B — Conexión Meta** | `meta_conexion`, OAuth, cifrado, pantalla Conectar/Desconectar | app de Meta en modo desarrollo |
| **C — Sync + tablero** | job diario, tablas de métricas, RPC, pestaña «Métricas de Meta», embudo por anuncio | B |
| **D — Abrir a todas las escuelas** | App Review aprobada, guía de 1 página para el CM, checklist de onboarding | Meta |
| (después) | API de Conversiones (devolver «inscrito/pagó» a Meta) — Fase 3 del plan de anuncios | D, consentimiento |

## 5. Decisiones

**Resueltas 2026-12-02 por Brayan: «dale con las propuestas»** → D-CM2 no ve precios · D-CM3 envía sola,
con interruptor por escuela para exigir aprobación de admin · D-CM4 conteos, sin montos recaudados ·
D-CM5 Seguimiento y Cortesías fuera, se corrige el manual · D-CM6 conecta Meta solo un admin · D-CM7
primero Instagram + anuncios, la Página de Facebook después.

Texto original de cada una:

- ~~**D-CM1.** Correo exacto de Luisa.~~ Resuelta 2026-12-02: `luisafer.albarracin@gmail.com`.
- **D-CM2.** Precios del bot: propuesta **no lo ve** (son valores de cobro). ¿O solo lectura?
- **D-CM3.** Campañas: ¿la CM envía sola o arma y un admin aprueba? Propuesta: **envía sola**, y el admin
  puede exigir aprobación por escuela con un interruptor.
- **D-CM4.** ¿La CM ve recaudo en pesos por anuncio («cuánto vendió este anuncio»)? Propuesta: ve
  **conteos** (inscritos, pagaron) y gasto de anuncios; **no** montos recaudados.
- **D-CM5.** Seguimiento y Clases de cortesía: fuera por «solo comunicaciones». Pero el manual del CM la
  manda a marcar inscripciones a convocatorias → con esta decisión **se corrige el manual**, no el rol.
- **D-CM6.** ¿Quién conecta Meta: solo admin (propuesta) o también la CM?
- **D-CM7.** Organic de Facebook: ¿entra en la Fase C o solo Instagram + anuncios?

## 6. Correcciones al manual del CM (`docs/manuales/v2`, fuera del repo)

- Cap. 1: quitar «Revisas el comprobante» → «Le avisas a la escuela; el comprobante lo revisa administración».
- Quitar «marcas el estado en Deportistas › Convocatorias».
- Nota interna: «como staff» **no funciona** (403 en WhatsApp); hoy solo admin, que ve todo. Reemplazar por
  «rol Community Manager (en construcción)».

## 7. Estado de construcción (2026-12-02, rama `wt-community-manager`)

| Pieza | Estado |
|---|---|
| Migraciones `20261202195101` (enum), `20261202195104` (rol + RPC), `20261202195609` (Meta) | escritas, gate en verde, **sin aplicar** |
| BFF rol CM (`rolDeComunicacion` / `puedeComunicar`, buzón sin comprobantes, D-CM3) | hecho, tsc + 315 pruebas |
| Frontend rol CM (menú, rutas, pestañas, invitación, interruptor, anuncios) | hecho, tsc + 138 pruebas |
| BFF Meta (`/api/v1/meta`, `meta-graph.service`, `meta-sync.service`, job 4:30 Bogotá) | hecho, tsc + 267 pruebas, con Meta simulado |
| Frontend pestaña «Métricas de Meta» (dentro de WhatsApp; exige canal de WhatsApp conectado) | hecho, tsc + 103 pruebas |
| Verificación del worktree completo | tsc BFF y frontend 0 · eslint 0 errores · BFF 11.623 pruebas en verde · migrations:check en verde |

**Variables del BFF (Render):** `META_APP_ID`, `META_APP_SECRET` (obligatorias; el secreto también firma el
`state` y el `appsecret_proof`), `META_LOGIN_CONFIG_ID` (opcional, configuración de Facebook Login for Business),
`META_OAUTH_REDIRECT_URI` (opcional; por defecto `${BFF_PUBLIC_URL}/api/v1/meta/oauth/callback`),
`META_GRAPH_VERSION` (opcional; por defecto la de WhatsApp), `DISABLE_META_SYNC`, `META_SYNC_FUERA_DE_PROD`.
Reutiliza `WHATSAPP_TOKEN_ENC_KEY` y `FRONTEND_URL`. El job corre solo donde corren los crons y con
`NODE_ENV=production`.

**Pendiente de Meta:**
- Al desconectar no se revoca el permiso en Meta (`DELETE /me/permissions`); solo se borra el token.
- El sync todavía no alimenta `whatsapp_anuncio_catalogo` (esa tabla es de la Fase 1 del plan de anuncios y no existe).
- No hay RPC `meta_metricas_panel`: el BFF lee las tablas con service_role detrás de `puedeComunicar`.
- El alcance agregado suma alcances diarios: no deduplica personas entre días.
