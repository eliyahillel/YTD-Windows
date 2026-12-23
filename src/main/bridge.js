// The DaVinci panel hands downloads to YTD through files: it writes a request to bridge/jobs/<id>.json, YTD downloads
// it like any other job and keeps bridge/status/<id>.json current; the panel then imports the finished file.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { L } from '../core/lang.js';
import { isYouTube } from '../core/text.js';
import { classify, friendlyError } from '../core/errors.js';
import { CODECS, newOptions } from '../core/options.js';
import { looksDegraded, videoInfo } from '../core/info.js';
import { dataDir } from './env.js';
import { Job } from './job.js';

export class Bridge {
    jobs = path.join(dataDir, 'bridge', 'jobs');
    status = path.join(dataDir, 'bridge', 'status');
    #last = new Map();
    #cancelled = new Set();        // requests cancelled before their job existed (still reading details)
    #timer = null;

    constructor(m) { this.m = m; }

    start() {
        for (const d of [this.jobs, this.status]) mkdirSync(d, { recursive: true });
        this.#timer = setInterval(() => this.tick(), 500);
    }
    stop() { clearInterval(this.#timer); }

    tick() {
        let names = [];
        try { names = readdirSync(this.jobs).filter((n) => n.endsWith('.json')).sort(); } catch {}
        for (const n of names) {
            const f = path.join(this.jobs, n);
            let r;
            try { r = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { if (!(e instanceof SyntaxError)) continue; }      // still held by the panel
            try { rmSync(f, { force: true }); } catch { continue; }
            if (!r || !/^[\p{L}\p{N}-]+$/u.test(r.id ?? '')) continue;
            if (r.cancel) {
                const target = r.target ?? r.id, j = this.m.jobs.find((x) => x.bridgeID === target);
                if (j) this.m.cancel(j); else this.#cancelled.add(target);
            } else this.#take(r);
        }
        for (const j of this.m.jobs) if (j.bridgeID) this.write(j);
    }

    async #take(r) {
        const say = (state, detail) => this.#put(r.id, { id: r.id, state, url: r.url, pid: process.pid, detail });
        say('fetching', L('קורא את פרטי הסרטון…', "Reading the video's details…"));
        const { info, problem } = await this.#details(String(r.url ?? ''));
        if (this.#cancelled.delete(r.id)) return say('cancelled', L('בוטל', 'Cancelled'));
        if (!info) return say('failed', problem);
        const o = newOptions({ kind: r.kind === 'audio' ? 'audio' : 'video', maxHeight: r.maxHeight ?? 0, codec: CODECS.includes(r.codec) ? r.codec : 'h264',
                               audioFormat: r.audioFormat === 'mp3' ? 'mp3' : 'm4a', subs: ['creator', 'auto'].includes(r.subs), autoSubs: r.subs === 'auto',
                               maxH264: info.maxH264, videoMax: info.maxHeight, subTracks: info.subTracks[r.subs === 'auto' ? 'all' : 'own'], embed: this.m.s.embedMeta });
        let range = null;
        if (r.start != null) {
            const h = Math.max(0, r.handles ?? 0);
            let end = r.end != null ? r.end + h : null;
            if (info.duration != null && end != null && end >= info.duration - 0.5) end = null;       // past the end = to the end
            range = [Math.max(0, r.start - h), end];
            o.exactCut = true;
        }
        const job = new Job(info, o, range);
        job.outDir = r.outDir;
        job.bridgeID = r.id;
        this.m.enqueue([job]);
        this.write(job);
    }

    /// The video's details for a panel request (the main window's preview is not involved).
    async #details(u) {
        const m = this.m;
        let useCookies = true, res = await m.fetchJSON(u, { useCookies });
        if (!res.obj && classify(res.err, null) === 'cookies') { useCookies = false; res = await m.fetchJSON(u, { useCookies }); }
        if (!res.obj) {
            return { problem: res.timedOut ? L('האתר לא ענה. בדוק את החיבור ונסה שוב.', "The site didn't answer. Check the connection and try again.") : friendlyError(res.err, classify(res.err, null)) };
        }
        if (res.obj._type === 'playlist') return { problem: L('פלייליסטים עוד לא נתמכים בפאנל. אפשר להוריד אותם בחלון של YTD.', "Playlists aren't supported in the panel yet. You can download them in the YTD window.") };
        let info = videoInfo(res.obj, u);
        if (isYouTube(u) && looksDegraded(info)) {
            const alt = await m.fetchJSON(u, { useCookies, clientStep: 1 });
            const v2 = alt.obj && videoInfo(alt.obj, u);
            if (v2 && (v2.maxHeight ?? 0) > (info.maxHeight ?? 0)) info = { ...v2, clientStep: 1 };
        }
        if (info.isLive || info.liveStatus === 'is_upcoming') return { problem: L('שידורים חיים עוד לא נתמכים בפאנל. אפשר להקליט אותם בחלון של YTD.', "Live streams aren't supported in the panel yet. You can record them in the YTD window.") };
        return { info };
    }

    write(j) {
        if (!j.bridgeID) return;
        const i = j.info, d = { id: j.bridgeID, state: j.state, detail: j.detail, url: i.url, title: i.title, uploader: i.uploader, pid: process.pid, kind: j.opts.kind, chapters: i.chapters };
        const add = (k, v) => { if (v != null) d[k] = v; };
        add('progress', j.progress); add('file', j.output); add('videoID', i.id); add('thumbnail', i.thumbnail); add('uploadDate', i.uploadDate);
        add('duration', i.duration); add('rangeStart', j.range?.[0]); add('rangeEnd', j.range?.[1]);
        this.#put(j.bridgeID, d);
    }

    /// Tells the panel at once when YTD quits mid-download, so its rows don't stay "running".
    quitting() {
        for (const j of this.m.jobs) {
            if (j.bridgeID && j.pending) this.#put(j.bridgeID, { id: j.bridgeID, state: 'failed', url: j.info.url, title: j.info.title, kind: j.opts.kind, detail: L('ההורדה הופסקה כש-YTD נסגר', 'The download stopped when YTD was closed') });
        }
    }

    #put(id, d) {
        const text = JSON.stringify(d);
        if (this.#last.get(id) === text) return;
        const f = path.join(this.status, `${id}.json`);
        try {
            mkdirSync(this.status, { recursive: true });
            writeFileSync(f + '.tmp', text);
            renameSync(f + '.tmp', f);               // fails while the panel is reading it: the next tick writes it again
            this.#last.set(id, text);
        } catch {}
    }
}
