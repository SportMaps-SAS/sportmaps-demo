"""
Agente local - Puente ZKTeco -> SportMaps (Dreamers Gymnastics)
==================================================================

Por que existe este script (no borrar sin leer esto):
    Los lectores de Dreamers son ZKTeco MB360/ID (plataforma ZMM220_TFT).
    Ese modelo no soporta HTTPS en su push ADMS nativo, y bffdev.sportmaps.co
    fuerza HTTPS a nivel de Render/Cloudflare (no es algo que podamos apagar
    desde nuestro lado). Sin este bridge, los lectores nunca completan el
    push y no llega NADA al backend -- confirmado el 2026-08-21: cero
    handshakes/options reales de estos seriales en adms_device_log.
    RMGYM (modelo F22ID/ZLM60_TFT) SI soporta HTTPS nativo y no necesita esto.
    Ver docs/specs/adms-ip-allowlist-per-device.md y
    docs/ACCESS_CONTROL_ZKTECO_HANDOFF.md para el resto del contexto.

Que hace:
- Se conecta por SDK local (puerto 4370) a cada torniquete configurado abajo.
- Captura asistencia EN VIVO (live_capture, ver mas abajo) y la reenvia al
  backend (bffdev.sportmaps.co) usando el mismo protocolo ADMS/PUSH que el
  dispositivo usaria si su conexion cloud funcionara, asi que el backend la
  procesa exactamente igual que si viniera del equipo directamente.
- Lleva un registro local (bridge_state.json) de que fue lo ultimo enviado,
  para no duplicar eventos.

CAMBIO 2026-09-25 -- de polling completo a live_capture (tiempo real):
    Hasta ahora la captura de asistencia llamaba conn.get_attendance() cada
    POLL_INTERVAL_SECONDS -- ese metodo trae la tabla de asistencia COMPLETA
    del equipo cada vez (no hay forma de pedirle al SDK "solo lo nuevo"), y
    se filtraba el resto aca. Confirmado en campo el 2026-09-25: con ~48.000
    registros acumulados en el equipo, UN solo ciclo tardaba ~47 segundos --
    cada vez mas lento a medida que el equipo acumula mas historial, y con
    eso "cada 5 segundos" no era real en absoluto (mas cerca de 1-2 minutos
    de latencia real punta a punta).

    Ahora cada dispositivo tiene su propio hilo corriendo conn.live_capture():
    una conexion que el equipo mantiene abierta y por la que empuja cada
    marcacion AL MOMENTO en que pasa, sin tener que traer ni comparar nada
    del historial. Late en el orden de segundos, no minutos, y no se pone
    mas lento con el tiempo.

    live_capture() NO reemplaza del todo a get_attendance(): sigue habiendo
    un barrido de respaldo (catchup_sweep) cada CATCHUP_INTERVAL_SECONDS
    (30 minutos por defecto) que hace lo que antes hacia el polling, pero
    mucho menos seguido -- por si el hilo de live_capture se cae, se
    reconecta, o el equipo se reinicia y pierde la sesion en el medio; ese
    barrido es la red de seguridad que garantiza que nada se pierda de
    verdad, aunque tarde un poco mas en aparecer.

    COORDINACION entre hilos (importante, ver DEVICE_LOCKS mas abajo): el
    equipo solo atiende una conexion SDK a la vez. Con live_capture ocupando
    la conexion la mayor parte del tiempo, cualquier otra operacion (abrir
    puerta, bloquear por mora, o el barrido de respaldo) necesita que
    live_capture se haga a un lado un momento. Se resuelve con
    PAUSE_REQUESTED/LIVE_CAPTURE_PAUSED (threading.Event por dispositivo):
    quien necesita el equipo pide la pausa, live_capture la nota en su
    proximo timeout corto (LIVE_CAPTURE_TICK_SECONDS) y se desconecta, y
    recien ahi el que la pidio toma el Lock real y opera. El Lock
    (DEVICE_LOCKS) es la garantia de fondo -- si algo falla en la
    coordinacion por Event, el Lock igual impide que dos conexiones
    convivan al mismo tiempo, solo que con mas espera.

CAMBIO 2026-09-25 -- de HTTP polling a WebSocket para el canal de comandos:
    Hasta ahora este script volvia a preguntar por HTTP cada pocos segundos
    si habia comandos de puerta/bloqueo pendientes -- trafico constante
    contra Render las 24h, la mayor parte del tiempo sin nada que hacer.
    Mismo cambio que se hizo para GYM RM el 2026-09-21 (ver
    scripts/gymrm-door-bridge/door_bridge.py para el razonamiento completo).

    Ahora abre UNA conexion WebSocket y la mantiene viva: el backend empuja
    un aviso ({"type":"wake"}) por esa misma conexion apenas se crea un
    comando nuevo. Se refresca sola una vez al dia a una hora fija de
    Colombia (RECONNECT_HOUR_COLOMBIA, 3am por defecto).

    Si el backend todavia no tiene desplegado el endpoint WS (/bridge/ws),
    la conexion falla al conectar o al autenticar -- el script lo reporta y
    reintenta con backoff. No hay fallback automatico al HTTP polling viejo.

    BUG DE PRODUCCION encontrado el 2026-09-25 (independiente del cambio de
    arriba, pero corregido en el mismo commit): si se detectan mas de
    MAX_EVENTS_PER_CYCLE eventos nuevos de golpe (barrido de respaldo, o el
    live_capture inicial si habia backlog), el codigo anterior cortaba SIN
    avanzar el cursor de "ultimo enviado" -- asi que volvia a ver los mismos
    eventos "nuevos" en el siguiente ciclo, para siempre, sin mandar ninguno
    y sin salir solo de ese estado. Le paso exactamente eso a LECTOR
    ENTRADA: goteo de asistencia real durante 3 dias sin que nada lo
    reportara como caido, porque bridge_heartbeats (que solo depende del
    sondeo de comandos, un canal aparte) seguia viendose sano. Ahora, si
    pasa esto, se loguea fuerte pero el cursor SI avanza -- se saltan esos
    eventos (a proposito, no se reenvian) en vez de quedar trabado.

- APERTURA MANUAL (agregado 2026-08-27): como estos lectores no hablan ADMS
  nunca, un click de "abrir puerta" en el dashboard tampoco les llegaria
  nunca por ese canal. Se ejecuta el desbloqueo fisico via el comando de
  bajo nivel CMD_UNLOCK con el valor en decimas de segundo directo -- NO
  conn.unlock(), que trunca a entero antes de multiplicar por 10 y nunca
  manda menos de 1 segundo sostenido (ver PULSE_DECISECONDS abajo).

- BLOQUEO POR MORA (agregado 2026-09-05): `disable_user`/`enable_user`
  (banco de horas bloqueando por mora) tampoco le llega nunca a estos
  lectores por ADMS. Se ejecuta via pyzk `set_user()` prendiendo/apagando
  el bit 0 de `privilege` (Enable de ADMS no existe como parametro aparte
  en pyzk). `set_group` sigue soportado solo por compatibilidad con
  comandos viejos ya encolados antes del cambio a disable_user/enable_user.

Requisitos (instalar una sola vez):
    pip install -r requirements.txt

Uso directo (pruebas manuales):
    python dreamers_bridge.py

Uso en produccion:
    No correr esto a mano ni en una consola suelta -- usar
    install_scheduled_task.ps1 (ver README.md de esta carpeta), que lo deja
    como tarea programada de Windows con auto-reinicio, corriendo aunque
    nadie tenga sesion abierta.
"""

import asyncio
import contextlib
import json
import os
import subprocess
import sys
import threading
import time
import traceback
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo  # requiere el paquete "tzdata" en Windows
from struct import pack

import requests
import websockets
from zk import ZK, const

# ------------------------------------------------------------------
# CONFIGURACION - ajusta aqui si algo cambia
# ------------------------------------------------------------------

BACKEND_BASE_URL = "https://bffdev.sportmaps.co"
WS_URL = BACKEND_BASE_URL.replace("https://", "wss://").replace("http://", "ws://") + "/bridge/ws"

DEVICES = [
    {
        "name": "LECTOR ENTRADA",
        "ip": "192.168.1.201",
        "port": 4370,
        "serial_number": "CEZU222860004",
        "can_block": True,  # el bloqueo «borrar y restaurar» SOLO se permite en el lector de ENTRADA
    },
    {
        "name": "LECTOR SALIDA",
        "ip": "192.168.1.202",
        "port": 4370,
        "serial_number": "CEZU214960067",
    },
]

STATE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bridge_state.json")

SCHOOL_ID = "57ba9352-2c11-4b5b-aa5b-e5ec6f526cbe"  # Dreamers Gymnastics

# Misma API key de servicio que scripts/gymrm-door-bridge (BRIDGE_API_KEY es
# una sola variable global en Render, no por escuela).
BRIDGE_API_KEY = os.environ.get("SPORTMAPS_BRIDGE_API_KEY", "CAMBIAR_ESTA_LLAVE")

# Tipos de comando que este bridge pide por WS -- a diferencia de GYM RM
# (solo open_door: su F22ID procesa set_group nativo por ADMS), Dreamers
# necesita que TODO le llegue por acá, nada le llega nativo nunca.
COMMAND_TYPES = "open_door,set_group,disable_user,enable_user,block_user_sdk,restore_user_sdk"

# Version de este bridge: viaja en el auth y el heartbeat del WebSocket y en cada ack de
# comando, para que la base sepa QUE codigo corrio (2026-10-23: no habia forma de saber
# si el PC de Dreamers tenia la version con comandos o una de una sola via).
BRIDGE_VERSION = "dreamers-ws-2026-12-13.2"

DOOR_PULSE_DECISECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_PULSE_DECISECONDS", "2"))
DEVICE_BY_SERIAL = {d["serial_number"]: d for d in DEVICES}

# Coordinacion de acceso al equipo entre live_capture (hilo propio por
# dispositivo) y cualquier otra operacion SDK (comandos por WS, barrido de
# respaldo) -- ver docstring del modulo, seccion "COORDINACION". El Lock es
# la garantia real; los Event son solo para que live_capture se haga a un
# lado rapido en vez de que el que pide el equipo tenga que esperar a que
# expire un timeout largo.
DEVICE_LOCKS = {d["serial_number"]: threading.Lock() for d in DEVICES}
PAUSE_REQUESTED = {d["serial_number"]: threading.Event() for d in DEVICES}
LIVE_CAPTURE_PAUSED = {d["serial_number"]: threading.Event() for d in DEVICES}

# Protege lecturas/escrituras de bridge_state.json -- ahora hay hasta 3
# hilos (2x live_capture + el barrido de respaldo) que pueden querer tocar
# el mismo diccionario/archivo.
STATE_LOCK = threading.Lock()

# Cada cuanto live_capture() revisa internamente si le pidieron la pausa
# (ver PAUSE_REQUESTED) -- entre mas chico, mas rapido cede el equipo a un
# comando, pero mas overhead de reconexion. 2s es un buen equilibrio para
# que "abrir puerta" siga sintiendose instantaneo.
LIVE_CAPTURE_TICK_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_LIVE_CAPTURE_TICK_SECONDS", "2"))

# Cuanto espera, como maximo, una operacion que necesita el equipo a que
# live_capture note la pausa y se desconecte -- si se pasa igual intenta
# tomar el Lock (que va a bloquear hasta que live_capture realmente libere
# la conexion), solo que sin el aviso anticipado.
PAUSE_WAIT_TIMEOUT_SECONDS = 5

# Barrido de respaldo con get_attendance() (trae la tabla completa) -- red
# de seguridad para lo que live_capture se pueda perder (caida del hilo,
# reinicio del equipo a mitad de una sesion, etc). No hace falta que sea
# frecuente: si live_capture funciona bien, este barrido normalmente no
# encuentra nada nuevo que reportar.
#
# 30 min: leer ~48.000 registros ocupa la unica conexion SDK ~47 s en el
# lector de entrada (live_capture queda pausada ese rato; el equipo sigue
# atendiendo y lo que marquen lo recoge el siguiente barrido por la ventana
# de seguridad). NO conviene espaciarlo mas de ~2 h: el backend descarta
# ATTLOG de mas de 3 h (ADMS_BACKLOG_SKIP_HOURS), asi que un barrido menos
# frecuente no recuperaria nada.
CATCHUP_INTERVAL_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_CATCHUP_INTERVAL_SECONDS", "1800"))

# Por defecto el barrido NO deshabilita el lector (pyzk get_attendance() no lo
# necesita): asi el torniquete sigue aceptando huellas todo el horario. Antes
# se deshabilitaba ~47 s por barrido, tiempo en el que no atendia. Poner 1
# para volver al comportamiento viejo si se ve algun problema leyendo con el
# equipo habilitado (no probado todavia en el MB360 de Dreamers).
SWEEP_DISABLE_DEVICE = os.environ.get("SPORTMAPS_BRIDGE_SWEEP_DISABLE_DEVICE", "0") == "1"

# Vigilante: la tarea programada solo reinicia el proceso si SE CIERRA; un hilo
# colgado (socket que no responde, bloqueo) deja el proceso vivo pero sin
# capturar nada. Cada hilo critico (captura por lector + WebSocket) marca que
# esta avanzando; si alguno pasa este tiempo sin avanzar, el proceso se cierra
# solo y run_supervised.ps1 lo relanza a los 5 s. Un lector apagado o
# inalcanzable NO dispara esto: el hilo sigue reintentando y marcando avance.
# 0 = desactivado.
WATCHDOG_STALL_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_WATCHDOG_STALL_SECONDS", "300"))
WATCHDOG_CHECK_SECONDS = 30
PROGRESS = {}  # nombre del hilo -> time.monotonic() de su ultimo avance

# Latido de los lectores POR EL WEBSOCKET (cero peticiones HTTP periodicas): el
# heartbeat del WS lleva la lista de lectores que siguen capturando en vivo y el
# backend actualiza su last_seen_at. Solo se usa si el backend lo anuncia en el
# auth_ok (features: device_heartbeat); con un backend viejo se mantiene el GET
# /iclock/getrequest por lector (DEVICE_HEARTBEAT_INTERVAL_SECONDS), asi el orden
# de despliegue (script vs BFF) no importa.
LIVE_ALIVE = {}  # serial -> time.monotonic() del ultimo tick de captura en vivo
LIVE_ALIVE_MAX_AGE_SECONDS = 120  # cubre una pausa por barrido o comando (~50 s)
SERVER_DEVICE_HEARTBEAT = threading.Event()

# Primer barrido tras arrancar el proceso: recupera lo que pasó mientras estuvo
# apagado (reinicio, tarea caida) sin esperar la primera vuelta completa.
CATCHUP_FIRST_DELAY_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_CATCHUP_FIRST_DELAY_SECONDS", "60"))

# El barrido reenvia tambien los eventos de esta ventana ANTERIOR al cursor.
# Motivo: mientras el barrido (o un comando) tiene pausado live_capture, una
# marcacion puede caer en el hueco; si despues llega una marcacion en vivo mas
# nueva, el cursor salta por encima de la perdida y `timestamp > cursor` la
# descartaria para siempre. Reenviar duplicados es seguro: el backend los
# ignora (indice unico device_id+zk_user_id+occurred_at) y NO repite sus
# efectos (banco de horas, notificaciones, asistencia).
CATCHUP_LOOKBACK_MINUTES = int(os.environ.get("SPORTMAPS_BRIDGE_CATCHUP_LOOKBACK_MINUTES", "10"))

# Cada cuanto cada lector reporta "sigo capturando en vivo" al backend
# (GET /iclock/getrequest -> turnstile_devices.last_seen_at).
DEVICE_HEARTBEAT_INTERVAL_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_DEVICE_HEARTBEAT_INTERVAL_SECONDS", "60"))

# Cada cuanto se manda un heartbeat por la conexion WS.
HEARTBEAT_INTERVAL_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_HEARTBEAT_INTERVAL_SECONDS", "60"))

# Hora fija (Colombia) de reconexion diaria forzada -- mismo motivo que
# GYM RM (ver scripts/gymrm-door-bridge/door_bridge.py).
COLOMBIA_TZ = ZoneInfo("America/Bogota")
RECONNECT_HOUR_COLOMBIA = int(os.environ.get("SPORTMAPS_BRIDGE_WS_RECONNECT_HOUR", "3"))

RECONNECT_BACKOFF_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_WS_RECONNECT_BACKOFF_SECONDS", "5"))
LIVE_CAPTURE_RECONNECT_BACKOFF_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_LIVE_CAPTURE_BACKOFF_SECONDS", "5"))
REQUEST_TIMEOUT = 10
DEVICE_CONNECT_TIMEOUT = 10

# Limite de seguridad: si aparecen mas eventos "nuevos" de golpe que esto,
# es sospechoso (reloj corrido, vaciado masivo, o -- lo que paso en
# produccion el 2026-09-25 -- una tarea programada rota que dejo acumular
# dias de asistencia real). Se loguea fuerte y NO se envian (a proposito,
# ver docstring), pero el cursor SI avanza -- de lo contrario queda
# trabado repitiendo el mismo aviso para siempre, que es justo lo que paso.
MAX_EVENTS_PER_CYCLE = int(os.environ.get("SPORTMAPS_BRIDGE_MAX_EVENTS_PER_CYCLE", "20"))


def log(msg):
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"{ts} {msg}", flush=True)


def seconds_until_next_reconnect():
    now = datetime.now(COLOMBIA_TZ)
    target = now.replace(hour=RECONNECT_HOUR_COLOMBIA, minute=0, second=0, microsecond=0)
    if target <= now:
        target += timedelta(days=1)
    return (target - now).total_seconds()


def mark_progress(thread_name):
    PROGRESS[thread_name] = time.monotonic()


def watchdog_loop():
    while True:
        time.sleep(WATCHDOG_CHECK_SECONDS)
        now = time.monotonic()
        for thread_name, last in list(PROGRESS.items()):
            stalled = now - last
            if stalled > WATCHDOG_STALL_SECONDS:
                log(f"WATCHDOG: el hilo '{thread_name}' lleva {int(stalled)} s sin avanzar "
                    f"(limite {WATCHDOG_STALL_SECONDS} s) -- se cierra el proceso para que la tarea "
                    f"programada lo reinicie.")
                sys.stdout.flush()
                os._exit(3)  # salida dura: un hilo colgado en un socket no deja cerrar con sys.exit


# pyzk 0.9 (zk/base.py:867): set_user() recorta `privilege` a USER_DEFAULT (0) o USER_ADMIN (14);
# cualquier otro valor se manda como 0. Por eso el bit 0 («deshabilitado», privilegio impar)
# NUNCA llego al lector: los 101 disable_user «executed» de septiembre-octubre no bloquearon a
# nadie (los 2 `failed` del 2026-10-06 17:00 dicen «privilege antes=0 despues=0»). Se
# iguala USER_DEFAULT al privilegio pedido SOLO durante la llamada, con un candado propio
# (const es global del modulo); el resto de hilos nunca llama a set_user.
PRIVILEGE_PATCH_LOCK = threading.Lock()


@contextlib.contextmanager
def pyzk_allow_privilege(privilege):
    with PRIVILEGE_PATCH_LOCK:
        original = const.USER_DEFAULT
        const.USER_DEFAULT = int(privilege)
        try:
            yield
        finally:
            const.USER_DEFAULT = original


@contextlib.contextmanager
def device_access(serial_number):
    """
    Usar SIEMPRE antes de abrir una conexion SDK que no sea la de
    live_capture (comandos, barrido de respaldo) -- avisa a live_capture
    que se haga a un lado, espera un poco a que lo note, y toma el Lock
    real (que bloquea de todas formas si el aviso no alcanzo a tiempo).
    """
    PAUSE_REQUESTED[serial_number].set()
    try:
        LIVE_CAPTURE_PAUSED[serial_number].wait(timeout=PAUSE_WAIT_TIMEOUT_SECONDS)
        with DEVICE_LOCKS[serial_number]:
            yield
    finally:
        PAUSE_REQUESTED[serial_number].clear()


# ------------------------------------------------------------------
# Estado local (para no reenviar los mismos eventos)
# ------------------------------------------------------------------

def load_state():
    if os.path.exists(STATE_FILE):
        with open(STATE_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_state_locked(state):
    """Caller ya tiene STATE_LOCK tomado."""
    with open(STATE_FILE, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2)


def ensure_initial_state(state):
    """
    Se llama una sola vez al arrancar, antes de lanzar ningun hilo -- si un
    dispositivo nunca corrio el bridge, marca "ahora" como punto de partida
    en vez de arrastrar anios de historial de fabrica/pruebas.
    """
    with STATE_LOCK:
        changed = False
        for device in DEVICES:
            key = f"last_sent_{device['serial_number']}"
            if key not in state:
                now_iso = datetime.now().isoformat()
                state[key] = now_iso
                changed = True
                log(f"[{device['name']}] primera ejecucion: se omite historial previo. "
                    f"Desde ahora ({now_iso}) se capturaran eventos nuevos.")
        if changed:
            save_state_locked(state)


def advance_cursor(state, serial_number, new_timestamp):
    """Solo avanza el cursor hacia adelante -- nunca lo retrocede por las dudas."""
    key = f"last_sent_{serial_number}"
    with STATE_LOCK:
        current = state.get(key)
        new_iso = new_timestamp.isoformat()
        if current is None or new_iso > current:
            state[key] = new_iso
            save_state_locked(state)


def get_cursor(state, serial_number):
    with STATE_LOCK:
        iso = state.get(f"last_sent_{serial_number}")
    return datetime.fromisoformat(iso) if iso else None


# ------------------------------------------------------------------
# Formato ADMS: el backend espera lineas tipo ATTLOG separadas por tab
# ------------------------------------------------------------------

def build_attlog_line(pin, timestamp, status=0, verify=1):
    ts_str = timestamp.strftime("%Y-%m-%d %H:%M:%S")
    return f"{pin}\t{ts_str}\t{status}\t{verify}\t0\t0\t0"


def push_attlog(serial_number, lines):
    if not lines:
        return True
    body = "\n".join(lines)
    stamp = int(time.time())
    url = f"{BACKEND_BASE_URL}/iclock/cdata"
    params = {"SN": serial_number, "table": "ATTLOG", "Stamp": stamp}
    # La llave del bridge (INF-16) hace que el backend acepte esta peticion sin mirar la IP publica de la
    # sede: sin ella, un cambio de IP del proveedor de internet tumba TODA la ingesta con 403 (2026-12-02).
    headers = {"Content-Type": "text/plain", "X-Bridge-Api-Key": BRIDGE_API_KEY}
    try:
        resp = requests.post(url, params=params, data=body.encode("utf-8"), headers=headers, timeout=15)
        log(f"[{serial_number}] POST -> status {resp.status_code} | body: {resp.text[:200]}")
        if resp.status_code == 403:
            log(f"[{serial_number}] ALERTA: el backend respondio 403 a las marcaciones. Revisar que SPORTMAPS_BRIDGE_API_KEY "
                f"coincida con BRIDGE_API_KEY en Render y que el lector tenga has_local_bridge activo.")
        return resp.status_code == 200
    except requests.RequestException as e:
        log(f"[{serial_number}] ERROR enviando al backend: {e}")
        return False


def send_heartbeat(serial_number):
    """Avisa al backend que el dispositivo esta vivo (getrequest = heartbeat/poll)."""
    url = f"{BACKEND_BASE_URL}/iclock/getrequest"
    try:
        resp = requests.get(url, params={"SN": serial_number}, headers={"X-Bridge-Api-Key": BRIDGE_API_KEY}, timeout=10)
        log(f"[{serial_number}] heartbeat -> {resp.status_code}")
    except requests.RequestException as e:
        log(f"[{serial_number}] ERROR en heartbeat: {e}")


# ------------------------------------------------------------------
# Ack -- HTTP normal, no cambia con el WS (ver door_bridge.py, mismo patron)
# ------------------------------------------------------------------

def ack_door_command(command_id, success, error_message=None):
    url = f"{BACKEND_BASE_URL}/bridge/door-commands/{command_id}/ack"
    headers = {"X-Bridge-Api-Key": BRIDGE_API_KEY}
    payload = {"success": success, "school_id": SCHOOL_ID, "bridge_version": BRIDGE_VERSION}
    if error_message:
        payload["error_message"] = error_message[:500]
    try:
        resp = requests.post(url, headers=headers, json=payload, timeout=REQUEST_TIMEOUT)
        if resp.status_code != 200:
            log(f"ADVERTENCIA: ack de comando {command_id} respondio {resp.status_code}: {resp.text[:200]}")
    except requests.RequestException as e:
        log(f"ERROR de red confirmando comando {command_id}: {e}")


# ------------------------------------------------------------------
# Ejecucion fisica de comandos via SDK local
# ------------------------------------------------------------------

def open_door_physically(device):
    with device_access(device["serial_number"]):
        zk = ZK(device["ip"], port=device["port"], timeout=DEVICE_CONNECT_TIMEOUT)
        conn = None
        try:
            conn = zk.connect()
            command_string = pack("I", DOOR_PULSE_DECISECONDS)
            resp = conn._ZK__send_command(const.CMD_UNLOCK, command_string)
            if not resp.get('status'):
                raise Exception(f"CMD_UNLOCK rechazado por el dispositivo: {resp}")
            log(f"[{device['name']}] Puerta abierta fisicamente (pulso de {DOOR_PULSE_DECISECONDS/10}s).")
        finally:
            if conn:
                try:
                    conn.disconnect()
                except Exception:
                    pass


def set_group_physically(device, pin, group):
    with device_access(device["serial_number"]):
        zk = ZK(device["ip"], port=device["port"], timeout=DEVICE_CONNECT_TIMEOUT)
        conn = None
        try:
            conn = zk.connect()
            conn.disable_device()

            existing = next((u for u in conn.get_users() if str(u.user_id) == str(pin)), None)
            if existing is None:
                raise Exception(f"PIN {pin} no esta enrolado localmente en este lector")

            # Conserva el privilegio tal cual (incluido el bit 0): sin el parche, pyzk
            # recortaba un 1 («deshabilitado») a 0 y mover de grupo HABILITABA al usuario.
            with pyzk_allow_privilege(existing.privilege):
                conn.set_user(
                    uid=existing.uid,
                    name=existing.name,
                    privilege=existing.privilege,
                    password=existing.password,
                    group_id=str(group),
                    user_id=existing.user_id,
                    card=existing.card,
                )
            log(f"[{device['name']}] PIN {pin} movido a grupo {group}.")
        finally:
            if conn:
                try:
                    conn.enable_device()
                except Exception:
                    pass
                try:
                    conn.disconnect()
                except Exception:
                    pass


def set_enabled_physically(device, pin, enabled):
    with device_access(device["serial_number"]):
        zk = ZK(device["ip"], port=device["port"], timeout=DEVICE_CONNECT_TIMEOUT)
        conn = None
        try:
            conn = zk.connect()
            conn.disable_device()

            existing = next((u for u in conn.get_users() if str(u.user_id) == str(pin)), None)
            if existing is None:
                raise Exception(f"PIN {pin} no esta enrolado localmente en este lector")

            # Un administrador del equipo (privilegio con nivel != 0: 2, 6, 14) NO se deshabilita
            # desde aqui: con el parche el bit 0 ahora SI llega, y deshabilitar al admin
            # (p. ej. la duena en PIN 1/2) la dejaria sin acceso al menu del lector.
            if not enabled and (existing.privilege & 0xFE) != 0:
                raise Exception(
                    f"PIN {pin} es administrador del equipo (privilege={existing.privilege}): "
                    f"no se deshabilita desde el bridge."
                )

            # Bit 0 de privilege: 1 = deshabilitado, 0 = habilitado.
            ya_deshabilitado = bool(existing.privilege & 1)
            if ya_deshabilitado == (not enabled):
                log(f"[{device['name']}] PIN {pin} ya estaba {'habilitado' if enabled else 'deshabilitado'} "
                    f"(privilege={existing.privilege}): no se escribe nada.")
                return
            new_privilege = (existing.privilege & 0xFE) if enabled else (existing.privilege | 1)

            with pyzk_allow_privilege(new_privilege):
                conn.set_user(
                    uid=existing.uid,
                    name=existing.name,
                    privilege=new_privilege,
                    password=existing.password,
                    group_id=existing.group_id,
                    user_id=existing.user_id,
                    card=existing.card,
                )
            # Verificacion por lectura: "set_user no dio error" no prueba que el
            # lector haya guardado el cambio (2026-10-06: ordenes `executed` y la
            # persona igual pasaba). Se relee el usuario y se compara el bit 0; si no
            # coincide, el comando se reporta como FALLIDO en vez de ejecutado.
            after = next((u for u in conn.get_users() if str(u.user_id) == str(pin)), None)
            if after is None or bool(after.privilege & 1) == enabled:
                raise Exception(
                    f"El lector no conservo el cambio de PIN {pin}: "
                    f"privilege antes={existing.privilege} despues={getattr(after, 'privilege', None)}"
                )
            log(
                f"[{device['name']}] PIN {pin} {'habilitado' if enabled else 'deshabilitado'} "
                f"(verificado en el lector: privilege {existing.privilege} -> {after.privilege})."
            )
        finally:
            if conn:
                try:
                    conn.enable_device()
                except Exception:
                    pass
                try:
                    conn.disconnect()
                except Exception:
                    pass


# ------------------------------------------------------------------
# Bloqueo «borrar y restaurar» (block_user_sdk / restore_user_sdk)
# ------------------------------------------------------------------
# Ejecuta bloqueo_lector_sdk.ps1 (SDK zkemkeeper, 32 bits) con -Confirmar -Json. La herramienta es la que
# respalda cifrado en esta PC, borra del lector de ENTRADA, verifica y se niega con administradores. Este
# codigo solo la lanza, la espera y traduce su respuesta a un ack. Mientras corre, la captura en vivo de ese
# lector se hace a un lado (device_access): la herramienta abre su PROPIA conexion al lector.
BLOCK_SCRIPT = os.environ.get(
    "SPORTMAPS_BRIDGE_BLOCK_SCRIPT",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "bloqueo_lector_sdk.ps1"),
)
POWERSHELL_32BITS = os.environ.get(
    "SPORTMAPS_BRIDGE_POWERSHELL32",
    r"C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe",
)
BLOCK_TOOL_TIMEOUT_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_BLOCK_TIMEOUT_SECONDS", "150"))
BLOCK_ACTION_BY_COMMAND = {"block_user_sdk": "bloquear", "restore_user_sdk": "restaurar"}


def parse_block_tool_output(stdout):
    """Ultima linea JSON de la salida de la herramienta, o None si no hay ninguna."""
    for line in reversed((stdout or "").splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            try:
                return json.loads(line)
            except ValueError:
                continue
    return None


def run_block_tool(device, pin, command_type):
    """Bloquea o restaura UN PIN en el lector. Lanza Exception con el motivo si no quedo hecho."""
    action = BLOCK_ACTION_BY_COMMAND[command_type]
    if not device.get("can_block"):
        raise Exception(f"{device['name']} no es un lector de entrada: el bloqueo borrar/restaurar solo se permite en la entrada.")
    pin_text = str(pin).strip()
    if not pin_text.isdigit() or len(pin_text) > 8:
        raise Exception(f"PIN invalido para {command_type}: {pin!r}")
    if not os.path.isfile(BLOCK_SCRIPT):
        raise Exception(f"Falta la herramienta de bloqueo en esta PC: {BLOCK_SCRIPT}")
    if not os.path.isfile(POWERSHELL_32BITS):
        raise Exception(f"Falta PowerShell de 32 bits: {POWERSHELL_32BITS}")

    argv = [
        POWERSHELL_32BITS, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", BLOCK_SCRIPT,
        "-Accion", action, "-Pin", pin_text,
        "-Ip", device["ip"], "-Port", str(device["port"]), "-SerialPermitido", device["serial_number"],
        "-Confirmar", "-Json",
    ]
    log(f"[{device['name']}] {action} PIN {pin_text}: ejecutando la herramienta de bloqueo...")
    with device_access(device["serial_number"]):
        try:
            proc = subprocess.run(
                argv, capture_output=True, text=True, errors="replace",
                timeout=BLOCK_TOOL_TIMEOUT_SECONDS, stdin=subprocess.DEVNULL,
            )
        except subprocess.TimeoutExpired:
            raise Exception(
                f"La herramienta de bloqueo no termino en {BLOCK_TOOL_TIMEOUT_SECONDS}s. "
                f"Revisar el estado con -Accion estado -Pin {pin_text} antes de reintentar."
            )

    data = parse_block_tool_output(proc.stdout)
    if data is None:
        detalle = (proc.stderr or proc.stdout or "").strip()[:300] or "sin salida"
        raise Exception(f"La herramienta de bloqueo no devolvio un resultado legible (codigo {proc.returncode}): {detalle}")
    estado = str(data.get("estado", "")).strip()
    detalle = str(data.get("detalle", "")).strip()
    log(f"[{device['name']}] {action} PIN {pin_text}: estado={estado} ok={data.get('ok')} codigo={proc.returncode} {detalle}")
    # `ensayo` jamas deberia verse (siempre se pasa -Confirmar): si pasa, NO se hizo nada y no es exito.
    if proc.returncode != 0 or not data.get("ok") or estado == "ensayo":
        raise Exception(f"{estado or 'error'}: {detalle or 'sin detalle'}")


def process_command(cmd):
    """cmd esperado: {"id": uuid, "device_serial": str, "command_type": str, "metadata": {...}}"""
    cmd_id = cmd.get("id")
    serial = cmd.get("device_serial")
    command_type = cmd.get("command_type", "open_door")
    device = DEVICE_BY_SERIAL.get(serial)

    if not device:
        log(f"ERROR: comando {cmd_id} referencia serial desconocido '{serial}'.")
        ack_door_command(cmd_id, success=False, error_message=f"Serial no reconocido: {serial}")
        return

    log(f"Procesando comando {cmd_id} ({command_type}) -> {device['name']} ({serial})")
    try:
        if command_type == "set_group":
            metadata = cmd.get("metadata") or {}
            pin = metadata.get("pin")
            group = metadata.get("group")
            if pin is None or group is None:
                raise Exception(f"metadata incompleta para set_group: {metadata}")
            set_group_physically(device, pin, group)
        elif command_type in ("disable_user", "enable_user"):
            metadata = cmd.get("metadata") or {}
            pin = metadata.get("pin")
            if pin is None:
                raise Exception(f"metadata incompleta para {command_type}: {metadata}")
            set_enabled_physically(device, pin, enabled=(command_type == "enable_user"))
        elif command_type in BLOCK_ACTION_BY_COMMAND:
            metadata = cmd.get("metadata") or {}
            pin = metadata.get("pin")
            if pin is None:
                raise Exception(f"metadata incompleta para {command_type}: {metadata}")
            run_block_tool(device, pin, command_type)
        elif command_type == "open_door":
            open_door_physically(device)
        else:
            # Antes cualquier tipo desconocido ABRIA la puerta; ahora se rechaza.
            raise Exception(f"Tipo de orden no soportado por este bridge: {command_type}")
        ack_door_command(cmd_id, success=True)
    except Exception as e:
        error_msg = f"{type(e).__name__}: {e}"
        log(f"ERROR ejecutando comando {cmd_id} ({command_type}) fisicamente: {error_msg}")
        log(traceback.format_exc())
        ack_door_command(cmd_id, success=False, error_message=error_msg)


# ------------------------------------------------------------------
# Conexion WebSocket (comandos: puerta/bloqueo)
# ------------------------------------------------------------------

def ws_heartbeat_message():
    msg = {"type": "heartbeat", "bridge_version": BRIDGE_VERSION}
    if SERVER_DEVICE_HEARTBEAT.is_set():
        now = time.monotonic()
        msg["devices"] = [s for s, t in list(LIVE_ALIVE.items()) if now - t <= LIVE_ALIVE_MAX_AGE_SECONDS]
    return json.dumps(msg)


async def handle_connection():
    async with websockets.connect(WS_URL, ping_interval=20, ping_timeout=20, close_timeout=5) as ws:
        await ws.send(json.dumps({
            "type": "auth",
            "school_id": SCHOOL_ID,
            "api_key": BRIDGE_API_KEY,
            "command_types": COMMAND_TYPES,
            "bridge_version": BRIDGE_VERSION,
        }))
        auth_raw = await asyncio.wait_for(ws.recv(), timeout=REQUEST_TIMEOUT)
        auth_resp = json.loads(auth_raw)
        if auth_resp.get("type") != "auth_ok":
            log(f"ERROR: autenticacion WS rechazada ({auth_resp}). Revisa que "
                f"SPORTMAPS_BRIDGE_API_KEY coincida con lo configurado en Render.")
            return

        log(f"Conectado y autenticado por WebSocket ({WS_URL}).")
        if "device_heartbeat" in (auth_resp.get("features") or []):
            SERVER_DEVICE_HEARTBEAT.set()
            log("Latido de lectores por WebSocket activo (sin peticiones HTTP periodicas).")
        else:
            log("El backend aun no soporta el latido de lectores por WebSocket -- se mantiene el "
                f"GET /iclock/getrequest cada {DEVICE_HEARTBEAT_INTERVAL_SECONDS}s por lector.")
        last_heartbeat = time.monotonic()
        if SERVER_DEVICE_HEARTBEAT.is_set():
            await ws.send(ws_heartbeat_message())
        reconnect_at = datetime.now(COLOMBIA_TZ) + timedelta(seconds=seconds_until_next_reconnect())
        log(f"Proxima reconexion programada: {reconnect_at.strftime('%Y-%m-%d %H:%M')} hora Colombia.")

        while True:
            mark_progress("ws-commands")
            if datetime.now(COLOMBIA_TZ) >= reconnect_at:
                log(f"Hora de reconexion diaria ({RECONNECT_HOUR_COLOMBIA}:00 Colombia) -- reconectando...")
                return

            since_heartbeat = time.monotonic() - last_heartbeat
            wait_for = max(1, HEARTBEAT_INTERVAL_SECONDS - since_heartbeat)

            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=wait_for)
            except asyncio.TimeoutError:
                await ws.send(ws_heartbeat_message())
                last_heartbeat = time.monotonic()
                continue

            try:
                msg = json.loads(raw)
            except ValueError:
                continue

            msg_type = msg.get("type")
            if msg_type == "wake":
                await ws.send(json.dumps({"type": "poll"}))
            elif msg_type == "commands":
                commands = msg.get("commands") or []
                if commands:
                    log(f"{len(commands)} comando(s) recibido(s) por WebSocket.")
                for cmd in commands:
                    # Sincronico a proposito (pyzk no es async-nativo), igual
                    # que door_bridge.py -- bloquea el event loop el tiempo
                    # que tarda la conexion SDK, tipicamente <1s salvo
                    # set_group/enable_user (leen+escriben usuarios, un poco
                    # mas). Aceptable: son esporadicos.
                    process_command(cmd)


async def main_ws():
    log("=== Cliente WebSocket de comandos - Dreamers Gymnastics ===")
    log(f"WS: {WS_URL}")
    log(f"Heartbeat: cada {HEARTBEAT_INTERVAL_SECONDS}s | Reconexion forzada: diaria a las "
        f"{RECONNECT_HOUR_COLOMBIA}:00 hora Colombia")

    if BRIDGE_API_KEY == "CAMBIAR_ESTA_LLAVE":
        log("ADVERTENCIA CRITICA: SPORTMAPS_BRIDGE_API_KEY no esta configurada. "
            "La apertura manual y el bloqueo por mora van a fallar con 401.")

    while True:
        mark_progress("ws-commands")
        try:
            await handle_connection()
        except (websockets.exceptions.ConnectionClosed, OSError, asyncio.TimeoutError) as e:
            log(f"ERROR de conexion WS: {type(e).__name__}: {e}")
        except Exception as e:
            log(f"ERROR inesperado en la conexion WS: {type(e).__name__}: {e}")
            log(traceback.format_exc())

        # Sin conexion no hay latido por WS: los hilos de captura vuelven al HTTP
        # hasta que reconecte y el backend vuelva a anunciar la capacidad.
        SERVER_DEVICE_HEARTBEAT.clear()
        log(f"Reconectando en {RECONNECT_BACKOFF_SECONDS}s...")
        await asyncio.sleep(RECONNECT_BACKOFF_SECONDS)


def run_ws_client():
    asyncio.run(main_ws())


# ------------------------------------------------------------------
# Captura de asistencia EN VIVO (un hilo por dispositivo)
# ------------------------------------------------------------------

def handle_live_event(device, state, att):
    """att: objeto Attendance de pyzk (user_id, timestamp, status, punch)."""
    cursor = get_cursor(state, device["serial_number"])
    if cursor is not None and att.timestamp <= cursor:
        # Ya lo teniamos (p.ej. el barrido de respaldo lo mando primero, o
        # el equipo repitio el evento al reconectar) -- no duplicar.
        return

    line = build_attlog_line(att.user_id, att.timestamp, att.status, att.punch)
    ok = push_attlog(device["serial_number"], [line])
    if ok:
        advance_cursor(state, device["serial_number"], att.timestamp)
        log(f"[{device['name']}] evento en vivo enviado: PIN {att.user_id} @ {att.timestamp}")
    else:
        log(f"[{device['name']}] fallo el envio del evento en vivo (PIN {att.user_id} @ {att.timestamp}) "
            f"-- el barrido de respaldo lo va a recoger en el peor caso.")


def live_capture_loop(device, state):
    serial = device["serial_number"]
    name = device["name"]
    thread_name = f"live-capture-{serial}"

    while True:
        mark_progress(thread_name)
        if PAUSE_REQUESTED[serial].is_set():
            LIVE_CAPTURE_PAUSED[serial].set()
            time.sleep(0.2)
            continue
        LIVE_CAPTURE_PAUSED[serial].clear()

        with DEVICE_LOCKS[serial]:
            zk = ZK(device["ip"], port=device["port"], timeout=DEVICE_CONNECT_TIMEOUT)
            conn = None
            try:
                conn = zk.connect()
                # NO disable_device() acá -- live_capture necesita que el
                # equipo siga aceptando huellas normalmente, es lo que
                # estamos escuchando.
                log(f"[{name}] escuchando asistencia en vivo...")
                last_heartbeat = float("-inf")
                for att in conn.live_capture(new_timeout=LIVE_CAPTURE_TICK_SECONDS):
                    # El latido sale SOLO mientras esta conexion de captura esta
                    # viva -- asi turnstile_devices.last_seen_at significa
                    # "capturando en vivo", no "el proceso existe". Sin esto,
                    # last_seen_at solo se movia cuando alguien marcaba y el
                    # lector figuraba sin conexion en horas tranquilas. Por el
                    # WS (LIVE_ALIVE -> heartbeat del socket) si el backend lo
                    # soporta; si no, GET /iclock/getrequest como antes.
                    mark_progress(thread_name)
                    now = time.monotonic()
                    LIVE_ALIVE[serial] = now
                    if (not SERVER_DEVICE_HEARTBEAT.is_set()
                            and now - last_heartbeat >= DEVICE_HEARTBEAT_INTERVAL_SECONDS):
                        send_heartbeat(serial)
                        last_heartbeat = now
                    if PAUSE_REQUESTED[serial].is_set():
                        log(f"[{name}] cediendo el equipo (comando o barrido pendiente)...")
                        break
                    if att is None:
                        continue  # solo el timeout del tick, sin evento real
                    handle_live_event(device, state, att)
            except Exception as e:
                log(f"[{name}] ERROR en captura en vivo: {type(e).__name__}: {e} -- reconectando en "
                    f"{LIVE_CAPTURE_RECONNECT_BACKOFF_SECONDS}s.")
            finally:
                if conn:
                    try:
                        conn.disconnect()
                    except Exception:
                        pass

        if not PAUSE_REQUESTED[serial].is_set():
            time.sleep(LIVE_CAPTURE_RECONNECT_BACKOFF_SECONDS)


# ------------------------------------------------------------------
# Barrido de respaldo (red de seguridad, baja frecuencia)
# ------------------------------------------------------------------

def catchup_sweep(device, state):
    name = device["name"]
    serial_number = device["serial_number"]

    last_sent_dt = get_cursor(state, serial_number)
    if last_sent_dt is None:
        return  # ensure_initial_state() ya debería haber puesto un cursor

    with device_access(serial_number):
        zk = ZK(device["ip"], port=device["port"], timeout=DEVICE_CONNECT_TIMEOUT)
        conn = None
        try:
            conn = zk.connect()
            if SWEEP_DISABLE_DEVICE:
                conn.disable_device()

            attendances = conn.get_attendance()
            if not attendances:
                return

            window_start = last_sent_dt - timedelta(minutes=CATCHUP_LOOKBACK_MINUTES)
            candidates = [a for a in attendances if a.timestamp > window_start]
            if not candidates:
                return
            # Solo los POSTERIORES al cursor cuentan como "nuevos" de verdad (y
            # para el limite de seguridad); los de la ventana son reenvios.
            new_records = [a for a in candidates if a.timestamp > last_sent_dt]

            if len(new_records) > MAX_EVENTS_PER_CYCLE:
                newest = max(new_records, key=lambda a: a.timestamp).timestamp
                log(f"[{name}] ALERTA (barrido de respaldo): se detectaron {len(new_records)} eventos "
                    f"nuevos de golpe (> {MAX_EVENTS_PER_CYCLE}). NO se envian (revisa el reloj del "
                    f"dispositivo o si hubo una caida larga) -- se SALTAN y el cursor avanza hasta "
                    f"{newest} para no quedar trabado repitiendo esto en cada barrido. Si esto no era "
                    f"basura y se queria recuperar, usar diagnostico_backlog_asistencia.py ANTES del "
                    f"proximo reinicio.")
                advance_cursor(state, serial_number, newest)
                return

            candidates.sort(key=lambda a: a.timestamp)
            lines = [build_attlog_line(a.user_id, a.timestamp, a.status, a.punch) for a in candidates]

            ok = push_attlog(serial_number, lines)
            if ok:
                if new_records:
                    newest = candidates[-1].timestamp
                    advance_cursor(state, serial_number, newest)
                    log(f"[{name}] barrido de respaldo: {len(new_records)} evento(s) NUEVOS que live_capture no "
                        f"habia mandado (revisar por que). Ultimo: {newest}")
                else:
                    log(f"[{name}] barrido de respaldo: nada nuevo (se re-verificaron {len(candidates)} "
                        f"evento(s) de los ultimos {CATCHUP_LOOKBACK_MINUTES} min; el backend ignora duplicados).")
            else:
                log(f"[{name}] barrido de respaldo: fallo el envio, se reintenta en el proximo barrido.")

        except Exception as e:
            log(f"[{name}] ERROR en barrido de respaldo: {e}")
        finally:
            if conn:
                try:
                    if SWEEP_DISABLE_DEVICE:
                        conn.enable_device()
                    conn.disconnect()
                except Exception:
                    pass


def catchup_sweep_loop(state):
    time.sleep(CATCHUP_FIRST_DELAY_SECONDS)
    while True:
        for device in DEVICES:
            catchup_sweep(device, state)
        time.sleep(CATCHUP_INTERVAL_SECONDS)


# ------------------------------------------------------------------
# Lista de usuarios del lector (pantalla «IDs del lector»), AUTOMATICA
# ------------------------------------------------------------------
# Cada ROSTER_SYNC_INTERVAL_SECONDS lee de cada lector la lista de usuarios (PIN, nombre, si
# tiene clave/huella) y la manda a SportMaps (POST /bridge/device-users). NO se envian huellas ni
# plantillas biometricas: solo banderas. La huella se lee unicamente para saber si EXISTE.
# El interruptor es del lado del servidor (school_settings.access_roster_enabled): si la escuela
# lo tiene apagado el servidor responde 403 ROSTER_DISABLED y aqui no pasa nada, se reintenta en
# el siguiente ciclo. SPORTMAPS_BRIDGE_ROSTER_SYNC=0 lo apaga tambien desde esta PC.
ROSTER_SYNC_ENABLED = os.environ.get("SPORTMAPS_BRIDGE_ROSTER_SYNC", "1") != "0"
ROSTER_SYNC_INTERVAL_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_ROSTER_SYNC_INTERVAL_SECONDS", "21600"))  # 6 h
ROSTER_SYNC_FIRST_DELAY_SECONDS = int(os.environ.get("SPORTMAPS_BRIDGE_ROSTER_SYNC_FIRST_DELAY_SECONDS", "180"))
ROSTER_READ_FINGERPRINTS = os.environ.get("SPORTMAPS_BRIDGE_ROSTER_FINGERPRINTS", "1") != "0"


def read_device_roster(device):
    """Lista de usuarios de UN lector (solo lectura). Detiene la captura en vivo mientras lee."""
    with device_access(device["serial_number"]):
        zk = ZK(device["ip"], port=device["port"], timeout=DEVICE_CONNECT_TIMEOUT)
        conn = None
        try:
            conn = zk.connect()
            users = conn.get_users()
            uids_con_huella = None  # None = no se leyo (NO es «no tiene»)
            if ROSTER_READ_FINGERPRINTS:
                try:
                    uids_con_huella = {t.uid for t in conn.get_templates()}
                except Exception as e:
                    log(f"[{device['name']}] roster: no se pudieron leer las huellas ({type(e).__name__}: {e}); "
                        f"se manda la lista sin ese dato.")
            salida = []
            for u in users:
                try:
                    pin = int(str(u.user_id).strip())
                except ValueError:
                    continue  # SportMaps solo maneja PIN enteros
                salida.append({
                    "pin": pin,
                    "name": (u.name or "").strip(),
                    "has_password": bool(u.password),
                    "has_fingerprint": (u.uid in uids_con_huella) if uids_con_huella is not None else None,
                    "has_face": None,  # pyzk no lee rostros: «sin leer»
                    "privilege": int(u.privilege),
                })
            return salida
        finally:
            if conn:
                try:
                    conn.disconnect()
                except Exception:
                    pass


def sync_device_roster(device):
    t0 = time.monotonic()
    usuarios = read_device_roster(device)
    if not usuarios:
        log(f"[{device['name']}] roster: el lector no devolvio usuarios; no se envia (no se borra la lista anterior).")
        return
    resp = requests.post(
        f"{BACKEND_BASE_URL}/bridge/device-users",
        headers={"X-Bridge-Api-Key": BRIDGE_API_KEY, "Content-Type": "application/json"},
        json={"school_id": SCHOOL_ID, "device_serial": device["serial_number"], "users": usuarios},
        timeout=60,
    )
    seg = time.monotonic() - t0
    if resp.status_code == 403 and "ROSTER_DISABLED" in resp.text:
        log(f"[{device['name']}] roster: la escuela tiene apagada la lista de usuarios del lector; "
            f"no se guardo nada. Se reintenta en {ROSTER_SYNC_INTERVAL_SECONDS // 3600} h.")
        return
    if resp.status_code != 200:
        log(f"ERROR [{device['name']}] roster: el servidor respondio {resp.status_code}: {resp.text[:200]}")
        return
    r = resp.json()
    log(f"[{device['name']}] roster: {len(usuarios)} usuarios leidos, guardados={r.get('guardados')} "
        f"eliminados={r.get('eliminados')} descartados={r.get('descartados')} ({seg:.0f}s)")


def roster_sync_loop():
    if not ROSTER_SYNC_ENABLED:
        log("Roster del lector: DESACTIVADO en esta PC (SPORTMAPS_BRIDGE_ROSTER_SYNC=0).")
        return
    if BRIDGE_API_KEY == "CAMBIAR_ESTA_LLAVE":
        log("Roster del lector: sin llave del bridge, no se sincroniza.")
        return
    time.sleep(ROSTER_SYNC_FIRST_DELAY_SECONDS)
    while True:
        for device in DEVICES:
            try:
                sync_device_roster(device)
            except Exception as e:  # un lector caido o un fallo de red no mata el hilo
                log(f"ERROR [{device['name']}] roster: {type(e).__name__}: {e}")
        time.sleep(ROSTER_SYNC_INTERVAL_SECONDS)


def main():
    log("=== Puente ZKTeco -> SportMaps (Dreamers Gymnastics) ===")
    log(f"Version del bridge: {BRIDGE_VERSION}")
    log(f"Backend: {BACKEND_BASE_URL}")
    log(f"School ID: {SCHOOL_ID}")
    log(f"Captura de asistencia: en vivo (live_capture) + barrido de respaldo cada "
        f"{CATCHUP_INTERVAL_SECONDS}s")
    log("Presiona Ctrl+C para detener.\n")

    if BRIDGE_API_KEY == "CAMBIAR_ESTA_LLAVE":
        log("ADVERTENCIA CRITICA: SPORTMAPS_BRIDGE_API_KEY no esta configurada. "
            "La asistencia va a seguir funcionando, pero la apertura manual y "
            "el bloqueo por mora van a fallar con 401. Ver README.md.")

    state = load_state()
    ensure_initial_state(state)

    # Los hilos vigilados se registran ANTES de arrancar: uno que ni llegue a
    # arrancar tambien se detecta.
    mark_progress("ws-commands")
    for device in DEVICES:
        mark_progress(f"live-capture-{device['serial_number']}")
    if WATCHDOG_STALL_SECONDS > 0:
        threading.Thread(target=watchdog_loop, daemon=True, name="watchdog").start()
        log(f"Vigilante activo: el proceso se reinicia solo si un hilo critico pasa "
            f"{WATCHDOG_STALL_SECONDS}s sin avanzar.")

    ws_thread = threading.Thread(target=run_ws_client, daemon=True, name="ws-commands")
    ws_thread.start()

    for device in DEVICES:
        t = threading.Thread(
            target=live_capture_loop, args=(device, state), daemon=True,
            name=f"live-capture-{device['serial_number']}",
        )
        t.start()

    threading.Thread(target=roster_sync_loop, daemon=True, name="roster-sync").start()

    # El barrido de respaldo corre en el hilo principal -- si este proceso
    # muere, la tarea programada lo reinicia entero (ver
    # install_scheduled_task.ps1), asi que no hace falta que sea un hilo
    # aparte con su propia supervision.
    catchup_sweep_loop(state)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        log("\nDetenido por el usuario.")
        sys.exit(0)
