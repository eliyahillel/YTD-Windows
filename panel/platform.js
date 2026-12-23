// Everything about the panel that depends on Windows: where YTD keeps its files, how to start it, paths and folders.
// The rest of the panel is the same code as in the Mac app.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const isWin = process.platform === 'win32';
/// YTD's own folder (the app writes settings, the bridge and app.json there).
const SUPPORT = process.env.YTD_DATA || (isWin ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'YTD')
                                               : path.join(os.homedir(), 'Library', 'Application Support', 'YTD-Windows-dev'));
const readJSON = (name) => { try { return JSON.parse(fs.readFileSync(path.join(SUPPORT, name), 'utf8')); } catch { return {}; } };

/// "system", "he" or "en", as chosen in YTD.
const appLanguage = () => readJSON('settings.json').language || 'system';

/// The copy of YTD that ran last says where it is; otherwise the place the installer uses.
function appInfo() {
    const a = readJSON('app.json');
    if (a.exe && fs.existsSync(a.exe)) return a;
    const exe = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'YTD', 'YTD.exe');
    return fs.existsSync(exe) ? { exe, args: [], ffmpeg: path.join(path.dirname(exe), 'resources', 'tools', 'bin', 'ffmpeg.exe') } : {};
}
const ffmpegPath = () => { const f = appInfo().ffmpeg; return f && fs.existsSync(f) ? f : null; };

/// Starts YTD minimized. When it is already open, the new copy hands over to it and closes, so this is always safe.
function launchYTD() {
    const { exe, args = [] } = appInfo();
    if (process.env.YTD_TEST) return Promise.resolve(!!exe);      // test runs start the app themselves
    if (!exe) return Promise.resolve(false);
    return new Promise((res) => {
        const env = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;                      // DaVinci's own Electron may have it set
        const p = spawn(exe, [...args, '--background'], { detached: true, stdio: 'ignore', env });
        p.on('error', () => res(false));
        p.on('spawn', () => { p.unref(); res(true); });
    });
}

/// Windows doesn't care about upper and lower case, and DaVinci may write a path with either kind of slash.
const samePath = (a, b) => { const n = (p) => path.normalize(p || ''); return isWin ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b); };
const isRoot = (p) => path.dirname(p) === p;

/// A project's name as a folder name: without what Windows forbids, and never one of its reserved names.
function safeFolder(name) {
    let t = String(name || 'Project').replace(/[\/:\\?*"<>|\u0000-\u001f]/g, '-').trim().replace(/[. ]+$/, '');
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(t)) t = '_' + t;
    return t || 'Project';
}

module.exports = { isWin, SUPPORT, appLanguage, ffmpegPath, launchYTD, samePath, isRoot, safeFolder, execFile };
