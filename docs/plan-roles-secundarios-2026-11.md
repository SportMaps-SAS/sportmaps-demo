# Plan de roles secundarios — 2026-11-27

Roles que **no** son escuela, entrenador ni acudiente: deportista, organizador, dueño de espacios, admin de plataforma, profesional de bienestar, entrenador personal, dueño de tienda y vendedor externo.

Sale de una auditoría de código y de la base viva hecha el 2026-11-27. Este documento ordena el trabajo; **`docs/ROADMAP.md` sigue mandando en el orden de ejecución**. Cada ítem que se tome pasa al roadmap con su código.

Convenciones que aplican a todo (ver `CLAUDE.md`):
- Migraciones nuevas con `npm run migrations:new`. Toda RPC lleva `GRANT EXECUTE … TO authenticated` y `search_path` fijo.
- Las migraciones se aplican de una sola sesión a la vez.
- Después de tocar RLS, correr `npm run seguridad:invariantes`.
- Nada se borra sin OK del dueño (marcado 🔒).

## 0. Foto de uso (base viva, sin cuentas internas)

| Rol | Reales | Activos 30 d | Nota |
|---|---|---|---|
| Deportista | 225 | 52 | El único con uso de verdad |
| Entrenador personal | 14 | 3 | 14 espacios `school_type='personal_trainer'` |
| Bienestar | 5 | 0 | 1 cita en toda la base |
| Organizador | 2 | 1 | 0 organizaciones con el flujo nuevo |
| Dueño de espacios | 1 | 1 | 1 espacio `venue`; 60 filas en `facility_reservations` |
| Vendedor externo | 2 | 0 | No se puede registrar |
| Dueño de tienda | 1 | 0 | Cuenta interna; rol legacy |
| `reporter` | 1 | 0 | Rol sin documentar |

**Prioridad que se deriva:**
1. Seguridad (admin), porque afecta a todas las escuelas.
2. Deportista, por uso.
3. Dejar de mentir en los roles sin uso: registros que ofrecen roles inútiles y botones que rebotan.
4. Decidir qué roles se invierten y cuáles se retiran.

Tamaños: S ≤ ½ día · M 1–3 días · L > 3 días.

---

## 1. Admin de plataforma — URGENTE (seguridad)

**Objetivo:** que solo quien figura activo en `platform_admins` pueda tocar algo de toda la plataforma, y que el frontend y el BFF lo decidan con la misma fuente.

### Fase 0 — cerrar huecos (hacer ya)

| # | Ítem | Capa | Archivos | Tamaño |
|---|---|---|---|---|
| A0.1 | `POST /system/cleanup` deja pasar a cualquier dueño o admin de escuela. Hoy usa `requireRole('admin','super_admin')`, pero `req.role` sale de `school_members` y `PRIVILEGED_ROLES` incluye `owner` y `admin`. Cambiar a `requirePlatformAdmin`. | BFF | `bff/src/routes/system.ts:11`, `bff/src/middlewares/authMiddleware.ts:53,201,213,248` | S |
| A0.2 | Mismo patrón en `/health/ai`. | BFF | `bff/src/index.ts` (~360) | S |
| A0.3 | Barrido: todo `requireRole(...)` que incluya `'admin'`/`'super_admin'` y todo uso del bypass `PRIVILEGED_ROLES`. Clasificar cada uno: ¿la intención es admin de plataforma o de escuela? Los de plataforma pasan a `requirePlatformAdmin`. | BFF | `bff/src/routes/**` | M |
| A0.4 | Rutas que gatean con `req.role === 'super_admin'` (`admin-support`, `admin-tactical-ai`, `platform-invoicing`): confirmar que `school_members.role` nunca puede valer `super_admin` (CHECK en la tabla). Si no se puede confirmar, pasarlas a `requirePlatformAdmin`. | BFF / BD | rutas citadas | S |
| A0.5 | Test vitest por endpoint: un dueño de escuela recibe 403 y un admin de plataforma recibe 200. Debe fallar antes del arreglo y pasar después. | QA | `bff/src/routes/*.test.ts` | S |

### Fase 1 — una sola fuente de verdad

| # | Ítem | Capa | Tamaño |
|---|---|---|---|
| A1.1 | El frontend decide «es admin de plataforma» con `profiles.role`; el BFF lo decide con `platform_admins`. El frontend tiene que pedirlo a una RPC (`is_platform_admin()`) y no leer `profiles.role`. | Front | M |
| A1.2 | MFA obligatorio para super_admin (SEG-13). | Front / Auth | M |
| A1.3 | Averiguar qué es el rol `reporter` (1 usuario). Documentarlo o migrarlo. | BD | S |

### Fase 2 — pantallas honestas

| # | Ítem | Tamaño |
|---|---|---|
| A2.1 | ADM-6: en `AdminPanelPage.tsx` (~107-108, 195), «Actividad Hoy» muestra pagos de 30 días y «Sistema» está fijo en «Online». Mostrar datos reales o quitar las tarjetas. | S |
| A2.2 | `/admin/config`, `/admin/logs` y `/admin/reports` reutilizan pantallas de usuario y de escuela (`App.tsx` ~1293-1317). Hacerlas propias o retirarlas 🔒. | M |
| A2.3 | Pantalla para otorgar o quitar admin de plataforma, con auditoría. Hoy solo se hace por SQL. | M |
| A2.4 | `AdminSubscriptionsPage`: releer después de guardar (ROADMAP ~1304). | S |

### Fase 3 — documentación
- Actualizar `docs/auditoria-seguridad-2026-08-14.md`:
  - La sección de `/admin/*` (~199-204) ya está cerrada en el código.
  - Siguen abiertos I3, I4 e I6.
  - Revisar `auto_approve_payment`, que no hace chequeo propio.

**QA:** tests vitest de A0.5, más una prueba manual con una cuenta dueña de escuela contra cada endpoint del barrido. `npm run seguridad:invariantes` en verde.

---

## 2. Deportista (225 reales, 52 activos)

**Objetivo:** que todo lo que ve el deportista en V2 sea cierto. Nada de «Guardado» que no guardó ni pantallas «Pronto» sin aviso, y que los entrenos del equipo aparezcan.

### Fase 0 — lo que hoy miente o rompe

| # | Ítem | Capa | Archivos | Migración | Tamaño |
|---|---|---|---|---|---|
| D0.1 | «¿Qué tan duro fue?» da «Métrica desconocida» en todo deporte distinto de fútbol, vóley y fútbol sala. Opción recomendada: sembrar `rpe_borg` como métrica **genérica** para todos los deportes, o que la RPC acepte `rpe_borg` sin definición por deporte. | BD / RPC | `20261029211413_post_entreno_plazo_dia_siguiente.sql` (~195-199) como referencia | Sí (nueva) | M |
| D0.2 | La pantalla muestra «Guardado» antes de que la llamada responda. Debe esperar la respuesta y mostrar el error si falla. | Front | `AthleteHomeV2.tsx` (~347-369), `useAthleteV2Data.ts` (~389-399) | No | S |
| D0.3 | Con varios roles: `ProtectedRoute` mira `profile.role` y V2 mira el rol activo. Un padre que entra como deportista rebota de `/athlete-payments`. `ProtectedRoute` tiene que aceptar el rol activo cuando el usuario de verdad lo tiene. | Front | `ProtectedRoute.tsx` (~74), `App.tsx` (~568-572), `hooks/useRolActivo.ts` | No | M |
| D0.4 | `/my-event-registrations` queda fuera de `ProtectedRoute` y del layout. | Front | `App.tsx` (~454) | No | S |
| D0.5 | B6 del manual: dice «Tu cupo ha sido reservado» al subir el comprobante de la mensualidad. Usar el texto de siempre: «recibido», nunca «aprobado». | Front | — | No | S |

### Fase 1 — completar lo que está a medias

| # | Ítem | Capa | Migración | Tamaño |
|---|---|---|---|---|
| D1.1 | **Calendario del deportista**: hoy ve el clásico «Calendario Familiar» con «Crear Evento» y sin los entrenos fijos. Hacer una vista de solo lectura con `calendar_events` más los horarios de `teams.schedule` de sus equipos. | Front | No | M |
| D1.2 | **Plan del mes**: `training_mesocycles` solo lo puede leer el staff. Hacer una RPC `SECURITY DEFINER` `my_team_plan(p_month)` que devuelva solo los equipos del deportista, con `GRANT … TO authenticated`. No abrir la tabla por policy. | RPC / Front | Sí | M |
| D1.3 | B8: «Más» y el carnet muestran un solo equipo. | Front | No | S |
| D1.4 | B7: los torneos abiertos no se filtran por deporte ni edad. | BFF | No | S |
| D1.5 | B4: el aviso de convocatoria a adultos usa redacción de padre y está en masculino. | BFF / plantillas | No | S |
| D1.6 | B5: el orden de pagos es distinto en Hoy y en Pagos (unificar el criterio). | Front | No | S |
| D1.7 | «Mis documentos» dice «Pronto»: construirlo o esconder la fila (decisión D-3). | Front | — | S / M |
| D1.8 | «Buscar profesional» lleva a `/explorar`, que muestra «Muy pronto». Esconder el botón mientras `SHOW_EXPLORE` esté apagado. | Front | No | S |
| D1.9 | B9 (chip de escuela duplicado en `/stats/todo`) y B10 (la burbuja de Mapi tapa la interfaz). | Front | No | S |

### Fase 2 — limpieza
- `frontend/src/config/routePermissions.ts` es código muerto: nada lo usa fuera de un test.
  - Opción A: conectarlo como la única protección de rutas.
  - Opción B: borrarlo 🔒.
  - Recomendado: B, y dejar las guardas en `App.tsx`. Agregar guarda a `/wellness` y `/goals`.
- V2-A: fusionar `/wellness` en `/salud` y retirar `/stats/todo`, `/mis-compras` y `/my-event-registrations` según el inventario 🔒.

### Fase 3 — paridad (después, según `plan-paridad-y-v2-2026-11.md`)
- PAR-1: ficha técnica global.
- PAR-4: hidratación.
- PAR-5: check-in diario de bienestar.
- PAR-6: informes con IA. Respetar «sin IA primero».
- Racha del deportista (ola 4).

**QA:** tres escenarios con cuenta real de prueba.
1. Adulto que paga.
2. Menor manejado por su acudiente. Hoy **no hay** ningún menor con cuenta en el demo: crear uno.
3. Persona con varios roles (padre + deportista).

Para D0.1, registrar el esfuerzo en un deporte que no sea fútbol (tenis, natación) y comprobar la fila en la base.

**Métricas:**
- Filas de esfuerzo (RPE) por deporte por semana: deberían aparecer deportes distintos de fútbol.
- Activos de 30 días del rol deportista (línea base: 52).

---

## 3. Organizador (2 reales, 0 con el flujo nuevo)

**Objetivo:** que un organizador de torneos se registre, arme su torneo y cobre las inscripciones, sin restos del modelo viejo.

### Fase 0
- **O0.1:** averiguar por qué hay 0 organizaciones `event_organizer`.
  - ¿Se ve el registro?
  - ¿La landing lo ofrece?
  - Probar el alta de punta a punta en dev.
  - Tamaño: S.
- **O0.2:** los endpoints legacy dependen de `event_organizers`, que tiene 0 filas, y responden 403 siempre:
  - `events.route.ts` (~89, 121-143, 1777, 1806, 1923, 1961, 2020, 2086, 2247)
  - `organizers.route.ts` (~122-174)

  Mientras se decide si se retiran, que respondan **410** con un mensaje claro y no un 403 confuso. Tamaño: S.

### Fase 1
- O1.1: cobro en línea de inscripciones (B5 del spec). Usar los caminos de cobro existentes; no abrir un camino nuevo de `payments` (ya hay 13). Tamaño: L.
- O1.2: endurecer la RLS de `events` (Migración 4 del spec `organizador-torneos-modulo-aparte.md` ~292). Revisar línea por línea antes de aplicar. Tamaño: M.

### Fase 2 — retiro 🔒
- Borrar las 4 páginas viejas de `/organizer/*`, retirar `event_organizers`, el `POST /events` viejo y `organizers.route.ts` (spec ~293/311, V2-A ~88).

### Fase 3
- BLQ-10: facturación SaaS del organizador.

**Métrica:** cuántas escuelas `school_type='event_organizer'` existen y cuántos torneos e inscripciones tiene cada una.

---

## 4. Dueño de espacios / club de canchas (1 real activo)

**Objetivo:** que el dueño de un espacio gestione sus reservas y cobre, sin salir de su menú.

| # | Ítem | Capa | Tamaño |
|---|---|---|---|
| E0.1 | Verificar que las cuentas `venue` tengan el módulo `sedes_instalaciones`. Si no lo tienen, «Gestionar reservas» (que manda a `/facilities`) choca con el `ModuleGate`. Arreglarlo en el plan o en el entitlement que nace con el registro. | BD / Front | S |
| E1.1 | Gestionar reservas dentro de `/venue/reservas`: aprobar, cancelar y bloquear horarios. Hoy es solo lectura (`VenueReservationsPage.tsx`). | Front / RPC | M |
| E1.2 | `/venue/cobros`: hoy solo envuelve `SportMapsPaySettings`. Agregar la lista de cobros por reserva. | Front | M |
| E1.3 | Reserva pública: que un cliente sin cuenta pueda pedir una cancha (relación con el módulo de reservas que usa Dreamers). | Front / RPC | L |
| E2.1 | Actualizar ROADMAP BLQ-1 (~1910) y el punto #26 (~108). | Docs | S |

**Métrica:** reservas nuevas por semana en espacios `venue`.

---

## 5. Entrenador personal (14 reales, 3 activos)

**Objetivo:** que el entrenador independiente maneje clientes, rutinas y cobros sin rebotes.

| # | Ítem | Capa | Migración | Tamaño |
|---|---|---|---|---|
| T0.1 | El acceso rápido «Suscriptores» (`TrainerDashboard.tsx` ~122) pasa por `VendorGuard`, y el `vendor_profile` del entrenador nace inactivo, así que rebota. El onboarding del entrenador tiene que activar su `vendor_profile` (BFF `trainer/onboarding.ts` ~208), o quitar el acceso rápido. | BFF / Front | No | S |
| T0.2 | El perfil público lee `coach_availability`, tabla que **ninguna migración crea** (deriva de esquema). Escribir una migración idempotente (`CREATE TABLE IF NOT EXISTS`) que la versione tal como está viva. | BD | Sí | S |
| T1.1 | Planes y Pagos solo envuelven las pantallas de escuela. Adaptar los textos y las opciones al entrenador independiente. | Front | No | M |
| T1.2 | PT-P0-01..12 (`backlog/06-trainer.md` ~98-109): plan `coach_pro`, `/mi-plan`, `useEntitlements`. | Varias | Según ítem | L |
| T2.1 | Rediseño V2 del portal `/trainer/*` (el inventario lo marca MIGRAR). | Front | No | L |

**Métrica:** clientes activos por entrenador y rutinas asignadas por semana.

---

## 6. Profesional de bienestar (5 reales, 0 activos, 1 cita)

**Diagnóstico:** el producto existe y lee datos reales. El problema es que **nadie puede encontrar a un profesional**, porque `/explorar` está apagado. Sin descubrimiento no hay citas.

| # | Ítem | Capa | Tamaño |
|---|---|---|---|
| W0.1 | En «Mis Servicios», editar dice «Edición próximamente» (`VendorServicesPage.tsx` ~159). Construirlo. | Front | S |
| W0.2 | El paso «Perfil Profesional» del checklist lleva a `/vendor/onboarding` y `VendorGuard` lo devuelve (`useDashboardConfig.ts` ~96). Apuntarlo al perfil correcto. | Front | S |
| W1.1 | BW-P0-6: QA del recorrido completo. El profesional publica un servicio, un deportista o padre lo encuentra, reserva, asiste y paga. | QA | M |
| W2.1 | Descubrimiento: dentro de la escuela (la escuela recomienda a su nutricionista o fisio) antes que un `/explorar` público. Depende de la decisión D-5. | Front / RPC | M |
| W3.1 | BW-P0-1..8 restantes y precios (BLQ-10). | Varias | L |

---

## 7. Dueño de tienda y vendedor externo (0 activos)

**Diagnóstico:**
- `marketplace_transactions` **no existe** en la base. Está bloqueada a propósito hasta cerrar F-D del ruteo de pagos (MOD-11).
- La tienda está apagada en toda la plataforma (`store_enabled=false`).
- El registro todavía **ofrece «Tienda»** (dueño de tienda, rol legacy), y quien lo elige cae en un menú casi vacío.
- El vendedor externo no tiene forma de registrarse.

| # | Ítem | Capa | Tamaño |
|---|---|---|---|
| V0.1 | Sacar «Tienda» del registro y del selector de rol mientras la tienda esté apagada (`RegisterPage.tsx` ~727, `OnboardingRolePage.tsx` ~19). Alinearlo con `roles.is_visible=false`. | Front | S |
| V0.2 | Revisar si los jobs del BFF que tocan `marketplace_transactions` dejan errores cada minuto en los logs. Archivos: `wompi.ts`, `mercadopago.ts`, `recurring-charges.service.ts`, `invoicing.service.ts`, `maintenance.job.ts`. Si los dejan, protegerlos con el mismo chequeo de existencia o con `store_enabled`. Cuidar el Disk IO: nada de consultas fallidas cada minuto. | BFF | S |
| V0.3 | `AUTO_VENDOR_ROLES` (`constants/roles.ts` ~20-25) promete un perfil de vendedor que el trigger ya no crea para `store_owner`. Alinear la constante. | Front | S |
| V1.1 | Consolidar: `store_owner` pasa a `external_vendor` (UX-8), o se retiran los dos (decisión D-6). | BD / Front | M |
| V2.1 | (Solo si D-6 = activar marketplace) Cerrar F-D, aplicar `20260417000003`, stock por RPC con `FOR UPDATE`, payouts. | Todas | L |
| V3.1 | Retirar código muerto 🔒: `components/pages/RoleSelection.tsx`, `/vendor/inbox`, `/payouts`, `/shipping` y `/promotions` si se confirman 0 vendedores. | Front | S |

Ojo: la **tienda de la escuela** (Tienda V2, `/mi-tienda`, `/mis-compras`) es otra cosa que el marketplace de vendedores externos. Este bloque no la toca.

---

## 8. Decisiones del dueño del producto

| # | Pregunta | Recomendación |
|---|---|---|
| D-1 | ¿Se cierra ya el hueco de `/system/cleanup` y del barrido A0? | Sí, hoy. Es un cambio corto con test. |
| D-2 | Para el esfuerzo (RPE) en otros deportes: ¿métrica genérica para todos o definición por deporte? | Genérica: la escala de Borg es la misma en todos los deportes. |
| D-3 | «Mis documentos» del deportista: ¿se construye o se esconde? | Esconderlo hasta que una escuela lo pida. |
| D-4 | ¿Se retira lo legacy del organizador (`event_organizers`, `/organizer/*`)? | Sí, después de O0.1 y con un respaldo de la tabla (0 filas). |
| D-5 | ¿Se invierte en bienestar con 0 activos? | Solo el descubrimiento dentro de la escuela (W2.1). Nada de marketplace público todavía. |
| D-6 | ¿Marketplace de vendedores externos en 2026? | No por ahora. Fase 0 (dejar de ofrecerlo) y congelar. Reabrir cuando F-D esté cerrado y haya una marca interesada. |
| D-7 | ¿`routePermissions.ts`: se conecta o se borra? | Borrarlo; las guardas reales están en `App.tsx`. |

## 8b. Listo para promocionar (auditoría 2026-11-27, tarde)

Ninguno de los cuatro roles se puede promocionar hoy. El profesional se registra y trabaja, pero **el cliente final no puede encontrarlo, reservar ni pagar**.

**Ya corregido en código (2026-11-27, sin commitear):**
- **Admin:**
  - `/system/cleanup` y `/health/ai` pasan a `requirePlatformAdmin`.
  - El BFF ya no acepta `super_admin` venido de `school_members`: lo baja a `viewer`.
  - Tests en `admin-platform-gates.test.ts`, comprobados en rojo con el código anterior.
- **Deportista:**
  - Texto del comprobante: dice «Recibimos tu comprobante» y ya no «Tu cupo ha sido reservado».
  - «Buscar profesional» queda oculto mientras Explorar esté apagado.
  - `/my-event-registrations` exige sesión.
  - Multirol: la membresía activa cuenta en `ProtectedRoute`.
- **Entrenador personal:**
  - El acceso rápido «Mis suscriptores» (rebotaba) ahora es «Mis clientes».
  - El perfil público muestra los domingos: los días son ISO 1-7.
  - Los enlaces a `/explore` desde el perfil se quitaron.
- **Bienestar:**
  - El checklist «Perfil Profesional» lleva a `/vendor/public-profile`.
  - Se corrigieron las tildes y el texto «Mi Tienda está pausada».
- **Organizador:**
  - Ve su propio menú lateral y su barra de celular (antes veía el de academia).
  - Su inicio es `/school/tournaments`.
- **Club / canchas:** las canchas que se crean en el onboarding nacen `bookable_by='public'`.

**SQL listo, sin aplicar (necesita OK):**
1. `school_members` sin `super_admin` en el CHECK.
2. `rpe_borg` para todos los deportes. Medido en 60 días: Multideporte 288 entrenos, MMA 54, Gimnasia 28, Golf 7 no podían registrar el esfuerzo.
3. Pasar a públicas las canchas ya creadas: 1, la de Club runner SKATE.

`migrations:new` está bloqueado: hay dos migraciones del 11-26 sin commitear con versión anterior al head.

**Falta para poder promocionar:**

| Rol | Bloqueante | Tamaño |
|---|---|---|
| Club / canchas | `GUEST_WEB_BOOKING_ENABLED=true` en Render. Sin esa variable, la reserva sin cuenta responde 501 | S (config) |
| Club / canchas | La prueba de 1 mes bloquea las escrituras con 402. No hay plan de Canchas; la landing promete 3 meses | S (decisión) |
| Club / canchas | Aviso al dueño y correo al cliente por cada reserva nueva. La página dice «te lo enviamos por WhatsApp» y solo va por correo | M |
| Club / canchas | `/facilities` copia el enlace `/agendar/` en vez de `/reservar/` y muestra la pestaña «Clases de Prueba» | S |
| Organizador | Las landings dicen «Lista de espera» y «Próximamente» y no enlazan a `/register?role=organizer` | S |
| Organizador | «Escuela» en las pantallas de torneo; los medios de cobro están en `/school-config`, que no está en su menú | M |
| Organizador | Inscripción abierta sin cuenta (hoy es un enlace por equipo); límites del plan free | L |
| Entrenador personal | Alta no atómica: los inserts de `onboarding.ts:82-101` no revisan errores. Pasar a `provision_personal_trainer_workspace` | M |
| Entrenador personal | Reservar o pagar desde el perfil público (hoy solo hay WhatsApp); slug en la URL | L |
| Entrenador personal | `coach_availability` sin migración; textos «Workspace», «Tagline», «Padre/Madre»; Nequi y cuenta guardados en `payment_accounts` | S–M |
| Bienestar | Página pública propia `/profesional/:slug`, fuera de StoreGate, con servicios y `ServiceBookingModal` | M–L |
| Bienestar | «Reservar servicio» manda al carrito (apagado) y existe un enlace a `/vendor/:slug`, ruta inexistente | S |
| Bienestar | Cobro en línea (hoy «se acuerda con el profesional»); editar servicio; Facturación dice «no es para tu cuenta» | M |
| Ambos profesionales | El invitado sin cuenta pierde `redirectTo` en login → registro → verificación y cae en el onboarding de atleta | S |

## 9. Orden sugerido de ejecución

1. **Semana 1:**
   - A0.1-A0.5 (seguridad).
   - D0.1-D0.5 (deportista).
   - V0.1-V0.3.
   - T0.1-T0.2.
   - W0.1-W0.2.
   - O0.1-O0.2.
   - E0.1.

   Todo es S o M: lo que hoy rompe o miente.
2. **Semana 2-3:**
   - D1.x (calendario y plan del mes).
   - A1.x (fuente única y MFA).
   - E1.1.
   - W1.1 (QA del recorrido de bienestar).
3. **Después, según decisiones:**
   - O1 (cobro de inscripciones).
   - T1/T2.
   - V1/V2.
   - Retiros 🔒.
   - Paridad del deportista.

Antes de dar por cerrado cada ítem con migración: aplicarlo por una vía que deje rastro, verificar contra el objeto vivo (`pg_proc`, `pg_policies`) y correr `npm run seguridad:invariantes`.
