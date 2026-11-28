$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host "ERROR: Node.js 20+ is required on PATH. Install from https://nodejs.org/ and re-run." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    $rootEnv = Join-Path (Split-Path $PSScriptRoot -Parent) ".env"
    if (Test-Path $rootEnv) {
        $line = Get-Content $rootEnv | Where-Object { $_ -match "^PRINTER_SERVICE_TOKEN=" } | Select-Object -First 1
        if ($line) {
            $token = ($line -replace "^PRINTER_SERVICE_TOKEN=", "").Trim()
            if ($token) {
                (Get-Content ".env") -replace "^PRINTER_SERVICE_TOKEN=.*", "PRINTER_SERVICE_TOKEN=$token" | Set-Content ".env"
            }
        }
    }
}

$taskName = "KusumKunjaPrinterService"
$action = New-ScheduledTaskAction -Execute $node.Source -Argument "`"$PSScriptRoot\server.mjs`"" -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description "Kusum Kunja Cafe 80mm USB Thermal Printing Service" -Force | Out-Null
Start-ScheduledTask -TaskName $taskName

Write-Host "Registered and started background task '$taskName'." -ForegroundColor Green
Write-Host "Check status: Get-ScheduledTask -TaskName $taskName"
Write-Host "Logs: $PSScriptRoot\data\logs.jsonl"
