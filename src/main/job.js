// One download: what was asked for, where it stands, and how it is saved between launches.
import { randomUUID } from 'node:crypto';
import { L } from '../core/lang.js';
import { formatTime } from '../core/text.js';
import { needsConversion, newOptions, optionsSummary } from '../core/options.js';
import { expectedRes, formatsUnknown, historyInfo } from '../core/info.js';

/// What has already been tried to rescue one download.
/// extractStep: 0 normal · 1 alternate YouTube clients · 2 IPv4 only · 3 IPv4 + fallback clients
export const newRemedies = (extractStep = 0) => ({ updated: false, extractStep, noEmbed: false, softwareEncode: false, noCookies: false,
    shortName: false, forceOverwrite: false, cleanRetry: false, lockedTries: 0,
    acceptLow: false,            // nothing gave full quality → take what there is
    networkTries: 0, rateTries: 0, validationTries: 0, lastDuration: null, bestRes: null, bestStep: null });

export function describeRemedies(f) {
    const p = [`route ${f.extractStep}`];
    for (const [k, t] of [['updated', 'updated'], ['noEmbed', 'no-embed'], ['softwareEncode', 'software-encode'], ['noCookies', 'no-cookies'],
                          ['shortName', 'short-name'], ['forceOverwrite', 'overwrite'], ['acceptLow', 'accept-low']]) if (f[k]) p.push(t);
    return p.join(', ');
}

export class Job {
    // state: queued · running · processing · done · failed · cancelled
    id = randomUUID();
    folder = null;               // playlist sub-folder
    rangeName = null;            // chapter title, when the clip is a whole chapter
    nameTimes = false;           // another clip has the same chapter title: the times go into the name too
    savedSubtitle = null;        // for finished downloads restored from history
    date = new Date();
    index = null;                // position in the playlist
    indexWidth = 2;
    restored = false;            // came back unfinished from the previous launch
    outDir = null;               // a folder of its own (DaVinci panel downloads)
    bridgeID = null;             // set when the DaVinci panel asked for this download
    oneOfSeveral = false;        // pasted together with other links
    unread = false;              // only the link is known: its details are read while it waits
    source = null;               // a file on this computer to work on, instead of a download
    state = 'queued';
    progress = null;
    detail = L('ממתין בתור', 'Waiting in queue');
    output = null;
    needsCookies = false;
    needsFolder = false;
    outdated = false;            // yt-dlp couldn't read the site: a newer one may
    warning = false;             // finished, but not quite as asked
    alreadyExisted = false;
    fileMissing = false;
    errorLine = '';              // yt-dlp's own last error, shown small under a failure
    // engine state
    process = null;
    cancelRequested = false;
    cancelledByUser = false;
    workDir = null;              // only the text is wanted: a folder of its own until the text is ready
    basePath = null;
    lastPP = null;
    stalled = false;
    lastActivity = 0;
    selectedRes = null;
    qualityAbort = null;
    existingFile = null;         // a file with the target name was already there when the download began
    qualityUncertain = false;
    nameSuffix = '';
    dupCount = 0;
    uploadDate = null;
    meta = null;                 // what the description file is written from
    startedAt = 0;               // this run of the job, and this attempt of it
    attemptAt = 0;
    ffDone = false;
    order = 0;                   // place in the queue, independent of the place in the list
    log = [];

    constructor(info, opts, range = null) {
        this.info = info;
        this.opts = opts;
        this.range = range;      // [start, end|null] in seconds
        this.#route();
    }
    #route() {
        this.startStep = this.info.clientStep || 0;      // the YouTube route that worked for the preview
        this.fix = newRemedies(this.startStep);
    }

    note(s) { this.log.push(s); if (this.log.length > 400) this.log.splice(0, this.log.length - 400); }

    /// The video's details arrived after the download was asked for: the options that depend on them.
    learn() {
        const o = this.opts, i = this.info;
        this.#route();
        o.maxH264 = i.maxH264;
        o.videoMax = i.maxHeight;
        o.subTracks = o.kind === 'subs' ? (i.subChoices ?? []).slice(0, 1).map((c) => c.code) : i.subTracks?.[o.autoSubs === false ? 'own' : 'all'] ?? null;
    }

    get isActive() { return this.state === 'running' || this.state === 'processing'; }
    get pending() { return this.isActive || this.state === 'queued'; }

    static fromHistory(h) {
        const p = h.pending;
        const j = new Job(historyInfo(h), p ? newOptions(p.opts) : newOptions({ kind: h.text ? 'subs' : h.audio ? 'audio' : 'video' }),
                          p?.hasRange ? [p.rangeStart, p.rangeEnd ?? null] : null);
        j.date = new Date(h.date);
        j.source = h.source ?? null;
        if (p) {
            Object.assign(j, { rangeName: p.rangeName ?? null, nameTimes: !!p.nameTimes, folder: p.folder ?? null, index: p.index ?? null, indexWidth: p.indexWidth ?? 2,
                               outDir: p.outDir ?? null, bridgeID: p.bridgeID ?? null, basePath: p.basePath ?? null, unread: !!p.unread, savedSubtitle: h.source ? h.subtitle : null, restored: true, state: 'cancelled',
                               detail: L('לא הושלם בפעם הקודמת', 'Not finished last time') });
        } else {
            Object.assign(j, { savedSubtitle: h.subtitle, state: 'done', progress: 1, detail: h.detail, output: h.output ?? null });
        }
        return j;
    }

    toHistory() {
        const i = this.info, r = this.range;
        return { videoID: i.id, ...(i.idIsFileName && { idIsFileName: true }), url: i.url, title: i.title, uploader: i.uploader, thumbnail: i.thumbnail, subtitle: this.subtitle, detail: this.detail,
                 output: this.output, date: this.date.toISOString(), audio: this.opts.kind === 'audio', ...(this.opts.kind === 'subs' && { text: true }), ...(this.source && { source: this.source }),
                 pending: this.state === 'done' ? null : { opts: this.opts, hasRange: !!r, rangeStart: r?.[0] ?? 0, rangeEnd: r?.[1] ?? null,
                     rangeName: this.rangeName, nameTimes: this.nameTimes, folder: this.folder, index: this.index, indexWidth: this.indexWidth, duration: i.duration,
                     outDir: this.outDir, bridgeID: this.bridgeID, live: i.isLive, basePath: i.isLive ? this.basePath : null, ...(this.unread && { unread: true }) } };
    }

    /// Unfinished work worth offering again after a relaunch (not what the user cancelled on purpose).
    get worthKeeping() { return this.state !== 'cancelled' || this.restored || !this.cancelledByUser; }

    /// The resolution this download should come out at, when the video's real formats are known.
    get expectedRes() {
        const o = this.opts;
        if (o.kind !== 'video' || formatsUnknown(this.info)) return null;
        const conv = needsConversion(o);
        return expectedRes(this.info, o.maxHeight, o.codec === 'h264' && !conv, conv);
    }

    get rangeText() {
        if (!this.range) return null;
        const [a, b] = this.range;
        // left-to-right isolate, so "0:20 – 0:25" isn't reversed inside the Hebrew interface
        return b != null ? `\u2066${formatTime(a)} – ${formatTime(b)}\u2069`
                         : L(`מ-\u2066${formatTime(a)}\u2069 עד הסוף`, `from ${formatTime(a)} to the end`);
    }

    /// Safe text for the file name, e.g. "1.20-1.35" or the chapter's name.
    get rangeFileLabel() {
        if (!this.range) return null;
        const name = (this.rangeName ?? '').replace(/[\/:\\?%*|"<>\[\]\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
        return name ? [...name].slice(0, 40).join('').trim() + (this.nameTimes ? ` ${this.timesLabel}` : '') : this.timesLabel;
    }
    /// "1.20-1.35", or "1.20,4-1.35". Parts of a second count, or two short clips would get the same name.
    get timesLabel() {
        const t = (v) => {
            const ms = Math.round((v - Math.floor(v)) * 1000);
            return ms > 0 && ms < 1000 ? formatTime(Math.floor(v)).replaceAll(':', '.') + ',' + String(ms).padStart(3, '0').replace(/0+$/, '') : formatTime(v).replaceAll(':', '.');
        };
        return `${t(this.range[0])}-${this.range[1] != null ? t(this.range[1]) : 'end'}`;
    }

    get subtitle() { return this.savedSubtitle ?? [optionsSummary(this.opts, this.info.isLive), this.rangeName, this.rangeText].filter(Boolean).join(' · '); }

    /// What a window needs to draw this row.
    view() {
        const { id, state, progress, detail, output, warning, alreadyExisted, needsCookies, needsFolder, fileMissing, errorLine, restored, subtitle } = this;
        return { id, state, progress, detail, output, warning, alreadyExisted, needsCookies, needsFolder, fileMissing, errorLine, restored, subtitle,
                 title: this.info.title, thumbnail: this.info.thumbnail, isLive: this.info.isLive, kind: this.opts.kind, date: this.date.getTime(), uploader: this.info.uploader, local: !!this.source };
    }
}
