@echo off
setlocal
cd /d "%~dp0"
if /I "%~1"=="stop" (
  py -3 scripts\bots\replay_lab.py --stop
  exit /b
)
if /I "%~1"=="status" (
  powershell -NoProfile -Command "Invoke-RestMethod 'http://127.0.0.1:33560/status.json' | ConvertTo-Json -Depth 4"
  exit /b
)
if not defined DUSTII_DEMOS set "DUSTII_DEMOS=%~dp0replays"
if not exist "%DUSTII_DEMOS%\" mkdir "%DUSTII_DEMOS%"
if not defined PERF_MAP_ROOT set "PERF_MAP_ROOT=%~dp0maps-v1"
if not exist "%PERF_MAP_ROOT%\catalog.json" set "PERF_MAP_ROOT=%~dp0artifacts\performance-maps\maps-v1"
set "POLARS_MAX_THREADS=2"
set "RAYON_NUM_THREADS=2"
py -3 scripts\bots\replay_lab.py --watch --inputs "%DUSTII_DEMOS%" --maps "%PERF_MAP_ROOT%"
if errorlevel 1 pause
