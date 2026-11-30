# ZenAI - instalador para Windows 10/11
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Modelo = 'huihui_ai/llama3.2-abliterate:3b'
# Version (el flujo de publicacion sustituye el marcador; sin sustituir = desarrollo)
$ZenaiVersion = '__ZENAI_VERSION__'
if ($ZenaiVersion.StartsWith('__ZENAI')) { $ZenaiVersion = 'desarrollo' }
$Base = 'https://github.com/luckicla/ZenAI/releases/download/app-latest'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
$HostUrl = 'http://127.0.0.1:11434'
$Aqui = Split-Path -Parent $MyInvocation.MyCommand.Path

function Salir($msg) { Write-Host ''; Write-Host "  ERROR: $msg" -ForegroundColor Red; Read-Host '  Pulsa Enter para salir'; exit 1 }
function BuscarOllama {
  foreach ($p in @("$env:LOCALAPPDATA\Programs\Ollama\ollama.exe", "$env:ProgramFiles\Ollama\ollama.exe")) { if (Test-Path $p) { return $p } }
  $c = Get-Command ollama -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  return $null
}
# Baja un archivo de app-latest y comprueba su sha256 contra SHA256SUMS.txt. Devuelve 'ok', 'sha' (no coincide) o 'red'.
function BajarVerificado($nombre, $destino) {
  $tmp = Join-Path $env:TEMP ('zenai-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    Invoke-WebRequest -UseBasicParsing -Uri "$Base/SHA256SUMS.txt" -OutFile (Join-Path $tmp 'SUMS')
    Invoke-WebRequest -UseBasicParsing -Uri "$Base/$nombre" -OutFile (Join-Path $tmp 'f')
    $esperado = $null
    foreach ($l in Get-Content (Join-Path $tmp 'SUMS')) {
      $p = $l.Trim() -split '\s+', 2
      if ($p.Count -eq 2 -and $p[1].TrimStart('*') -eq $nombre) { $esperado = $p[0].ToLower(); break }
    }
    $real = (Get-FileHash -Algorithm SHA256 -Path (Join-Path $tmp 'f')).Hash.ToLower()
    if (-not $esperado -or $esperado -ne $real) { return 'sha' }
    Move-Item (Join-Path $tmp 'f') $destino -Force
    return 'ok'
  } catch { return 'red' } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}
function MotorActivo { try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "$HostUrl/api/version" | Out-Null; return $true } catch { return $false } }

Write-Host ''
Write-Host "  ZenAI - instalando... (version $ZenaiVersion)"
Write-Host ''

# 1) Instalar Ollama si falta
$Ollama = BuscarOllama
if (-not $Ollama) {
  Write-Host '  [1/4] Instalando el motor de IA (solo la primera vez)...'
  $tmp = Join-Path $env:TEMP 'OllamaSetup.exe'
  try { Invoke-WebRequest -UseBasicParsing -Uri 'https://ollama.com/download/OllamaSetup.exe' -OutFile $tmp }
  catch { Salir 'no se pudo descargar Ollama. ¿Tienes internet?' }
  $p = Start-Process -FilePath $tmp -ArgumentList '/VERYSILENT', '/NORESTART' -Wait -PassThru
  Remove-Item $tmp -ErrorAction SilentlyContinue
  if ($p.ExitCode -ne 0) { Salir "el instalador de Ollama terminó con error ($($p.ExitCode))." }
  Start-Sleep -Seconds 2
  $Ollama = BuscarOllama
  if (-not $Ollama) { Salir 'algo falló al instalar Ollama.' }
  Write-Host '        Motor instalado.'
} else {
  Write-Host '  [1/4] Motor de IA ya instalado.'
}

# 2) Encender el motor con poco gasto de batería
Write-Host '  [2/4] Encendiendo el motor...'
$vars = @{ OLLAMA_ORIGINS = '*'; OLLAMA_KEEP_ALIVE = '2m'; OLLAMA_NUM_PARALLEL = '1'; OLLAMA_MAX_LOADED_MODELS = '1' }
foreach ($k in $vars.Keys) {
  [Environment]::SetEnvironmentVariable($k, $vars[$k], 'User')
  Set-Item -Path "Env:$k" -Value $vars[$k]
}
if (-not (MotorActivo)) {
  # la app de bandeja de Ollama puede tener el puerto ocupado: se cierra solo si hace falta
  Start-Process -FilePath $Ollama -ArgumentList 'serve' -WindowStyle Hidden
  for ($i = 0; $i -lt 20 -and -not (MotorActivo); $i++) { Start-Sleep -Seconds 1 }
  if (-not (MotorActivo)) {
    Get-Process -Name 'ollama app', 'ollama' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
    Start-Process -FilePath $Ollama -ArgumentList 'serve' -WindowStyle Hidden
    for ($i = 0; $i -lt 30 -and -not (MotorActivo); $i++) { Start-Sleep -Seconds 1 }
  }
}
if (-not (MotorActivo)) { Salir 'el motor no arrancó. Reinicia el equipo y vuelve a abrir este instalador.' }

# 3) Modelo inicial
$lista = (& $Ollama list 2>$null) -join "`n"
if ($lista -notmatch [regex]::Escape($Modelo)) {
  Write-Host "  [3/4] Descargando $Modelo (~2 GB, solo la primera vez)..."
  & $Ollama pull $Modelo
  if ($LASTEXITCODE -ne 0) { Salir 'no se pudo descargar el modelo.' }
} else {
  Write-Host "  [3/4] Modelo $Modelo ya descargado."
}

# 4) Comando zenai
Write-Host '  [4/4] Instalando el comando zenai...'
$ZDir = Join-Path $env:USERPROFILE '.zenai'
New-Item -ItemType Directory -Force -Path $ZDir | Out-Null
$Js = Join-Path $ZDir 'zenai.js'
$Local = Join-Path $Aqui '..\cli\zenai.js'
$ok = $false
if (Test-Path $Local) { Copy-Item $Local $Js -Force; $ok = $true }
elseif (Test-Path (Join-Path $Aqui 'zenai.js')) { Copy-Item (Join-Path $Aqui 'zenai.js') $Js -Force; $ok = $true }
else {
  $zip = Join-Path $env:TEMP ('zenai-cli-' + [guid]::NewGuid().ToString('N') + '.zip')
  $r = BajarVerificado 'zenai-cli.zip' $zip
  if ($r -eq 'ok') {
    $x = Join-Path $env:TEMP ('zenai-cli-' + [guid]::NewGuid().ToString('N'))
    try { Expand-Archive -Path $zip -DestinationPath $x -Force; Copy-Item (Join-Path $x 'zenai.js') $Js -Force; $ok = $true }
    catch { Write-Host '  AVISO: no se pudo abrir zenai-cli.zip; el comando no se instaló.' -ForegroundColor Yellow }
    Remove-Item $x -Recurse -Force -ErrorAction SilentlyContinue
  }
  elseif ($r -eq 'sha') { Write-Host '  ERROR: el sha256 de zenai-cli.zip NO coincide. No se instaló el comando.' -ForegroundColor Red }
  else { Write-Host '  AVISO: no se pudo descargar zenai-cli.zip; el comando no se instaló.' -ForegroundColor Yellow }
  Remove-Item $zip -Force -ErrorAction SilentlyContinue
}
$App = Join-Path $env:LOCALAPPDATA 'Programs\ZenAI\ZenAI.exe'
if ($ok) {
  $Bin = Join-Path $env:LOCALAPPDATA 'ZenAI\bin'
  New-Item -ItemType Directory -Force -Path $Bin | Out-Null
  $cmd = @'
@echo off
rem ZenAI: lanzador del comando zenai
setlocal
set "JS=%USERPROFILE%\.zenai\zenai.js"
set "APP=%LOCALAPPDATA%\Programs\ZenAI\ZenAI.exe"
set "NV="
for /f "delims=" %%v in ('node -p "parseInt(process.versions.node)" 2^>nul') do set "NV=%%v"
if defined NV if %NV% GEQ 18 node "%JS%" %* & exit /b
if exist "%APP%" (
  set ELECTRON_RUN_AS_NODE=1
  "%APP%" "%JS%" %*
  exit /b
)
echo zenai necesita la app ZenAI instalada o Node 18+ (https://nodejs.org) 1>&2
exit /b 1
'@
  Set-Content -Path (Join-Path $Bin 'zenai.cmd') -Value ($cmd -replace "`r?`n", "`r`n") -Encoding ASCII
  $p = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not $p) { $p = '' }
  if (($p -split ';') -notcontains $Bin) {
    [Environment]::SetEnvironmentVariable('Path', (($p.TrimEnd(';') + ';' + $Bin).TrimStart(';')), 'User')
    Write-Host "        Añadido $Bin al PATH: abre una terminal nueva para usar «zenai»."
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue) -and -not (Test-Path $App)) {
    Write-Host '  AVISO: para usar «zenai» instala también la app ZenAI (.exe) o Node 18+.' -ForegroundColor Yellow
  }
  Write-Host "        Instalado en $Bin\zenai.cmd"
}

# Abrir la app ZenAI si está instalada
if (Test-Path $App) { Start-Process $App }

Write-Host ''
Write-Host '  Listo. Ya puedes cerrar esta ventana.'
Write-Host '  Cuando termines, abre «Apagar ZenAI (Windows)» para que no gaste batería.'
Write-Host ''
Read-Host '  Pulsa Enter para salir'
