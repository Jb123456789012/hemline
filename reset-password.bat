@echo off
setlocal
cd /d "%~dp0backend"
title Hemline - reset password
echo This removes the app's shared password. Your wardrobes are not changed.
choice /m "Remove the password"
if errorlevel 2 exit /b 0
".venv\Scripts\python.exe" -m app.access
pause
