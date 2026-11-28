param(
  [string]$TaskName = "LocalCafePrintAgent",
  [string]$WorkingDir = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = "Stop"

Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue

$TargetPattern = [Regex]::Escape((Join-Path $WorkingDir "dist\index.js"))
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue | Where-Object {
  $_.CommandLine -match $TargetPattern
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}

Start-Sleep -Milliseconds 700
Start-ScheduledTask -TaskName $TaskName
Write-Host "Restarted '$TaskName' cleanly." -ForegroundColor Green
