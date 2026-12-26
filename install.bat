@echo off
setlocal
cd /d "%~dp0"
title Hemline - Setup

echo.
echo Setting up Hemline. The first time takes a few minutes and uses about 1.5 GB of disk space.
echo.

call :find_node
if errorlevel 1 (
  call :get "Node.js" OpenJS.NodeJS.LTS https://nodejs.org
  if errorlevel 1 goto :failed
  call :find_node
)
if errorlevel 1 (
  echo Node.js was installed but can't be found yet. Close this window and open start.bat again.
  goto :failed
)

node scripts\run.mjs --check-closed
if errorlevel 1 goto :failed

call :find_python
if not defined PY (
  call :get "Python 3.12" Python.Python.3.12 https://www.python.org/downloads/
  if errorlevel 1 goto :failed
  call :find_python
)
if not defined PY (
  echo Python was installed but can't be found yet. Close this window and open start.bat again.
  goto :failed
)

echo [1/4] Python packages
if not exist "backend\.venv\Scripts\python.exe" (
  %PY% -m venv "backend\.venv"
  if errorlevel 1 goto :failed
)
rem Microsoft's runtime files. A PC that already has them doesn't need these, so a failure is no problem.
"backend\.venv\Scripts\python.exe" -m pip install --quiet --disable-pip-version-check -r "backend\windows-runtime.txt" >nul 2>&1
rem The versions the app was tested with. A newer Python may need newer ones.
"backend\.venv\Scripts\python.exe" -m pip install --quiet --disable-pip-version-check -r "backend\requirements.txt" -c "backend\constraints.txt"
if errorlevel 1 (
  echo Trying the newest versions instead.
  "backend\.venv\Scripts\python.exe" -m pip install --quiet --disable-pip-version-check -r "backend\requirements.txt"
)
if errorlevel 1 goto :failed

echo [2/4] Background removal model
pushd backend
".venv\Scripts\python.exe" -m app.download_model
if errorlevel 1 echo The model could not be downloaded now. The app will try again on your first photo.
popd

echo [3/4] Web packages
pushd frontend
call npm ci --no-fund --no-audit --loglevel=error
if errorlevel 1 (
  popd
  goto :failed
)
rem npm doesn't always report a failure.
if not exist "node_modules\.bin\next.cmd" (
  popd
  goto :failed
)

echo [4/4] Building the app
call npm run build
if errorlevel 1 (
  popd
  goto :failed
)
popd

echo.
choice /m "Setup is finished. Put a Hemline icon on the desktop"
if not errorlevel 2 call :shortcut
if "%~1"=="--no-pause" exit /b 0
echo.
echo Open start.bat, or the icon, to use the app.
pause
exit /b 0

:failed
echo.
echo Setup did not finish. The messages above say what went wrong.
if not "%~1"=="--no-pause" pause
exit /b 1

:find_node
where node >nul 2>&1
if errorlevel 1 if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
node -e "process.exit(parseInt(process.versions.node) < 20 ? 1 : 0)" >nul 2>&1
exit /b %errorlevel%

:find_python
set "PY="
for %%V in (3.12 3.13 3.14) do (
  if not defined PY (
    py -%%V -c "import sys" >nul 2>&1 && set "PY=py -%%V"
  )
)
if defined PY exit /b 0
python -c "import sys; sys.exit(sys.version_info < (3, 12))" >nul 2>&1 && set "PY=python"
if defined PY exit /b 0
for %%F in ("%LocalAppData%\Programs\Python\Python312\python.exe" "%ProgramFiles%\Python312\python.exe") do (
  if exist %%F set PY=%%F
)
exit /b 0

rem Name, winget id, web page
:get
where winget >nul 2>&1
if errorlevel 1 goto :get_by_hand
choice /m "The app needs %~1, which is free. Install it now from its official site"
if errorlevel 2 goto :get_by_hand
winget install --id %2 -e --source winget
exit /b 0
:get_by_hand
echo.
echo Install %~1 from %3 and run this again.
exit /b 1

:shortcut
set "WARDROBE_DIR=%~dp0"
powershell -NoProfile -Command "$s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Hemline.lnk')); $s.TargetPath = Join-Path $env:WARDROBE_DIR 'start.bat'; $s.WorkingDirectory = $env:WARDROBE_DIR; $s.IconLocation = Join-Path $env:WARDROBE_DIR 'scripts\hemline.ico'; $s.Save()"
exit /b 0
