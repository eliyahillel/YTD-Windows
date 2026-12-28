// Signing in: only YouTube and Google sign-in cookies, for one yt-dlp run at a time.
//
// Firefox: read straight from the profile the user picked (same as the Mac app).
// Chrome, Edge, Brave: on Windows they lock their cookies to themselves ("app-bound encryption"), so no other program
// can read the everyday profile, and YTD doesn't try to get around that. Instead signin.js opens the same browser with
// a profile that belongs to YTD, where the user signs in once.
//
// The cookies go to a private temporary file that is deleted as soon as yt-dlp exits.
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { L } from '../core/lang.js';
import { env, isWin, realEnv } from './env.js';

export const browsers = [
    { id: 'firefox', name: 'Firefox' }, { id: 'chrome', name: 'Chrome' }, { id: 'edge', name: 'Edge' }, { id: 'brave', name: 'Brave' },
];
export const browserName = (id) => browsers.find((b) => b.id === id)?.name ?? id;
/// Browsers that sign in through a window of YTD's own.
export const ownWindow = (id) => ['chrome', 'edge', 'brave'].includes(id);

/// Where a browser's program is, or null when it isn't installed.
export function browserExe(id) {
    if (!isWin) {
        const mac = { chrome: 'Google Chrome', edge: 'Microsoft Edge', brave: 'Brave Browser', firefox: 'Firefox' }[id];
        const p = `/Applications/${mac}.app/Contents/MacOS/${id === 'firefox' ? 'firefox' : mac}`;
        return existsSync(p) ? p : null;
    }
    const rel = { chrome: 'Google\\Chrome\\Application\\chrome.exe', edge: 'Microsoft\\Edge\\Application\\msedge.exe',
                  brave: 'BraveSoftware\\Brave-Browser\\Application\\brave.exe', firefox: 'Mozilla Firefox\\firefox.exe' }[id];
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], realEnv.LOCALAPPDATA].filter(Boolean);
    if (id === 'firefox' && firefoxRoots().some((r) => existsSync(path.join(r, 'profiles.ini')))) return 'firefox';   // also the Store version
    return roots.map((r) => path.join(r, rel)).find((p) => existsSync(p)) ?? null;
}
export const installedBrowsers = () => browsers.filter((b) => browserExe(b.id));

// ---------- Firefox ----------

function firefoxRoots() {
    if (env.YTD_FIREFOXROOT) return [env.YTD_FIREFOXROOT];                  // test hook
    if (!isWin) return [path.join(os.homedir(), 'Library/Application Support/Firefox')];
    const roots = [path.join(realEnv.APPDATA || '', 'Mozilla', 'Firefox')];
    const pk = path.join(realEnv.LOCALAPPDATA || '', 'Packages');                // Firefox from the Microsoft Store
    try {
        for (const n of readdirSync(pk)) if (n.startsWith('Mozilla.Firefox_')) roots.push(path.join(pk, n, 'LocalCache', 'Roaming', 'Mozilla', 'Firefox'));
    } catch {}
    return roots;
}

/// [{ id: full path, name }], the profile Firefox opens first.
export function firefoxProfiles() {
    const list = [], inUse = new Set();
    for (const root of firefoxRoots()) {
        let ini;
        try { ini = readFileSync(path.join(root, 'profiles.ini'), 'utf8'); } catch { continue; }
        const full = (p) => path.join(root, ...p.split('/'));
        let cur = null;
        const flush = () => {
            if (cur?.Path) {
                const p = cur.IsRelative === '0' ? cur.Path : full(cur.Path);
                if (existsSync(path.join(p, 'cookies.sqlite'))) list.push({ id: p, name: cur.Name || cur.Path });
            }
            cur = {};
        };
        for (const raw of ini.split(/\r?\n/)) {
            const line = raw.trim();
            if (line.startsWith('[')) { flush(); continue; }
            const i = line.indexOf('=');
            if (i < 0 || !cur) continue;
            const k = line.slice(0, i), v = line.slice(i + 1);
            if (k === 'Default' && v.includes('/')) inUse.add(full(v));       // [Install…] Default= the profile Firefox opens
            else cur[k] = v;
        }
        flush();
    }
    return list.sort((a, b) => (inUse.has(b.id) - inUse.has(a.id)) || a.name.localeCompare(b.name));
}

/// Only YouTube, root google.com (the shared sign-in) and accounts.google.com. Never Gmail, Drive, Photos, Pay…
export function isYouTubeHost(h) {
    const host = h.toLowerCase().replace(/^\./, '');
    return host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'google.com' || host === 'accounts.google.com';
}

export function firefoxCookies(profile) {
    const db = path.join(profile, 'cookies.sqlite');
    if (!profile || !existsSync(db)) throw new Error(L('לא נמצאו עוגיות בפרופיל', 'No cookies found in the profile'));
    // Firefox keeps the database open while it runs: read a private copy, with its journal
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'YTD-db-'));
    try {
        const copy = path.join(tmp, 'cookies.sqlite');
        for (const s of ['', '-wal', '-shm']) if (existsSync(db + s)) copyFileSync(db + s, copy + s);
        const d = new DatabaseSync(copy);
        try {
            return d.prepare(`SELECT host, name, value, path, expiry, isSecure, isHttpOnly FROM moz_cookies
                WHERE (host LIKE '%youtube.com' OR host LIKE '%google.com') AND originAttributes NOT LIKE '%userContextId=%'`).all()
                .filter((r) => isYouTubeHost(r.host))
                // newer Firefox stores milliseconds
                .map((r) => ({ host: r.host, name: r.name, value: r.value, path: r.path, secure: !!r.isSecure, httpOnly: !!r.isHttpOnly,
                               expires: r.expiry > 1e11 ? Math.floor(r.expiry / 1000) : r.expiry }));
        } finally { d.close(); }
    } catch (e) {
        throw new Error(L('לא הצלחתי לקרוא את העוגיות של Firefox: ', "Couldn't read Firefox's cookies: ") + e.message);
    } finally { rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
}

// ---------- the one-run cookie file ----------

const tempDir = path.join(os.tmpdir(), 'YTD-cookies');
const own = `pid${process.pid}-`;

/// Netscape format, in the user's own temp folder (Windows lets no other user in there).
export function writeCookieFile(cookies) {
    mkdirSync(tempDir, { recursive: true, mode: 0o700 });
    const file = path.join(tempDir, own + randomUUID() + '.txt');
    const bad = /[\t\r\n]/;
    const lines = cookies.filter((c) => !bad.test(c.name) && !bad.test(c.value)).map((c) => [
        (c.httpOnly ? '#HttpOnly_' : '') + c.host, c.host.startsWith('.') ? 'TRUE' : 'FALSE', c.path || '/',
        c.secure ? 'TRUE' : 'FALSE', String(Math.max(0, Math.floor(c.expires || 0))), c.name, c.value].join('\t'));
    writeFileSync(file, ['# Netscape HTTP Cookie File', ...lines, ''].join('\n'), { mode: 0o600 });
    return file;
}
export function dropCookieFile(file) { if (file) rmSync(file, { force: true, maxRetries: 3 }); }

/// Removes this process's cookie files, or leftovers of a crash (over an hour old).
export function clearCookieFiles(onlyStale = false) {
    let names = [];
    try { names = readdirSync(tempDir); } catch { return; }
    for (const n of names) {
        const f = path.join(tempDir, n);
        try { if ((!onlyStale && n.startsWith(own)) || Date.now() - statSync(f).mtimeMs > 3600e3) rmSync(f, { force: true }); } catch {}
    }
}
