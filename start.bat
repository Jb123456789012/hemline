@echo off
setlocal
cd /d "%~dp0"
title Hemline

if not exist "backend\.venv\Scripts\python.exe" goto :install
if not exist "frontend\node_modules\next" goto :install
goto :run

:install
call "%~dp0install.bat" --no-pause
if errorlevel 1 (
  pause
  exit /b 1
)

:run
rem Right after the first setup, this window doesn't know where Node.js is yet.
where node >nul 2>&1
if errorlevel 1 set "PATH=%ProgramFiles%\nodejs;%PATH%"
node scripts\run.mjs %*
if errorlevel 1 pause
