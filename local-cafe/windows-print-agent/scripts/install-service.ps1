<#
.SYNOPSIS
  Installs the Local Cafe Windows Print Agent as a hidden background task
  running inside the interactive Windows user session (recommended for USB 80mm printers).

.DESCRIPTION
  Windows Services run in Session 0, which blocks many USB thermal vendor drivers and
  spooler extensions. Using an Interactive Scheduled Task with a hidden wscript launcher
  starts automatically at logon/boot, keeps USB printer access intact, hides the terminal,
  and restarts automatically on unexpected failure.
#>
param(
  [string]$TaskName = "LocalCafePrintAgent",
  [string]$WorkingDir = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = "Stop"

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
  throw "Node.js (>=20) was not found on PATH. Install Node.js LTS first."
}
$NodeExe = $NodeCmd.Source
$EntryScript = Join-Path $WorkingDir "dist\index.js"
$ConfigFile = Join-Path $WorkingDir "config\config.json"

if (-not (Test-Path $EntryScript)) {
  throw "Built entrypoint not found at $EntryScript. Run 'npm install && npm run build' first."
}
if (-not (Test-Path $ConfigFile)) {
  throw "Missing config\config.json at $ConfigFile. Copy config\config.example.json and fill agentId/agentToken."
}

$LauncherVbs = Join-Path $WorkingDir "scripts\run-hidden.vbs"
$VbsContent = @"
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "$($WorkingDir.Replace('"', '""'))"
shell.Run """$($NodeExe.Replace('"', '""'))"" ""$($EntryScript.Replace('"', '""'))""", 0, False
"@
Set-Content -Path $LauncherVbs -Value $VbsContent -Encoding ASCII

$Action = New-ScheduledTaskAction `
  -Execute "wscript.exe" `
  -Argument "`"$LauncherVbs`"" `
  -WorkingDirectory $WorkingDir

$CurrentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$TriggerLogon = New-ScheduledTaskTrigger -AtLogOn -User $CurrentUser
$Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType Interactive -RunLevel Highest
$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger $TriggerLogon `
  -Principal $Principal `
  -Settings $Settings `
  -Force | Out-Null

Start-ScheduledTask -TaskName $TaskName

Write-Host "Installed & started background print agent task '$TaskName' for user '$CurrentUser'." -ForegroundColor Green
Write-Host "Logs directory: $(Join-Path $WorkingDir 'logs')" -ForegroundColor Cyan
