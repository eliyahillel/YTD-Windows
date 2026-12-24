// Puts everything a first try on a Windows computer needs into dist/kit: the installer and the checks. Nothing else has to be
// installed there: the checks run with the deno and ffmpeg that come inside YTD. On that computer: run.cmd
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..'), kit = path.join(root, 'dist', 'kit');
rmSync(kit, { recursive: true, force: true });
mkdirSync(path.join(kit, 'scripts'), { recursive: true });
cpSync(path.join(root, 'dist', 'YTD-Setup.exe'), path.join(kit, 'YTD-Setup.exe'));
for (const f of ['drive', 'site', 'check-computer', 'feed', 'check-app', 'check-hard', 'check-features']) cpSync(path.join(root, 'scripts', f + '.mjs'), path.join(kit, 'scripts', f + '.mjs'));
writeFileSync(path.join(kit, 'run.cmd'), `@echo off
rem Installs YTD (for this user only, no administrator) and checks it on this computer. Shows no windows, touches no settings.
rem run.cmd            everything
rem run.cmd computer   only the first look, about a minute
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if not defined YTD_EXE set "YTD_EXE=%LOCALAPPDATA%\\Programs\\ytd\\YTD.exe"
if not exist "%YTD_EXE%" (
  echo Installing YTD...
  start /wait "" "%~dp0YTD-Setup.exe" /S
)
if not exist "%YTD_EXE%" (
  echo YTD was not installed. Windows may have blocked it.
  exit /b 1
)
for %%F in ("%YTD_EXE%") do set "BIN=%%~dpFresources\\tools\\bin"
if not exist results mkdir results
set FAILED=0
call :check computer
if "%~1"=="computer" exit /b %FAILED%
call :check app
call :check hard
call :check features
if %FAILED%==0 (echo ALL PASSED) else (echo SOMETHING FAILED, see the results folder)
exit /b %FAILED%

:check
echo.
echo === %1
"%BIN%\\deno.exe" run -A --no-lock --no-config "scripts\\check-%1.mjs" > "results\\%1.txt" 2>&1
if errorlevel 1 set FAILED=1
type "results\\%1.txt"
exit /b 0
`.replaceAll('\\\\', '\\').replace(/\n/g, '\r\n'));
console.log('✓', kit);
