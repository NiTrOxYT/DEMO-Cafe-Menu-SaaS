@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Node.js is not installed on Windows PATH.
  echo Install Node.js 20 LTS from https://nodejs.org/ and run this script again.
  pause
  exit /b 1
)

if not exist ".env" (
  if exist "..\.env" (
    for /f "usebackq tokens=1,* delims==" %%A in ("..\.env") do (
      if "%%A"=="PRINTER_SERVICE_TOKEN" set "ROOT_TOKEN=%%B"
    )
  )
  copy /y ".env.example" ".env" >nul
  if defined ROOT_TOKEN (
    powershell -NoProfile -Command "(Get-Content '.env') -replace 'PRINTER_SERVICE_TOKEN=.*', 'PRINTER_SERVICE_TOKEN=%ROOT_TOKEN%' | Set-Content '.env'"
  )
)

echo Starting Kusum Kunja Cafe USB Thermal Printing Service...
node server.mjs
