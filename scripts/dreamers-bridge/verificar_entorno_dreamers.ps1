<#
  verificar_entorno_dreamers.ps1  --  SOLO LECTURA

  Dice, sin cambiar nada, con que esta corriendo hoy el bridge de Dreamers y si la PC tiene lo que
  necesita la herramienta de bloqueo (bloqueo_lector_sdk.ps1). Pensado para pegar su resultado completo.

  Por que existe: la tarea programada "SportMaps-DreamersBridge" corre como SYSTEM y toma `python` del
  PATH del EQUIPO (run_supervised.ps1). En 2026-10-23 solo se vio un Python 3.14 de 64 bits instalado por
  usuario (C:\Users\dream\AppData\...). Nadie lo tenia documentado: esto lo deja a la vista.

  Uso (PowerShell COMO ADMINISTRADOR, en la PC de Dreamers; con el bridge corriendo, no hace falta pararlo):
    powershell -ExecutionPolicy Bypass -File C:\SportMaps\dreamers_bridge\verificar_entorno_dreamers.ps1

  No imprime la llave del bridge (solo si existe y cuantos caracteres tiene). No se conecta a los lectores.
#>
param(
    [string]$Carpeta = 'C:\SportMaps\dreamers_bridge',
    [string]$BackupDir = 'C:\SportMaps\respaldos_acceso',
    [string]$VersionEsperada = 'dreamers-ws-2026-12-13.1'
)

$ErrorActionPreference = 'Continue'
$faltan = New-Object System.Collections.Generic.List[string]
function Titulo([string]$t) { Write-Host ""; Write-Host "=== $t ===" -ForegroundColor Cyan }
function Ok([string]$t)     { Write-Host "  [OK]    $t" -ForegroundColor Green }
function Falta([string]$t)  { Write-Host "  [FALTA] $t" -ForegroundColor Red; $faltan.Add($t) }
function Aviso([string]$t)  { Write-Host "  [AVISO] $t" -ForegroundColor Yellow }
function Dato([string]$t)   { Write-Host "          $t" }

Titulo 'Equipo'
$os = Get-CimInstance Win32_OperatingSystem
Dato "Windows: $($os.Caption) $($os.Version) | $($os.OSArchitecture) | equipo $env:COMPUTERNAME | usuario $env:USERNAME"
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($admin) { Ok 'Esta consola es de administrador' } else { Aviso 'Esta consola NO es de administrador: puede no ver la tarea programada ni procesos de SYSTEM.' }
$libre = [math]::Round((Get-PSDrive C).Free / 1GB, 1)
Dato "Espacio libre en C: $libre GB"

Titulo 'Que Python esta corriendo el bridge'
$py = $null
$procs = @(Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -match 'dreamers_bridge' })
if ($procs.Count -gt 0) {
    $py = $procs[0].ExecutablePath
    Ok "Proceso del bridge en marcha: PID $($procs[0].ProcessId)"
    Dato "Ejecutable: $py"
    Dato "Linea de comando: $($procs[0].CommandLine)"
} else {
    Aviso 'No se ve el proceso de Python del bridge (o no se tienen permisos para verlo). Se busca el python del PATH del EQUIPO.'
    $pathEquipo = [Environment]::GetEnvironmentVariable('Path', 'Machine') -split ';' | Where-Object { $_ }
    foreach ($d in $pathEquipo) {
        $cand = Join-Path $d 'python.exe'
        if (Test-Path $cand) { $py = $cand; break }
    }
    if ($py) { Dato "python.exe en el PATH del equipo: $py" } else { Falta 'No hay python.exe en el PATH del EQUIPO (SYSTEM no lo encontraria): la tarea programada no podria arrancar el bridge.' }
}
if ($py) {
    if ($py -match '\\Users\\[^\\]+\\AppData\\') { Aviso 'Es un Python instalado POR USUARIO (AppData): funciona para SYSTEM solo si esta en el PATH del equipo. Si ese usuario se borra o cambia, el bridge deja de arrancar.' }
    $code = "import importlib.metadata as m, sys, struct`nprint('version', sys.version.split()[0], str(struct.calcsize('P')*8) + ' bits')`nfor p in ['pyzk','requests','websockets','tzdata']:`n    try: print(p, m.version(p))`n    except Exception: print(p, 'FALTA')"
    $salida = & $py -I -c $code 2>&1
    foreach ($l in $salida) {
        $s = "$l"
        if ($s -like 'version*') { Dato $s }
        elseif ($s -match 'FALTA') { Falta "Paquete de Python: $s" }
        else { Ok "Paquete: $s" }
    }
}

Titulo 'Tarea programada del bridge'
$t = Get-ScheduledTask -TaskName 'SportMaps-DreamersBridge' -ErrorAction SilentlyContinue
if ($t) {
    $info = Get-ScheduledTaskInfo -TaskName 'SportMaps-DreamersBridge'
    Ok "Existe | estado: $($t.State) | cuenta: $($t.Principal.UserId) | ultimo resultado: $($info.LastTaskResult) | ultima ejecucion: $($info.LastRunTime)"
    foreach ($a in $t.Actions) { Dato "Accion: $($a.Execute) $($a.Arguments)" }
} else { Aviso 'No se ve la tarea (ejecuta esta verificacion como administrador).' }

Titulo 'Archivo del bridge desplegado'
$bridge = Join-Path $Carpeta 'dreamers_bridge.py'
if (Test-Path $bridge) {
    $f = Get-Item $bridge
    Dato "Archivo: $($f.Length) bytes | modificado $($f.LastWriteTime) | SHA256 $((Get-FileHash $bridge -Algorithm SHA256).Hash.Substring(0,16))..."
    $m = Select-String -Path $bridge -Pattern 'BRIDGE_VERSION\s*=\s*["''](.*?)["'']' | Select-Object -First 1
    if ($m) {
        $v = $m.Matches[0].Groups[1].Value
        Dato "BRIDGE_VERSION desplegada: $v"
        if ($v -eq $VersionEsperada) { Ok "Coincide con la esperada ($VersionEsperada)" } else { Aviso "Distinta de la del repositorio ($VersionEsperada): la PC corre otra version del bridge." }
    } else {
        Aviso 'El archivo desplegado NO declara BRIDGE_VERSION: es una version anterior a la del repositorio.'
    }
} else { Falta "No existe $bridge" }
$log = Join-Path $Carpeta 'bridge_supervisor.log'
if (Test-Path $log) { Dato "Ultimas lineas del log:"; Get-Content $log -Tail 3 | ForEach-Object { Dato "  $_" } }

Titulo 'Llave del bridge'
foreach ($ambito in 'Machine', 'User', 'Process') {
    $val = [Environment]::GetEnvironmentVariable('SPORTMAPS_BRIDGE_API_KEY', $ambito)
    if ($val) { Dato "SPORTMAPS_BRIDGE_API_KEY en ambito $ambito : definida ($($val.Length) caracteres)" ; if ($ambito -eq 'Machine') { Ok 'Definida a nivel de EQUIPO (la ve SYSTEM)' } }
}
if (-not [Environment]::GetEnvironmentVariable('SPORTMAPS_BRIDGE_API_KEY', 'Machine')) { Falta 'SPORTMAPS_BRIDGE_API_KEY no esta definida a nivel de EQUIPO: la tarea (SYSTEM) no la veria.' }

Titulo 'Requisitos de la herramienta de bloqueo (SDK, 32 bits)'
$ps32 = Join-Path $env:windir 'SysWOW64\WindowsPowerShell\v1.0\powershell.exe'
if (Test-Path $ps32) { Ok "PowerShell de 32 bits: $ps32" } else { Falta 'No existe el PowerShell de 32 bits (SysWOW64).' }
if (Test-Path (Join-Path $env:windir 'SysWOW64\zkemkeeper.dll')) { Ok 'zkemkeeper.dll presente en SysWOW64' } else { Falta 'Falta zkemkeeper.dll en SysWOW64.' }
if (Test-Path $ps32) {
    $com = & $ps32 -NoProfile -Command "foreach(`$p in 'zkemkeeper.ZKEM.1','zkemkeeper.ZKEM'){ try{ New-Object -ComObject `$p | Out-Null; `$p; break }catch{} }" 2>&1
    if ($com) { Ok "SDK registrado como COM ($com)" } else { Falta 'El SDK NO esta registrado como COM (regsvr32 C:\Windows\SysWOW64\zkemkeeper.dll como administrador).' }
    $dpapi = & $ps32 -NoProfile -Command "try{ Add-Type -AssemblyName System.Security; `$b=[Text.Encoding]::UTF8.GetBytes('x'); `$p=[Security.Cryptography.ProtectedData]::Protect(`$b,`$null,'LocalMachine'); `$u=[Security.Cryptography.ProtectedData]::Unprotect(`$p,`$null,'LocalMachine'); if([Text.Encoding]::UTF8.GetString(`$u) -eq 'x'){'OK'} }catch{ 'FALLA' }" 2>&1
    if ($dpapi -eq 'OK') { Ok 'Cifrado DPAPI (para los respaldos) funciona' } else { Falta 'El cifrado DPAPI no funciona en esta PC.' }
}
if (Test-Path $BackupDir) { Ok "Carpeta de respaldos ya existe: $BackupDir" } else { Dato "La carpeta de respaldos todavia no existe ($BackupDir); la crea la herramienta la primera vez." }
$ser = @(Get-Service | Where-Object { $_.DisplayName -match 'ZK|Access' -or $_.Name -match 'ZK' })
$zkacc = @(Get-Process | Where-Object { $_.Name -match '^(ZK|Access)' })
if ($zkacc.Count) { Aviso "ZKAccess u otro programa de ZKTeco esta abierto ($(($zkacc | Select-Object -First 3 -ExpandProperty Name) -join ', ')): puede competir por la unica conexion al lector." }

Titulo 'Resumen'
if ($faltan.Count -eq 0) { Write-Host "  Todo lo necesario esta presente." -ForegroundColor Green }
else { Write-Host "  Faltan $($faltan.Count) cosa(s):" -ForegroundColor Red; $faltan | ForEach-Object { Write-Host "   - $_" -ForegroundColor Red } }
Write-Host ""
Write-Host "No se cambio nada en esta PC."
