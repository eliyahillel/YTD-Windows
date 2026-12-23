// Signing in with Chrome, Edge or Brave: the user's own browser, opened with a profile that belongs to YTD.
// The user signs in to YouTube there once and closes the window. After that YTD asks that same profile for its YouTube
// cookies through the browser's own debugging channel (a private pipe, no network port), which Chrome allows only for
// profiles other than the everyday one. The everyday profile is never touched.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { L } from '../core/lang.js';
import { env, isWin, localDir } from './env.js';
import { browserExe, browserName, isYouTubeHost } from './cookies.js';
import { killTree, running } from './run.js';

const START = 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F';
const profileDir = (b) => path.join(localDir, 'signin', b);
const base = (b) => [`--user-data-dir=${profileDir(b)}`, '--no-first-run', '--no-default-browser-check', '--disable-background-mode',
                     ...(isWin ? [] : ['--use-mock-keychain'])];         // development on a Mac: leave the keychain alone
const cache = new Map();          // browser → { cookies, at }
let window_ = null;               // the sign-in window that is open now

export const hasProfile = (b) => existsSync(profileDir(b));
export const signedIn = (cookies) => cookies.some((c) => c.name === 'LOGIN_INFO' || c.name === 'SAPISID' || c.name === '__Secure-3PAPISID');

/// Opens the sign-in window; resolves when the user closes it (true = signed in).
export async function openSignIn(b) {
    const exe = browserExe(b);
    if (!exe) throw new Error(L(`${browserName(b)} לא נמצא במחשב`, `${browserName(b)} wasn't found on this computer`));
    if (running(window_)) throw new Error(L('חלון ההתחברות כבר פתוח', 'The sign-in window is already open'));
    mkdirSync(profileDir(b), { recursive: true });
    cache.delete(b);
    await new Promise((resolve, reject) => {
        window_ = spawn(exe, [...base(b), '--new-window', env.YTD_SIGNINURL || START], { stdio: 'ignore' });
        window_.on('error', reject);
        window_.on('close', resolve);
    });
    window_ = null;
    return signedIn(await readCookies(b));
}
export function closeSignIn() { if (running(window_)) killTree(window_); }

/// The YouTube and Google sign-in cookies of YTD's profile. Kept in memory for 20 minutes, never on disk.
const signedOut = (text) => Object.assign(new Error(text), { signedOut: true });
export async function signInCookies(b) {
    const c = cache.get(b);
    if (c && Date.now() - c.at < 20 * 60e3) return c.cookies;
    if (!hasProfile(b)) throw signedOut(L(`עוד לא התחברת דרך ${browserName(b)}`, `You haven't signed in through ${browserName(b)} yet`));
    const cookies = await readCookies(b);
    if (!signedIn(cookies)) throw signedOut(L(`אין חשבון מחובר ב-${browserName(b)}. התחבר שוב בהגדרות.`, `No account is signed in to ${browserName(b)}. Sign in again in Settings.`));
    return cookies;
}
export const forgetCookies = (b) => cache.delete(b);

/// Signs out on this computer: YTD's profile for that browser is deleted.
export function signOut(b) {
    cache.delete(b);
    if (!browserName(b) || !profileDir(b).startsWith(path.join(localDir, 'signin') + path.sep)) return;
    rmSync(profileDir(b), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

async function readCookies(b) {
    if (running(window_)) throw new Error(L('חלון ההתחברות עדיין פתוח. סגור אותו כשסיימת.', 'The sign-in window is still open. Close it when you are done.'));
    const { cookies: all } = await ask(b, 'Storage.getCookies');
    const cookies = all.filter((c) => isYouTubeHost(c.domain)).map((c) => ({ host: c.domain, name: c.name, value: c.value, path: c.path,
        secure: c.secure, httpOnly: c.httpOnly, expires: c.expires > 0 ? c.expires : 0 }));
    cache.set(b, { cookies, at: Date.now() });
    return cookies;
}

let queue = Promise.resolve();              // one at a time: a profile can't be open twice
/// Opens the browser with YTD's profile, invisibly, asks it one thing, and closes it.
export function ask(b, method, params = {}) {
    const r = queue.then(() => askNow(b, method, params));
    queue = r.catch(() => {});
    return r;
}
async function askNow(b, method, params) {
    const p = spawn(browserExe(b), [...base(b), '--headless=new', '--remote-debugging-pipe', '--disable-extensions', 'about:blank'],
                    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
    const send = (m) => p.stdio[3].write(JSON.stringify(m) + '\0');
    try {
        return await new Promise((resolve, reject) => {
            let buf = '';
            const timer = setTimeout(() => reject(new Error(L('הדפדפן לא ענה', "The browser didn't answer"))), 25e3);
            const done = (fn, v) => { clearTimeout(timer); fn(v); };
            p.on('error', (e) => done(reject, e));
            p.on('close', () => done(reject, new Error(L('הדפדפן נסגר לפני שענה', 'The browser closed before answering'))));
            p.stdio[4].setEncoding('utf8');
            p.stdio[4].on('data', (d) => {
                buf += d;
                const parts = buf.split('\0');
                buf = parts.pop();
                for (const m of parts) {
                    const j = JSON.parse(m);
                    if (j.id === 1) j.error ? done(reject, new Error(j.error.message)) : done(resolve, j.result);
                }
            });
            for (const i of [3, 4]) p.stdio[i].on('error', () => {});
            send({ id: 1, method, params });
        });
    } finally {
        // let it close by itself, so the profile is written whole; insist only if it hangs
        const closed = new Promise((r) => (running(p) ? p.once('close', r) : r()));
        try { send({ id: 2, method: 'Browser.close' }); } catch {}
        await Promise.race([closed, new Promise((r) => setTimeout(r, 6000))]);
        killTree(p);
    }
}
