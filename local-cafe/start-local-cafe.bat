@echo off
setlocal
cd /d "%~dp0"

echo Starting the Kusum Kunja Cafe setup...
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-local-cafe-windows.ps1"
set "RESULT=%ERRORLEVEL%"

echo.
if "%RESULT%"=="0" (
  echo Setup finished. You can close this window.
) else if "%RESULT%"=="2" (
  echo Windows needs to restart before setup can continue. Restart, then double-click this BAT again.
) else (
  echo Setup did not finish successfully. Review the message above.
)
pause
exit /b %RESULT%
