// Where things live, and test-mode switches. On Windows: %APPDATA%\YTD (settings, history, the DaVinci bridge) and
// %LOCALAPPDATA%\YTD (caches, the updated yt-dlp, the sign-in profiles).
// The app also runs on a Mac for development; there it keeps to a folder of its own, never the Mac app's.
import os from 'node:os';
import path from 'node:path';

export const isWin = process.platform === 'win32';
export const env = process.env;
/// Test runs (YTD_TEST=1) never touch the real settings, history or bridge: YTD_DATA says where they go.
export const isTest = !!env.YTD_TEST;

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
