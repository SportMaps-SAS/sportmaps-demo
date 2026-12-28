<#
  bloqueo_lector_sdk.ps1  --  bloqueo fisico de UN usuario en el lector de ENTRADA de Dreamers

  Bloquear = respaldar al usuario (cifrado, en esta PC) y BORRARLO del lector de entrada.
  Restaurar = volver a escribirlo desde ese respaldo. Es la tecnica probada el 2026-10-31 con el SDK
  oficial de ZKTeco (zkemkeeper): sin el usuario en el lector, el torniquete niega huella, clave y rostro.

  ACCIONES (-Accion)
    estado      Solo lectura. Dice si el PIN esta en el lector y si esta bloqueado (hay respaldo vigente).
    bloquear    Respalda + borra. Sin -Confirmar es un ENSAYO (no toca nada).
    restaurar   Escribe de vuelta desde el respaldo y verifica. Sin -Confirmar es un ENSAYO.
    bloqueados  Lista los PIN bloqueados ahora (no se conecta al lector).

  REGLAS DE SEGURIDAD (el script se niega y sale con codigo 2)
    - Solo el lector de ENTRADA (-SerialPermitido): nunca la salida (a nadie se le impide salir).
    - Solo usuarios normales (privilegio 0): jamas administradores ni enroladores.
    - Solo si el usuario tiene alguna credencial legible (rostro, huella o clave).
    - El respaldo se guarda CIFRADO (DPAPI, ambito equipo) y se RELEE y descifra para comprobar que es
      identico ANTES de borrar nada. Si algo falla, no se borra.
    - Un PIN ya bloqueado no se vuelve a bloquear; uno que ya esta en el lector no se restaura encima.
    - Tras borrar/restaurar se RECONECTA para verificar (el MB360 aplica el borrado al cerrar la sesion).

  RESPALDOS (datos biometricos de personas, muchas menores)
    Se guardan SOLO en esta PC, en -BackupDir (por defecto C:\SportMaps\respaldos_acceso), cifrados y con la
    carpeta restringida a SYSTEM y Administradores. Nunca se envian a un servidor. El indice bloqueados.json
    solo trae PIN, fechas y nombre de archivo (sin biometria ni nombres).

  SALIDA: con -Json imprime UNA linea JSON por stdout (para que el bridge la lea); sin -Json, texto legible.
  Codigos de salida: 0 = ok, 1 = error, 2 = rechazado por una regla de seguridad.

  EJECUTAR COMO ADMINISTRADOR: la carpeta de respaldos queda restringida a SYSTEM y Administradores, asi que
  una consola sin elevar no puede escribir en ella (el script falla con error, nunca borra sin respaldo).

  USO (PowerShell de 32 bits; el SDK zkemkeeper es de 32 bits):
    C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe -ExecutionPolicy Bypass -File .\bloqueo_lector_sdk.ps1 -Accion estado -Pin 4
    ... -Accion bloquear  -Pin 4            # ensayo
    ... -Accion bloquear  -Pin 4 -Confirmar # real
    ... -Accion restaurar -Pin 4 -Confirmar
    ... -Accion bloqueados
#>
param(
    [Parameter(Mandatory = $true)][ValidateSet('estado', 'bloquear', 'restaurar', 'bloqueados')][string]$Accion,
    [string]$Pin,
    [string]$Ip = '192.168.1.201',
    [int]   $Port = 4370,
    [string]$SerialPermitido = 'CEZU222860004',
    [string]$BackupDir = 'C:\SportMaps\respaldos_acceso',
    [switch]$Confirmar,
    [switch]$Json
)

$ErrorActionPreference = 'Stop'
$script:salio = $false

# ---------------------------------------------------------------- utilidades
function Say([string]$t) {
    $linea = "{0} [{1} pin={2}] {3}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Accion, $Pin, $t
    try { Add-Content -Path $script:Bitacora -Value $linea -Encoding UTF8 } catch { }
    if (-not $Json) { Write-Host $t }
}

# Termina el script: una linea JSON si -Json, y el codigo de salida pedido.
function Fin([bool]$ok, [string]$estado, [string]$detalle, [int]$codigo) {
    Say "=> $estado : $detalle"
    if ($Json) {
        [pscustomobject]@{ ok = $ok; accion = $Accion; pin = $Pin; estado = $estado; detalle = $detalle } | ConvertTo-Json -Compress
    }
    $script:salio = $true
    exit $codigo
}

if ([IntPtr]::Size -ne 4) {
    Write-Host "Necesita el PowerShell de 32 bits (C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe)." -ForegroundColor Red
    exit 1
}

Add-Type -AssemblyName System.Security

# Carpeta de respaldos: se crea una vez y se restringe a SYSTEM y Administradores.
# Se usan SID (S-1-5-18 = SYSTEM, S-1-5-32-544 = Administradores) y NO nombres: el grupo se llama
# «Administradores» en Windows en español y «Administrators» en ingles; con el nombre equivocado icacls falla.
# Se aplica en CADA ejecucion (es idempotente) y, si no se logra, la herramienta se detiene: nunca se guarda
# un respaldo biometrico en una carpeta sin proteger.
if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null }
$icaclsSalida = & icacls.exe $BackupDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' 2>&1
if ($LASTEXITCODE -ne 0) { Fin $false 'carpeta_sin_proteger' "No se pudo restringir $BackupDir a SYSTEM y Administradores (icacls codigo $LASTEXITCODE): $($icaclsSalida -join ' '). No se hizo nada." 1 }
$script:Bitacora = Join-Path $BackupDir ("acciones_{0}.log" -f (Get-Date -Format 'yyyyMM'))
$RutaIndice = Join-Path $BackupDir 'bloqueados.json'

function Get-Indice {
    if (-not (Test-Path $RutaIndice)) { return @() }
    $raw = Get-Content -Raw -Path $RutaIndice
    if ([string]::IsNullOrWhiteSpace($raw)) { return @() }
    # PowerShell 5.1 entrega un arreglo JSON como UN solo objeto: se aplana para que cada elemento sea un registro.
    $obj = $raw | ConvertFrom-Json
    return @($obj | ForEach-Object { $_ })
}
function Save-Indice($lista) {
    $tmp = "$RutaIndice.tmp"
    (ConvertTo-Json -InputObject @($lista) -Depth 4) | Set-Content -Path $tmp -Encoding UTF8
    Move-Item -Path $tmp -Destination $RutaIndice -Force
}

# Cifrado con DPAPI (ambito equipo): el archivo solo se descifra en ESTA PC.
function Proteger([string]$texto) {
    $b = [Text.Encoding]::UTF8.GetBytes($texto)
    return [Security.Cryptography.ProtectedData]::Protect($b, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
}
function Desproteger([byte[]]$bytes) {
    $b = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
    return [Text.Encoding]::UTF8.GetString($b)
}

# ---------------------------------------------------------------- validaciones
if ($Accion -eq 'bloqueados') {
    $vigentes = @(Get-Indice | Where-Object { $_.estado -eq 'bloqueado' })
    if ($Json) { [pscustomobject]@{ ok = $true; accion = $Accion; total = $vigentes.Count; bloqueados = @($vigentes | ForEach-Object { $_.pin }) } | ConvertTo-Json -Compress }
    else {
        Write-Host "Bloqueados ahora: $($vigentes.Count)"
        $vigentes | ForEach-Object { Write-Host ("  PIN {0}  desde {1}" -f $_.pin, $_.bloqueado_en) }
    }
    exit 0
}

if ([string]::IsNullOrWhiteSpace($Pin) -or $Pin -notmatch '^\d{1,8}$') { Fin $false 'pin_invalido' 'Indica -Pin con un numero de 1 a 8 digitos.' 1 }

# ---------------------------------------------------------------- SDK
$zk = $null
foreach ($prog in 'zkemkeeper.ZKEM.1', 'zkemkeeper.ZKEM', 'zkemkeeper.CZKEM.1', 'zkemkeeper.CZKEM') {
    try { $zk = New-Object -ComObject $prog; break } catch { }
}
if (-not $zk) { Fin $false 'sin_sdk' 'No se pudo cargar el SDK zkemkeeper (registrar con regsvr32 como administrador).' 1 }
if (-not $zk.Connect_Net($Ip, $Port)) { Fin $false 'sin_conexion' "No se pudo conectar a $Ip. Otra sesion puede tener el lector; reintenta en un minuto." 1 }

function UserInfo([string]$pin) {
    $n = ''; $p = ''; $pr = 0; $en = $false
    if ($zk.SSR_GetUserInfo(1, $pin, [ref]$n, [ref]$p, [ref]$pr, [ref]$en)) {
        return @{ name = $n; password = $p; privilege = $pr; enabled = $en }
    }
    return $null
}
function Existe([string]$pin) { return [bool](UserInfo $pin) }

function Leer([string]$pin) {
    $u = UserInfo $pin
    if (-not $u) { return $null }
    $face = ''; $flen = 0
    $okF = $zk.GetUserFaceStr(1, $pin, 50, [ref]$face, [ref]$flen)
    $dedos = @()
    foreach ($f in 0..9) {
        $flag = 0; $tmp = ''; $tlen = 0
        if ($zk.GetUserTmpExStr(1, $pin, $f, [ref]$flag, [ref]$tmp, [ref]$tlen) -and $tlen -gt 0) {
            $dedos += @{ index = $f; flag = $flag; data = $tmp; len = $tlen }
        }
    }
    return @{
        pin = $pin; name = $u.name; password = $u.password; privilege = $u.privilege; enabled = $u.enabled
        face = $(if ($okF -and $flen -gt 0) { $face } else { $null }); face_len = $flen
        fingers = $dedos
    }
}

function Reconectar {
    $null = $zk.Disconnect()
    Start-Sleep -Milliseconds 2000
    return [bool]$zk.Connect_Net($Ip, $Port)
}
function EsperarBorrado([string]$pin) {
    foreach ($k in 1..5) {
        if (Reconectar) { if (-not (Existe $pin)) { return $true } }
        Start-Sleep -Milliseconds 2000
    }
    return $false
}
function Borrar([string]$pin) {
    $null = $zk.SSR_DeleteEnrollDataExt(1, $pin, 12)
    $null = $zk.RefreshData(1)
    if (EsperarBorrado $pin) { return $true }
    $null = $zk.SSR_DeleteEnrollData(1, $pin, 12); $null = $zk.RefreshData(1)
    return (EsperarBorrado $pin)
}

function Escribir($b) {
    $ok = [bool]$zk.SSR_SetUserInfo(1, [string]$b.pin, [string]$b.name, [string]$b.password, [int]$b.privilege, [bool]$b.enabled)
    if (-not $ok) { return $false }
    if ($b.face) { if (-not [bool]$zk.SetUserFaceStr(1, [string]$b.pin, 50, [string]$b.face, [int]$b.face_len)) { $ok = $false } }
    foreach ($d in $b.fingers) {
        if (-not [bool]$zk.SetUserTmpExStr(1, [string]$b.pin, [int]$d.index, [int]$d.flag, [string]$d.data)) { $ok = $false }
    }
    $null = $zk.RefreshData(1)
    return $ok
}

# El lector reescribe unos pocos metadatos del rostro al guardarlo (medido: 0,08 %): se tolera hasta 0,5 %.
function RostroEquivalente([string]$a, [string]$b) {
    if ($a.Length -ne $b.Length) { return $false }
    $dif = 0
    for ($i = 0; $i -lt $a.Length; $i++) { if ($a[$i] -cne $b[$i]) { $dif++ } }
    return ($dif -le [Math]::Max(1, [int]($a.Length * 0.005)))
}

function Verificar($b) {
    $n = Leer ([string]$b.pin)
    if (-not $n) { return 'el usuario NO esta en el lector' }
    if ($n.name -cne [string]$b.name -or $n.privilege -ne [int]$b.privilege -or $n.enabled -ne [bool]$b.enabled) { return 'nombre/privilegio/estado distintos' }
    if ([string]$n.password -cne [string]$b.password) { return 'la clave no coincide' }
    if ($b.face) {
        if (-not $n.face -or $n.face_len -ne [int]$b.face_len -or -not (RostroEquivalente ([string]$n.face) ([string]$b.face))) { return 'el rostro no coincide' }
    }
    foreach ($d in $b.fingers) {
        $m = $n.fingers | Where-Object { $_.index -eq [int]$d.index }
        if (-not $m -or $m.len -ne [int]$d.len -or $m.data -cne [string]$d.data) { return "la huella del dedo $($d.index) no coincide" }
    }
    return $null   # null = todo bien
}

# ---------------------------------------------------------------- flujo
try {
    $sn = ''; $null = $zk.GetSerialNumber(1, [ref]$sn); $sn = $sn.Trim()
    if ($sn -ne $SerialPermitido) {
        Fin $false 'lector_no_permitido' "El equipo en $Ip es '$sn', no el lector de ENTRADA permitido ($SerialPermitido). No se hizo nada." 2
    }

    $indice = @(Get-Indice)
    $entrada = $indice | Where-Object { $_.pin -eq $Pin -and $_.estado -eq 'bloqueado' } | Select-Object -Last 1
    $enLector = Existe $Pin

    if ($Accion -eq 'estado') {
        if ($Json) {
            [pscustomobject]@{ ok = $true; accion = $Accion; pin = $Pin; en_lector = $enLector; bloqueado = [bool]$entrada; respaldo = [bool]$entrada } | ConvertTo-Json -Compress
        } else {
            Write-Host ("PIN {0}: en el lector = {1} | bloqueado (respaldo vigente) = {2}" -f $Pin, $enLector, [bool]$entrada)
        }
        $script:salio = $true; exit 0
    }

    # ------------------------------------------------------------ bloquear
    if ($Accion -eq 'bloquear') {
        if ($entrada) { Fin $true 'ya_bloqueado' 'Ese PIN ya esta bloqueado (hay respaldo vigente). No se hizo nada.' 0 }
        $b = Leer $Pin
        if (-not $b) { Fin $false 'no_existe' 'El PIN no esta en el lector de entrada.' 1 }
        if ([int]$b.privilege -ne 0) { Fin $false 'privilegio_alto' "Es un usuario con privilegio $($b.privilege) (administrador/enrolador): NUNCA se bloquea." 2 }
        if (-not $b.face -and $b.fingers.Count -eq 0 -and -not $b.password) { Fin $false 'sin_credenciales' 'No tiene ninguna credencial legible (rostro, huella o clave): no hay nada que respaldar.' 2 }
        Say ("Credenciales: rostro={0} huellas={1} clave={2}" -f [bool]$b.face, $b.fingers.Count, [bool]$b.password)

        if (-not $Confirmar) { Fin $true 'ensayo' 'Se respaldaria y se borraria del lector de entrada. Agrega -Confirmar para hacerlo.' 0 }

        # 1) Respaldo cifrado + comprobacion de que se puede leer de vuelta, ANTES de borrar.
        $respaldoTexto = $b | ConvertTo-Json -Depth 6 -Compress
        $archivo = Join-Path $BackupDir ("pin{0}_{1}.bak" -f $Pin, (Get-Date -Format 'yyyyMMdd-HHmmss'))
        [IO.File]::WriteAllBytes($archivo, (Proteger $respaldoTexto))
        $vuelta = Desproteger ([IO.File]::ReadAllBytes($archivo))
        if ($vuelta -cne $respaldoTexto) {
            Remove-Item -Path $archivo -Force -ErrorAction SilentlyContinue
            Fin $false 'respaldo_invalido' 'El respaldo releido no coincide con lo leido del lector. ABORTADO: no se borro nada.' 1
        }
        Say "Respaldo cifrado verificado: $(Split-Path $archivo -Leaf)"
        $indice += [pscustomobject]@{ pin = $Pin; estado = 'bloqueando'; archivo = (Split-Path $archivo -Leaf); bloqueado_en = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'); serial = $sn }
        Save-Indice $indice

        # 2) Borrar y verificar reconectando.
        if (-not (Borrar $Pin)) {
            Save-Indice @($indice | Where-Object { -not ($_.pin -eq $Pin -and $_.estado -eq 'bloqueando') })
            Fin $false 'fallo_borrado' 'El usuario SIGUE en el lector tras borrar. No quedo bloqueado; el respaldo se conserva.' 1
        }
        Save-Indice @($indice | ForEach-Object { if ($_.pin -eq $Pin -and $_.estado -eq 'bloqueando') { $_.estado = 'bloqueado' }; $_ })
        Fin $true 'bloqueado' 'Respaldado y borrado del lector de entrada.' 0
    }

    # ------------------------------------------------------------ restaurar
    if ($Accion -eq 'restaurar') {
        if (-not $entrada) { Fin $false 'sin_respaldo' 'No hay un respaldo vigente de ese PIN (no esta bloqueado por esta herramienta).' 1 }
        $ruta = Join-Path $BackupDir $entrada.archivo
        if (-not (Test-Path $ruta)) { Fin $false 'archivo_perdido' "Falta el archivo de respaldo ($($entrada.archivo))." 1 }

        if (-not $Confirmar) {
            if ($enLector) { Fin $true 'ensayo' 'El PIN ya esta en el lector: con -Confirmar se comparan sus credenciales con el respaldo y, si son identicas, se completa el registro.' 0 }
            Fin $true 'ensayo' 'Se restauraria desde el respaldo. Agrega -Confirmar para hacerlo.' 0
        }

        $b = (Desproteger ([IO.File]::ReadAllBytes($ruta))) | ConvertFrom-Json
        $bh = @{ pin = [string]$b.pin; name = $b.name; password = $b.password; privilege = $b.privilege; enabled = $b.enabled
                 face = $b.face; face_len = $b.face_len
                 fingers = @($b.fingers | ForEach-Object { @{ index = $_.index; flag = $_.flag; data = $_.data; len = $_.len } }) }

        if ($enLector) {
            # Ya esta en el lector (p. ej. una restauracion anterior escribio el usuario pero no alcanzo a cerrar el registro).
            # Solo se da por restaurado si sus credenciales son IDENTICAS al respaldo; si no, no se toca nada.
            $problema = Verificar $bh
            if ($problema) { Fin $false 'ya_en_lector' "El PIN YA esta en el lector pero NO coincide con el respaldo ($problema). No se restaura encima ni se cierra el registro: revisar a mano." 2 }
            Say 'El PIN ya estaba en el lector con credenciales identicas al respaldo: se completa el registro.'
        } else {
            if (-not (Escribir $bh)) { Fin $false 'fallo_escritura' 'El lector rechazo alguna parte de la escritura. NO se marco como restaurado; revisar el usuario en el lector.' 1 }
            $problema = Verificar $bh
            if ($problema) { Fin $false 'restauracion_dudosa' "Se escribio pero la verificacion fallo: $problema. NO se marco como restaurado." 1 }
        }

        Save-Indice @($indice | ForEach-Object { if ($_.pin -eq $Pin -and $_.estado -eq 'bloqueado') { $_.estado = 'restaurado'; $_ | Add-Member -NotePropertyName restaurado_en -NotePropertyValue (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') -Force }; $_ })
        Rename-Item -Path $ruta -NewName ($entrada.archivo + '.restaurado') -ErrorAction SilentlyContinue
        Fin $true 'restaurado' 'Restaurado en el lector de entrada y verificado.' 0
    }
}
catch {
    if (-not $script:salio) { Fin $false 'error' ("{0}: {1}" -f $_.Exception.GetType().Name, $_.Exception.Message) 1 }
}
finally {
    try { $null = $zk.Disconnect() } catch { }
}
