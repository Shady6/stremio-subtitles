# Installs the add-on for the current Windows user, without admin rights.
# Start it by double-clicking Install.cmd. Running it again updates the add-on and keeps the key.
param([string]$Dir = (Join-Path $env:USERPROFILE 'my-subtitles'), [switch]$NoStartup, [string]$Editor = 'notepad.exe')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # the progress bar makes downloads very slow
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$NodeUrl = 'https://nodejs.org/dist/v26.15.1/win-x64/node.exe'
$NodeHash = 'b1ace379282a421fdd144e7b4b6870bec23daba268f8919e3405b307d7c5500e'
$port = if ($env:PORT) { $env:PORT } else { 7010 }
$address = "http://127.0.0.1:$port/manifest.json"
$node = Join-Path $Dir 'node.exe'

New-Item -ItemType Directory -Force $Dir | Out-Null

# Stop an older copy, only the one in this folder
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $node } | Stop-Process -Force
Start-Sleep 1

$source = Split-Path $PSScriptRoot
foreach ($f in 'server.mjs', 'opensubtitles.mjs', 'formats.mjs', 'sync.mjs', 'package.json') { Copy-Item (Join-Path $source $f) $Dir -Force }
Copy-Item (Join-Path $PSScriptRoot 'run.cmd') $Dir -Force

function Test-Node { (Test-Path $node) -and (Get-FileHash $node -Algorithm SHA256).Hash -eq $NodeHash }
if (-not (Test-Node)) {
  Write-Host 'Downloading Node from nodejs.org (96 MB). Please wait...'
  Invoke-WebRequest $NodeUrl -OutFile $node -UseBasicParsing
  if (-not (Test-Node)) { Remove-Item $node -Force; throw 'The downloaded Node file is not the expected one. Nothing was started.' }
}

$settings = Join-Path $Dir '.env'
if (-not (Test-Path $settings)) { Copy-Item (Join-Path $source '.env.example') $settings }
function Test-Key { [bool](Select-String -Path $settings -Pattern '^OPENSUBTITLES_KEY=\s*\S' -Quiet) }
if (-not (Test-Key)) {
  Write-Host 'Paste the OpenSubtitles key after OPENSUBTITLES_KEY= and save the file (Ctrl+S). Waiting for it...'
  Start-Process $Editor -ArgumentList "`"$settings`""
  while (-not (Test-Key)) { Start-Sleep 1 }
}


# conhost --headless runs it without a window
$program = Join-Path $env:SystemRoot 'System32\conhost.exe'
$arguments = '--headless cmd.exe /d /c .\run.cmd' # relative to the working folder: conhost does not accept a quoted path here
if (-not $NoStartup) {
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'My subtitles.lnk'))
  $link.TargetPath = $program; $link.Arguments = $arguments; $link.WorkingDirectory = $Dir
  $link.Description = 'Subtitle add-on for Stremio'
  $link.Save()
}
Start-Process $program -ArgumentList $arguments -WorkingDirectory $Dir

$ready = $false
foreach ($i in 1..15) { try { Invoke-RestMethod $address -TimeoutSec 2 | Out-Null; $ready = $true; break } catch { Start-Sleep 1 } }
Write-Host ''
if (-not $ready) { Write-Host "It did not start. Look in $Dir\log.txt"; exit 1 }
Write-Host 'The add-on is running.'
if (-not $NoStartup) { Write-Host 'It will start by itself when you sign in to Windows.' }

Write-Host 'Last step: in Stremio, open Addons and add this address:'
Write-Host "  $address"
