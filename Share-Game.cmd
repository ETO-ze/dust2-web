@echo off
setlocal
cd /d "%~dp0"
if not defined PORT set PORT=33440
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-performance.ps1" -NoBrowser -Port "%PORT%"
if errorlevel 1 goto :fail
node scripts\share-game.mjs start "%PORT%"
if not errorlevel 1 exit /b 0
:fail
pause
exit /b 1
