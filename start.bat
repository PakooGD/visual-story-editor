@echo off
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
if not exist node_modules (
  echo Installing Storyloom dependencies...
  call npm install
  if errorlevel 1 pause & exit /b 1
)
if exist "%~dp0node_modules\electron\dist\electron.exe" (
  "%~dp0node_modules\electron\dist\electron.exe" . --no-sandbox --disable-gpu
) else (
  call npm start
)
