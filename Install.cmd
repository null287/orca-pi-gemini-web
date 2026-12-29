@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
if defined ORCA_CLI_CWD (
  echo Forwarded Orca shell detected. Run on the local Orca desktop instead.
  exit /b 2
)
set "NODE_OPTIONS="
set "NODE_PATH="
set "MODE=--guided"
if /i "%~1"=="--prepare" set "MODE=--prepare"
if /i "%~1"=="--agent" set "MODE=--agent"
if /i "%~1"=="--terminal" set "MODE=--terminal"
if /i "%~1"=="--terminal-only" set "MODE=--terminal-only"
if /i "%~1"=="--check" set "MODE=--check"
if not "%~1"=="" if "%MODE%"=="--guided" exit /b 2
if not "%~2"=="" exit /b 2
if not defined LOCALAPPDATA exit /b 2
set "NODE_EXE="
if exist "%LOCALAPPDATA%\OrcaPiWeb\node-v24.24.0\bridge-runtime.json" goto portable
for %%i in (node.exe) do set "NODE_EXE=%%~$PATH:i"
if not defined NODE_EXE goto portable
"%NODE_EXE%" -e "const [v,m]=process.versions.node.split('.').map(Number);process.exit(v===24 && m>=15 && require('node:fs').existsSync(require('node:path').join(require('node:path').dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'))?0:1)"
if not errorlevel 1 goto launch
:portable
if /i "%MODE%"=="--check" if not exist "%LOCALAPPDATA%\OrcaPiWeb\node-v24.24.0\bridge-runtime.json" (
  echo NODE_MISSING - use --prepare for a verified portable runtime
  exit /b 2
)
echo Preparing a private Windows Node.js runtime. No system changes.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -File "%~dp0bin\portable-node.ps1"
if errorlevel 1 goto failed
set "NODE_EXE=%LOCALAPPDATA%\OrcaPiWeb\node-v24.24.0\node.exe"
:launch
"%NODE_EXE%" "%~dp0bin\install.mjs" %MODE%
set "RC=%ERRORLEVEL%"
if /i "%MODE%"=="--guided" pause
exit /b %RC%
:failed
echo Could not prepare Node.js. Install Node.js 24.15+ with npm and reopen the terminal.
if /i "%MODE%"=="--guided" pause
exit /b 1
