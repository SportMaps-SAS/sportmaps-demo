# Validación del módulo Instalaciones (`/facilities`) — 2026-11-09

Probado con la sesión de **cgonzalez** (dueño de ACADEMIA SUPERIOR BOGOTA, escuela de pruebas). Las pruebas corrieron sobre una copia de la escuela en el **gemelo local**, hecha con `clonar-academia.mjs`: el resto de las personas quedan anonimizadas y la base viva solo se leyó.

- **Estado del gemelo:** se le aplicaron las migraciones del repo posteriores al 2026-11-04, así que la capa de reservas F1 es la misma que en producción.
- **Cómo se verificó:** cada resultado se comprobó en la base. Las relaciones (FK) y el addon se compararon contra la viva.
- **Repetir la batería:**

  ```bash
  BASE_URL=http://localhost:3102 node docs/manuales/_src/instalaciones/validar.mjs instalaciones tarifas reservas clases
  ```

- **Qué necesita para correr:**
  - el build del frontend con las variables `VITE_*` del gemelo, servido en el puerto 3102;
  - el BFF del gemelo en el puerto 3103, con `CRONS_ENABLED=false`;
  - `PLAYWRIGHT_BROWSERS_PATH=D:\Users\Equipo\AppData\Local\ms-playwright`.

## Lo que funciona (23 de 29 casos OK; los otros 6 son hallazgos)

- **Instalaciones:**
  - crear, con las validaciones «Nombre es requerido», «Tipo es requerido» y «Capacidad es requerida»;
  - editar;
  - configurar disponibilidad: L-V 08-12 con bloques de 1 h generó 20 bloques.
- **Tarifas:**
  - las validaciones de hora y de política funcionan;
  - tarifa Público L-V 18-22 a $120.000 y tarifa Socio a $60.000;
  - fuera de una franja se cobra la «Tarifa por hora» ($80.000), y el servidor cobra exactamente eso;
  - la política de cancelación de toda la escuela es 24 h / 6 h / 50 %.
- **Reservas:**
  - a nombre de un invitado: confirmada, $120.000, sin pagar;
  - de uso interno: sin costo;
  - bloqueo por mantenimiento: la franja deja de ofrecerse;
  - bloquear encima de una reserva se rechaza con un mensaje claro (409);
  - reprogramar conserva el precio;
  - cancelar guarda el motivo y avisa «No hay devolución» cuando no se había pagado nada;
  - la búsqueda «Usuario de SportMaps» **no** trae gente de otras escuelas (RLS lo impide).
- **Clases de prueba:**
  - agendar;
  - realizada → convertida;
  - cancelar con correo y el WhatsApp ya armado.

## Hallazgos

| # | Gravedad | Qué pasa | Dónde |
|---|---|---|---|
| H1 | **Alta** | **Borrar una instalación borra en cascada todo su historial** de reservas, bloqueos, tarifas, políticas y disponibilidad. El diálogo dice lo contrario: «las reservas pasadas se mantendrán como histórico sin vinculación». En la viva la FK `facility_reservations_facility_id_fkey` también es `ON DELETE CASCADE`. Si la instalación tiene clases de prueba, asistencias o equipos ligados, el borrado falla con un error de base. | `SchoolFacilitiesPage.tsx` (diálogo «¿Eliminar instalación?»), `useSchoolData.ts` |
| H2 | **Alta** | **«Nueva Reserva» ignora «Configurar disponibilidad»** (el reloj de cada instalación). Ejemplo: la AREA CROSSFIT está configurada L-V 05:00-17:00, pero se ofrece el jueves de 06:00 a 22:00 y el domingo de 08:00 a 18:00. La grilla usa `facilities.available_hours`, que ninguna pantalla edita. El reloj solo alimenta las clases de cortesía y las de prueba. | `disponibilidad_canchas` (`20261105162611`), `AvailabilityManager.tsx` |
| H3 | **Alta** | **El módulo se ve completo sin el addon `reservations`**, pero reservar exige el addon. **Academia Superior no lo tiene en producción.** Allí «Nueva Reserva» deja llenar el primer paso y al elegir fecha dice «El plan de la escuela no incluye reservas de canchas». | `module-catalog.ts:171` vs `has_entitlement` |
| H4 | Media | Cancelar o reprogramar una reserva **no envía correo**, aunque el diálogo dice «Se le avisará a la persona por correo». Esas rutas solo llaman a la RPC. | `bff/src/routes/reservations.routes.ts` (`/:id/cancel`, `/:id/reschedule`) |
| H5 | Media | «Eliminar» **borra en duro una reserva confirmada** (cualquier estado), sin rastro en la tabla. | `reservations-admin.routes.ts` (DELETE) |
| H6 | Media | En la tabla, la columna **«Solicitante» queda vacía** para invitados y para uso interno. Solo se lee `profiles` por `user_id`. | `useFacilityReservations.ts:173` |
| H7 | Media | Las clases de cortesía con estado **`attended`** se muestran con el texto crudo en inglés. Las tarjetas (Confirmadas, Pendientes…) no suman el total: 14 en historial, 4 canceladas, 0 en el resto. | `SchoolFacilitiesPage.tsx:49-71` |
| H8 | Media | **El agendador de clases de prueba ofrece horas que ya pasaron hoy.** A las 20:40 ofreció el mismo día a las 05:00 y la agendó. | RPC `trial_class_get_joint_slots` |
| H9 | Media | Agendar una segunda clase de prueba con el **mismo WhatsApp** muestra el error crudo: «No se pudo agendar — duplicate key value violates unique constraint "uq_enrollment_unregistered_plan"». | `trial_class_create_booking` / `TrialClassBookingModal.tsx` |
| H10 | Baja | Al crear un bloqueo, **«Bloqueos próximos» no se actualiza**: sigue diciendo «No hay bloqueos…» hasta recargar la página. | `BlackoutsPanel.tsx` (no se invalida tras crear) |
| H11 | Baja | El resumen dice «Estado automático: Confirmada» también en bloqueos y reprogramaciones. | `OwnerReservationModal.tsx` |
| H12 | Baja | A una clase de prueba **cancelada** se le ofrece «Reenviar correo», que reenvía la **confirmación**. | `SchoolFacilitiesPage.tsx:153-177` |
| H13 | Baja | «Capacidad» arranca vacía y es obligatoria. Los contadores (capacidad, anticipación, ventana) no tienen `id`, así que sus etiquetas no están asociadas (accesibilidad). | `FacilityFormDialog.tsx:215-248` |

**Descartado.** El mapa de código suponía que borrar una instalación con reservas fallaba por la FK. No es así: es CASCADE (ver H1). También suponía que el buscador de usuarios traía gente de otras escuelas; RLS lo impide.

**Sin probar** (no hay datos para eso):
- aprobar o completar reservas `pending` del flujo viejo;
- los links públicos `/agendar/:slug`, `/reservar/:slug` y `/agendar-clase/:slug`;
- el rol `facility_manager`.
