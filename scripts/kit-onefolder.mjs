// The kit for a computer whose drive C must stay untouched: dist/kit-onefolder. No installer (it always leaves a copy of itself
// and shortcuts on drive C): the unpacked app, the checks, and everything they write sit in the one folder it is put in.
//   run.cmd [computer]   the checks; refuses to start if the folder, or any place it would write to, is on the system drive
//   ytd.cmd              YTD itself, by hand, with the same places
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..'), kit = path.join(root, 'dist', 'kit-onefolder');
rmSync(kit, { recursive: true, force: true });
mkdirSync(path.join(kit, 'scripts'), { recursive: true });
cpSync(path.join(root, 'dist', 'win-unpacked'), path.join(kit, 'app'), { recursive: true });
for (const f of ['drive', 'site', 'place', 'check-computer', 'feed', 'check-app', 'check-hard', 'check-features']) cpSync(path.join(root, 'scripts', f + '.mjs'), path.join(kit, 'scripts', f + '.mjs'));
const cmd = (name, text) => writeFileSync(path.join(kit, name), text.replace(/\n/g, '\r\n'));
const places = String.raw`@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if /i "%~d0"=="%SystemDrive%" (
  echo This folder is on %SystemDrive%. Nothing was run.
  exit /b 2
)
set "YTD_ONEFOLDER=%~dp0data"
set "YTD_REALPROFILE=%USERPROFILE%"
set "TEMP=%YTD_ONEFOLDER%\temp"
set "TMP=%TEMP%"
set "USERPROFILE=%YTD_ONEFOLDER%\home"
set "APPDATA=%USERPROFILE%\AppData\Roaming"
set "LOCALAPPDATA=%USERPROFILE%\AppData\Local"
set "DENO_DIR=%YTD_ONEFOLDER%\deno"
set "XDG_CACHE_HOME=%YTD_ONEFOLDER%\cache"
set "CUDA_CACHE_PATH=%YTD_ONEFOLDER%\cache"
set "DENO_NO_UPDATE_CHECK=1"
set "YTD_EXE=%~dp0app\YTD.exe"
set "BIN=%~dp0app\resources\tools\bin"
for %%D in ("%TEMP%" "%APPDATA%" "%LOCALAPPDATA%" "%DENO_DIR%" "%XDG_CACHE_HOME%" "%~dp0results") do if not exist %%D mkdir %%D
"%BIN%\deno.exe" run -A --no-lock --no-config scripts\place.mjs before || exit /b 2
`;
cmd('run.cmd', places + String.raw`set FAILED=0
call :check computer
if not "%~1"=="computer" (
  call :check app
  call :check hard
  call :check features
)
"%BIN%\deno.exe" run -A --no-lock --no-config scripts\place.mjs after > results\drive.txt 2>&1
if errorlevel 1 set FAILED=1
type results\drive.txt
if %FAILED%==0 (echo ALL PASSED) else (echo SOMETHING FAILED, see the results folder)
exit /b %FAILED%

:check
echo.
echo === %1
"%BIN%\deno.exe" run -A --no-lock --no-config "scripts\check-%1.mjs" > "results\%1.txt" 2>&1
if errorlevel 1 set FAILED=1
type "results\%1.txt"
exit /b 0
`);
cmd('ytd.cmd', places + String.raw`set "YTD_DATA=%YTD_ONEFOLDER%\ytd"
set "YTD_NOUPDATE=1"
"%YTD_EXE%" --disable-gpu --disable-gpu-shader-disk-cache
"%BIN%\deno.exe" run -A --no-lock --no-config scripts\place.mjs after
`);
console.log('✓', kit);
