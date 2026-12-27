# Removes everything that install.ps1 made, including the saved key and subtitles.
param([string]$Dir = (Join-Path $env:USERPROFILE 'my-subtitles'))
$ErrorActionPreference = 'Stop'
$node = Join-Path $Dir 'node.exe'
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $node } | Stop-Process -Force
Start-Sleep 1
$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'My subtitles.lnk'
if (Test-Path $link) { Remove-Item $link -Force }
# Only delete a folder that is really ours
if (Test-Path (Join-Path $Dir 'opensubtitles.mjs')) { Remove-Item $Dir -Recurse -Force }
Write-Host 'The add-on is removed. In Stremio, you can now remove "My subtitles" too.'
