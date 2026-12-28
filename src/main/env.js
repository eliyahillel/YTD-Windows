// Where things live, and test-mode switches. On Windows: %APPDATA%\YTD (settings, history, the DaVinci bridge) and
// %LOCALAPPDATA%\YTD (caches, the updated yt-dlp, the sign-in profiles).
// The app also runs on a Mac for development; there it keeps to a folder of its own, never the Mac app's.
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const isWin = process.platform === 'win32';
export const env = process.env;
/// Test runs (YTD_TEST=1) never touch the real settings, history or bridge: YTD_DATA says where they go.
export const isTest = !!env.YTD_TEST;

/// The portable build (scripts/portable.mjs): a file portable.txt next to YTD.exe. Everything YTD and its programs write
/// then stays in the folder around it (settings, caches, temporary files, downloads), so drive C is left alone.
/// This runs before anything else asks for a folder. `realEnv`: the computer's own places, for finding browsers.
export const realEnv = { ...env };
export const portableRoot = isWin && existsSync(path.join(path.dirname(process.execPath), 'portable.txt')) ? path.resolve(path.dirname(process.execPath), '..') : null;
if (portableRoot && !env.YTD_ONEFOLDER) {
    const data = path.join(portableRoot, 'data'), h = path.join(data, 'home');
    Object.assign(env, { YTD_ONEFOLDER: data, TEMP: path.join(data, 'temp'), TMP: path.join(data, 'temp'), USERPROFILE: h, APPDATA: path.join(h, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(h, 'AppData', 'Local'),
        DENO_DIR: path.join(data, 'deno'), XDG_CACHE_HOME: path.join(data, 'cache'), CUDA_CACHE_PATH: path.join(data, 'cache') });
    for (const d of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, env.DENO_DIR, env.XDG_CACHE_HOME]) mkdirSync(d, { recursive: true });
}
const home = os.homedir();
const dev = path.join(home, 'Library', 'Application Support', 'YTD-Windows-dev');
export const dataDir = env.YTD_DATA || (isWin ? path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'YTD') : dev);
export const localDir = env.YTD_DATA ? path.join(env.YTD_DATA, 'local')
    : isWin ? path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'YTD') : path.join(dev, 'local');
if (isTest && !env.YTD_DATA) throw new Error('YTD_TEST needs YTD_DATA');

export const resourcesDir = () => env.YTD_RESOURCES || (process.defaultApp || !process.resourcesPath
    ? path.resolve(import.meta.dirname, '..', '..') : process.resourcesPath);
/// Files that must sit outside the app's archive, since other programs read them.
export const helperFile = (name) => path.join(resourcesDir(), 'helpers', name);

export const isDir = (st) => !!st?.isDirectory();
/// "C:\Users\dana\Downloads\YTD" → "Downloads\YTD" is ambiguous, so the home folder is shown as "~".
export function shortHome(p) { return p === home ? '~' : p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p; }
