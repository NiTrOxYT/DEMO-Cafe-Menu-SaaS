param(
  [string]$TaskName = "LocalCafePrintAgent",
  [string]$WorkingDir = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = "SilentlyContinue"

Stop-ScheduledTask -TaskName $TaskName

# Stop any running agent node.exe processes tied to this folder cleanly
$TargetPattern = [Regex]::Escape((Join-Path $WorkingDir "dist\index.js"))
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object {
  $_.CommandLine -match $TargetPattern
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force
}

Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false

$LauncherVbs = Join-Path $WorkingDir "scripts\run-hidden.vbs"
if (Test-Path $LauncherVbs) {
  Remove-Item $LauncherVbs -Force
}

Write-Host "Stopped and uninstalled background print agent task '$TaskName'." -ForegroundColor Yellow
