# Bloqueo de escuelas por mora en la suscripción SaaS — PLAN (sin código)

Estado: **decisiones resueltas (2026-12-18). Migración escrita y ensayada en el gemelo (con ROLLBACK): `supabase/migrations/20261218115758_bloqueo_por_mora_saas.sql`. SIN aplicar. Falta BFF y frontend.**

Decisiones del dueño: **D1 = opción B** (staff bloqueado, familias normales) · **bloqueo el día 21** · **sin excepciones** (ni Dynasty ni nadie con factura vencida) · el muro **solo** deja pagar a SportMaps · hoy el bloqueo caería sobre **Monster y Dynasty**.
Relacionado: `docs/specs/trial-blocking-and-test-accounts.md`, `docs/periodo-de-prueba-aviso-y-bloqueo-2026-08-12.md`, mig `20260929183752` (ciclo de facturación).

## 1. Regla de negocio

| Día del mes | Qué pasa |
|---|---|
| 1 | El ciclo diario genera la factura del periodo (`period_start` = día 1). |
| 5 | Vence (`due_date = period_start + 5 días`). |
| 6 | La factura pasa a `overdue`. Recordatorios que ya existen. |
| 6–20 | **Gracia de 15 días.** Solo aviso al owner/admin de la escuela. |
| 21 | **Bloqueo total.** Se puede entrar, pero no se accede a nada salvo la pantalla de pago. |
| al pagar | Se desbloquea sola (no hay estado que limpiar). |

El 20 es el último día de gracia y el bloqueo arranca el **21 a las 00:00 hora Colombia** (decidido).

## 2. Cómo se decide (cálculo, no estado)

No se agrega un estado `past_due` a `school_subscriptions`. Se **calcula** en funciones propias (`school_billing_*`), **no** dentro de `school_is_operational()` (si entrara ahí, RLS bloquearía también a las familias):

> Escuela con `saas_billing_enabled = true` y alguna factura con `status IN ('pending','overdue')`, `amount_cents > 0` y `due_date + billing_grace_days < hoy (America/Bogota)` → **no operativa**.

Por qué calculado y no guardado:
- Sin cron nuevo y sin desfase: el `overdue` lo marca el ciclo una vez al día; mirar también `pending` con fecha vencida cierra ese hueco.
- Desbloqueo automático al marcar la factura pagada (ya existe esa acción en `AdminSubscriptionsPage`).
- No hay un segundo estado que pueda quedar pegado.

Nueva columna `school_subscriptions.billing_grace_days integer NOT NULL DEFAULT 15 CHECK (billing_grace_days BETWEEN 0 AND 90)`: la gracia por defecto es 15, pero se puede dar más a una escuela concreta sin tocar código.

**Sin excepciones:** la regla de mora **ignora `blocking_exempt`** y `account_type`. Quien tenga una factura con monto > 0 vencida más allá de la gracia queda bloqueado, sea Dynasty, Monster o quien sea. Lo único que no entra es lo que no puede tener factura: entidades informativas del mapa (no son clientes SaaS), facturas en $0 y facturas `cancelled`. `blocking_exempt` sigue valiendo solo para el bloqueo por *prueba vencida*, que es otra regla.

**Efecto hoy:** Monster y Dynasty. Antes de encender hay que revisar sus facturas reales (§7): Dynasty paga por transferencia conciliada a mano, así que si hay una factura `pending` que en realidad ya se pagó, hay que marcarla pagada **antes**, o se bloquea a un cliente al día.

## 3. Qué ve cada rol al llegar el día 21

| Rol | Gracia (6–20) | Desde el 21 |
|---|---|---|
| owner / admin de escuela | Banner con factura, monto y cómo pagar | **Muro**: entran, pero lo único accesible es la pantalla de pago a SportMaps (factura, monto, cómo pagar, contacto). Nada más, ni exportar |
| coach / staff | Nada | **Muro** con texto neutro: «El servicio de tu escuela está suspendido, habla con la administración». Sin montos ni deuda |
| padre / atleta | Nada | **Nada: todo normal**, incluido pagar sus cuotas. Sin banner ni aviso |

El muro es server-side: el BFF devuelve 402 `billing_overdue` también en GET, no solo en pantalla (si no, se evita con un curl). Lista siempre permitida: `/me`, `/support`, `/upgrade-requests`, `/admin` (super admin), webhooks, `/school/context`, y las rutas de la factura SaaS.

**Cambio técnico importante:** hoy el bloqueo es **por escuela**, igual para todos sus usuarios. Esta regla es **por escuela y por rol**, así que el BFF tiene que saber el rol del que llama en esa escuela (no basta `x-school-id`). Familias = rol parent/athlete sin rol de staff en esa escuela; quien tenga rol de staff y de padre a la vez (multirol) **se trata como staff** en esa escuela.

## 4. Por qué las familias quedan abiertas (decisión D1 = B)

La deuda es del owner/admin. Bloquear a padres presiona a través de gente que no debe, daña la reputación de la escuela y de SportMaps, le quita ingresos a la escuela (cuotas que ya son suyas) y deja sin carnet, asistencia y contacto de emergencia a menores. Los entrenadores sí van al muro porque dejan de operar y el dolor llega rápido al dueño. Esto **revierte para el caso de mora** la decisión del 2026-08-12 (padre con 402 al pagar): aquí el padre sigue pagando.

## 5. Piezas a construir (una sola fase, full-stack)

1. **DB** (migración nueva con `npm run migrations:new -- bloqueo-por-mora-saas`, más `migrations_ledger.json`):
   - columna `billing_grace_days`;
   - `school_is_operational()` con la rama de mora (mantener `SET search_path`, `GRANT EXECUTE` como hoy);
   - función `school_billing_block_state(p_school_id)` que devuelve `none | warning | blocked`, `days_overdue`, `invoice_number`, `amount_cents`, `due_date`. Valida el alcance del caller adentro. **Solo el owner/admin recibe monto y factura**; el resto recibe solo el estado;
   - `school_is_operational()` conserva el bloqueo por prueba como hoy; la mora es una rama **aparte, antes de las exenciones**, y se expone con un motivo (`trial` | `billing`) para que BFF y frontend muestren el texto correcto. Columnas nuevas de la vista, siempre al final.
2. **BFF**: `requireOperationalSchool` devuelve `billing_overdue` (nuevo código) en mutaciones **y** en GET cuando el motivo es mora; el motivo de prueba vencida sigue como está. Respeta el rol (decisión D1) y mantiene los pagos de familias en la lista permitida. Mantiene el fail-open actual.
3. **Frontend**: pantalla-muro `BillingOverdueWall` (reusa el patrón de `TrialStatusBanner`), con texto por rol; banner de gracia **solo para owner/admin** con cuenta regresiva «Te quedan N días»; enlace a la factura y WhatsApp comercial (`salesContact.ts`). Familias: ningún cambio visible.
4. **Panel super admin**: en `AdminSubscriptionsPage`, columna «mora» y botón para dar prórroga (sube `billing_grace_days` de esa escuela; es la válvula si algo sale mal, sin ser una exención). Marcar la factura pagada ya desbloquea.
5. **Avisos**: reutilizar `reminder_stage` (before/due/overdue). Añadir un aviso el día 13 («te quedan 7 días») y el día 20 («mañana se bloquea»). Texto y envío los aprueba la persona, sin auto-mensajes nuevos.
6. **RLS**: la mora **no** va en RLS (por eso no se toca `school_is_operational`): el muro es BFF + frontend. Un staff que llame directo al REST de Supabase seguiría leyendo; cerrarlo es una fase aparte. El bloqueo por prueba queda igual que hoy (`20260813170813_bloqueo_de_prueba_en_rls.sql`). Verificar en la base viva si está aplicada antes de prometer que el bloqueo es completo.

## 6. Decisiones (resueltas)

- D1 → **B**: staff bloqueado, familias normales.
- D2 → **bloqueo el 21**.
- D3 → **sin excepciones**, aplica a Dynasty también.
- D4 → **sin exportar**: el muro solo permite pagar.

Pendiente de verificar, no de decidir: ver §7 y §8.

## 7. Radio y verificación (antes de encender)

- **Monster y Dynasty primero:** consultar sus facturas reales en la base viva (monto, `due_date`, `status`, `saas_billing_enabled`) y confirmar con ellos si hay algo pagado fuera del sistema sin marcar. No lo verifiqué: solo tengo tu dato de que hoy serían esas dos.

- Contar cuántas escuelas quedarían bloqueadas **hoy** con la regla, cruzado con cuántas tienen miembros activos. Con `saas_billing_enabled = true` hay muy pocas, pero se mide, no se supone.
- Simular sesiones de owner, coach, padre y atleta con `set_config('request.jwt.claims', …)`.
- Prueba local con el gemelo de Docker y `ROLLBACK`; no aplicar migración en paralelo (regla de Disk IO).
- `npm run migrations:check` y `npm run seguridad:invariantes` después de aplicar.
- Encender con una escuela de prueba con factura vencida artificial antes de tocar las reales.

## 8. Riesgos

- **Automatizaciones de Monster y Dynasty:** ambas tienen bot de WhatsApp, cobros y jobs del BFF que escriben a nombre de la escuela. Hay que decidir si una escuela bloqueada los pausa o no (propuesta: los webhooks entrantes siguen pasando para no perder pagos; lo que *inicia* la escuela se pausa). Verificar qué jobs usan `service_role` y por tanto no pasan por el middleware.

- **Fail-open del BFF** (se mantiene): una caída de la consulta deja de bloquear en vez de apagar a todos.
- **Cache de 60 s** en el BFF: tras pagar, hasta 1 minuto de espera; se invalida con `invalidateOperationalCache` al marcar pagada.
- **Zona horaria**: la fecha de corte se calcula en `America/Bogota`, no en UTC, para que el bloqueo no caiga a las 7 p. m. del día 20.
- **No cancela nada**: es suspensión reversible. Coherente con `feedback_mora_no_cancela`: no se anulan inscripciones ni cobros.

## 9. Estado de la implementación (2026-12-18)

Hecho, sin aplicar a ninguna base ni desplegar:

- **BD**: `supabase/migrations/20261218115758_bloqueo_por_mora_saas.sql` (ensayada en el gemelo con ROLLBACK; staff de plataforma = `platform_admins`, nunca `profiles.role`).
- **BFF**: `bff/src/middlewares/moraSaas.ts`, llamado desde `requireAuth` (ya con la escuela resuelta, aunque falte `x-school-id`). 402 `billing_overdue` en todos los métodos para owner/admin y staff; padres, atletas y admin de plataforma pasan. Libres: webhooks, `/me`, `/admin`, `/support`, `/public`, `/devices`, `/school/context` y `/platform/invoices` (el PDF de la factura). `mark-paid` invalida el cache.
- **WhatsApp**: `postearMensaje` no manda **plantillas** (lo que la escuela inicia: campañas, recordatorios, avisos) si la escuela está bloqueada. El texto libre dentro de la ventana de 24 h (responder a quien escribió) no se toca.
- **Frontend**: `useMoraSaas` + `MoraSaasWall` (reemplaza todo el contenido; solo deja ver la factura) + `MoraSaasBanner` (gracia, solo admin), montados en `AuthLayout`.

**Banderas, apagadas por defecto** (se encienden juntas, después de aplicar la migración y revisar las facturas de Monster y Dynasty): `BLOQUEO_MORA_SAAS=true` en el BFF (Render, los tres) y `VITE_BLOQUEO_MORA_SAAS=true` en Vercel.

**Sin pausar todavía** (decisión pendiente): los correos a familias que mandan los jobs (`payment-lifecycle-emails`, `resumen-cuentas`, `soportes-recordatorios`, `acuerdos-de-pago-recordatorios`, estado de cuenta) y los canales de plataforma (el informe de batería sale por el número de SportMaps, no el de la escuela). Los **cobros automáticos** y el estado de los pagos siguen corriendo a propósito: las familias están normales y detenerlos descuadra la contabilidad.

**Multirol**: quien es staff y padre a la vez en una escuela bloqueada se trata como staff en esa escuela (no puede entrar como padre ahí).
