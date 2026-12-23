// Keeping yt-dlp and YTD itself up to date, and the "What's new" notes.
//
// yt-dlp: its GitHub release, checked against the release's own SHA2-256SUMS, unpacked next to the app's copy and used
// until a newer YTD ships one at least as new. YTD: update.json on the latest GitHub release names the installer and
// its Ed25519 signature (made with the same key as the Mac app's updates); it runs only if the signature fits.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { L } from '../core/lang.js';
import { isNewer } from '../core/text.js';
import { env, isTest, isWin } from './env.js';
import { toolsFree } from './leftovers.js';
import { killChildren, runProcess } from './run.js';
import { Tools } from './tools.js';

export const APP_REPO = 'eliyahillel/YTD-Windows';
const PUBLIC_KEY = (isTest && env.YTD_UPDATEKEY) || readFileSync(new URL('../../UPDATE_PUBLIC_KEY', import.meta.url), 'utf8').trim();
const FEED = env.YTD_FEED || `https://github.com/${APP_REPO}/releases/latest/download/update.json`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/// Is `sig` (base64) the owner's Ed25519 signature of these bytes?
export function signedByOwner(data, sig, publicKey = PUBLIC_KEY) {
    try {
        const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'base64')]);
        return verify(null, data, createPublicKey({ key: der, format: 'der', type: 'spki' }), Buffer.from(sig, 'base64'));
    } catch { return false; }
}

// ---------- what's new ----------

export const decodeNotes = (text) => (JSON.parse(text).versions ?? []).sort((a, b) => (isNewer(a.version, b.version) ? -1 : 1));
/// Versions after `after` (null = none) up to and including `upTo`.
export const notesBetween = (list, after, upTo) => list.filter((v) => !isNewer(v.version, upTo) && (after == null || isNewer(v.version, after)));

export class Updates {
    // ytState: idle · checking · upToDate · available · updating · updated · failed · installFailed
    ytState = 'idle';
    ytLatest = null;
    // appState: idle · checking · upToDate · available · installing · failed · installFailed
    appState = 'idle';
    appLatest = null;
    appError = null;
    version = '';                    // yt-dlp's
    updating = false;
    notes = { mode: null, version: null, open: false, all: false, entries: [], preview: [], previewAll: [] };
    #task = null;
    #lastForced = 0;
    #lastFailureCheck = 0;
    #feed = null;

    constructor(m, appVersion) {
        this.m = m;
        this.appVersion = env.YTD_APPVERSION || appVersion;          // test hook: pretend to be older
        try { this.bundled = decodeNotes(readFileSync(new URL('../../whatsnew.json', import.meta.url), 'utf8')); } catch { this.bundled = []; }
    }

    #set(o) { Object.assign(this, o); this.m.changed(); }

    async launch() {
        await this.#dropOld();
        this.#set({ version: await this.#installed() });
        if (!this.m.s.autoUpdate || env.YTD_NOUPDATE) return;
        await Promise.all([this.#checkYtdlpOnLaunch(), this.checkApp()]);
    }

    async #installed(file = Tools.find('yt-dlp')) {
        if (isTest && env.YTD_YTVERSION && file === (Tools.bundledYtdlp ?? file) && !Tools.updatedYtdlp) return env.YTD_YTVERSION;       // test hook: pretend the app's own is old
        return file ? (await runProcess(file, ['--version'])).out.trim() : '';
    }

    /// The latest release's tag, read from where GitHub redirects (no API quota).
    async #latestYtdlp() {
        try {
            const r = await this.m.host.fetch('https://github.com/yt-dlp/yt-dlp/releases/latest', { signal: AbortSignal.timeout(10_000) });
            const tag = /\/releases\/tag\/([^/?#]+)/.exec(r.url)?.[1];
            if (r.ok && tag) return tag;
            const a = await this.m.host.fetch('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest', { signal: AbortSignal.timeout(10_000) });
            return a.ok ? ((await a.json()).tag_name ?? null) : null;
        } catch { return null; }
    }

    // ---------- yt-dlp ----------

    async #checkYtdlpOnLaunch() {
        const latest = await this.#latestYtdlp(), have = this.version;
        if (!latest || !have) return;
        if (!isNewer(latest, have)) return this.#set({ ytState: 'upToDate' });
        this.#set({ ytState: 'updating', ytLatest: latest });
        await this.update();
        this.#set({ ytState: isNewer(latest, this.version) ? 'installFailed' : 'updated' });
    }

    /// The Settings button: only look, don't change anything.
    async check() {
        if (this.appState !== 'installing') this.checkApp();
        if (['checking', 'updating'].includes(this.ytState)) return;
        this.#set({ ytState: 'checking' });
        const [version, latest] = await Promise.all([this.#installed(), this.#latestYtdlp()]);
        this.#set({ version, ytLatest: latest, ytState: !latest || !version ? 'failed' : isNewer(latest, version) ? 'available' : 'upToDate' });
    }
    async installYtdlp() {
        if (['checking', 'updating'].includes(this.ytState)) return;
        this.#set({ ytState: 'updating' });
        await this.update();
        this.#set({ ytState: !this.version || (this.ytLatest && isNewer(this.ytLatest, this.version)) ? 'installFailed' : 'updated' });
    }

    update() {
        this.#task ??= this.#perform().catch(() => {}).finally(() => { this.#task = null; this.#set({ updating: false }); });
        return this.#task;
    }
    async #perform() {
        this.#set({ updating: true });
        const latest = await this.#latestYtdlp(), have = await this.#installed();
        if (latest && (!have || isNewer(latest, have))) await this.#download(latest);
        const yt = Tools.find('yt-dlp');
        if (yt) await runProcess(yt, ['--rm-cache-dir']);
        this.m.save('lastUpdate', Date.now());
        this.#set({ version: await this.#installed() });
        this.m.checkTools();
    }
    /// Updating yt-dlp fixes most "YouTube changed something" failures, but not more than once in ten minutes.
    async throttledUpdate() {
        if (this.#task) return this.#task;
        if (env.YTD_NOUPDATE || Date.now() - this.#lastForced < 600e3) return;
        this.#lastForced = Date.now();
        await this.update();
    }
    /// After a failed download: is there a newer yt-dlp? At most once every ten minutes.
    async afterFailure() {
        if (env.YTD_NOUPDATE || ['checking', 'updating'].includes(this.ytState) || Date.now() - this.#lastFailureCheck < 600e3) return;
        this.#lastFailureCheck = Date.now();
        const latest = await this.#latestYtdlp(), have = await this.#installed();
        if (!latest || !have || !isNewer(latest, have)) return;
        this.#set({ ytState: 'available', ytLatest: latest });
        if (this.m.s.autoUpdate) await this.installYtdlp();
    }

    async #download(tag) {
        const name = isWin ? 'yt-dlp_win.zip' : 'yt-dlp_macos.zip', exe = isWin ? 'yt-dlp.exe' : 'yt-dlp_macos';
        const url = `https://github.com/yt-dlp/yt-dlp/releases/download/${encodeURIComponent(tag)}/`;
        const get = async (f) => { const r = await this.m.host.fetch(url + f); if (!r.ok) throw new Error(`HTTP ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
        const want = (await get('SHA2-256SUMS')).toString().split('\n').find((l) => l.trim().endsWith(' ' + name))?.trim().split(/\s+/)[0].toLowerCase();
        const zip = await get(name);
        if (!want || createHash('sha256').update(zip).digest('hex') !== want) throw new Error('checksum');
        if (!/^\d[\d.]*$/.test(tag)) throw new Error('unexpected version name');
        const dir = path.join(Tools.updatesDir, tag), stage = dir + '.new';
        await rm(stage, { recursive: true, force: true });
        await mkdir(stage, { recursive: true });
        try {
            await writeFile(path.join(stage, 'dl.zip'), zip);
            const tar = isWin ? path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar';     // both read zip files
            const u = await runProcess(tar, ['-xf', path.join(stage, 'dl.zip'), '-C', stage]);
            await rm(path.join(stage, 'dl.zip'), { force: true });
            // the first run of new files is slow (the antivirus reads them), so do it here and not in the next download
            const v = u.status === 0 ? await runProcess(path.join(stage, exe), ['--version']) : u;
            if (v.status !== 0 || !v.out.trim()) throw new Error('unpack');
            await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
            await rename(stage, dir);
        } finally { await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
    }
    /// On launch, when nothing uses them yet: removes every downloaded yt-dlp but the newest, and that one too once the
    /// app's own is at least as new.
    async #dropOld() {
        const own = Tools.bundledYtdlp, mine = own ? await this.#installed(own) : '';
        const [newest, ...old] = Tools.updatedVersions;
        // not needed any more, or not whole any more (an antivirus may have taken a part of it)
        if (newest && ((mine && !isNewer(newest, mine)) || !await this.#installed(Tools.updatedYtdlp))) old.push(newest);
        for (const v of old) await rm(path.join(Tools.updatesDir, v), { recursive: true, force: true }).catch(() => {});
    }

    // ---------- YTD itself ----------

    async checkApp() {
        if (['installing', 'checking'].includes(this.appState)) return;
        this.#set({ appState: 'checking' });
        try {
            const r = await this.m.host.fetch(FEED, { signal: AbortSignal.timeout(10_000) });
            if (r.status === 404) return this.#set({ appState: 'upToDate' });             // nothing published yet
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const f = await r.json();
            if (!/^\d+(\.\d+)*$/.test(f.version)) throw new Error('bad feed');
            this.#feed = f;
            const newer = isNewer(f.version, this.appVersion);
            this.#set({ appState: newer ? 'available' : 'upToDate', appLatest: newer ? f.version : null });
            if (newer) await this.#fetchPreview(f.version);
        } catch { this.#set({ appState: 'failed' }); }
    }

    /// Downloads the installer, checks its signature, waits for downloads to end, then hands over to it.
    async installApp() {
        if (!['available', 'installFailed'].includes(this.appState) || !this.#feed) return;
        this.#set({ appState: 'installing', appError: null });
        try {
            const r = await this.m.host.fetch(this.#feed.url);
            if (!r.ok) throw new Error(L('ההורדה נכשלה', 'the download failed') + ` (HTTP ${r.status})`);
            const data = Buffer.from(await r.arrayBuffer());
            if (!signedByOwner(data, this.#feed.edSignature ?? '')) throw new Error(L('החתימה של קובץ העדכון לא תקינה', "the update file's signature doesn't fit"));
            const dir = path.join(os.tmpdir(), 'YTD-update');
            await rm(dir, { recursive: true, force: true });
            await mkdir(dir, { recursive: true });
            const file = path.join(dir, `YTD-Setup-${this.#feed.version}.exe`);
            await writeFile(file, data);
            while (this.m.hasActive) await sleep(2000);                  // let downloads finish first
            killChildren();
            if (!await toolsFree()) throw new Error(L('הפאנל ב-DaVinci עדיין משתמש ב-YTD. נסה שוב כשיסיים', 'the DaVinci panel is still using YTD. Try again when it is done'));
            if (this.m.hasActive) return this.#set({ appState: 'available' });        // a download began meanwhile
            if (!signedByOwner(await readFile(file), this.#feed.edSignature)) throw new Error('changed on disk');
            this.m.saveHistory();
            if (!isWin) throw new Error('only on Windows');
            spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
            this.m.host.quit();
        } catch (e) { this.#set({ appState: 'installFailed', appError: e.message }); }
    }

    // ---------- what's new ----------

    /// On launch: if this version is newer than the last one whose notes were seen, offer them (one folded line).
    /// A new install shows nothing; notes already read before updating aren't offered again.
    offerNotes() {
        const s = this.m.s, seen = env.YTD_WHATSNEWSEEN ?? s.whatsNewSeen, now = this.appVersion;
        if (seen == null) return this.#seen();
        if (!isNewer(now, seen)) return;
        if (env.YTD_WHATSNEWSEEN == null && s.whatsNewPreviewed && !isNewer(now, s.whatsNewPreviewed)) return this.#seen();
        const entries = notesBetween(this.bundled, seen, now);
        if (!entries.length) return this.#seen();
        Object.assign(this.notes, { mode: 'updated', version: now, entries });
    }
    #seen() { this.m.save('whatsNewSeen', this.appVersion); }
    toggleNotes() {
        this.notes.open = !this.notes.open;
        if (!this.notes.open) this.notes.all = false; else if (this.notes.mode === 'updated') this.#seen();
        this.m.changed();
    }
    closeNotes() {
        if (this.notes.mode === 'updated') this.#seen();
        Object.assign(this.notes, { mode: null, open: false, all: false });
        this.m.changed();
    }
    async #fetchPreview(latest) {
        try {
            const r = await this.m.host.fetch(env.YTD_WHATSNEWURL || `https://github.com/${APP_REPO}/releases/latest/download/whatsnew.json`);
            if (!r.ok) return;
            const all = decodeNotes(await r.text());
            Object.assign(this.notes, { preview: notesBetween(all, this.appVersion, latest), previewAll: notesBetween(all, null, latest) });
            this.m.changed();
        } catch {}
    }
    showPreview() {
        if (this.appState !== 'available' || !this.notes.preview.length) return;
        Object.assign(this.notes, { mode: 'preview', version: this.appLatest, open: true, all: false, entries: this.notes.preview });
        this.m.save('whatsNewPreviewed', this.appLatest);
        this.m.changed();
    }
    view() {
        const n = this.notes, all = n.mode === 'preview' ? n.previewAll : notesBetween(this.bundled, null, this.appVersion);
        return { ytState: this.ytState, ytLatest: this.ytLatest, ytVersion: this.version, updating: this.updating,
                 appState: this.appState, appLatest: this.appLatest, appError: this.appError, appVersion: this.appVersion,
                 notes: { mode: n.mode, version: n.version, open: n.open, all: n.all, shown: n.all ? all : n.entries,
                          hasEarlier: all.length > n.entries.length, hasPreview: n.preview.length > 0 }, bundledNotes: this.bundled };
    }
}
