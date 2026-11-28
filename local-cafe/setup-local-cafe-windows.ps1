$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Set-Location -LiteralPath $PSScriptRoot

function Write-Step([string]$Message) { Write-Host "`n== $Message ==" -ForegroundColor Cyan }
function Write-Fail([string]$Message) {
    Write-Host "`nERROR: $Message" -ForegroundColor Red
    exit 1
}
function Test-Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    return ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}
function Restart-Elevated {
    Write-Host "Windows needs administrator approval to install Docker/WSL. Approve the Windows prompt to continue." -ForegroundColor Yellow
    $quotedScript = '"' + $PSCommandPath.Replace('"', '""') + '"'
    $launchArgs = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File $quotedScript"
    try { $child = Start-Process -FilePath "powershell.exe" -ArgumentList $launchArgs -Verb RunAs -Wait -PassThru }
    catch { Write-Fail "Administrator approval was cancelled or could not be opened. Run the BAT again and approve the Windows prompt." }
    exit $child.ExitCode
}
function Ensure-Admin {
    if (-not (Test-Administrator)) { Restart-Elevated }
}
function New-RandomHex([int]$ByteCount) {
    $bytes = New-Object byte[] $ByteCount
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}
function Get-EnvValue([string]$Name) {
    $line = Get-Content -LiteralPath ".env" | Where-Object { $_ -match "^$([regex]::Escape($Name))=" } | Select-Object -First 1
    if ($null -eq $line) { return "" }
    return ($line.Substring($Name.Length + 1).Trim().Trim('"').Trim("'"))
}
function Set-EnvValue([string]$Name, [string]$Value) {
    $lines = @(Get-Content -LiteralPath ".env")
    $found = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match "^$([regex]::Escape($Name))=") {
            $lines[$i] = "$Name=$Value"
            $found = $true
        }
    }
    if (-not $found) { $lines += "$Name=$Value" }
    [IO.File]::WriteAllLines((Join-Path $PSScriptRoot ".env"), $lines, [Text.UTF8Encoding]::new($false))
}
function Test-Placeholder([string]$Value) {
    return [string]::IsNullOrWhiteSpace($Value) -or $Value -match '(?i)replace_with|placeholder|cafe_secure_pass|admin123|change_in_production|yourcafe\.com'
}
function Ensure-Environment {
    if (-not (Test-Path -LiteralPath ".env")) {
        if (-not (Test-Path -LiteralPath ".env.example")) { Write-Fail "The .env.example template is missing from this folder." }
        $lines = @(Get-Content -LiteralPath ".env.example")
        $password = New-RandomHex 32
        $jwt = New-RandomHex 32
        $printerToken = New-RandomHex 24
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match '^POSTGRES_PASSWORD=') { $lines[$i] = "POSTGRES_PASSWORD=$password" }
            if ($lines[$i] -match '^JWT_SECRET=') { $lines[$i] = "JWT_SECRET=$jwt" }
            if ($lines[$i] -match '^PRINTER_SERVICE_TOKEN=') { $lines[$i] = "PRINTER_SERVICE_TOKEN=$printerToken" }
        }
        [IO.File]::WriteAllLines((Join-Path $PSScriptRoot ".env"), $lines, [Text.UTF8Encoding]::new($false))
        $identityName = [Security.Principal.WindowsIdentity]::GetCurrent().Name
        & icacls.exe (Join-Path $PSScriptRoot ".env") /inheritance:r /grant:r "$($identityName):(F)" "*S-1-5-18:(F)" "*S-1-5-32-544:(F)" | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Fail "Could not restrict access to the new .env file. Check folder permissions." }
        Write-Host "Created .env and generated strong database/JWT secrets (values hidden)." -ForegroundColor Green
    } else {
        Write-Host "Found existing .env; it will not be overwritten." -ForegroundColor Green
    }

    if (Test-Placeholder (Get-EnvValue "POSTGRES_PASSWORD")) { Write-Fail "POSTGRES_PASSWORD is missing or still a placeholder in .env. Fix it; the script will not overwrite an existing .env." }
    $jwt = Get-EnvValue "JWT_SECRET"
    if ((Test-Placeholder $jwt) -or $jwt.Length -lt 32) { Write-Fail "JWT_SECRET is missing, too short, or still a placeholder in .env." }
}
function Ensure-WSL2 {
    $wslExe = Join-Path $env:WINDIR "System32\wsl.exe"
    if (-not (Test-Path -LiteralPath $wslExe)) {
        Write-Fail "This Windows installation does not provide WSL. Use a supported, updated Windows 10/11 laptop with virtualization enabled."
    }
    & $wslExe --version *> $null
    if ($LASTEXITCODE -eq 0) {
        & $wslExe --set-default-version 2 *> $null
        if ($LASTEXITCODE -ne 0) { Write-Fail "WSL could not set version 2. Run 'wsl --update' and 'wsl --set-default-version 2', restart Windows if requested, then click this BAT again." }
        return
    }

    Write-Host "WSL 2 is not ready. Windows will install the WSL prerequisite and may need a restart." -ForegroundColor Yellow
    Ensure-Admin
    & $wslExe --install --no-distribution
    if ($LASTEXITCODE -ne 0) { Write-Fail "Automatic WSL setup failed. Run 'wsl --install --no-distribution' in Administrator PowerShell, restart if requested, then click this BAT again." }
    Write-Host "WSL setup completed. Restart Windows, then click this BAT again to continue with Docker Desktop." -ForegroundColor Yellow
    exit 2
}
function Get-SecureInputText([string]$Prompt) {
    $secure = Read-Host -Prompt $Prompt -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}
function Ensure-DockerDesktop {
    $desktopExe = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
    if (-not (Test-Path -LiteralPath $desktopExe)) {
        Write-Host "Docker Desktop is not installed. The installer will be downloaded using WinGet." -ForegroundColor Yellow
        Ensure-Admin
        $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
        if (-not $winget) { Write-Fail "WinGet is unavailable. Install Docker Desktop from https://www.docker.com/products/docker-desktop/ and run this BAT again." }
        & $winget.Source install --id Docker.DockerDesktop --exact --accept-source-agreements --accept-package-agreements
        if ($LASTEXITCODE -ne 0) { Write-Fail "Docker Desktop installation did not complete. Resolve the installer message, then click the BAT again." }
        if (-not (Test-Path -LiteralPath $desktopExe)) { Write-Fail "Docker Desktop was installed or needs a restart. Restart Windows if requested, then click the BAT again." }
    }

    $docker = Get-Command docker.exe -ErrorAction SilentlyContinue
    if (-not $docker) { Write-Fail "Docker Desktop is installed but docker.exe is not on PATH. Restart Windows, then click the BAT again." }
    $engine = & docker info --format "{{.OSType}}" 2>$null
    if ($LASTEXITCODE -eq 0 -and $engine -eq "linux") { return }

    Write-Host "Starting Docker Desktop. Complete any first-run agreement or WSL prompt in its window." -ForegroundColor Yellow
    $desktopProcess = Get-Process -Name "Docker Desktop" -ErrorAction SilentlyContinue
    if (-not $desktopProcess) { Start-Process -FilePath $desktopExe }

    for ($attempt = 1; $attempt -le 60; $attempt++) {
        Start-Sleep -Seconds 5
        $engine = & docker info --format "{{.OSType}}" 2>$null
        if ($LASTEXITCODE -eq 0 -and $engine -eq "linux") { return }
        if (($attempt % 6) -eq 0) { Write-Host "Waiting for Docker Desktop Linux engine... ($($attempt * 5)/300 seconds)" }
    }
    Write-Fail "Docker Desktop's Linux engine is not ready. Open Docker Desktop, resolve any WSL/first-run prompt, wait for 'Engine running', and click the BAT again."
}
function Get-ContainerHealth([string]$Name) {
    $value = & docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $Name 2>$null
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($value)) { return "missing" }
    return $value.Trim()
}

# Elevate once, before the user answers setup prompts, when machine-wide setup is needed.
$dockerDesktopPath = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
$wslPath = Join-Path $env:WINDIR "System32\wsl.exe"
if (-not (Test-Path -LiteralPath $wslPath)) {
    Write-Fail "This Windows installation does not provide WSL. Use a supported, updated Windows 10/11 laptop with virtualization enabled."
}
& $wslPath --version *> $null
$needsMachineSetup = (-not (Test-Path -LiteralPath $dockerDesktopPath)) -or ($LASTEXITCODE -ne 0)
if ($needsMachineSetup -and -not (Test-Administrator)) { Restart-Elevated }

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " Kusum Kunja Cafe - Windows setup and startup" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "This folder runs the app locally in Docker. Docker Desktop may require admin approval, a first-run confirmation, or a Windows restart."

Write-Step "Choose access mode"
$publicAnswer = Read-Host "Start the public Cloudflare Tunnel too? Choose N for an isolated Windows test (Y/N)"
$useTunnel = $publicAnswer -match '^(y|yes)$'
if ($useTunnel) {
    $confirm = Read-Host "Before public startup, confirm the Arch host using this same tunnel is stopped. Type STOPPED to continue"
    if ($confirm -cne "STOPPED") { Write-Fail "Public startup cancelled. The tunnel was not started." }
}

Write-Step "Check WSL 2 prerequisite"
Ensure-WSL2

Write-Step "Check/install Docker Desktop and wait for its Linux engine"
Ensure-DockerDesktop
Write-Host "Docker Desktop Linux engine is ready." -ForegroundColor Green

Write-Step "Create/check private environment settings"
Ensure-Environment

if ($useTunnel) {
    $token = Get-EnvValue "CLOUDFLARE_TUNNEL_TOKEN"
    if (Test-Placeholder $token) {
        $token = Get-SecureInputText "Cloudflare Tunnel token (input hidden)"
        if (Test-Placeholder $token) { Write-Fail "A valid Cloudflare token is required for public access." }
        Set-EnvValue "CLOUDFLARE_TUNNEL_TOKEN" $token
        $token = $null
        Write-Host "Cloudflare token saved privately in .env; it was not displayed." -ForegroundColor Green
    }
} else {
    $existingContainers = @(& docker ps -a --format "{{.Names}}" 2>$null)
    if ($LASTEXITCODE -ne 0) { Write-Fail "Could not query Docker containers. Check that Docker Desktop is still running." }
    if ($existingContainers -contains "local_cafe_tunnel") {
        & docker compose --profile tunnel stop tunnel | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Fail "Could not stop this Windows folder's existing tunnel container." }
    }
}

Write-Step "Build and start the cafe app"
if ($useTunnel) {
    & docker compose --profile tunnel up --build -d
} else {
    & docker compose up --build -d
}
if ($LASTEXITCODE -ne 0) {
    & docker compose logs --tail=40
    Write-Fail "Compose could not build/start the app. Review the messages above, fix the issue, then click the BAT again."
}

Write-Step "Wait for health checks"
$required = @("local_cafe_db", "local_cafe_backend", "local_cafe_frontend")
if ($useTunnel) { $required += "local_cafe_tunnel" }
$healthy = $false
for ($attempt = 1; $attempt -le 120; $attempt++) {
    $states = @{}
    foreach ($container in $required) { $states[$container] = Get-ContainerHealth $container }
    $healthy = $true
    foreach ($container in $required) {
        $allowed = if ($container -eq "local_cafe_tunnel") { @("running") } else { @("healthy") }
        if ($states[$container] -notin $allowed) { $healthy = $false }
    }
    if ($healthy) { break }
    if (($attempt % 6) -eq 0) {
        $status = ($required | ForEach-Object { "$_=$($states[$_])" }) -join ", "
        Write-Host "Still starting: $status ($($attempt * 5)/600 seconds)"
    }
    Start-Sleep -Seconds 5
}
if (-not $healthy) {
    & docker compose ps
    & docker compose logs --tail=40
    Write-Fail "Not all required services became healthy within 10 minutes. Review the output above."
}

Write-Host "`nAll selected services are running." -ForegroundColor Green
Write-Host "Database and backend remain private inside Docker; only Nginx/frontend is published at 127.0.0.1:8080."
if ($useTunnel) {
    Write-Host "Public hostname: menu.theaveniq.site (confirm its Cloudflare route targets http://frontend:80)."
    Write-Host "Tunnel container is running; verify its connection with: docker compose logs --tail=50 tunnel"
} else {
    Write-Host "Local test page: http://localhost:8080"
    Write-Host "The Cloudflare Tunnel was not started; Arch remains the public host."
}
Write-Host "To check services later: docker compose ps"
Write-Host "Docker volumes were preserved; this setup never runs down -v."
Write-Host "To enable USB thermal printing, run: .\printer-service\start-printer-service.bat (or install-printer-service.ps1)." -ForegroundColor Cyan
Start-Process "http://localhost:8080/admin/login"
