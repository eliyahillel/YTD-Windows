// The app's state and everything the windows can ask for. The windows only draw `view()` and call `actions`.
// `host` is what the outside world offers (dialogs, clipboard, shell, network); tests pass a stand-in.
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { L, Lang, resolveLang } from '../core/lang.js';
import { asciiName, fieldTime, formatTime, isListLink, isYouTube, looksLikeURL, normalizeLink, parseRange, parseTime } from '../core/text.js';
import { ffRecipes, ffStep, isYtdlpName, parseFFmpegArgs, parseYtdlpArgs, shellJoin, shellSplit, splitCommand, ytdlpExtra } from '../core/advanced.js';
import { classify, friendlyError } from '../core/errors.js';
import { newOptions, plainNames } from '../core/options.js';
import { channelTab, looksDegraded, playlistInfo, sameVideoLink, videoInfo } from '../core/info.js';
import { dataDir, env, isTest, isWin, shortHome } from './env.js';
import { Tools } from './tools.js';
import { killTree, runProcess, running } from './run.js';
import { browserName, dropCookieFile, firefoxCookies, firefoxProfiles, installedBrowsers, ownWindow, writeCookieFile } from './cookies.js';
import * as signin from './signin.js';
import { detectEncoder } from './encoders.js';
import { Job, newRemedies } from './job.js';
import { runJob, stopFully } from './engine.js';
import { Updates } from './updates.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const defaultFolder = path.join(os.homedir(), 'Downloads', 'YTD');

const DEFAULTS = {
    outputDir: defaultFolder, language: 'system', appearance: 'system', soundOn: true, soundName: '',
    kind: 'video', maxHeight: 1080, codec: 'h264', audioFormat: 'mp3', wantSubs: false, wantThumb: false, wantInfo: false,
    embedMeta: true, autoUpdate: true, cookiesBrowser: '', firefoxProfile: '', signedIn: {},
    advValues: {}, advText: '', ffRecipe: '', ffCustom: '', ffExt: '', ffKeep: true, ytdlpHistory: [], ffHistory: [],
    folderNoticeShown: false, lastUpdate: null, whatsNewSeen: null, whatsNewPreviewed: null, windowBounds: null,
};
/// What the windows may set directly.
const settable = ['language', 'appearance', 'soundOn', 'soundName', 'kind', 'maxHeight', 'codec', 'audioFormat', 'wantSubs', 'wantThumb', 'wantInfo',
                  'embedMeta', 'autoUpdate', 'ffRecipe', 'ffCustom', 'ffExt', 'ffKeep', 'firefoxProfile'];

export function writeJSON(file, obj) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file + '.tmp', JSON.stringify(obj, null, 2));
    // on Windows an antivirus reading the old file can hold it for a moment
    for (let i = 0; ; i++) {
        try { return renameSync(file + '.tmp', file); } catch (e) { if (i === 5) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (i + 1)); }
    }
}
/// Reads a saved file; one that can't be understood is put aside (name.broken.json) rather than written over.
function readSaved(file, fallback) {
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { return fallback; }
    try { return JSON.parse(text); } catch {
        try { copyFileSync(file, file.replace(/\.json$/, '.broken.json')); } catch {}
        return fallback;
    }
}

export class Model {
    s;                                   // settings
    url = '';
    info = null;
    fetching = false;
    fetchError = null;
    fetchCanRetry = false;               // the preview failed for a reason worth trying again
    fetchNeedsLogin = false;
    pendingDownload = false;
    playlist = null;
    wholePlaylist = false;
    useRanges = false;
    ranges = [{ id: 1, start: '', end: '' }];
    jobs = [];
    missing = [];
    cookieProblem = null;                // why the last attempt to read the browser account failed
    signingIn = null;                    // the browser whose sign-in window is open
    pluginNote = null;
    pluginBusy = false;
    modal = null;                        // a question in the middle of the window: { id, title, text, buttons, primary }
    browsers = [];
    profiles = [];
    hw = 'cpu';
    rev = 0;                             // goes up when the app itself changes a text field, so windows take the new text
    tidy = null;                         // done when nothing a crashed run left behind is still running
    #settingsFile = path.join(dataDir, 'settings.json');
    #historyFile = path.join(dataDir, 'history.json');
    #fetchId = 0;                        // each new link outdates the requests of the previous one
    #fetchProcs = new Set();
    #order = 0;
    #rangeId = 1;
    #lastClip = null;
    #forcedUpdate = false;
    #folderNoticeDone = false;
    #answer = null;

    constructor(host, { appVersion, onChange }) {
        this.host = host;
        this.onChange = onChange;
        this.s = { ...DEFAULTS, ...readSaved(this.#settingsFile, {}) };
        if (env.YTD_LANG) this.s.language = env.YTD_LANG;
        if (env.YTD_APPEARANCE) this.s.appearance = env.YTD_APPEARANCE;
        if (env.YTD_OUT) this.s.outputDir = env.YTD_OUT;
        this.#applyLanguage();
        this.updates = new Updates(this, appVersion);
    }

    changed() { this.onChange?.(); }
    save(key, value) {
        this.s[key] = value;
        try { writeJSON(this.#settingsFile, this.s); } catch (e) { console.error('settings not saved:', e.message); }
    }
    #applyLanguage() { Lang.hebrew = resolveLang(this.s.language, this.host.systemLanguage()); }

    launch() {
        this.#loadHistory();
        this.checkTools();
        this.refreshBrowsers();
        this.checkClipboard();
        this.updates.offerNotes();
        this.updates.launch();
        setTimeout(() => detectEncoder().then((hw) => { this.hw = hw; this.changed(); }), 1500);
        this.changed();
    }
    checkTools() { this.missing = Tools.missing; this.changed(); }
    refreshBrowsers() {
        this.browsers = installedBrowsers();
        this.profiles = firefoxProfiles();
        this.changed();
    }

    // ---------- the link field ----------

    get link() { return normalizeLink(this.url); }

    setUrl(text, fromWindow = false) {
        const before = this.url.trim();
        this.url = text;
        if (!fromWindow) this.rev++;
        if (text.trim() === before) return this.changed();
        // a pasted yt-dlp command: its parameters go to Advanced, its link stays here
        const words = shellSplit(text);
        if (words.length > 1 && isYtdlpName(words[0])) {
            const c = splitCommand(text);
            this.save('advText', c.params);
            return this.setUrl(c.link ?? '');
        }
        this.#scheduleFetch();
    }

    async checkClipboard() {
        const t = (await this.host.readClipboard().catch(() => '')).trim();
        if (!t || t === this.#lastClip) return;
        this.#lastClip = t;
        if (looksLikeURL(t) && !this.url.trim()) this.setUrl(t);
    }
    /// Text YTD itself puts on the clipboard is not offered back as a link.
    copy(text) { this.#lastClip = text.trim(); return this.host.writeClipboard(text); }

    #scheduleFetch() {
        const id = ++this.#fetchId;
        for (const p of this.#fetchProcs) killTree(p);
        Object.assign(this, { info: null, fetchError: null, fetchCanRetry: false, fetchNeedsLogin: false, pendingDownload: false, playlist: null, wholePlaylist: false });
        const u = this.link;
        this.fetching = !!u;                       // not a link (yet): say so only if Download is pressed
        this.changed();
        if (u) sleep(400).then(() => id === this.#fetchId && this.#fetchInfo(u, id, 1, true));
    }

    /// One request for a video's details → { obj, err, timedOut }. Never hangs: gives up after 75 seconds (a long list: 6 minutes).
    async fetchJSON(u, { useCookies = false, clientStep = 0, playlist = false, track = false } = {}) {
        const yt = Tools.find('yt-dlp');
        if (!yt) return { obj: null, err: 'yt-dlp missing', timedOut: false };
        const args = ['--ignore-config', '--encoding', 'utf-8', playlist ? '--yes-playlist' : '--no-playlist', '--flat-playlist', '-J', '--no-warnings', '--socket-timeout', '20'];
        let c = { args: [], file: null };
        if (useCookies) {
            c = await this.cookieArgs();
            if (c.error) return { obj: null, err: `ERROR: could not read the cookies database: ${c.error}`, timedOut: false };
            args.push(...c.args);
        }
        if (clientStep === 1) args.push('--extractor-args', c.args.length ? 'youtube:player_client=default,tv,web_safari' : 'youtube:player_client=default,web_safari,tv_simply');
        let proc = null, timedOut = false;
        const timer = setTimeout(() => { timedOut = true; killTree(proc); }, playlist || isListLink(u) ? 360_000 : 75_000);
        const r = await runProcess(yt, [...args, u], { started: (p) => { proc = p; if (track) this.#fetchProcs.add(p); } });
        clearTimeout(timer);
        this.#fetchProcs.delete(proc);
        dropCookieFile(c.file);
        if (r.status === 0) { try { return { obj: JSON.parse(r.out), err: '', timedOut: false }; } catch {} }
        return { obj: null, err: r.err, timedOut };
    }

    async #fetchInfo(u, id, attempt, useCookies) {
        const stale = () => id !== this.#fetchId;
        let res = await this.fetchJSON(u, { useCookies, track: true });
        const tab = !stale() && res.obj && channelTab(res.obj);
        if (tab) res = await this.fetchJSON(tab, { useCookies, track: true });
        if (stale()) return;
        const giveUp = (error, { retry = false, login = false } = {}) => {
            Object.assign(this, { fetching: false, pendingDownload: false, fetchError: error, fetchCanRetry: retry, fetchNeedsLogin: login });
            this.changed();
        };
        if (res.obj) {
            if (res.obj._type === 'playlist') {
                // a link to a playlist (or a channel) itself: the only thing to download is all of it
                const pl = playlistInfo(res.obj);
                if (!pl) return giveUp(L('הפלייליסט ריק או לא זמין.', 'The playlist is empty or unavailable.'));
                Object.assign(this, { fetching: false, playlist: pl, wholePlaylist: true });
                if (this.pendingDownload) this.startDownload();
                return this.changed();
            }
            let v = videoInfo(res.obj, u);
            // YouTube sometimes answers with a crippled list (360p only). Ask another way before believing it.
            if (isYouTube(u) && looksDegraded(v)) {
                const alt = await this.fetchJSON(u, { useCookies, clientStep: 1, track: true });
                if (stale()) return;
                const v2 = alt.obj && videoInfo(alt.obj, u);
                if (v2 && (v2.maxHeight ?? 0) > (v.maxHeight ?? 0)) v = { ...v2, clientStep: 1 };
            }
            if (v.liveStatus === 'is_upcoming') return giveUp(L('השידור הזה עוד לא התחיל. נסה שוב כשהוא יעלה לאוויר.', "This stream hasn't started yet. Try again once it's live."), { retry: true });
            this.fetching = false;
            this.info = v;
            if (v.isLive) this.useRanges = false;
            if (this.pendingDownload) this.startDownload(); else if (!v.isLive) this.#applyTimestamp(u);
            this.changed();
            if (!stale()) this.#loadPlaylistIfLinked(u, id);
            return;
        }
        // it failed: fix what can be fixed before bothering the user
        const f = res.timedOut ? 'network' : classify(res.err, null), browser = this.s.cookiesBrowser;
        if (f === 'cookies' && useCookies && browser) return this.#fetchInfo(u, id, attempt, false);      // a public video doesn't need the account
        if ((f === 'offline' || f === 'network') && this.host.isOnline() && attempt < 3 && !(res.timedOut && isListLink(u))) {
            await sleep(attempt * 2000);
            return this.#fetchInfo(u, id, attempt + 1, useCookies);
        }
        if (['botCheck', 'extraction', 'rateLimited'].includes(f) && !this.#forcedUpdate) {
            this.#forcedUpdate = true;
            await this.updates.throttledUpdate();
            return this.#fetchInfo(u, id, attempt + 1, useCookies);
        }
        if (stale()) return;
        const retry = f !== 'unavailable', locked = f === 'auth' || f === 'botCheck';
        if (locked && browser && this.cookieProblem) {
            giveUp(L(`הסרטון דורש התחברות, אבל לא הצלחתי לקרוא את החשבון: ${this.cookieProblem}`, `This video needs a sign-in, but the account couldn't be read: ${this.cookieProblem}`), { retry, login: true });
        } else if (locked && !browser) {
            giveUp(f === 'auth' ? L('הסרטון הזה דורש התחברות ליוטיוב (הגבלת גיל, חברי ערוץ או סרטון פרטי).', 'This video needs a YouTube sign-in (age-restricted, members-only or private).')
                                : L('יוטיוב חושד שזו הורדה אוטומטית. התחברות דרך הדפדפן בדרך כלל פותרת את זה.', 'YouTube suspects an automated download. Signing in through your browser usually fixes it.'), { retry, login: true });
        } else if (res.timedOut) giveUp(L('יוטיוב לא ענה בזמן. בדוק את החיבור ונסה שוב.', "YouTube didn't answer in time. Check your connection and try again."), { retry });
        else giveUp(friendlyError(res.err, f), { retry });
        // offline → pick the link up again by itself when the connection is back
        if (this.host.isOnline()) return;
        while (!this.host.isOnline() && !stale()) await sleep(2000);
        if (!stale()) this.#scheduleFetch();
    }

    /// The link is a single video that sits inside a playlist → fetch the playlist too, so we can ask.
    async #loadPlaylistIfLinked(u, id) {
        const list = /[?&]list=([A-Za-z0-9_-]+)/.exec(u)?.[1];
        if (!list || list.startsWith('RD')) return;         // "Mix" lists (RD…) are endless automatic queues, not playlists
        const res = await this.fetchJSON(u, { useCookies: true, playlist: true, track: true });
        const pl = res.obj && playlistInfo(res.obj);
        if (id !== this.#fetchId || !pl || pl.entries.length < 2) return;
        this.playlist = pl;
        this.changed();
    }

    #applyTimestamp(u) {
        const raw = /[?&#]t=([0-9hms.]+)/.exec(u)?.[1], t = raw ? parseTime(raw) : null;
        if (!(t > 0) || (this.info?.duration != null && t >= this.info.duration - 0.5)) return;
        this.useRanges = true;
        this.#setRanges([{ start: fieldTime(t), end: '' }]);
    }

    // ---------- the account ----------

    /// Arguments that sign yt-dlp in for one run, plus the temporary file to delete after it.
    async cookieArgs() {
        const b = this.s.cookiesBrowser;
        if (!b) return { args: [], file: null };
        try {
            const list = ownWindow(b) ? await signin.signInCookies(b) : firefoxCookies(this.firefoxProfile);
            const file = writeCookieFile(list);
            this.cookieProblem = null;
            return { args: ['--cookies', file], file };
        } catch (e) {
            this.cookieProblem = e.message;
            if (e.signedOut) this.save('signedIn', { ...this.s.signedIn, [b]: false });       // so the next try opens the sign-in window
            this.changed();
            return { args: [], file: null, error: e.message };
        }
    }
    forgetAccount() { signin.forgetCookies(this.s.cookiesBrowser); }
    get firefoxProfile() {
        const p = this.s.firefoxProfile;
        return this.profiles.some((x) => x.id === p) ? p : (this.profiles[0]?.id ?? '');
    }

    /// Opens YTD's own sign-in window in Chrome/Edge/Brave and waits for it to close → signed in?
    async signIn(b) {
        this.signingIn = b;
        this.cookieProblem = null;
        this.changed();
        let ok = false;
        try {
            ok = await signin.openSignIn(b);
            if (!ok) this.cookieProblem = L(`החלון של ${browserName(b)} נסגר לפני שהסתיימה ההתחברות`, `The ${browserName(b)} window closed before the sign-in was finished`);
        } catch (e) { this.cookieProblem = e.message; }
        this.signingIn = null;
        this.save('signedIn', { ...this.s.signedIn, [b]: ok });
        this.changed();
        return ok;
    }
    /// Makes this browser the account to use, signing in first when it needs a window of YTD's own.
    async useBrowser(b) {
        this.cookieProblem = null;
        this.save('cookiesBrowser', b);
        this.changed();
        return !b || !ownWindow(b) || this.s.signedIn[b] ? true : this.signIn(b);
    }

    // ---------- downloads ----------

    currentOptions() {
        const s = this.s, extra = ytdlpExtra(s.advValues, s.advText).args;
        return newOptions({ kind: s.kind, maxHeight: s.maxHeight, codec: s.codec, audioFormat: s.audioFormat, subs: s.wantSubs, thumb: s.wantThumb, infoFile: s.wantInfo,
                            maxH264: this.info?.maxH264 ?? 1080, videoMax: this.info?.maxHeight ?? null, subTracks: this.info?.subTracks?.all ?? null, embed: s.embedMeta,
                            extra: extra.length ? extra : null, ffmpeg: ffStep(s, this.hw) });
    }
    /// The user chose (or the link only allows) downloading the whole playlist.
    get downloadsPlaylist() { return !!this.playlist && (this.wholePlaylist || !this.info) && !this.fetching; }
    rangeProblem(r) {
        const p = parseRange(r), d = this.info?.duration;
        if (!p) return L('זמן לא תקין', 'Invalid time');
        return d != null && p[0] >= d - 0.5 ? L(`ההתחלה אחרי סוף הסרטון (${formatTime(d)})`, `Starts after the video ends (${formatTime(d)})`) : null;
    }
    get canDownload() {
        const rangesOK = !this.useRanges || this.info?.isLive || this.downloadsPlaylist || this.ranges.every((r) => !this.rangeProblem(r));
        return !this.missing.length && rangesOK && !this.fetchError
            && (!!this.info || this.fetching || this.downloadsPlaylist || (!this.link && !!this.url.trim()));
    }
    get hasActive() { return this.jobs.some((j) => j.pending); }

    /// Enter works as soon as there's a link: if the details are still loading, the download starts when they arrive.
    async startDownload() {
        if (!this.link) {
            if (this.url.trim()) { this.fetchError = L('זה לא נראה כמו קישור', "That doesn't look like a link"); this.changed(); }
            return;
        }
        if (!this.canDownload) return;
        if (!this.s.folderNoticeShown && !this.#folderNoticeDone && (!isTest || env.YTD_FOLDERNOTICE)) {
            this.#folderNoticeDone = true;
            await this.#folderNotice();
            if (!this.canDownload) return;
        }
        this.#rememberCommands();
        if (this.downloadsPlaylist) {
            this.pendingDownload = false;
            const pl = this.playlist, n = pl.entries.length;
            if (n > 50 && await this.ask({ title: L(`להוריד ${n} סרטונים?`, `Download ${n} videos?`), text: L('זו רשימה גדולה. ההורדה תיקח זמן ומקום בדיסק.', 'This is a large list. It will take time and disk space.'),
                                           buttons: [L('הורד הכול', 'Download all'), L('ביטול', 'Cancel')] }) !== 0) return;
            if (this.playlist !== pl) return;
            // the list's videos each have their own qualities, not those of the video the link pointed at
            const width = Math.max(2, String(n).length), options = { ...this.currentOptions(), maxH264: 1080, videoMax: null, subTracks: null };
            const folder = plainNames(options) ? asciiName(pl.title) || 'Playlist' : pl.folderName;
            this.enqueue(pl.entries.map((e, i) => Object.assign(new Job(e, structuredClone(options)), { folder, index: i + 1, indexWidth: width })));
            return this.#clearInput();
        }
        if (!this.info) { this.pendingDownload = true; return this.changed(); }
        this.pendingDownload = false;
        const info = this.info;
        let specs = [{ range: null, name: null }];
        if (this.useRanges && !info.isLive) {
            specs = this.ranges.map(parseRange).filter(Boolean).map(([a, b]) => {
                // a clip that covers exactly one chapter is named after it
                const name = b != null ? info.chapters.find((c) => Math.abs(c.start - a) < 1 && Math.abs(c.end - b) < 1)?.title ?? null : null;
                // an end past the video's length simply means "to the end"
                return { range: [a, info.duration != null && b != null && b >= info.duration - 0.5 ? null : b], name };
            });
        }
        const batch = specs.map((x) => Object.assign(new Job(info, { ...structuredClone(this.currentOptions()), exactCut: !!x.range }, x.range), { rangeName: x.name }));
        // chapters with the same title (or the same beginning of a long one) would become the same file
        for (const j of batch) j.nameTimes = !!j.rangeName && [...batch, ...this.jobs].some((k) => k !== j && k.info.url === j.info.url && k.range && k.rangeFileLabel === j.rangeFileLabel && k.range.join() !== j.range.join());
        this.enqueue(batch);
        this.#clearInput();
    }
    #clearInput() {
        this.useRanges = false;
        this.#setRanges([{ start: '', end: '' }]);
        this.setUrl('');
    }

    /// Adds downloads at the top of the list; they run in the order they were added.
    enqueue(batch) {
        for (const j of batch) j.order = ++this.#order;
        this.jobs.unshift(...batch);
        this.saveHistory();
        this.pump();
    }

    pump() {
        this.host.activity(this);
        this.changed();
        // live recordings run on their own, so a two-hour stream doesn't hold up everything else
        for (const j of this.jobs) if (j.state === 'queued' && j.info.isLive) this.#start(j);
        if (this.jobs.some((j) => j.isActive && !j.info.isLive)) return;
        const next = this.jobs.filter((j) => j.state === 'queued' && !j.info.isLive).sort((a, b) => a.order - b.order)[0];
        if (next) this.#start(next);
    }
    async #start(job) {
        job.state = 'running';
        try { await runJob(this, job); } catch (e) {
            // a mistake in YTD itself must not leave the queue stuck
            job.note(`internal error: ${e.stack}`);
            Object.assign(job, { state: 'failed', progress: null, detail: L('תקלה פנימית ב-YTD. העתק את היומן ושלח למפתח.', 'An internal YTD error. Copy the log and send it to the developer.') });
            this.bridge?.write(job);
            this.saveHistory();
            this.report(job);
        }
        // be gentle with the site when going through a whole list
        if (job.folder && this.jobs.some((j) => j.state === 'queued' && !j.info.isLive)) await sleep(1500);
        this.pump();
    }

    cancel(job, byUser = true) {
        job.cancelRequested = true;
        job.cancelledByUser = byUser;
        if (job.state === 'queued') {
            Object.assign(job, { state: 'cancelled', detail: L('בוטל', 'Cancelled') });
            this.bridge?.write(job);
            this.saveHistory();
        } else if (running(job.process)) {
            stopFully(job);
        }                                          // otherwise it is between attempts, and its loop will notice
        this.host.activity(this);
        this.changed();
    }
    #requeue(job, overwrite = false) {
        Object.assign(job, { fix: { ...newRemedies(job.startStep), forceOverwrite: overwrite }, state: 'queued', detail: L('ממתין בתור', 'Waiting in queue'), progress: null,
                             needsCookies: false, needsFolder: false, warning: false, alreadyExisted: false, cancelRequested: false, cancelledByUser: false, order: ++this.#order });
    }
    async retry(job, { browser = null, overwrite = false } = {}) {
        if (job.pending) return;
        if (browser && !await this.useBrowser(browser)) return this.changed();
        if (job.pending) return;
        this.#requeue(job, overwrite);
        this.saveHistory();
        this.pump();
    }
    get resumable() { return this.jobs.filter((j) => j.state === 'failed' || j.state === 'cancelled'); }

    // ---------- history ----------

    #loadHistory() {
        const list = readSaved(this.#historyFile, []);
        this.jobs = (Array.isArray(list) ? list : []).flatMap((h) => { try { return [Job.fromHistory(h)]; } catch { return []; } });
    }
    saveHistory() {
        // every unfinished job plus the 400 newest finished ones
        const keep = new Set([...this.jobs.filter((j) => j.worthKeeping && j.state !== 'done'), ...this.jobs.filter((j) => j.state === 'done').slice(0, 400)]);
        try { writeJSON(this.#historyFile, this.jobs.filter((j) => keep.has(j)).map((j) => j.toHistory())); } catch (e) { console.error('history not saved:', e.message); }
    }

    // ---------- questions in the window ----------

    /// Shows a question and waits → the button's index.
    ask(q) {
        this.#answer?.(q.buttons.length - 1);
        return new Promise((resolve) => {
            this.modal = { primary: 0, ...q, id: ++this.#order };
            this.#answer = (i) => { this.#answer = null; this.modal = null; this.changed(); resolve(i); };
            this.changed();
        });
    }
    async #folderNotice() {
        const same = this.s.outputDir === defaultFolder;
        const i = await this.ask({ title: same ? L('ההורדות נשמרות בתיקייה YTD שבתוך "הורדות"', 'Downloads are saved in a YTD folder inside Downloads')
                                               : L(`ההורדות נשמרות ב-\u2066${shortHome(this.s.outputDir)}\u2069`, `Downloads are saved in ${shortHome(this.s.outputDir)}`),
                                   text: L('אפשר לבחור תיקייה אחרת עכשיו, או בכל זמן בהגדרות.', 'You can choose another folder now, or anytime in Settings.'),
                                   buttons: [L('המשך', 'Continue'), L('בחר תיקייה אחרת…', 'Choose another folder…')] });
        this.save('folderNoticeShown', true);
        if (i === 1) await this.chooseFolder();
    }
    async chooseFolder() {
        const p = await this.host.chooseFolder(this.s.outputDir);
        if (p) this.save('outputDir', p);
        this.changed();
        return !!p;
    }

    // ---------- small things ----------

    #setRanges(list) { this.ranges = list.map((r) => ({ id: ++this.#rangeId, ...r })); this.rev++; }
    #rememberCommands() {
        const s = this.s;
        const add = (key, text, ext = '') => {
            if (!text) return;
            const list = [...s[key]], old = list.findIndex((c) => c.text === text && c.ext === ext);
            if (old >= 0) list[old] = { ...list[old], used: Date.now() }; else list.push({ id: `${Date.now()}-${list.length}`, text, ext, pinned: false, used: Date.now() });
            const loose = list.filter((c) => !c.pinned).sort((a, b) => b.used - a.used).slice(0, 15);        // every pinned one and the 15 most recent others
            this.save(key, list.filter((c) => c.pinned || loose.includes(c)));
        };
        add('ytdlpHistory', shellJoin(parseYtdlpArgs(s.advText).args));
        if (s.ffRecipe === 'custom') { const p = ffStep(s); if (p) add('ffHistory', shellJoin(p.args), p.ext); }
    }
    get advancedCount() {
        const s = this.s;
        return Object.values(s.advValues).filter((v) => v.trim()).length + (parseYtdlpArgs(s.advText).args.length ? 1 : 0) + (ffStep(s) ? 1 : 0);
    }
    notify(title, body) { this.host.notify(title, body); }
    report(job) {                        // test runs: how each download ended, on stderr
        if (isTest) console.error(`RESULT|${job.state}|${job.detail}|${job.output ?? '-'}|warning=${job.warning}\n` + job.log.map((l) => '  LOG ' + l).join('\n'));
    }
    details(job) {
        return [`YTD ${this.updates.appVersion} · yt-dlp ${this.updates.version} · ${isWin ? 'Windows' : os.platform()} ${os.release()} · ${this.hw}`, `URL: ${job.info.url}`,
                `Options: ${job.subtitle}`, `Status: ${job.detail}`, '', ...job.log].join('\n');
    }
    #fileGone(job) { Object.assign(job, { fileMissing: true, detail: L('הקובץ לא נמצא. הוא הועבר או נמחק.', 'File not found. It was moved or deleted.') }); this.changed(); }
    openFolder() { mkdirSync(this.s.outputDir, { recursive: true }); this.host.openPath(this.s.outputDir); }

    /// Stops every program that is still running (the app is quitting).
    killAll() {
        this.saveHistory();
        this.bridge?.quitting();
        for (const p of this.#fetchProcs) killTree(p, { sync: true });
        for (const j of this.jobs) killTree(j.process, { sync: true });
        signin.closeSignIn();
    }

    // ---------- what a window can ask for ----------

    actions = {
        url: (t) => this.setUrl(String(t), true),
        drop: (t) => { const l = normalizeLink(t); if (l) this.setUrl(l); },
        download: () => this.startDownload(),
        refetch: () => this.#scheduleFetch(),
        signInAndRefetch: async (b) => { if (await this.useBrowser(b)) this.#scheduleFetch(); },
        set: (k, v) => {
            if (!settable.includes(k)) return;
            this.save(k, v);
            if (k === 'language') { this.#applyLanguage(); this.host.themeChanged(this.s); }
            if (k === 'appearance') this.host.themeChanged(this.s);
            if (k === 'soundName') this.host.playSound(v);
            if (k === 'firefoxProfile') this.cookieProblem = null;
            this.changed();
        },
        wholePlaylist: (v) => { this.wholePlaylist = !!v; this.changed(); },
        useRanges: (v) => { this.useRanges = !!v; this.changed(); },
        range: (id, field, v) => { const r = this.ranges.find((x) => x.id === id); if (r && ['start', 'end'].includes(field)) r[field] = String(v); this.changed(); },
        addRange: () => { this.ranges.push({ id: ++this.#rangeId, start: '', end: '' }); this.changed(); },
        removeRange: (id) => { if (this.ranges.length > 1) this.ranges = this.ranges.filter((r) => r.id !== id); this.changed(); },
        addChapter: (i) => {
            const c = this.info?.chapters[i];
            if (!c) return;
            const r = { start: fieldTime(c.start), end: fieldTime(c.end) }, blank = this.ranges.length === 1 && !this.ranges[0].start.trim() && !this.ranges[0].end.trim();
            this.#setRanges(blank ? [r] : [...this.ranges, r]);
            this.changed();
        },
        addAllChapters: () => { this.#setRanges(this.info.chapters.map((c) => ({ start: fieldTime(c.start), end: fieldTime(c.end) }))); this.changed(); },

        advValue: (id, v) => { const a = { ...this.s.advValues }; if (v) a[id] = String(v); else delete a[id]; this.save('advValues', a); this.changed(); },
        advText: (t) => {
            // a whole "yt-dlp … <link>" command: the link goes to the link field
            const c = splitCommand(String(t));
            this.save('advText', c.link ? c.params : String(t));
            if (c.link) { this.rev++; this.setUrl(c.link); }
            this.changed();
        },
        resetAdvanced: () => { for (const [k, v] of [['advValues', {}], ['advText', ''], ['ffRecipe', ''], ['ffCustom', ''], ['ffExt', '']]) this.save(k, v); this.rev++; this.changed(); },
        useCommand: (key, id) => {
            const c = this.s[key === 'ffHistory' ? 'ffHistory' : 'ytdlpHistory'].find((x) => x.id === id);
            if (!c) return;
            if (key === 'ffHistory') { this.save('ffCustom', c.text); this.save('ffExt', c.ext); this.save('ffRecipe', 'custom'); } else this.save('advText', c.text);
            this.rev++;
            this.changed();
        },
        pinCommand: (key, id) => { if (['ffHistory', 'ytdlpHistory'].includes(key)) this.save(key, this.s[key].map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c))); this.changed(); },
        forgetCommand: (key, id) => { if (['ffHistory', 'ytdlpHistory'].includes(key)) this.save(key, this.s[key].filter((c) => c.id !== id)); this.changed(); },

        cancel: (id) => this.#with(id, (j) => this.cancel(j)),
        retry: (id, o) => this.#with(id, (j) => this.retry(j, o)),
        chooseFolderAndRetry: (id) => this.#with(id, async (j) => {
            // a download for the DaVinci panel has a folder of its own: only that one changes
            const p = j.outDir ? await this.host.chooseFolder(j.outDir) : await this.chooseFolder();
            if (!p) return;
            if (j.outDir) j.outDir = p;
            this.retry(j);
        }),
        remove: (id) => this.#with(id, (j) => { if (j.pending) this.cancel(j); this.jobs = this.jobs.filter((x) => x !== j); this.saveHistory(); this.host.activity(this); this.changed(); }),
        clearFinished: () => { this.jobs = this.jobs.filter((j) => j.pending); this.saveHistory(); this.changed(); },
        retryAll: () => { for (const j of [...this.resumable].sort((a, b) => a.order - b.order || (a.index ?? 0) - (b.index ?? 0))) this.#requeue(j); this.saveHistory(); this.pump(); },
        open: (id) => this.#with(id, (j) => { if (j.state === 'done') { if (j.output && existsSync(j.output)) this.host.openPath(j.output); else this.#fileGone(j); } }),
        reveal: (id) => this.#with(id, (j) => { if (j.output && existsSync(j.output)) this.host.reveal(j.output); else { if (j.state === 'done') this.#fileGone(j); this.openFolder(); } }),
        copyLink: (id) => this.#with(id, (j) => this.copy(j.info.url)),
        copyDetails: (id) => this.#with(id, (j) => this.copy(this.details(j))),
        dragPath: (id) => { const j = this.jobs.find((x) => x.id === id); return j?.state === 'done' && j.output && existsSync(j.output) ? j.output : null; },

        openFolder: () => this.openFolder(),
        chooseFolder: () => this.chooseFolder(),
        answer: (id, i) => { if (this.modal?.id === id) this.#answer?.(i); },
        repairTools: () => (this.missing.every((n) => n === 'yt-dlp') ? this.updates.installYtdlp() : this.host.openURL('https://github.com/eliyahillel/YTD-Windows/releases/latest')),

        browser: async (b) => { await this.useBrowser(b); if (b === 'firefox') this.refreshBrowsers(); },
        signIn: (b) => this.signIn(b),
        cancelSignIn: () => signin.closeSignIn(),
        signOut: (b) => { signin.signOut(b); this.save('signedIn', { ...this.s.signedIn, [b]: false }); this.cookieProblem = null; this.changed(); },
        refreshBrowsers: () => this.refreshBrowsers(),
        installPlugin: () => this.#plugin(() => this.plugin.install()),
        removePlugin: () => this.#plugin(() => this.plugin.uninstall()),

        checkUpdates: () => this.updates.check(),
        installYtdlp: () => this.updates.installYtdlp(),
        installApp: () => { this.updates.installApp(); if (this.updates.notes.mode === 'preview') this.updates.closeNotes(); },
        toggleNotes: () => this.updates.toggleNotes(),
        closeNotes: () => this.updates.closeNotes(),
        allNotes: () => { this.updates.notes.all = !this.updates.notes.all; this.changed(); },
        previewNotes: () => this.updates.showPreview(),
    };
    #with(id, fn) { const j = this.jobs.find((x) => x.id === id); if (j) return fn(j); }
    async #plugin(fn) {
        if (this.pluginBusy) return;
        Object.assign(this, { pluginNote: null, pluginBusy: true });
        this.changed();
        this.pluginNote = await fn();
        this.pluginBusy = false;
        this.changed();
    }

    // ---------- what the windows draw ----------

    view() {
        const { formatRows = [], ...info } = this.info ?? {}, s = this.s, pl = this.playlist;
        const prev = this.info ? this.jobs.filter((j) => j.state === 'done' && sameVideoLink(j.info, this.info)) : [];
        const { signedIn, windowBounds, whatsNewSeen, whatsNewPreviewed, lastUpdate, folderNoticeShown, ...settings } = s;
        return {
            hebrew: Lang.hebrew, rev: this.rev, url: this.url, settings, outputDir: shortHome(s.outputDir),
            info: this.info ? info : null, formatRows, fetching: this.fetching, fetchError: this.fetchError, fetchCanRetry: this.fetchCanRetry, fetchNeedsLogin: this.fetchNeedsLogin,
            pendingDownload: this.pendingDownload, canDownload: this.canDownload, downloadsPlaylist: this.downloadsPlaylist,
            playlist: pl ? { title: pl.title, count: pl.entries.length, thumbnail: pl.entries[0].thumbnail } : null, wholePlaylist: this.wholePlaylist,
            useRanges: this.useRanges, ranges: this.ranges.map((r) => ({ ...r, problem: this.rangeProblem(r) })),
            previous: prev.length ? { ...prev[0].view(), count: prev.length } : null,
            options: this.currentOptions(), extra: ytdlpExtra(s.advValues, s.advText), advancedCount: this.advancedCount, hw: this.hw,
            missing: this.missing, browsers: this.browsers, profiles: this.profiles, firefoxProfile: this.firefoxProfile, cookieProblem: this.cookieProblem,
            signingIn: this.signingIn, signedIn: s.signedIn, modal: this.modal, hasActive: this.hasActive,
            plugin: this.plugin ? { installed: this.plugin.installed, studio: this.plugin.studio, resolve: this.plugin.resolve, note: this.pluginNote, busy: this.pluginBusy } : null,
            sounds: this.host.sounds?.() ?? [], updates: this.updates.view(),
        };
    }
}
