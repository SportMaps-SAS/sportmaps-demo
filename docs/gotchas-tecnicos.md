# Trampas técnicas de este repo

Cosas que ya costaron horas y que no se deducen leyendo el código. Las
**reglas obligatorias** están en `CLAUDE.md`; esto es el mapa de minas.

Deliberadamente **sin** datos de clientes, montos, credenciales ni nombres de
escuelas: eso vive en otro lado y no corresponde versionarlo.

---

## Base de datos

### Una sola Supabase para todo

`dev`, `staging` y producción apuntan a **la misma base**. No hay sandbox.

Escribir con la service key toca datos reales. Un script "de prueba" corre
contra producción. Tenerlo presente antes de cualquier `UPDATE` masivo.

### `payments.status` es `TEXT`, no el enum

Existe un tipo `pay_status`, pero la columna **no** lo usa. Castear a
`::pay_status` dentro de un `CASE` rompe. Usar literales pelados.

Es el motivo por el que la convención del repo es `text + CHECK` en tablas
nuevas y **no** `CREATE TYPE`.

### `enrollments.status` también es `TEXT`

Y **no** existe el valor `pending_payment` que a veces se asume. Además hay un
constraint XOR entre `user_id` y `child_id`: una inscripción es de un adulto o
de un menor, nunca de los dos.

### El catálogo de roles usa `school_admin`, no `admin`

`public.roles` no contiene `admin`. Pero `profiles.role` sí tiene perfiles con
ese valor, y `school_members.role` lo usa legítimamente para "admin **de esa
escuela**".

Son dos cosas distintas y confundirlas abre rutas de plataforma a gente de una
escuela. Al mapear roles, **nunca degradar a `athlete`** por defecto.

### Dos tablas de planes que no son lo mismo

| Tabla | Qué es |
|---|---|
| `school_subscriptions` | Lo que la escuela le paga **a SportMaps** |
| `subscription_plans` | **Deprecada** para escuela→familias desde 2026-08 (commits `f300860a`, `c6a024c0`). Sigue viva solo para `vendor_profiles` (trainers/wellness/stores), vía la policy `sub_plans_owner` |

`offering_plans` es la que el producto lee de verdad para las cuotas de
escuela — escribir solo en `subscription_plans` hace que el plan no aparezca
en ningún lado. `COMMENT ON TABLE` actualizado en la migración
`20260829011715`, verificado en vivo el 2026-08-29 (comentario anterior
estaba en `NULL`, no reflejaba la migración de mayo que se supone lo ponía).

### `apply_migration` (MCP) nunca usa el timestamp del archivo — siempre pone "ahora"

La herramienta MCP `apply_migration` de Supabase genera su propia versión en
`supabase_migrations.schema_migrations` al momento de correr, sin importar qué
timestamp lleve el nombre del `.sql` del repo o el comentario dentro del
archivo. Aplicar el archivo `20260821112428_algo.sql` puede terminar
registrado como `20260821130357` — versión distinta, mismo DDL. Confirmado en
vivo: pasó dos veces en la misma tarde, una vez con dos sesiones corriendo el
mismo cambio en paralelo, y otra conmigo mismo aplicando un archivo ya
reservado en el ledger.

Consecuencia práctica: si el DDL ya se aplicó una vez (por otra sesión, o por
vos mismo con otro nombre), reintentar `apply_migration` con el archivo del
repo **truena** — `column/relation already exists` — porque Postgres no sabe
nada de nombres de archivo, solo del objeto que ya existe. No es un bug que
arreglar; el esquema ya quedó en el estado correcto. Antes de reintentar algo
que "debería estar pendiente", confirmar contra la base (`to_regclass`,
`information_schema.columns`, o `select version, name from
supabase_migrations.schema_migrations order by version desc limit 10`) en vez
de asumir por el ledger del repo.

Mismo problema con cambios de **datos** (un `INSERT`/`UPDATE` puntual) corridos
vía `apply_migration`: quedan en `schema_migrations` con nombre y versión
propios, sin ningún `.sql` que los respalde en `supabase/migrations/` si nadie
commitea el archivo correspondiente. `npm run migrations:check` no lo detecta
— solo valida los archivos que SÍ están en el repo. El repo y
`schema_migrations` son dos historias que hay que cruzar a mano cuando algo no
cuadra, nunca asumir que una implica la otra.

### `execute_sql` (MCP) devuelve solo el resultado de la ÚLTIMA sentencia

Si mandas varias sentencias en una sola llamada (`select …; select …;`), la respuesta trae
únicamente las filas de la última. Las anteriores corren pero no se ven: una verificación con
tres `select` en un solo `execute_sql` parece "vacía" o "bien" sin serlo. Una consulta por
llamada, o unir los resultados con `union all` / un solo `select` con subconsultas.

### `school_athletes.enrollment_id` era `NULL` para atletas de plan sin equipo

La vista trae `enrollment_id` del lateral `te` (inscripción **con equipo**, `team_id IS NOT NULL`)
— el lateral `pe` (inscripción **con plan**) nunca seleccionaba `e.id`. Cualquier atleta inscrito
solo en un plan, sin equipo (el caso normal en escuelas tipo academia, no una rareza), tenía
`plan_name` correcto pero `enrollment_id` en `NULL`. Corregido 2026-08-27 con
`COALESCE(te.enrollment_id, pe.enrollment_id)` en las 3 ramas del `UNION ALL`
(`20260827144226_fix_school_athletes_enrollment_id_plan_only.sql`). Si algo lee
`school_athletes.enrollment_id` y sale `NULL` para un atleta que sí tiene plan activo, ya no
debería pasar — pero si aparece de nuevo, es la misma clase de bug.

### El monto que paga un atleta tiene precedencia

```
enrollments.monthly_fee  →  offering_plans.price  →  teams.price_monthly
```

Cualquier lector que se salte ese orden muestra un número distinto al que se
cobra.

### `payment_type` no es fiable

Una mensualidad pagada puede venir marcada como `one_time`. Para deduplicar o
clasificar, mirar el **concepto**, no ese campo.

### Borrar un usuario: referencias escondidas

Hay FKs que no se ven venir: `school_staff.coach_auth_id` y
`storage.objects.owner`. Borrar `profiles` a mano **antes** que el resto.

---

## RLS y permisos

Las reglas están en `CLAUDE.md`. Acá van las de **rendimiento**, que son otra
clase de problema:

### Los helpers sin envolver se ejecutan por fila

Una función `STABLE` pelada en el `USING` de una policy se evalúa **una vez por
fila**. Envolverla en `(SELECT fn())` hace que Postgres la evalúe una sola vez.

Al medirlo, **0 de ~74 sitios** lo hacían. En tablas grandes eso multiplica el
costo por el número de filas.

### `ALTER POLICY` no evita el lock

Cambiar una policy toma `ACCESS EXCLUSIVE` sobre la tabla igual que
`DROP + CREATE`. En una tabla caliente, planificarlo.

### Vistas con `LATERAL` no se pueden podar

`school_athletes` es una vista con 12 `LATERAL`. El planner no puede empujar
los filtros hacia adentro, así que cualquier consulta materializa mucho más de
lo que necesita.

---

## Migraciones

### El registro no dice qué está aplicado

Lo que se corre desde el **SQL editor** de Supabase cambia la base sin escribir
en `schema_migrations`. Hay decenas de migraciones que figuran "sin registro" y
sí están aplicadas.

Para saber qué está vivo, preguntarle al objeto (`pg_policies`, `pg_proc`), no
al repo. Ver `CLAUDE.md`.

### La cadena ya no reproduce la base

Hay cientos de objetos que la base tiene y el repo no crea. Correr las
migraciones desde cero **no** produce el esquema actual.

```bash
npm run migrations:drift    # mide la deriva
```

Consecuencia práctica: no asumir que un objeto existe porque hay una migración
que lo crea, ni que no existe porque no la hay.

### `DROP CONSTRAINT IF EXISTS` + `ADD` no es re-ejecutable

El `IF EXISTS` protege del caso "no está". **No** protege del caso "está y otro
objeto depende de ella", que es el que aparece al re-correr una migración ya
aplicada:

```
ERROR: cannot drop constraint uq_… because other objects depend on it
DETAIL: constraint fk_… on table … depends on index uq_…
HINT: Use DROP ... CASCADE
```

Pasó el 2026-09-09 con `20260909215933`: crea un `UNIQUE (id, school_id)` en
`school_whatsapp_integrations` y después una tabla cuya FK compuesta apunta a
ese único. En base limpia corre; en base ya migrada, la tabla que ella misma
creó le bloquea su primera sentencia.

**No aceptar el `HINT` de Postgres.** El `CASCADE` se lleva la FK dependiente y
te deja la tabla funcionando *sin* la garantía que esa FK daba — en ese caso,
que el `school_id` desnormalizado no pueda apuntar a otra escuela. Falla
silenciosa y difícil de detectar después.

Para una constraint que va a ser destino de una FK, la forma re-ejecutable es
agregar solo si falta:

```sql
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_…') THEN
    ALTER TABLE … ADD CONSTRAINT uq_… UNIQUE (…);
  END IF;
END $$;
```

Y el error, cuando aparece, casi siempre significa **que la migración ya está
aplicada** y alguien la está corriendo de nuevo — no que haya algo roto.

---

## Frontend

### Hay DOS `vercel.json` y gana el de la raíz

`frontend/vercel.json` es **código muerto**: Vercel usa el de la raíz del repo
(el que tiene `cd frontend && npm run build`).

Diagnóstico rápido cuando un rewrite no funciona:

```bash
curl -s -o /dev/null -w "%{http_code} %{content_type}\n" <url>
```

Si un rewrite hacia un destino externo devuelve `200 text/html`, **no es que el
destino falle**: el rewrite no matcheó y cayó al catch-all del SPA. El
content-type distingue los dos casos al instante.

### Los archivos de `public/` ganan sobre los rewrites

Si existe `public/algo.json`, ningún rewrite hacia `/algo.json` se aplica jamás.

### `vercel.json` valida esquema estricto

Una clave desconocida —por ejemplo `comment` dentro de un rewrite— rompe el
build. JSON no admite comentarios y Vercel no perdona.

### Los íconos del PWA tienen que ser PNG de verdad

Hubo un caso en que `favicon.png` y `sportmaps-logo.png` eran **JPEG con
extensión `.png`**. Chrome los rechaza como íconos inválidos, la app deja de
cumplir los criterios de instalabilidad y `beforeinstallprompt` **nunca se
dispara**: el banner de instalar desaparece sin ningún error visible.

Si el banner no aparece, sospechar del formato real de los íconos antes que del
código.

### El service worker puede entrar en bucle de recarga

Registrar el SW dos veces sobre el mismo scope con tipos distintos (clásico y
módulo) produce `controllerchange` en bucle. Por eso `injectRegister: null` en
`vite.config.ts` y el registro manual en `src/pwa/register.ts`.

### `localStorage` es del dispositivo, no del usuario

Sobrevive al cierre de sesión y al cambio de cuenta. Todo lo que se persista en
el cliente debe borrarse al cerrar sesión, salvo razón explícita.

Ya pasó tres veces: la marca de una escuela, el nombre en iOS y el caché de
respuestas de Supabase del service worker se filtraban entre usuarios del mismo
teléfono.

El `signOut` limpia una **lista enumerada** de claves, y esa lista se
desactualiza cada vez que alguien agrega una. Conviene migrar a un prefijo común
y borrar por prefijo.

### iOS ignora el manifest

En Safari, el nombre del ícono sale de `apple-mobile-web-app-title` (o del
`<title>`) y el ícono del `apple-touch-icon`. Además Safari lee esas etiquetas
**al parsear**: lo que React escriba después no cuenta para "Añadir a inicio".

Y una vez agregado, el ícono queda **congelado** — no se actualiza nunca.

### Pizarra táctica: cuatro trampas de gestos y de pantalla (2026-10-05)

Salieron de la auditoría del editor (`docs/specs/pizarra-tactica-material-y-3d.md` §9).

- **Un `<rect>`/`<path>` con relleno captura los toques de todo lo que tenga debajo.** La capa SVG
  de dibujo (z-40) va encima de los jugadores (HTML, z-10): una zona grande tapaba a los pines
  cubiertos (tocarla la borraba y no se podían arrastrar). Para una figura rellena, el relleno va
  con `pointer-events-none` y el borde interactivo es un trazo ancho transparente con
  `pointerEvents="stroke"`.
- **Un gesto táctil puede terminar en `pointercancel`/`lostpointercapture`, no en `pointerup`.**
  Una llamada, un gesto del sistema de iOS o un segundo dedo lo interrumpen; si el estado del gesto
  (vista previa, trazo, handle arrastrado) solo se limpia en `pointerup`, queda colgado hasta el
  próximo toque. Ambos eventos burbujean: alcanza con escucharlos en el `<svg>` contenedor.
- **iOS Safari hace zoom de página al enfocar un campo con fuente < 16 px.** Los campos
  compactos de la pizarra (etiqueta del jugador) tienen que subir a 16 px **solo en táctil**:
  `[@media(pointer:coarse)]:text-[16px]` (por tipo de puntero, no por ancho de pantalla: una
  tableta de 1024 px también es táctil).
- **`<Select>` de Radix: elegir el valor ya seleccionado no dispara `onValueChange`**, y un
  `<Select>` sin `value` (no controlado) puede mostrar un nombre que ya no existe. Controlarlo
  (`value={id ?? ''}`) y ofrecer una acción explícita para "volver a cargar".
- **Las preferencias de vista de la pizarra viven en `localStorage`** (`tactical_board_pin_style`,
  `tactical_board_pin_photos`) y se borran al cerrar sesión (`AuthContext.tsx`). La de las fotos
  **tiene que** borrarse: la foto de un menor no puede quedar prendida para el siguiente que use
  el dispositivo. Una clave nueva de la pizarra se agrega a esa misma lista.
  Excepción ya resuelta por prefijo: los «Ajustes de la pizarra» (M6g) van en
  `tactical_board_settings:<user_id>` (una clave por usuario) y el signOut borra todo lo que
  empiece con `tactical_board_settings:` (`clearBoardSettings`), sin enumerar.

---

## Correo

Los envíos masivos se cortaban alrededor de 100 destinatarios por el rate limit
del proveedor (2 por segundo). Se resolvió con lotes de 100 y un endpoint de
envío masivo en el BFF.

---

## Despliegue

- **Frontend** → Vercel. **BFF** → Render. **Migraciones** → manuales.
- Cada push dispara ~4 despliegues contra una cuota diaria acotada: **agrupar**,
  no pushear por commit.
- Todo empieza en `develop`. La promoción a `staging` y `main` la pide el
  usuario; **nunca** mergear a `main` por iniciativa propia.

### `sportmaps-dev`, `sportmaps-stg` y `sportmaps-prod` comparten UN repo y UN `vercel.json`

Los 3 proyectos de Vercel apuntan al mismo GitHub repo. Sin filtro, un solo
push a `develop` dispara build en los 3 (2 de más). El filtro vive en
`vercel-ignore-build.sh` (invocado desde `ignoreCommand` en el `vercel.json`
raíz, **no** desde el dashboard) y aplica dos reglas, en orden:

1. **Rama** — solo `main|staging|production|develop` construyen algo.
2. **La rama de ESE proyecto** — compara `VERCEL_GIT_COMMIT_REF` contra la env
   var `VERCEL_PROJECT_BRANCH` (Settings → Environment Variables, valor
   distinto por proyecto: `develop`/`staging`/`main`). **Fail-open** si la env
   var no está puesta — si alguien agrega un proyecto nuevo y se olvida de
   configurarla, este filtro no hace nada y ese proyecto vuelve a construir en
   cada push de cualquier rama.
3. **Qué cambió** — si el commit no toca `frontend/`, `vercel.json` ni el
   script mismo, se cancela. Comparado contra `HEAD^`, así que un commit que
   solo toca `bff/`, `supabase/`, `docs/` o `scripts/` no gasta un build.

Verificado en vivo 2026-09-06: de 7 commits seguidos que solo tocaban
`bff/`/migraciones, los 7 quedaron `CANCELED`. El filtro funciona — el
consumo de builds no viene de ahí.

### La cuota que se agota no es "por builds de más" — es Deployment Storage por deployment retenido

Cada proyecto retiene N deployments (`Settings → Git → Deployment Retention`,
`deploymentsToKeep` / `expirationDays` por API). Cada deployment retenido pesa
lo que pese el build completo del SPA (~200-300 MB con 78 páginas, PWA,
imágenes), **sin importar si ese build era necesario o no**. Bajar la
frecuencia de builds innecesarios ayuda a **Build Time** (cuota separada,
horas de build/mes), no a Function/Deployment Storage — para eso lo que
importa es **cuántos deployments se retienen**, no cuántos se disparan.

Confirmado en vivo 2026-09-06 vía dashboard (Team → Usage, la API de
desglose por proyecto es **solo Pro/Enterprise** — en Hobby no hay forma de
verlo por CLI, solo por dashboard):

| Proyecto | Deployment Storage |
|---|---|
| `sportmaps-dev` / `-stg` / `-prod` | ~2.1-2.2 GB cada uno (retención en 10) |
| `sportmaps-landing-page` | 150 MB |
| `qualitytechsolutions` (personal, mismo team) | 46 MB |

### NUNCA correr `vercel deploy` o `vercel link` manual desde una laptop

Los despliegues reales pasan **solo** por el push a Git (`git.deploymentEnabled`
en `vercel.json` raíz). Si alguien corre `vercel deploy`/`vercel --prod` a
mano desde una carpeta cuyo `.vercel/project.json` local quedó apuntando a un
proyecto que ya no existe (se borró, se renombró), la CLI en modo interactivo
puede ofrecer "crear un proyecto nuevo" — y si se acepta sin fijarse, Vercel
crea uno con nombre autogenerado (`<carpeta>-<timestamp>-<random>`) que nadie
va a recordar borrar. Así apareció y se quedó pesando 2.87 GB un proyecto
fantasma detectado el 2026-09-06 (ya no existe, pero tardó en liberar la
cuota).

Antes de correr cualquier `vercel <comando>` a mano: `vercel whoami` y
confirmar que el proyecto vinculado (`.vercel/project.json`, que **no** se
commitea) es el que se espera. Si la CLI dice "Project was either deleted,
transferred..." o pregunta si crear uno nuevo, **parar y avisar**, no aceptar
por default.

## Llamar una RPC desde el BFF le apaga su propia autorización

`bff/src/config/supabase.ts` crea el cliente con `SUPABASE_SERVICE_ROLE_KEY`.
Con el service role, **`auth.uid()` dentro de la RPC es `NULL`**. Y la guarda
estándar de las RPCs de este repo tiene esta forma:

```sql
IF v_caller IS NOT NULL AND NOT (public.is_super_admin() OR public.is_school_admin(...)) THEN
  RAISE EXCEPTION 'No autorizado…';
END IF;
```

Ese `v_caller IS NOT NULL` está ahí para que el cron y `service_role` puedan
correr. El efecto colateral es que **una RPC llamada desde el BFF se saltea su
propio chequeo de permisos**: pasa siempre. Si el endpoint del BFF no replica la
autorización, cualquiera con sesión válida puede operar sobre cualquier escuela.

Peor todavía con las RPCs que *derivan* identidad de `auth.uid()` en vez de solo
autorizar: `request_enrollment_pause` resuelve si el que pide es el acudiente con
`is_parent_of_child(auth.uid())`, así que por el BFF **falla siempre** con "No
autorizado", no es que pase de largo.

Regla: una RPC que autoriza por `auth.uid()` se llama **desde el frontend** con
el JWT del usuario —`(supabase.rpc as any)('nombre', { … })`, como
`set_school_athlete_status` y `create_invitation`— y así su gate es el gate real.
Por el BFF van solo las cosas que genuinamente necesitan service role (webhooks,
crons, el roster de asistencia que arma la lista él mismo).

## La pausa de vacaciones tiene DOS reglas, y confundirlas es el bug

`enrollment_pause_requests` (migración `20260910080206`) responde dos preguntas
distintas con granularidades distintas:

| Pregunta | Granularidad | Dónde vive |
|---|---|---|
| ¿Se cobra el mes M? | **MES** — `month_from`/`month_to` | `enrollment_pausada_en()`, usada por `open_month` |
| ¿Aparece en la lista de asistencia del día D? | **DÍA** — ventana recortada en `resumed_at` | `v_enrollment_pauses_effective` / `enrollment_pausada_el()` |

El que vuelve de vacaciones el 12 reaparece en el roster **el 12**, pero el mes
sigue sin cobro: la plata de ese mes ya se decidió cuando se aprobó la pausa (y
el cobro se anuló). Usar la ventana de días para decidir el cobro haría que el
cron del día siguiente le re-emitiera la cuota — un `payment` en `cancelled`
**no** bloquea la regeneración, porque el dedup de `open_month` solo mira
`pending/awaiting_approval/paid/partial/overdue/glosado`.

Pero "ignorar `resumed_at` en el cobro" a secas también estaba mal, y costó una
migración de fix (`20260910082323`): una pausa **programada** para un mes futuro
y **cancelada antes de que ese mes arranque** dejaba el mes sin cobro para
siempre. El admin programa julio por error, lo cancela en junio, y julio no se
factura nunca. La condición correcta es *el mes no se cobra si la pausa lo cubre
Y no terminó antes de que el mes empezara*:

```sql
AND (r.resumed_at IS NULL
     OR date_trunc('month', (r.resumed_at AT TIME ZONE 'America/Bogota')::date)::date
          >= <primer dia del mes>)
```

Esa condición está **duplicada** en tres lugares a propósito —
`enrollment_pausada_en()`, `open_month` y `preview_open_month`— para no meter una
llamada a función por fila en el CTE de generación. Si se toca uno, tocar los
tres.

Dos consecuencias que no se deducen leyendo el código:

- **`apply_late_fees` no excluye pausados y no hace falta que lo haga**: sin
  cobro no hay a qué aplicarle recargo. La nota de la migración `20260902171932`
  que decía que anular cobros era impracticable "porque `payments` no tiene
  `enrollment_id`" quedó superada: no lo tiene, pero sí tiene
  `period_year`/`period_month` + el trío de identidad del atleta.
- **El autopay, cuando se despliegue, hay que tocarlo.**
  `recurring_subscriptions` hoy **no existe en la base**, pero
  `bff/src/services/recurring-charges.service.ts` crea su propio `payments` por
  fuera de `open_month`. El chequeo de pausa va dentro de
  `claim_due_recurring_subscriptions`, o le cobrará la tarjeta a un pausado.
- **La puerta le sigue abriendo al pausado**: `access-auto-block.job.ts` bloquea
  por `payments.status = 'overdue'`, y un pausado nunca llega a overdue. Sale de
  la lista de asistencia pero el torno lo deja entrar. Deliberado, no un olvido.

## Control de acceso y torniquetes (ZKTeco)

### Render pone a Cloudflare delante: `clientIp()` con `req.ip` rechaza todo

Todo el tráfico a Render pasa primero por Cloudflare — **también el `*.onrender.com` crudo**, sin ningún
dominio nuestro (`curl -I` devuelve `Server: cloudflare` + `CF-RAY` junto a `x-render-origin-server: Render`).
No es un toggle de nuestro DNS ni algo que se pueda apagar. La cadena real son **dos saltos**
(cliente → Cloudflare → Render → app) y `app.set('trust proxy', 1)` descuenta solo uno: `req.ip` es la IP de
borde de Cloudflare, que **rota por request** (rangos 172.64.0.0/13, 104.16.0.0/13).

Costó ~24 h con los 4 torniquetes (GYM RM + Dreamers) en 403: el commit `42fef4d` cambió `clientIp()` de
`X-Forwarded-For[0]` (spoofeable) a `req.ip` — fix de seguridad bien intencionado, mal calibrado. El log lo
delata: el mismo serial aparece con 5–6 IPs distintas en minutos, todas de Cloudflare.

**Regla:** detrás de Render, la IP del cliente sale de `cf-connecting-ip` (Cloudflare lo sobrescribe, el
cliente no lo puede falsificar), con `req.ip` solo de respaldo para local/dev. Aplica a `clientIp()`
(`access-adms.ts`) y a `requestIp()` del WS (`bridgeWsServer.ts`, que además no pasa por `trust proxy`).
Nunca contar saltos de `X-Forwarded-For` a mano.

### Tres señales de vida distintas, solo una dice si la asistencia fluye

Un lector de Dreamers puede verse «en línea» y llevar días sin capturar nada:

| Señal | Qué prueba | Qué NO prueba |
|---|---|---|
| `bridge_heartbeats` (`door-bridge`) | el canal de **comandos** del bridge llega al backend | que la captura de asistencia funcione — es otro hilo |
| `turnstile_devices.last_seen_at` | lo que el script decida mandar (hoy: latido cada 60 s por el WebSocket —con respaldo HTTP si el BFF es viejo— **solo mientras `live_capture` está conectado**) | nada, si el script no manda heartbeat: se mueve solo al marcar |
| `access_events` recientes | hubo marcaciones | que hubiera gente marcando |

Pasó de verdad: LECTOR ENTRADA ~3 días sin capturar con `bridge_heartbeats` verde. La alerta vigente es
`alert_offline_access_devices()` (pg_cron, 5 min, 15+ min sin `last_seen_at`) — depende de que el script
mande el heartbeat. **No quitar `send_heartbeat()` del loop de captura** (la primera versión con
`live_capture` lo dejó definido pero sin llamar).

### `get_attendance()` trae TODA la tabla (y deshabilitar el lector para leerla deja el torniquete sin aceptar huellas)

`pyzk` no filtra por fecha: con ~48.000 registros acumulados un solo `get_attendance()` tarda ~47 s. La
primera versión del script lo envolvía en `disable_device()` — **el lector no acepta huellas todo ese
tiempo** — y el sondeo viejo (cada 5 s) lo dejaba deshabilitado cerca de la mitad del día. `get_attendance()`
no deshabilita nada por sí mismo; el barrido de respaldo ya no lo hace (`SPORTMAPS_BRIDGE_SWEEP_DISABLE_DEVICE=1`
lo restaura; leer con el equipo habilitado no se había probado en el MB360). La captura normal debe ser
`live_capture`, que **tampoco** debe llamar `disable_device()`. Y el barrido no se puede espaciar a «una vez
al día»: el backend descarta ATTLOG de más de 3 h (`ADMS_BACKLOG_SKIP_HOURS`), así que solo recupera algo si
corre al menos cada ~2 h (hoy cada 30 min).

### Un cursor que no avanza se traba para siempre

El guard «más de N eventos nuevos de golpe, no envío nada» tiene que **avanzar el cursor** igual: si no,
vuelve a ver los mismos eventos en cada ciclo y nunca sale solo (LECTOR ENTRADA, 102 eventos > 20). Y el
cursor compara contra el **reloj del lector**: una marcación con `timestamp ≤ cursor` se descarta — por eso
el barrido reenvía también una ventana anterior (los duplicados los absorbe el índice único
`device_id+zk_user_id+occurred_at`, y los efectos —banco de horas, notificaciones, asistencia— solo corren
en fila nueva).

### `apply_migration` rechaza `DROP FUNCTION` sobre una función viva

Reemplazar una RPC viva con `DROP FUNCTION` + `CREATE FUNCTION` fue rechazado cuatro veces en el aviso de
permiso del tool, aunque se aprobara en el chat. `CREATE OR REPLACE FUNCTION` (misma firma) pasó a la
primera **y además conserva el ACL** (`service_role` solo) y no deja ventana sin función. Usar
`CREATE OR REPLACE` siempre que la firma y el tipo de retorno no cambien; el `DROP` solo si de verdad
cambian. Para una migración grande, partirla (aditiva primero, reemplazos después) la hace revisable.

### El descuento del alta vivía solo en `amount` y se perdía al guardar el editor de atletas

**Caso real (Dreamers, 2026-10-10):** Zoe Barrera se registró con 5 % de descuento (insertada a $232.750).
Dos minutos después un `UPDATE` del BFF dejó el cobro en $245.000 —el precio del plan— y el pago manual se
registró sin descuento. La traza está en `audit_logs` (INSERT $232.750 → UPDATE `profile_id` nulo $245.000 → pago).

**Causa:** el descuento solo estaba "horneado" en `payments.amount` y en el texto del concepto («… (Desc. 5%)»).
La rama «mismo plan/equipo» de `PUT /students/:id` reescribía el monto de los cobros pendientes a la cuota
completa y no sabía que ese cobro tenía un descuento. El modal de pago manual tampoco lo conocía.

**Arreglo (migración `20261010140353`):** `payments.discount_pct` y `payments.list_amount`, escritos por
`create_enrollment_with_payments`. `repricePendingCharges()` (enrollmentBilling) recalcula respetando el % de
cada cobro, y el modal muestra «lista − descuento = valor» y pide confirmar si se registra un monto distinto.
**Regla:** cualquier código que recalcule o reverse un cobro con descuento debe volver a aplicarlo. Los cobros
anteriores a la migración se rellenaron leyendo el «(Desc. X%)» del concepto, solo los pendientes.

### Registrar un pago manual con un rol que no es owner/admin «funcionaba» sin registrar nada

**Causa:** la policy `Payments: update admin` solo deja actualizar cobros a `owner` / `admin` / `school_admin`.
El modal «Registrar pago manual» (`RegisterCashPaymentModal`) se muestra a cualquiera que no sea `coach`
(`canManageStudents = role !== 'coach'`), así que un `staff` (secretaría) hacía el UPDATE, RLS lo filtraba a
**0 filas sin error** y el modal anunciaba «Cobro registrado». Verificado en vivo el 2026-10-10 con una sesión
simulada de un `staff` de Dreamers (0 filas) frente a la del owner (1 fila).

**Arreglo:** el UPDATE individual ahora pide `.select('id')` y falla con un mensaje claro si no afectó filas; el
pago de varios cobros va por la RPC `register_manual_payments` (migración `20261010143350`), atómica y con la
misma regla de autorización (`is_school_admin` o super admin, escuela operativa, cobros pendientes/atrasados de
un mismo deportista, máx. 50). Ampliar el permiso a `staff` es una decisión de producto aparte: hoy NO puede.

### El primer cobro de un alta nacía vencido y con recargo al día siguiente

**Causa:** `dueInEntryMonth` (`prorationUtils.ts`) pone el vencimiento en el día de corte *o el día del alta si el corte
ya pasó* («un cobro no nace vencido»). Con corte 5 y gracia 0 (Dreamers), un alta el 10 vence el 10 y el cron
`apply_late_fees` de las 02:00 del 11 lo pasaba a `overdue` y le sumaba 5 %. Además `overdue` alimenta el bloqueo
automático. Pasó con Zoe Barrera y Avril Salomé Aguilar (2026-10-10).

**Arreglo (migración `20261011101750`, solo con `school_settings.late_fee_skip_signup_month = true`):** trigger
`trg_payments_primer_cobro_prox_corte` mueve el vencimiento del primer cobro mensual al corte del mes siguiente y
`apply_late_fees` nunca le suma recargo (`fn_is_first_monthly_charge`: primera mensualidad no anulada del atleta).
**Trampa:** quien redefina `apply_late_fees` debe partir del cuerpo VIVO, o pierde la exención sin que nada falle.

### En Dreamers el «dorsal» se usaba como ID del torniquete, y sin mapeo no abre

**Causa:** el registro tenía un campo «Dorsal» de texto libre; Dreamers escribía ahí el PIN del lector, pero el torniquete
solo reconoce a alguien con una fila en `zk_user_mappings`. Tres inscritos recientes tenían el número y no abrían.
**Arreglo:** el campo se reemplaza por el ID del torniquete y se asocia en el alta
(`docs/specs/dreamers-id-torniquete-en-registro.md`). Un dorsal escrito **no** crea mapeo.

### El botón «Compartir link» no aparecía: la escuela no tenía fila en `school_trial_class_settings`

**Causa:** el botón (Planes y Membresías y Ajustes de clases de prueba) exige `self_service_enabled` de esa tabla, que
se crea «lazy» al primer uso. Dreamers nunca la tuvo, así que no se mostraba. **Arreglo:** se activó con la RPC
`trial_class_self_service_save_settings` (reagendar 12 h, cobro `en_sede`) el 2026-10-13. El link es
`/agendar-clase/<slug>`; las categorías de clase de prueba de Dreamers están en 0.

### MB360: el borrado de un usuario por SDK se ve solo al reconectar

`SSR_DeleteEnrollDataExt(…, 12)` borra al usuario, pero **en la misma sesión** `SSR_GetUserInfo` lo sigue devolviendo; el
cambio se refleja al cerrar la conexión. Un script que verifique dentro de la sesión da un falso «no se pudo borrar» y,
si se detiene ahí, deja al usuario borrado sin restaurar (pasó con el PIN 12 de Dreamers el 2026-10-23; el respaldo
guardado antes de borrar lo recuperó). Verificar **reconectando**, y guardar siempre el respaldo a disco **antes** de
borrar. El SDK `zkemkeeper` es COM de 32 bits: va con `SysWOW64\WindowsPowerShell`, no con el Python de 64 bits.


### Comprobantes en el cobro equivocado: mover, no aprobar (incidente Monster 2026-11-18/20)

Un comprobante de $205.000 de la hija quedó en el torneo ($85.000) de la mamá. La escuela **aceptó** la glosa con la nota
«no corresponde a torneo, sino a mensualidad…» y eso **aprobó el torneo**; el saldo a favor no se registró porque el trigger
solo corría en `awaiting_approval → paid`, y `payment_audit_logs.changed_by` quedó NULL. Lo que cambió (migraciones
`20261127130504`, `…130507`, `…130509`; **aplicarlas en ese orden**):

- **«Este comprobante es de otro cobro»** = RPC `mover_comprobante_a_cobros(origen, destinos[], nota, monto?)`: mueve archivo,
  lectura, huella y veredicto (recalculado contra el destino) y deja los destinos **por aprobar**; el origen vuelve a como
  estaba antes del comprobante y su glosa se cierra como `REASIGNADA`. Los candidatos (todas las cuentas y fichas del teléfono,
  más el reclamo de WhatsApp) salen de `cobros_candidatos_para_comprobante`. En la app: cola Por aprobar («Otro cobro»), hoja
  de aprobación y diálogo de glosa.
- **Glosas apagadas** (`VITE_GLOSAS_HABILITADAS`, apagada por defecto; en el BFF, `GLOSAS_HABILITADAS`). Las abiertas se siguen
  resolviendo. **RATIFICADA** ahora suelta el comprobante como un rechazo (`rejected_receipt_url`, sin huella ni referencia,
  `receipt_rejected_at`): antes el índice único impedía volver a aplicarlo y la familia no recibía aviso por WhatsApp (H18).
- **Abono ≠ pago completo**: un comprobante en revisión que trae menos que lo debido queda `partial` con `amount_paid` = lo
  recibido aunque se pida `paid`, **salvo** que la escuela confirme el valor completo (`receipt_amount_confirmed`). Vive SOLO
  en `aprobar_comprobante_nucleo` / `aprobar_comprobante` / `resolve_glosa` (no hay trigger global: el
  `trg_pagos_abono_no_es_pago_completo` de los primeros borradores ya no existe). `resolve_glosa` ACEPTADA puede dejar el cobro
  `partial` sin lanzar: el BFF relee el estado y nunca dice «aprobado» de un abono. Origen: 14 clínicas de Monster pagadas por
  $300.000 con comprobantes de $150.000.
- **Saldo a favor** en todo paso a `paid` con comprobante, con el valor confirmado por la escuela antes que la lectura; si no
  se acredita (sin huella, lectura > 4×, error) el cobro queda `requires_review` con una nota, nunca solo un WARNING.
- **Auditoría:** el BFF entra con `service_role` (sin `auth.uid()`). Una RPC que recibe `p_actor` debe hacer
  `set_config('sportmaps.actor', p_actor::text, true)` para que `fn_log_payment_status_change` lo guarde en `changed_by`
  (y `sportmaps.audit_nota` para el porqué). El log ahora lleva `school_id` (antes la escuela no veía ninguna fila).
- **Sigue abierto (H6):** el saldo a favor se acredita y se consume contra el **dueño del cobro** donde quedó el comprobante.
  Si el comprobante era de otra persona de la familia, hay que moverlo **antes** de aprobar; después ya no hay RPC para
  trasladar un saldo a favor entre dueños.

### Comprobantes por WhatsApp: reglas de la ronda del 2026-11-27 (BFF)

- **Sobrante pequeño = en REVISIÓN, nunca aprobado.** Un comprobante MAYOR que el cobro (menos de la mitad del cobro de más),
  sin nada escrito que lo contradiga y con UNA sola persona con cobros abiertos en el teléfono, se estampa en ese cobro y
  queda `awaiting_approval`: a la familia solo «recibido» y que la escuela revisa la diferencia (`textoExcedente`), nunca
  «saldo a favor» ni «aprobado». Desde la mitad del cobro, o con otra persona con cobros abiertos, va a la escuela
  (`decidirCobroPorTexto` 2a, `revisarDestino` (d)). La acudiente que escribe o paga, o una ficha del teléfono SIN cobros, no
  cuenta como «otra persona» (I-1/I-3).
- **Nunca «el más antiguo» en silencio.** El cobro se elige por (1) lo que la familia escribe (mes, persona, concepto; el pie
  manda sobre la ráfaga; textos de hasta 30 min antes y 5 min después), (2) lo que dice el comprobante, (3) el recordatorio
  al que responde (salientes `cobro_*` de los últimos 10 días; desde la auditoría 5 cuenta SOLO si el mensaje cubría UN
  cobro y su `monto_cobrado` es el del comprobante: el estado de cuenta y el recordatorio de Mapi agrupan varios cobros y
  guardan `payment_ids`; un saliente viejo sin esa lista no cuenta), (4) si no, se PREGUNTA con
  botones. Al día (UNA mensualidad abierta) se aplica; 2+ abiertas sin el mes → pregunta. Lo organizado («mensualidad
  noviembre 145000 / Star vivo 110.000 / Mensualidad 125.000», «mensualidad y camisetas» con la suma exacta) se reparte en
  esos cobros (cada uno en revisión). Sin monto leído, nunca se aplica (a la escuela).
- **Interruptor del asistente (`whatsapp_settings.ai_enabled`) calla SOLO WhatsApp.** El correo de respaldo (recordatorios de
  cobro, estado de cuenta, aviso de pago aprobado a mano) sigue su lógica: sin asistente encendido o sin integración, la
  familia lo recibe por correo si la escuela tiene ese canal. Las campañas programadas esperan (sus envíos quedan
  `pendiente`). Un aviso de pago retenido sin correo posible vence a las 72 h (`aviso_no_entregado: asistente apagado: aviso
  vencido`) y no sale al volver a prenderlo.
- **Auditoría de pagos sin actor (excepción de sistema).** El rechazo AUTOMÁTICO por veredicto rojo (receipt-approval,
  `service_role`) no tiene persona: `reject_payment_receipt` no recibe `p_actor` y el GUC `sportmaps.actor` no se puede fijar
  desde PostgREST en la misma transacción. Queda `changed_by = NULL` con `p_reason_code = 'AUTOMATICO'` como rastro.
- **Privacidad (Ley 1581):** de un contacto marcado `personal` (WhatsApp de la dueña) solo se guarda en el bucket lo que es un
  comprobante (lo dice el pie o los textos, o el lector con el asistente encendido). El script `wa-rescatar-archivos` los salta
  salvo `--incluir-personales` y deja su CSV en el directorio temporal del sistema.
- **Libro de comprobantes (migraciones 20261127130504/…509).** La base se niega a acreditar de más: `auto_approve_payment`
  devuelve `false` (comprobante usado, insuficiente, de otra familia, método que no es NULL/`transfer`) → lo revisa una
  persona; las RPC lanzan P0001 `comprobante_ya_acreditado` (antes `comprobante_ya_aplicado`, el BFF lee los dos),
  `supera_comprobante`, `comprobante_otra_familia`. El TRIGGER manda un mensaje legible y el código en `error.details`:
  leer `details` además del prefijo (`codigoDelLibro`). No se reintentan; solo 40P01/55P03 se reintentan UNA vez. El
  estampado fija `transfer` SOLO en `payment_method` / `payment_channel` vacíos (ver N5 abajo; nunca `pse`/`card`).
- **Método y canal: NUNCA se cambian si ya tienen valor (auditoría 7, N5).** El libro y `auto_approve_payment` leen el
  canal de la FILA: ponerle `transfer` a un cobro cuyo abono fue en efectivo (o saldo a favor, o pasarela) movía ese abono
  de caja al libro de transferencias. `estamparComprobante` (bot, sellado de la app, Por clasificar, enlace público) lee
  `payment_method` y `payment_channel` y solo llena con `transfer` el que está en NULL; el `update` exige que siga NULL
  (`.is(…, null)`): si alguien lo llenó en el medio, no se estampa (`actualizado: false`) en vez de pisarlo. Ojo:
  `payment_channel` tiene default `'manual'` (20260411): eso ES un valor y no se toca; el libro no excluye `'manual'`.
  Si no se pudo leer el cobro, ninguno se toca.
- **Dejar de adivinar texto libre (auditoría 7, decisión del coordinador): ante la duda se PREGUNTA.** Preguntar nunca
  pone plata en el cobro equivocado. Tres reglas, en `whatsapp-nombre-de-pila.ts` (UN solo detector para todo el BFF:
  `decidirCobroPorTexto`, `hijoNombrado`/`acotarCobrosPorLoEscrito` e `interpretarEleccion`):
  1. **Personas solo por NOMBRE DE PILA**, como palabra completa y sin tildes. Nunca por un apellido suelto («bueno» no es
     Juan Bueno; «Ruiz» no es nadie). Homónimos de pila (Juan Ruiz y Juan David Ruiz): hace falta la palabra que los
     distingue; si no está, es DUDOSO. Un nombre de pila que es palabra común (`PALABRAS_COMUNES`: bueno, cruz, rico,
     franco, santos, alegría, paz, victoria, ángel, luz, rosa, mercedes, gloria, dolores, consuelo, esperanza, fe, sol,
     mar, cielo, reina, domingo, nina/nino —«niña» sin eñe—, máximo, simón, lucas…) o un mes («Abril», «Julio») tampoco
     nombra a nadie: DUDOSO. La lista solo crece. (Auditoría 8, R1) En `decidirCobroPorTexto` el SEGUNDO NOMBRE de un
     hijo también lo nombra («es de Camila» = María Camila Ruiz López), si no es palabra común ni lo tiene nadie más; si
     es el nombre de pila de otra persona, DUDOSO. (Auditoría 9, R9-1) SOLO en nombres de 4+ palabras: en «Juan Ruiz
     López» (el formato más común) la segunda palabra es el primer APELLIDO, y «pago con mora», «le envío la plata» o la
     nota «ANDRES RUIZ» le llevaban la plata al hermano. Con 3 palabras «es de Camila» se pregunta.
  2. **El recordatorio decide** (uno solo; dos o más → se pregunta entre ellos) únicamente si en la ventana del
     comprobante (pie + TODOS los textos de la ráfaga, sin filtrar) la familia no escribió nada, o si lo escrito se
     ENTIENDE entero (`textoEntendido`: solo saludo, cortesía, palabras de pago, meses, montos, parentesco y nombres de la
     familia) y nombra EXACTAMENTE el cobro recordado: ni otra persona (tampoco en la nota del comprobante), ni un nombre
     dudoso, ni otro mes, ni otro concepto, ni otro valor. (Auditoría 8, R1/R2) Para avalar, lo escrito se entiende SOLO
     con el nombre del recordado y el de quien paga: cualquier palabra del nombre de OTRA persona (pila, segundo nombre o
     apellido, aunque el recordado la comparta: «Ruiz») ya no avala; tampoco el parentesco («mi hija», «la niña», «el
     hermano», «el deportista») ni «de los 2»/«ambos» cuando hay dos o más personas con cobros. (Auditoría 9, M1) Ni
     un pronombre en lugar del nombre («es de él», «es de este», «de ese»; «de este mes» sí vale) ni «son 2
     mensualidades» con el monto de una (`senalaSinNombrar`). (Auditoría 9) La NOTA del comprobante con una palabra del
     nombre de otra persona que NO está en el del recordado ni en el de quien paga tampoco avala, con o sin texto («RUIZ»
     del papá de los dos sí puede venir). Si no: al nombrado solo si es inequívoco (una persona por su
     nombre de pila, texto entendido) y su ÚNICO cobro cuadra; si tiene varios, se pregunta entre los suyos; si no, se
     pregunta. «Mañana Juan no va», «ese no es de Sofía», «creo que de Juan» → se pregunta. Lo mismo en 3c (confirmar el
     mes). Un nombre suelto ya no hace que un texto «cuente» para el mes (`textoCuentaParaElPago`).
  3. **Entre varios cobros iguales del mismo deportista nunca «el más antiguo» en silencio** (tampoco en
     `acotarCobrosPorLoEscrito`): se pregunta.
- **«¿A cuál cobro?»: solo eligen las respuestas afirmativas claras (auditoría 7, regla 3).** Número de opción, nombre
  de pila de un deportista de la lista, mes de la lista, «todos». Una negación («no es de Sofía», «ese no», «el de Juan
  no, el de Sofía») o una duda («no sé», «creo», «no me acuerdo», «no estoy segura», «tal vez», «puede ser») no se
  interpreta: se repregunta con la lista completa. Un «no» puro («no», «no gracias», «no, espera») cancela sin aplicar.
  «Ninguno de los dos» solo → a la bandeja como acción (`ninguno_de_los_cobros`); «ninguno, es de Juan» → se repregunta.
  Descartar no es elegir: «julio y agosto ya están pagos» con tres opciones pregunta por la que queda. (Auditoría 8, E1)
  También repreguntan la exclusión y el descarte («todos menos el de Juan», «excepto», «salvo», «sin contar», «nunca»,
  «jamás», «nop», «nel», «el otro»), la duda sin tilde («nose», «ns») y «el de Sofía ya está pago / ya le pagué».
  (E2) «El de este mes» / «el pendiente» / «el último» / «la deuda» / «lo atrasado» solo ELIGEN dentro de un mismo
  deportista; entre dos o más deportistas acotan a los de esa fecha y se repregunta (aunque quede uno). Con empate de
  vencimiento → se repregunta entre los empatados. TODA repregunta suma `retries`; pasado el tope (2) va a la escuela.
- **Por clasificar: la constancia del comprobante anterior va ANTES de estampar, y sin ella no se aplica (auditoría 7,
  N6).** Al reemplazar el archivo de un cobro abonado, «comprobante anterior conservado (ruta): Por clasificar va a
  reemplazarlo (intento) por …» se escribe en `payment_audit_logs` (con `changed_by` = quien aplica) ANTES del estampado;
  si no se puede guardar (dos intentos) → 500 `historial_no_guardado` y NO se estampa: la evidencia nunca queda solo en
  un log. (Auditoría 8, E5) El HECHO se anota después: «lo reemplazó por …» solo si el estampado tuvo éxito; si dio
  409, «NO lo reemplazó (intento fallido: …)»; si dio error (500, timeout), «no se pudo confirmar el reemplazo
  (error: …)» (auditoría 9, M4: un timeout no prueba que el UPDATE no quedó). Esas notas de después no frenan la respuesta.
  Es idempotente (misma nota en el mismo cobro = ya está): un reintento tras 409/500, o el que reanuda tras un cierre
  fallido, no la duplica. Sin archivo previo, la escritura es optimista (`archivo: null` → `receipt_url IS NULL`).
- **Referencia normalizada = la del libro, en TODO el BFF (auditoría 7).** `normalizeReference` es
  `upper(regexp_replace(ref, '[^0-9A-Za-z]', '', 'g'))` igual que `_libro_ref` (20261127130504), y con menos de 6
  caracteres es «sin referencia» (null). Es lo que se escribe en `receipt_reference_norm` y con lo que corre
  REFERENCIA_DUPLICADA. Lo YA guardado con la normalización vieja (mayúsculas sin espacios ni guiones, con puntos y
  barras) no se reescribe. (Auditoría 8, E4) Por eso `.in(…)` con las formas de la entrante NO alcanza («M123.456»
  guardada no aparece buscando «M-123456»): el dedup busca con `filtroDeReferenciaGuardada` → `.or('col.imatch."^…$"')`,
  una expresión que entre cada letra o dígito de la norma solo admite no-alfanuméricos, o sea exactamente
  `normalizeReference(guardada) === normalizeReference(entrante)`. (Auditoría 9, M5) La norma va recortada a 64 dentro
  del filtro (`REFERENCIA_EN_FILTRO_MAX`; más larga → compara el prefijo, sin anclar el final). Si la consulta FALLA no es
  «no usada»: el veredicto lleva `REFERENCIA_NO_VERIFICADA` (amarillo, nunca verde), `pagoYaRegistrado` devuelve
  `sin_verificar` (a la escuela) y la recuperación reintenta. Solo la búsqueda por lotes de la bandeja sigue con
  `formasGuardadasDeReferencia` (y normaliza en memoria lo leído). Dos referencias «sin referencia» nunca son «la misma»
  (`mismaReferencia`). El frontend que todavía escriba `receipt_reference_norm` tiene que usar la misma regla.
- **Archivo nuevo en un cobro → su lectura o NULL, nunca la del anterior (base v7, punto 4).** `columnasDeLectura` manda
  `receipt_image_sha256`, `ocr_reference`, `receipt_reference_norm` y el resto de `ocr_*` del archivo NUEVO, con `null`
  explícito cuando faltan (PostgREST omite las llaves `undefined` y dejaba la lectura del comprobante anterior). La
  lectura del servidor antes de auto-aprobar escribe `ocr_reference` y su `receipt_reference_norm` juntas. Tras un
  rechazo AUTOMÁTICO (`reject_payment_receipt`) el BFF no vuelve a escribir la referencia de ese cobro.
- **Mapi y `revision_familia` (base v7, N6).** Si `aprobar_comprobante*` devuelve `revision_familia: true`, Mapi agrega el
  aviso fijo `AVISO_REVISION_FAMILIA` («Revisar: este comprobante también se relaciona con otra cuenta o identidad de la
  escuela…»). Nunca muestra `nota_revision` tal cual: trae el monto acreditado a la otra familia.
- **Actor de los cambios de estado hechos por una persona vía service_role.** `fn_log_payment_status_change` toma el
  actor de `auth.uid()` o del GUC `sportmaps.actor`, y el GUC no se puede fijar desde PostgREST en la misma transacción.
  Las RPC con `p_actor`/`p_por` lo fijan ellas (aprobar_comprobante_por, mover comprobante, glosas, cierre de Por
  clasificar con `p_por`). El estampado de Por clasificar es un `update` directo: el log de estado dice «sistema
  (service_role)», y la persona queda en la constancia (`changed_by`) y en el cierre de la fila (`p_por`). Pendiente de
  base: una RPC de estampado con `p_actor` si se quiere el actor en el propio log de estado. Fuera de este flujo, las
  cancelaciones de `students.ts` tampoco llevan actor.
- **Cursor del aviso de pago por (created_at, id) (D-A9).** Con solo `created_at`, las filas con el mismo instante que la
  última de un lote lleno se saltaban para siempre.
- **«Este pago ya estaba registrado» solo con la MISMA referencia (o la misma imagen).** Por monto y fecha puede ser el
  adelanto del mes siguiente: va a la bandeja como acción, nunca cerrado como informativo.

### Dreamers: marcaciones perdidas 3→11-dic-2026 y trampas de la herramienta de bloqueo (2026-12-11)

- **Un latido sano NO prueba que lleguen marcaciones.** El bridge manda el latido por WebSocket (autenticado por llave) pero
  las marcaciones por HTTP `/iclock/cdata`, que pasa por el filtro de IP. Dreamers tenía `ip_check_mode='off'` con IPs
  *privadas* (192.168.1.x) en `ip_address`, así que caía al filtro global `ACCESS_DEVICE_IP_ALLOWLIST`; al cambiar la IP pública
  de la sede, todo `/iclock/*` dio **403 con cuerpo vacío** y nada avisó durante 9 días. Arreglo: `ip_address` = IP pública +
  `ip_check_mode='enforce'` (la caché del dispositivo tarda hasta 5 min). Frágil si el proveedor vuelve a cambiar la IP:
  la solución de fondo es `INF-16` (ingesta autenticada por llave) y una alarma de «latido sin marcaciones».
- Esas marcaciones se dieron **por perdidas** (decisión del usuario): el servidor descarta ATTLOG de más de 3 h
  (`ADMS_BACKLOG_SKIP_HOURS`) y el bridge viejo de la PC (archivo del 6-oct, sin `BRIDGE_VERSION`) salta lotes de >20 eventos.
- **PowerShell no distingue mayúsculas en variables:** `$json` pisó al parámetro `-Json` (switch) y `$indice` a `$Indice`.
  No reutilizar un nombre que difiera de un parámetro solo en mayúsculas.
- **PowerShell 5.1 devuelve un arreglo JSON como UN solo objeto** (`$raw | ConvertFrom-Json`): aplanar con
  `$obj | ForEach-Object { $_ }` antes de leer/editar registros; con 0 elementos no se nota y con 1 revienta.
- **`icacls` con nombres de grupo falla en Windows en español** («Administrators» no existe, es «Administradores»): usar SID
  (`*S-1-5-18` SYSTEM, `*S-1-5-32-544` Administradores).

### Alarma «latido sano pero sin marcaciones» (2026-12-13)

`bff/src/jobs/silencio-marcaciones.job.ts` (cron cada 30 min, 06:00–21:30 COT, solo lectura, solo producción; kill-switch
`DISABLE_SILENCIO_MARCACIONES=true`; `SILENCIO_MARCACIONES_FUERA_DE_PROD=true` para probarla). Avisa por **correo al equipo
SportMaps** (`correosDeSoporte()`), no a la dueña de la escuela. Dispara si: (1) la escuela tiene un lector activo con latido
de ≤ 15 min (si todos están caídos ya avisan `alert_offline_access_devices` y `bridge-heartbeat-check`), (2) no hay ninguna
fila en `access_events` en las últimas 3 h y (3) en esa misma franja, el mismo día de la semana, las 4 semanas anteriores
promediaron ≥ 5 marcaciones con ≥ 2 semanas con actividad (la noche, el domingo muerto o una sede nueva no disparan). Un correo
por escuela y por bloque de 6 h mientras dure (reserva en `email_sends`, idempotente entre los 3 BFF).

**Límite conocido:** depende de la base histórica. Con los datos de dic-2026, el apagón de Dreamers (3→11-dic) habría saltado
el **domingo 6-dic** (base 27–39 marcaciones por franja contra 0), pero no entre semana (martes/jueves promediaban < 5).
Para Dreamers mejorará solo al acumular semanas con tráfico. Subir la sensibilidad (`ESPERADO_MIN` 5 → 3) multiplica las
falsas alarmas: con un promedio de 3, el 5 % de las franjas normales tiene cero marcaciones.
