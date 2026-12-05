@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bots\start-lab.ps1" %*
exit /b %errorlevel%
