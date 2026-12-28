# Puente ZKTeco -> SportMaps (Dreamers Gymnastics)

## Por qué existe esto

Los 2 lectores de Dreamers son **ZKTeco MB360/ID** (plataforma `ZMM220_TFT`).
Ese modelo no soporta HTTPS en su push ADMS nativo, y el backend
(`bffdev.sportmaps.co`) solo habla HTTPS — Render va detrás de Cloudflare y
eso no se puede apagar desde nuestro lado. Sin este bridge, los lectores nunca
completan el push y no llega nada al backend — confirmado el 2026-08-21: cero
handshakes/`options` reales de estos seriales en `adms_device_log`.

RMGYM usa un modelo distinto (**F22ID**, plataforma `ZLM60_TFT`) que sí
soporta HTTPS nativo y no necesita este bridge para la asistencia (su bridge,
`scripts/gymrm-door-bridge/`, solo ejecuta la apertura remota).

Investigado y descartado: el MB360 no tiene ninguna actualización de
firmware conocida que agregue HTTPS. Ver
[MB360 | ZKTeco](https://zkteco.systems/en/product/english-mb360/).

Detalle del incidente de 2026-08 en
[`docs/specs/adms-ip-allowlist-per-device.md`](../../docs/specs/adms-ip-allowlist-per-device.md);
arquitectura vigente y límites conocidos en la **§8** de
[`docs/specs/dreamers-banco-de-horas-torniquete.md`](../../docs/specs/dreamers-banco-de-horas-torniquete.md).

## Qué hace `dreamers_bridge.py` (arquitectura vigente, 2026-10-05)

Corre en una PC de la red local de Dreamers, con **cuatro piezas** que no deben confundirse:

1. **Captura en vivo (un hilo por lector).** `live_capture()` de `pyzk`: el equipo empuja cada
   marcación al momento, el script la reenvía a `POST /iclock/cdata` imitando el formato ATTLOG del
   equipo (el backend la procesa igual que si viniera directo). No trae el historial y no se pone más
   lenta con el tiempo. **No deshabilita el lector** — necesita que siga aceptando huellas.
2. **Latido por lector, por el mismo WebSocket** (sin peticiones HTTP periódicas): cada 60 s el heartbeat del
   socket lleva la lista de lectores que siguen capturando y el backend actualiza su
   `turnstile_devices.last_seen_at`. Si el backend aún no lo soporta (no anuncia `device_heartbeat` en el
   `auth_ok`), el script cae al `GET /iclock/getrequest` por lector cada 60 s, así que el orden de
   despliegue no importa. **Solo mientras la captura en vivo está conectada**. `last_seen_at` significa «capturando», no «el
   proceso existe». La alerta `alert_offline_access_devices()` (pg_cron, 5 min) avisa al owner si pasan
   15+ min sin él — cubre también «la captura murió».
3. **Barrido de respaldo** cada 30 min (el primero a los 60 s de arrancar): `get_attendance()` completo
   por si la captura perdió algo (caída del hilo, reinicio del equipo, un comando que la pausó).
   Reenvía lo posterior al cursor **y los últimos 10 min anteriores** (duplicados: los absorbe el
   backend). Es la red de seguridad, no el camino normal: con ~48.000 registros en el equipo tarda ~47 s
   por lector ocupando la única conexión SDK (la captura en vivo se pausa ese rato). **No deshabilita el
   lector**: el torniquete sigue aceptando huellas. No espaciarlo más de ~2 h — el backend descarta
   ATTLOG de más de 3 h, así que un barrido menos frecuente no recuperaría nada.
4. **Comandos por WebSocket** (`wss://bffdev.sportmaps.co/bridge/ws`): una conexión persistente, sin
   sondeo HTTP. El `auth` pide `open_door`, `set_group`, `disable_user` y `enable_user`. Ejecuta por SDK
   local: apertura manual (`CMD_UNLOCK` en décimas de segundo, nunca `conn.unlock()`) y bloqueo por mora
   (`set_user()` prendiendo/apagando el bit 0 de `privilege`; `set_group` solo por comandos viejos). La
   conexión se renueva sola cada día a las **3 am hora Colombia**. El ack del comando sigue siendo HTTP.

**Coordinación:** el firmware atiende una sola conexión SDK a la vez. Cada lector tiene un `Lock` y un
par de `Event`s para que la captura ceda el equipo (en su siguiente tick de 2 s) a un comando o al barrido.
Todo acceso SDK que no sea la captura pasa por `device_access()`.

**Cursor:** `bridge_state.json` (se crea solo, `last_sent_<serial>`) evita reenviar eventos. Solo avanza
hacia adelante. **No borrar ese archivo** salvo que quieras que vuelva a considerar todo el historial. Si
aparecen más de 20 eventos nuevos de golpe (reloj del equipo corrido o una caída larga) el script los
**salta y avanza el cursor** — avisa fuerte en el log (`ALERTA`); si eran asistencia real que se quería
recuperar, usar `diagnostico_backlog_asistencia.py` **antes** del siguiente reinicio, y recordar que el
backend descarta de todas formas ATTLOG de más de 3 h (`ADMS_BACKLOG_SKIP_HOURS`).

### Variables de entorno (todas opcionales salvo la llave)

| Variable | Default | Para qué |
|---|---|---|
| `SPORTMAPS_BRIDGE_API_KEY` | — (**obligatoria**) | la misma llave global que `BRIDGE_API_KEY` en Render |
| `SPORTMAPS_BRIDGE_PULSE_DECISECONDS` | 2 | pulso de apertura (ver «calibrar» abajo) |
| `SPORTMAPS_BRIDGE_LIVE_CAPTURE_TICK_SECONDS` | 2 | cada cuánto la captura revisa si debe ceder el equipo |
| `SPORTMAPS_BRIDGE_DEVICE_HEARTBEAT_INTERVAL_SECONDS` | 60 | heartbeat HTTP por lector — **solo de respaldo** si el backend no soporta el latido por WebSocket |
| `SPORTMAPS_BRIDGE_WATCHDOG_STALL_SECONDS` | 300 | si un hilo crítico pasa este tiempo sin avanzar, el proceso se cierra y la tarea lo relanza (0 = desactivado) |
| `SPORTMAPS_BRIDGE_CATCHUP_INTERVAL_SECONDS` | 1800 | barrido de respaldo |
| `SPORTMAPS_BRIDGE_CATCHUP_FIRST_DELAY_SECONDS` | 60 | primer barrido tras arrancar |
| `SPORTMAPS_BRIDGE_CATCHUP_LOOKBACK_MINUTES` | 10 | ventana anterior al cursor que el barrido reenvía |
| `SPORTMAPS_BRIDGE_SWEEP_DISABLE_DEVICE` | 0 | `1` = el barrido deshabilita el lector mientras lee (comportamiento viejo; solo si leer habilitado da problemas) |
| `SPORTMAPS_BRIDGE_MAX_EVENTS_PER_CYCLE` | 20 | tope de eventos «nuevos de golpe» antes de saltar |
| `SPORTMAPS_BRIDGE_HEARTBEAT_INTERVAL_SECONDS` | 60 | heartbeat del WebSocket (canal de comandos) |
| `SPORTMAPS_BRIDGE_WS_RECONNECT_HOUR` | 3 | hora Colombia de la reconexión diaria |
| `SPORTMAPS_BRIDGE_WS_RECONNECT_BACKOFF_SECONDS` | 5 | espera tras una caída del WS |
| `SPORTMAPS_BRIDGE_LIVE_CAPTURE_BACKOFF_SECONDS` | 5 | espera tras una caída de la captura de un lector |

## Instalación (una sola vez, en la PC de Dreamers)

1. Instalar Python 3 (python.org) si no está — **"Install for all users"**,
   no "solo para mí" (la tarea programada corre como `SYSTEM`, que no ve
   el PATH de un usuario individual — mismo gotcha que ya salió con GYM RM).
2. Copiar toda esta carpeta a la PC del club (hoy `C:\SportMaps\dreamers_bridge`).
3. Abrir PowerShell **como Administrador** en esa carpeta:
   ```powershell
   python -m pip install -r requirements.txt
   [Environment]::SetEnvironmentVariable("SPORTMAPS_BRIDGE_API_KEY", "LA_MISMA_LLAVE_QUE_GYM_RM", "Machine")
   .\install_scheduled_task.ps1
   ```
   `requirements.txt` incluye `websockets` y `tzdata` (Windows no trae la base de zonas horarias; sin
   `tzdata` el script no arranca). Si `pip` no se reconoce, usar `python -m pip` o `py -m pip`.
   La API key **es la misma** que ya está configurada en Render
   (`BRIDGE_API_KEY` es una sola variable global, no por escuela).
4. Listo. La tarea `SportMaps-DreamersBridge` queda:
   - Arrancando sola cuando prende la PC (no depende de ninguna sesión de usuario).
   - Reiniciándose sola si el proceso se cae (hasta 999 veces, cada 1 minuto).

**Actualizar el script** (reemplazar `dreamers_bridge.py` por una versión nueva): copiar el archivo y
reiniciar la tarea — `Stop-ScheduledTask -TaskName "SportMaps-DreamersBridge"` +
`Start-ScheduledTask -TaskName "SportMaps-DreamersBridge"`. Después de reemplazar, revisar el log.

## Verificar que está funcionando

En `bridge_supervisor.log` (en esta carpeta; `Get-Content bridge_supervisor.log -Tail 30 -Wait`) deben verse,
poco después de arrancar:

- `Conectado y autenticado por WebSocket` y `Proxima reconexion programada: ... 02:59` (3 am Colombia).
- Por cada lector: `escuchando asistencia en vivo...`, y un `heartbeat -> 200` por minuto.
- Al marcar alguien: `evento en vivo enviado: PIN ... @ ...` casi al instante.
- A los ~60 s y luego cada 30 min: `barrido de respaldo: nada nuevo (...)`. Si dice `NUEVOS que live_capture
  no habia mandado`, la captura perdió algo — hay que averiguar por qué.

Contra la base: `turnstile_devices.last_seen_at` de ambos seriales no debería tener más de ~2 minutos de
antigüedad (heartbeat de 60 s), aunque nadie marque. **Ojo:** `bridge_heartbeats` fresco solo prueba el
canal de comandos; no dice nada de la asistencia (ver `docs/gotchas-tecnicos.md`).

## Cargar personas y vincular PINs

- **Enrolar huellas:** `enroll_users.py` (interactivo; crea el PIN con su nombre y pone el lector en
  modo de enrolamiento — la huella real la tiene que dar la persona, 3 veces, en **cada** lector: entrada y
  salida tienen su propia base). Correrlo con la tarea **detenida** (una sola conexión SDK por lector).
- **Vincular el PIN a la persona en SportMaps** (`zk_user_mappings`): hoy se hace desde Control de Acceso →
  «Asignar» sobre un evento «desconocido». Un PIN sin vincular marca `unknown_user` y **no abre visita ni
  descuenta del banco de horas**. A 2026-10-05 Dreamers tiene 6 PINs vinculados — la carga masiva está en
  el roadmap (`MOD-34`).
- **Diagnóstico de solo lectura:** `diagnostico_backlog_asistencia.py` (cuántos eventos tiene el equipo
  sin enviar según el cursor, por día y por PIN), `diagnostico_solo_lectura.py`. Correr con la tarea detenida.

## ⚠️ Antes de usar la apertura manual: calibrar el pulso

La apertura manual funcionó por el flujo real en Dreamers (comando `open_door` ejecutado), pero el valor de
partida (`SPORTMAPS_BRIDGE_PULSE_DECISECONDS = 2`, 0.2 s) viene de GYM RM — es otro modelo de torniquete.

Con la tarea programada **detenida**, para no competir por la conexión al lector:

```powershell
cd C:\SportMaps\dreamers_bridge
py test_pulse.py 192.168.1.201 2   # lector entrada
py test_pulse.py 192.168.1.202 2   # lector salida
```

Probá de menor a mayor (2, 3, 5, 7 décimas...) hasta encontrar el mínimo que abre y deja pasar **una sola
vez**, sin que el torniquete se re-arme. Si no es 2, setear `SPORTMAPS_BRIDGE_PULSE_DECISECONDS` y reiniciar.

## ⚠️ Antes de confiar en el bloqueo por mora

El bloqueo en Dreamers es `disable_user`/`enable_user` (`school_settings.access_block_mechanism='disable'`):
este MB360 no tiene Zonas Horarias/Grupos efectivos. Que el comando **llegue** y quede `executed` lo
resuelve el bridge; que el equipo **niegue el paso** al PIN deshabilitado hay que confirmarlo con una huella
real:

1. Bloquear un PIN de prueba desde Control de Acceso («Bloquear ahora»).
2. Confirmar en la base que el comando pasó a `executed`:
   ```sql
   select command_type, status, executed_at, error_message from device_commands
   where command_type in ('disable_user','enable_user','set_group') order by issued_at desc limit 5;
   ```
3. Intentar pasar con esa huella. Si deja pasar, el problema es de configuración del equipo, no de
   conectividad. Restaurar el PIN al terminar.

El PIN debe estar **enrolado en cada lector**; si no, el comando falla con un mensaje claro (no en silencio).

## Si algo cambia en la red de Dreamers

Si cambia la IP local de algún lector, actualizar `"ip"` en `DEVICES` dentro de `dreamers_bridge.py` y
reiniciar la tarea. (Ya pasó con el de entrada: `.203` → `.201`; hoy `.201` entrada / `.202` salida.)
Si el **reloj del lector** se desajusta, las marcaciones nuevas pueden quedar con una hora anterior al
cursor y no verse como nuevas: revisar Menú → Sistema → Fecha y Hora del propio equipo.

## Desinstalar

```powershell
Unregister-ScheduledTask -TaskName "SportMaps-DreamersBridge" -Confirm:$false
```

## Pendiente / mejora futura

- Carga y vinculación masiva de PINs (`MOD-34`) — a propósito después de validar el flujo con el usuario
  laboratorio.
- Ingesta autenticada para el bridge (`INF-16`): hoy la asistencia entra por `/iclock` protegida solo por
  allowlist de IP.
- Detección de reloj del lector desajustado (comparar `get_time()` del equipo con el de la PC y avisar).
- El bloqueo por mora está sin probar con una huella real en el MB360 — ver sección de arriba.

## Entorno de la PC de Dreamers (qué hay y qué necesita cada pieza)

**No dar por sabido qué Python tiene la PC: verificarlo.** Corre como administrador, sin parar el bridge y sin cambiar nada:

    powershell -ExecutionPolicy Bypass -File C:\SportMaps\dreamers_bridge\verificar_entorno_dreamers.ps1

Imprime qué `python.exe` está corriendo hoy el bridge (y si es de 32 o 64 bits), los paquetes (`pyzk`, `requests`,
`websockets`, `tzdata`), la tarea programada y su cuenta, la versión de `dreamers_bridge.py` desplegada, si la llave
`SPORTMAPS_BRIDGE_API_KEY` está definida a nivel de equipo (sin mostrarla) y si están los requisitos del bloqueo.

Lo único que se sabía hasta ahora (2026-10-23, `py -0p`): **un solo Python, 3.14 de 64 bits, instalado por usuario en
`C:\Users\dream\AppData\Local\Programs\Python\Python314\`.** Ojo: la tarea programada corre como **SYSTEM** y toma
`python` del PATH del *equipo* (`run_supervised.ps1`); un Python por usuario solo sirve a SYSTEM si ese PATH lo incluye.

| Pieza | Necesita | Notas |
|---|---|---|
| `dreamers_bridge.py` (tarea `SportMaps-DreamersBridge`) | Python 64 bits del PATH del equipo + `pyzk`, `requests`, `websockets`, `tzdata` + `SPORTMAPS_BRIDGE_API_KEY` a nivel de equipo | Corre como SYSTEM al arrancar la PC |
| `bloqueo_lector_sdk.ps1` (bloquear/restaurar) | **PowerShell de 32 bits** (`SysWOW64`) + `zkemkeeper.dll` registrada como COM (`regsvr32`, ProgID `zkemkeeper.ZKEM.1`) + DPAPI | **No necesita un Python de 32 bits**: el bridge (64 bits) lo invocará como proceso aparte y leerá su salida JSON |
| `sincronizar_usuarios_lector.py` | Python + `pyzk` + `requests` | Solo lectura en los lectores; envía solo con `--enviar` |

**Una sola conexión por lector:** el MB360 atiende una sesión SDK a la vez. El bridge cede el equipo a cada comando, pero
ZKAccess (o cualquier programa de ZKTeco abierto en esa PC) compite con él: tenerlo cerrado cuando se bloquea.

## Bloqueo físico por «borrar y restaurar» — `bloqueo_lector_sdk.ps1`

Herramienta de producción del bloqueo (la técnica probada el 2026-10-31). **Ejecutar como administrador**, con el PowerShell
de 32 bits. Acciones separadas, ensayo por defecto y una línea JSON con `-Json` (para que el bridge la lea):

    C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe -ExecutionPolicy Bypass -File .\bloqueo_lector_sdk.ps1 -Accion estado -Pin 4
    ... -Accion bloquear  -Pin 4              # ensayo: no toca nada
    ... -Accion bloquear  -Pin 4 -Confirmar   # respalda (cifrado) + borra del lector de ENTRADA
    ... -Accion restaurar -Pin 4 -Confirmar   # escribe de vuelta y verifica
    ... -Accion bloqueados                     # quién está bloqueado ahora

Reglas que no se saltan (salida 2): solo el lector de **entrada**, solo privilegio **0** (nunca administradores), solo si hay
credenciales que respaldar; el respaldo cifrado se **relee y compara antes de borrar**; no se bloquea dos veces ni se restaura
encima de un usuario que ya existe. Respaldos **solo en esta PC** (`C:\SportMaps\respaldos_acceso`, DPAPI de equipo, carpeta
restringida a SYSTEM y Administradores); el índice `bloqueados.json` no lleva biometría ni nombres.

## Llave del bridge en las marcaciones (INF-16) — `dreamers-ws-2026-12-11.1`

Desde esta versión el bridge manda `X-Bridge-Api-Key` (la misma `SPORTMAPS_BRIDGE_API_KEY` del WebSocket) en `POST /iclock/cdata`
y en el latido `GET /iclock/getrequest`. El backend la acepta **sin mirar la IP pública de la sede** si el lector tiene
`has_local_bridge`. Antes, un cambio de IP del proveedor de internet daba 403 a todo (2026-12-02: 9 días de marcaciones perdidas).
Si el backend responde 403 a las marcaciones, el log del bridge lo dice (`ALERTA: el backend respondio 403…`).

Orden de despliegue (el bridge nuevo es inofensivo contra un BFF viejo: solo envía un header que se ignora):
1. Desplegar el BFF (Render) con `bff/src/routes/access-adms.ts` y `bff/src/utils/bridgeApiKey.ts`.
2. Copiar `dreamers_bridge.py` a `C:\SportMaps\dreamers_bridge\` y reiniciar la tarea (como administrador):

       Stop-ScheduledTask -TaskName SportMaps-DreamersBridge; Start-Sleep 5; Start-ScheduledTask -TaskName SportMaps-DreamersBridge

3. Comprobar con `verificar_entorno_dreamers.ps1` que la versión desplegada es `dreamers-ws-2026-12-11.1`.
4. Prueba de que la llave (y no la IP) es lo que deja pasar: con `ip_check_mode='off'` en los lectores (cae al filtro global de IP),
   una petición **con** llave responde 200 y **sin** llave responde 403.

El archivo que reemplaza es el del commit `16edd9d5` (8-oct) que corría hoy; la versión nueva incluye además lo del `2e183cbb` (23-oct):
patch de privilegio de `disable_user`/`enable_user`, no deshabilita administradores y la versión viaja en `auth`/latido/ack. Nada de eso
se usa hoy (el auto-bloqueo está apagado y el bloqueo real va por `bloqueo_lector_sdk.ps1`).

**Estado (2026-12-13):** BFF y bridge `dreamers-ws-2026-12-11.1` desplegados en Dreamers. Prueba en vivo con el lector de salida en `ip_check_mode='off'`: sin llave 403, con llave 200. Los lectores quedaron en `enforce` con la IP pública vigente (inofensivo con la llave, y sigue protegiendo a quien no la trae).

## Lista de usuarios del lector, automática (2026-12-13)

El bridge (`dreamers-ws-2026-12-13.1`) sincroniza solo la pantalla «IDs del lector»: a los 3 min de arrancar y
luego cada 6 h lee de cada lector los usuarios (PIN, nombre, si tiene clave/huella) y los manda a
`POST /bridge/device-users`. No hay nada que correr a mano. **No envía huellas ni plantillas**: la huella se lee
solo para saber si existe. Cada ciclo deja en `bridge_supervisor.log` una línea `roster: N usuarios leidos, guardados=…`.

- **Interruptor de la escuela (servidor):** `school_settings.access_roster_enabled`. Apagado, el servidor responde
  `403 ROSTER_DISABLED`, no guarda nada y el bridge lo anota y reintenta en el siguiente ciclo. Es el punto donde
  la dueña decide si SportMaps conserva los nombres.
- **Interruptor de la PC:** `SPORTMAPS_BRIDGE_ROSTER_SYNC=0` lo apaga en la PC. Ajustes: `..._ROSTER_SYNC_INTERVAL_SECONDS`
  (21600), `..._ROSTER_SYNC_FIRST_DELAY_SECONDS` (180), `..._ROSTER_FINGERPRINTS=0` (no leer huellas; más rápido).
- Mientras lee un lector (segundos), la captura en vivo de ese lector se pausa, igual que con cualquier comando.
- `sincronizar_usuarios_lector.py` queda solo para pruebas manuales; ya no hace falta correrlo.

## Bloqueo desde la plataforma: mecanismo `delete_restore` (`dreamers-ws-2026-12-13.2`)

Los botones **Bloquear / Restaurar** de «Vencidos» (Control de acceso) dejan de mover bits y pasan a usar `bloqueo_lector_sdk.ps1`:

    Vencidos → POST /api/v1/access/set-access-group → device_commands (block_user_sdk | restore_user_sdk, SOLO lector de entrada)
            → WebSocket → bridge → bloqueo_lector_sdk.ps1 -Confirmar -Json → ack (executed | failed + motivo)

- Se activa por escuela: `school_settings.access_block_mechanism = 'delete_restore'` (migración `20261213113034`). **Dreamers sigue en
  `disable` hasta que se cambie a mano**, después de desplegar BFF y bridge y de probar con un usuario de prueba.
- El script tiene que estar junto al bridge (`C:\SportMaps\dreamers_bridge\bloqueo_lector_sdk.ps1`; otra ruta con
  `SPORTMAPS_BRIDGE_BLOCK_SCRIPT`). Usa PowerShell de 32 bits (`SPORTMAPS_BRIDGE_POWERSHELL32`) y tiene un tope de 150 s
  (`SPORTMAPS_BRIDGE_BLOCK_TIMEOUT_SECONDS`).
- Solo el lector con `"can_block": True` (entrada) acepta estas órdenes. Un tipo de orden desconocido ya NO abre la puerta: se rechaza.
- Mientras corre, la captura en vivo de ese lector se pausa (la herramienta abre su propia conexión).
- «Bloqueado» en Vencidos = la última orden **ejecutada** en el lector de entrada fue `block_user_sdk`.
- El bloqueo automático por mora NO actúa con este mecanismo salvo `ACCESS_AUTO_BLOCK_DELETE_RESTORE=true` en Render, y antes hay que
  extender el índice `uq_device_commands_bloqueo_job_pendiente` a los dos tipos nuevos.
