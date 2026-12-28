// The download engine: yt-dlp's arguments, its progress, checking the finished file, recovering from failures,
// and the optional ffmpeg step at the end. `m` is the app model (model.js).
import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, readdir, rename, rm, rmdir, stat, statfs, unlink, utimes, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { L } from '../core/lang.js';
import { asciiName, fileSize, formatTime, isYouTube } from '../core/text.js';
import { MTIME_FLAG, hebrewToo, firstSection, shellJoin, sizePlan, smallArgs, withNameSuffix } from '../core/advanced.js';
import { classify, friendlyError } from '../core/errors.js';
import { changesLength, convertedTo, extraArgs, hasExtras, needsConversion, optionArgs, overriddenExtension, overridesFormat, plainNames, wantsUploadDate } from '../core/options.js';
import { formatsUnknown, recordsInMpegts, sameVideoLink, videoInfo } from '../core/info.js';
import { cutSrt, transcript } from '../core/srt.js';
import { env, isWin, shortHome } from './env.js';
import { Tools } from './tools.js';
import { interrupt, killTree, runProcess, running } from './run.js';
import { describeRemedies } from './job.js';
import { browserName, dropCookieFile } from './cookies.js';
import { detectEncoder } from './encoders.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) => !!p && existsSync(p);
const sizeOf = (p) => { try { return statSync(p).size; } catch { return 0; } };
/// Was this file made by the attempt that is running now? (USB drives keep times in steps of two seconds, so a file the
/// download just before finished could look like it: YTD's own list tells those apart.)
function ownFile(m, job, p) {
    try { const s = statSync(p); return Math.max(s.mtimeMs, s.birthtimeMs) >= job.attemptAt - 2000 && !m.jobs.some((j) => j !== job && j.output === p); } catch { return false; }
}
const stem = (p) => { const x = path.parse(p); return path.join(x.dir, x.name); };
const jobDir = (m, job) => path.join(job.outDir ?? m.s.outputDir, ...(job.folder ? [job.folder] : []));
const cookiesActive = (m, job) => !!m.s.cookiesBrowser && !job.fix.noCookies;

// ---------- arguments ----------

/// Windows caps a whole path at 260 characters unless the user changed a system setting, so the title gets what is
/// left after the folder, the tags and yt-dlp's temporary endings. Elsewhere the cap is 255 bytes per name.
export function titleField(job, dir, suffix, win = isWin) {
    if (!win) return `%(title).${job.fix.shortName ? 60 : 120}B`;
    const fixed = dir.length + 1 + 6 + 30 + 30;             // the folder, "012 - ", "[2160p60 H264]", ".f137.mp4.part-Frag123.part"
    let n = hasExtras(job.opts) ? Math.floor((259 - fixed - 1 - 2 * suffix.length) / 2) : 259 - fixed - suffix.length;
    if (job.fix.shortName) n = Math.min(60, Math.floor(n / 2));
    return `%(title).${Math.max(20, Math.min(120, n))}s`;
}

export function buildArgs(m, job, { attempt = 1, cookies = [], hw = 'cpu', win = isWin } = {}) {
    const real = job.workDir ?? jobDir(m, job), esc = (s) => s.replaceAll('%', '%%');
    const dir = esc(real).replace(/[\\/]+$/, '');
    // "Plain ASCII file names": no spaces, brackets or Hebrew in what YTD itself adds either
    const plain = plainNames(job.opts), number = job.index != null ? String(job.index).padStart(Math.max(2, job.indexWidth), '0') : null;
    const num = number ? number + (plain ? '_' : ' - ') : '', nameSuffix = plain ? job.nameSuffix.replace(/\D/g, '').replace(/^/, (_) => (job.nameSuffix ? '_' : '')) : job.nameSuffix;
    const suffix = !job.range ? '' : plain ? `_${[asciiName(job.rangeName), job.timesLabel].filter(Boolean).join('_')}` : ` [${job.rangeFileLabel}]`;
    const title = titleField(job, real, suffix + nameSuffix, win);
    const a = ['--ignore-config', '--encoding', 'utf-8', '--no-playlist', '--no-mtime', '-N', '4', '--newline', '--progress',
               // patience with a flaky connection, and never a silently damaged file
               '--socket-timeout', '30', '--retries', '10', '--fragment-retries', '15', '--retry-sleep', 'exp=1:20',
               '--abort-on-unavailable-fragments',
               '--progress-template', 'download:PROG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
               '--progress-template', 'postprocess:POST|%(progress.postprocessor)s',
               '--print', 'before_dl:SEL|%(height)s|%(width)s|%(formats.:.vcodec)j',
               '--print', 'before_dl:META|%(.{webpage_url,uploader,upload_date,view_count,comment_count,description})j',
               '--print', 'before_dl:BASE|%(filename)s',
               '--print', 'after_move:FINAL|%(filepath)s'];
    const ff = Tools.find('ffmpeg');
    if (ff) a.push('--ffmpeg-location', path.dirname(ff));
    a.push('-P', real);                  // where relative names land (a parameter's own "-o", files per chapter…)
    a.push(...cookies);
    // Other ways of asking YouTube; some of its clients ignore an account, so they differ when signed in
    const signedIn = cookies.length > 0;
    const step = job.fix.extractStep;
    if (step === 1) a.push('--extractor-args', signedIn ? 'youtube:player_client=default,tv,web_safari' : 'youtube:player_client=default,web_safari,tv_simply');
    if (step === 2) a.push('--force-ipv4');
    if (step === 3) a.push('--force-ipv4', '--extractor-args', signedIn ? 'youtube:player_client=default,tv,web_safari,mweb' : 'youtube:player_client=tv_simply,android_vr,mweb');
    if (job.fix.forceOverwrite) a.push('--force-overwrites');
    const o = job.fix.noEmbed ? { ...job.opts, embed: false } : job.opts;
    a.push(...optionArgs(o, { softwareEncode: job.fix.softwareEncode, isLive: job.info.isLive, hw, mpegts: recordsInMpegts(job.info, o) }));
    if (job.range && !job.info.isLive && o.kind !== 'subs') {
        const [s, e] = job.range;
        // the whole video's chapters don't belong in a clip: players would show it as long as the video
        a.push('--download-sections', `*${s.toFixed(3)}-${e != null ? e.toFixed(3) : 'inf'}`, '--force-keyframes-at-cuts', '--no-embed-chapters');
        // video: re-encoded at high quality instead of ffmpeg's defaults. Audio: ffmpeg picks the codec that fits the
        // container it gets (forcing AAC into WebM fails with "Invalid argument").
        if (o.kind === 'video') a.push('--downloader-args', 'ffmpeg_o:-c:v libx264 -crf 16 -preset fast -c:a aac -b:a 256k');
    }
    // File name ends with what was downloaded, e.g. "[1080p60 H264]" or "[MP3]"
    let tag;
    if (overridesFormat(o)) tag = plain ? '_%(height&{}p_|)s%(format_id)s' : ' [%(height&{}p |)s%(format_id)s]';
    else if (o.kind === 'subs') tag = '';
    else if (o.kind === 'audio') tag = plain ? `_${o.audioFormat.toUpperCase()}` : ` [${o.audioFormat.toUpperCase()}]`;
    else {
        // the codec that is really in the file (a site may not have the one that was asked for); a clip or a conversion
        // always comes out as H.264. What the site doesn't say is left out.
        a.push('--parse-metadata', 'video:%(vcodec)s:%(ytd_vc)s');
        for (const [from, to] of [['^(avc|h264).*$', 'H264'], ['^(hev|hvc|h265).*$', 'HEVC'], ['^vp0?9.*$', 'VP9'], ['^av0?1.*$', 'AV1'], ['^(NA|none)$', '']]) a.push('--replace-in-metadata', 'video:ytd_vc', from, to);
        a.push('--parse-metadata', `video:%(height&{}p|)s%(fps&{\\:.0f}|)s ${o.exactCut || (needsConversion(o) && !job.info.isLive) ? 'H264' : '%(ytd_vc|)s'}:^\\s*(?P<ytd_tag>\\S.*?)\\s*$`);
        tag = plain ? '_%(ytd_tag|video)s' : '%(ytd_tag& [{}]|)s';
    }
    const name = title + esc(suffix) + tag + nameSuffix;
    if (hasExtras(o)) {                  // extras → everything in its own folder
        a.push('-o', `${dir}/${num}${title}${esc(suffix)}${nameSuffix}/${name}.%(ext)s`);
    } else a.push('-o', `${dir}/${num}${name}.%(ext)s`);
    const extra = withNameSuffix(hebrewToo(extraArgs(o, job.info.isLive).filter((x) => x !== MTIME_FLAG && !(job.range && x === '--embed-chapters'))), nameSuffix);
    if (extra.includes('--split-chapters') && !extra.some((x) => x.startsWith('chapter:'))) {
        const part = win ? title.replace(/\.(\d+)s$/, (_, n) => `.${Math.min(60, n)}s`) : title;
        a.push('-o', `chapter:${dir}/${num}${part}${plain ? '_' : ' - '}%(section_number)02d${plain ? '_' : ' '}%(section_title).${win ? '50s' : '80B'}.%(ext)s`);
    }
    if (attempt === 1 && env.YTD_FAULT) {              // test hook: break the first attempt, to prove the recovery works
        a.push(...({ network: ['--proxy', 'http://127.0.0.1:9'], lowres: ['--extractor-args', 'youtube:player_client=mweb'],
                     embed: ['--postprocessor-args', 'EmbedThumbnail:-this_flag_does_not_exist 1'],
                     convert: ['--postprocessor-args', 'VideoConvertor:-c:v no_such_encoder'] }[env.YTD_FAULT] ?? []));
    }
    return [...a, ...extra, job.info.url];             // the user's own parameters last, so they win over the app's
}

// ---------- reading yt-dlp's output ----------

const nothing = ['NA', 'N/A', 'Unknown', ''];

function handleLine(m, job, line, isErr) {
    if (!job.isActive) return;
    job.lastActivity = Date.now();
    if (isErr && line.startsWith('ERROR:')) job.errorLine = line.slice(6).trim().replace(/^\[[^\]]+\] [^:]+: /, '');
    if (line.startsWith('PROG|')) {
        const p = line.split('|').map((x) => x.trim());
        if (p.length < 4) return;
        job.state = 'running';
        const v = parseFloat(p[1]);
        if (!isNaN(v)) job.progress = v / 100;
        const parts = [];
        if (!nothing.includes(p[2])) parts.push(p[2]);
        if (!nothing.includes(p[3])) parts.push(L(`נותרו ${p[3]}`, `${p[3]} left`));
        job.detail = parts.length ? parts.join(' · ') : L('מוריד…', 'Downloading…');
        if (job.info.isLive) { job.detail = L('מקליט שידור חי…', 'Recording live stream…'); job.progress = null; }
    } else if (line.startsWith('POST|')) {
        const name = line.slice(5).trim();
        job.lastPP = name;
        if (job.info.isLive && !job.cancelRequested) return;                  // preparations before the recording starts
        if (['MoveFiles', 'MoveFilesAfterDownload', 'MetadataParser'].includes(name)) return;
        job.detail = { Merger: L('ממזג וידאו ואודיו…', 'Merging video and audio…'),
                       VideoConvertor: L('ממיר ל-H.264 (זה לוקח זמן)…', 'Converting to H.264 (this takes a while)…'),
                       ExtractAudio: job.opts.audioFormat === 'mp3' ? L('ממיר ל-MP3…', 'Converting to MP3…') : L('מעבד…', 'Processing…'),
                       FFmpegSubtitlesConvertor: L('ממיר כתוביות…', 'Converting subtitles…'),
                       SubtitlesConvertor: L('ממיר כתוביות…', 'Converting subtitles…') }[name] ?? L('מעבד…', 'Processing…');
        job.state = 'processing';
        job.progress = null;
    } else if (line.startsWith('SEL|')) {
        checkSelectedQuality(job, line);
    } else if (line.startsWith('META|')) {
        try { job.meta = JSON.parse(line.slice(5)); job.uploadDate = job.meta.upload_date ?? null; } catch {}
    } else if (line.startsWith('BASE|')) {
        job.basePath = line.slice(5);
        if (job.info.isLive) { job.detail = L('מקליט שידור חי…', 'Recording live stream…'); m.saveHistory(); }
        // A file with this exact name is already there. yt-dlp would skip it or overwrite it without asking, depending
        // on the case; stop here and decide ourselves, before anything is touched.
        // (A short download can be over before this line is read: a file made since the attempt began is its own.)
        const target = finalPath(job);
        if (job.opts.kind !== 'subs' && !job.fix.forceOverwrite && !job.qualityAbort && !job.existingFile && exists(target) && !ownFile(m, job, target)) {
            job.existingFile = target;
            stopAtOnce(job);
        }
    } else if (line.startsWith('FINAL|')) {
        job.output = line.slice(6);
    } else if (isErr && !line.includes('Unknown codec')) {
        job.note(line);
    }
    m.changed();
}

/// A live recording is asked to finish its file; anything else can stop at once (yt-dlp resumes from its parts).
/// For a file that is already there: yt-dlp takes it for its own download and goes straight on to write the details and the
/// cover into it. taskkill needs a moment to start, which is enough for that, so here yt-dlp is ended directly. (It has just
/// chosen the name and runs no other program yet.)
function stopAtOnce(job) {
    if (isWin) job.process?.kill('SIGKILL'); else interrupt(job.process);
}
export function stop(job) {
    if (job.info.isLive) interrupt(job.process); else if (isWin) killTree(job.process); else interrupt(job.process);
}

/// Asks a download to stop and forces it only when it really does nothing any more: finishing the file of a long live
/// recording can take minutes. Resolves when it has ended.
export async function stopFully(job) {
    const p = job.process, quiet = job.info.isLive ? 45 : 5;
    stop(job);
    for (let still = 0, last = -2; running(p); ) {
        await sleep(1000);
        const size = await partialSize(job);
        if (job.info.isLive && size !== last) { last = size; still = 0; } else still++;
        if (still >= quiet) { killTree(p); return; }
    }
}

/// yt-dlp tells what it is about to download. If YouTube handed out far less than the video has, stop right here
/// (before wasting the download) and try to get the real thing.
function checkSelectedQuality(job, line) {
    const p = line.split('|'), h = parseInt(p[1]), w = parseInt(p[2]) || 0, fix = job.fix;
    if (job.opts.kind !== 'video' || overridesFormat(job.opts) || !(h > 0)) return;
    const sel = w > 0 ? Math.min(w, h) : h;
    job.selectedRes = sel;
    if (sel > (fix.bestRes ?? 0)) { fix.bestRes = sel; fix.bestStep = fix.extractStep; }
    if (fix.acceptLow || job.qualityAbort) return;
    let codecs = [];
    try { codecs = JSON.parse(p.slice(3).join('|')) ?? []; } catch {}
    const videoFormats = codecs.filter((c) => typeof c === 'string' && c !== 'none').length;
    const cap = job.opts.maxHeight === 0 ? Infinity : job.opts.maxHeight;
    let want = job.expectedRes, certain = want != null;
    // No baseline (playlist entry) or the baseline itself was crippled: one lonely 360p stream is the tell-tale
    if (isYouTube(job.info.url) && videoFormats <= 2 && sel <= 360 && cap > 360 && (want ?? 0) <= 360) { want = Math.min(cap, 720); certain = false; }
    if (want != null && sel < want - 16) {
        job.qualityAbort = { got: sel, want, certain };
        job.note(`quality check: about to get ${sel}p, expected ${want}p → stopping to try another route`);
        stop(job);
    }
}

// ---------- files ----------

function folderMessage(dir) {
    const p = `\u2066${shortHome(dir)}\u2069`;
    return L(`אי אפשר לשמור בתיקייה ${p}. בחר תיקייה אחרת, או אשר את YTD ב"אבטחת Windows" ← הגנה מפני תוכנות כופר.`,
             `Can't save to ${p}. Choose another folder, or allow YTD in Windows Security → Ransomware protection.`);
}

/// Things that would make the download fail no matter what; cheaper to find out before starting.
async function preflight(m, job) {
    const dir = jobDir(m, job);
    try {
        await mkdir(dir, { recursive: true });
        const t = path.join(dir, `.ytd-write-test-${randomUUID()}`);
        await writeFile(t, 'x');
        await rm(t, { force: true, maxRetries: 5, retryDelay: 100 });
    } catch { job.needsFolder = true; return folderMessage(dir); }
    try {
        const s = await statfs(dir), free = s.bavail * s.bsize;
        if (free < 300e6) return L(`נשארו רק ${fileSize(free)} פנויים בדיסק. פנה מקום ונסה שוב.`, `Only ${fileSize(free)} free on the disk. Free up space and try again.`);
    } catch {}
    return null;
}

function expectedDuration(job) {
    const d = job.info.duration;
    if (!job.range) return d;
    const end = Math.min(job.range[1] ?? Infinity, d ?? Infinity);
    return isFinite(end) ? Math.max(0, end - job.range[0]) : null;
}

/// The name the finished file will have.
function finalPath(job) {
    if (!job.basePath) return null;
    const ext = overriddenExtension(job.opts) ?? (job.opts.kind === 'audio' ? job.opts.audioFormat : job.info.isLive ? 'mkv' : 'mp4');
    return `${stem(job.basePath)}.${ext}`;
}
/// Where the finished file should be when yt-dlp stopped before reporting it.
const guessOutput = (job) => [finalPath(job), job.basePath].find(exists) ?? null;

/// A media file's real properties, or null when it can't be read (broken).
export async function probeMedia(file) {
    const fp = Tools.find('ffprobe');
    if (!fp) return null;
    const r = await runProcess(fp, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
    let j;
    try { j = JSON.parse(r.out); } catch { return null; }
    if (r.status !== 0 || !j.format) return null;
    const p = { duration: parseFloat(j.format.duration) || null, hasVideo: false, hasAudio: false, source: '' };
    for (const s of j.streams ?? []) {
        if (s.codec_type === 'audio') p.hasAudio = true;
        if (s.codec_type === 'video' && !s.disposition?.attached_pic) p.hasVideo = true;
    }
    for (const [k, v] of Object.entries(j.format.tags ?? {})) {
        if (['purl', 'comment'].includes(k.toLowerCase()) && String(v).includes('http')) p.source += ' ' + v;      // the link yt-dlp wrote into the file
    }
    return p;
}

/// Is the file that already has this name the same video (and the same part of it)? Told by the link yt-dlp wrote into
/// it, else by YTD's own list, else by its length.
function sameVideo(m, job, p) {
    const { id, url } = job.info, link = job.meta?.webpage_url ?? url, want = expectedDuration(job);
    const fits = changesLength(job.opts) || want == null || p.duration == null || Math.abs(p.duration - want) <= Math.max(2.5, want * 0.02)
        || p.duration < want;                            // shorter: a broken leftover, which validate() reports
    let plain = p.source;
    try { plain = decodeURIComponent(p.source); } catch {}
    if (p.source) return ([link, url].some((l) => p.source.includes(l) || plain.includes(l)) || (isYouTube(url) && !!id && p.source.includes(id))) && (!job.range || fits);
    const known = m.jobs.find((j) => j !== job && j.state === 'done' && j.output === job.output);
    if (known && !sameVideoLink(known.info, job.info)) return false;
    return fits;
}

/// Don't trust the exit code: open the file and see that it is what was asked for.
/// → { v: 'ok' | 'missing' | 'corrupt' | 'noVideo' | 'noAudio' | 'otherVideo' | 'truncated', got?, want? }
async function validate(m, job, existed) {
    const out = job.output ?? guessOutput(job), o = job.opts;
    if (!exists(out)) return { v: 'missing' };
    job.output = out;
    if (sizeOf(out) < 2048) return { v: 'corrupt' };
    if (!Tools.find('ffprobe')) return { v: 'ok' };
    const p = await probeMedia(out);
    if (!p) return { v: 'corrupt' };
    // a file with this exact name was already there: is it really this video, and this part of it?
    if (existed && !sameVideo(m, job, p)) return { v: 'otherVideo' };
    if (overridesFormat(o)) {
        if (!p.hasVideo && !p.hasAudio) return { v: 'corrupt' };          // the user picked the streams; any real media is fine
    } else if (o.kind === 'video') {
        if (!p.hasVideo && job.info.maxHeight != null) return { v: 'noVideo' };
        if (!p.hasAudio && job.info.hasAudio === true) return { v: 'noAudio' };
    } else if (!p.hasAudio) return { v: 'corrupt' };
    let want = expectedDuration(job);
    if (env.YTD_FAULT === 'truncated' && job.fix.validationTries === 0 && want) want += 60;
    const slack = Math.min(Math.max(0.8, (want ?? 0) * 0.15), Math.max(2.5, (want ?? 0) * 0.02));
    if (!job.info.isLive && !changesLength(o) && want != null && p.duration != null && p.duration < want - slack) return { v: 'truncated', got: p.duration, want };
    return { v: 'ok' };
}

/// Files belonging to this download that are still being written.
async function workFiles(job) {
    if (!job.basePath) return [];
    const { dir, name } = path.parse(job.basePath);
    const names = await readdir(dir).catch(() => []);
    return names.filter((n) => n.startsWith(name)).map((n) => ({ file: path.join(dir, n), rest: n.slice(name.length) }));
}
async function partialSize(job) {
    if (!job.basePath) return -1;
    let n = 0;
    for (const f of await workFiles(job)) n += (await stat(f.file).catch(() => null))?.size ?? 0;
    return n;
}
/// A file just released by a program that was stopped can stay locked for a moment on Windows.
async function removeSoon(file) {
    for (let i = 0; i < 8; i++) {
        try { await unlink(file); return; } catch (e) { if (e.code === 'ENOENT') return; await sleep(150 * (i + 1)); }
    }
}
/// The separate picture and sound: ".f137.mp4", ".f251-10.webm", ".f140-drc.m4a", ".fhls-1080p.mp4" (kept with yt-dlp's -k).
export const isPartial = (rest, keepStreams = false) => rest.endsWith('.part') || rest.endsWith('.ytdl') || rest.includes('.part-Frag')
    || (!keepStreams && /^\.f([0-9]+(-[A-Za-z0-9]+)?|(hls|dash|http)-[\w-]+)\.[A-Za-z0-9]+$/.test(rest)) || /^\.temp\.[A-Za-z0-9]+$/.test(rest);

/// Removes half-written pieces (finished files are never touched).
async function cleanPartials(m, job) {
    if (!job.basePath) return;
    const keep = (job.opts.extra ?? []).some((a) => a === '-k' || a === '--keep-video');
    for (const f of await workFiles(job)) {
        // a cover image fetched only to be embedded (the user didn't ask to keep it)
        const strayCover = !job.opts.thumb && !(job.opts.extra ?? []).some((a) => /^--write-(all-)?thumbnails?$/.test(a)) && ['.webp', '.jpg', '.png'].includes(f.rest);
        // subtitles fetched for a download that didn't finish (only the ones this download wrote)
        const straySubs = job.state !== 'done' && /^\.[A-Za-z]{2,3}(-[\w-]+)?\.(vtt|srt|srv\d|ttml|json3)$/.test(f.rest) && (await stat(f.file).catch(() => null))?.mtimeMs >= job.startedAt;
        if (isPartial(f.rest, keep) || strayCover || straySubs) await removeSoon(f.file);
    }
    // cancelled mid-download: the video's own (extras) folder goes too, if nothing is in it
    const parent = path.dirname(job.basePath);
    if (hasExtras(job.opts) && job.state !== 'done' && path.resolve(parent) !== path.resolve(jobDir(m, job))) {
        if (!(await readdir(parent).catch(() => ['?'])).length) await rmdir(parent).catch(() => {});
    }
}

/// Everything an attempt that was stopped for its low quality left behind (a short clip may even be finished before it
/// stops). Files from before this run stay.
async function dropStoppedAttempt(m, job) {
    await cleanPartials(m, job);
    for (const f of await workFiles(job)) if (((await stat(f.file).catch(() => null))?.birthtimeMs ?? 0) >= job.startedAt) await removeSoon(f.file);
}

// ---------- waiting ----------

/// Stops a download that no longer makes any progress (no output and no file growing).
function startWatchdog(job) {
    const limit = (Number(env.YTD_STALL_SECS) || 240) * 1000;
    let last = -2, busy = false;
    const t = setInterval(async () => {
        if (busy || !running(job.process)) return;
        busy = true;
        const size = await partialSize(job);
        busy = false;
        if (size !== last) { last = size; job.lastActivity = Date.now(); }
        if (Date.now() - job.lastActivity > limit) {
            clearInterval(t);
            job.stalled = true;
            job.note(`watchdog: nothing happened for ${limit / 1000}s → restarting`);
            const p = job.process;
            stop(job);
            setTimeout(() => killTree(p), 5000);
        }
    }, Math.min(20_000, limit / 3));
    return () => clearInterval(t);
}

/// Waits with a visible countdown. false = the user cancelled meanwhile.
async function pause(m, job, seconds, text) {
    for (let left = seconds; left > 0; left--) {
        if (job.cancelRequested) return false;
        job.detail = text(left);
        m.changed();
        await sleep(1000);
    }
    return !job.cancelRequested;
}
async function waitForNetwork(m, job) {
    while (!m.host.isOnline()) {
        if (job.cancelRequested) return false;
        job.detail = L('אין חיבור לאינטרנט. ההורדה תמשיך לבד כשהחיבור יחזור.', "No internet connection. The download continues by itself once it's back.");
        m.changed();
        await sleep(2000);
    }
    return !job.cancelRequested;
}

// ---------- remedies ----------

/// Next thing to try when yt-dlp couldn't get the video out of the site. false = nothing left.
async function extractionRemedy(m, job) {
    const fix = job.fix;
    if (!fix.updated) {
        fix.updated = true;
        job.detail = L('נכשל. בודק אם יש עדכון ל-yt-dlp ומנסה שוב…', 'Failed. Checking for a yt-dlp update and retrying…');
        m.changed();
        await m.updates.throttledUpdate();
        return true;
    }
    while (fix.extractStep < 3) {
        fix.extractStep++;
        // the client routes only exist on YouTube; IPv4 (step 2) can help anywhere
        if (isYouTube(job.info.url) || fix.extractStep === 2) {
            job.detail = L(`מנסה דרך אחרת (${fix.extractStep} מתוך 3)…`, `Trying another route (${fix.extractStep} of 3)…`);
            return true;
        }
    }
    return false;
}
/// Next thing to try when YouTube offered less quality than the video has. false = nothing left.
async function qualityRemedy(m, job, gap) {
    job.detail = L(`יוטיוב הציע רק ${gap.got}p. מנסה לקבל איכות מלאה…`, `YouTube offered only ${gap.got}p. Trying to get full quality…`);
    m.changed();
    if (!job.fix.updated) { job.fix.updated = true; await m.updates.throttledUpdate(); return true; }
    if (job.fix.extractStep < 2) { job.fix.extractStep++; return true; }
    return false;
}

// ---------- endings ----------

function ended(m, job) { m.bridge?.write(job); m.saveHistory(); m.tellTest(job); m.changed(); }

/// `outdated`: yt-dlp couldn't read the site, which a newer yt-dlp often can.
export function fail(m, job, message, outdated = false) {
    Object.assign(job, { state: 'failed', progress: null, detail: message, outdated });
    job.note(`FAILED: ${message}`);
    if (!job.source) m.updates.afterFailure(outdated);
    ended(m, job);
    m.notify(L('ההורדה נכשלה', 'Download failed'), job.info.title);
}
function markCancelled(m, job) {
    Object.assign(job, { state: 'cancelled', progress: null, detail: L('בוטל', 'Cancelled') });
    ended(m, job);
}

/// The closing line of a successful download: plain "done", or what had to be given up to get there. → [note, warning]
function successNote(m, job) {
    const fix = job.fix, got = job.selectedRes;
    if (fix.acceptLow && got) {
        return [job.qualityUncertain
            ? L(`ירד ב-${got}p. ייתכן שזו האיכות המרבית של הסרטון, וייתכן שיוטיוב מגביל כרגע.`, `Saved at ${got}p. That may be the video's top quality, or YouTube may be limiting right now.`)
            : L(`ירד רק ב-${got}p. יוטיוב לא נותן כרגע את האיכות המלאה. נסה שוב מאוחר יותר.`, `Only ${got}p. YouTube isn't giving full quality right now. Try again later.`), true];
    }
    if (fix.noEmbed && job.opts.embed) return [L('הושלם, בלי תמונת עטיפה', 'Done, without cover art'), false];
    if (fix.noCookies && m.s.cookiesBrowser) return [L('הושלם. לא הצלחתי לקרוא את החשבון מהדפדפן, אז ירד בלעדיו.', "Done. Couldn't read the browser account, so it was downloaded without it."), false];
    return [null, false];
}

/// The description file, written once, from what yt-dlp told about the video.
async function writeInfoFile(job) {
    const d = job.meta, date = job.uploadDate?.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
    if (!job.opts.infoFile || !d || !job.output) return;
    const text = [`URL: ${d.webpage_url ?? job.info.url}`, `Channel: ${d.uploader ?? ''}`, `Date: ${date ?? ''}`, `Views: ${d.view_count ?? ''}`, `Comments: ${d.comment_count ?? ''}`,
                  'Description:', '-'.repeat(40), d.description ?? ''].join('\r\n');
    await writeFile(path.join(path.dirname(job.output), '_info.txt'), '\uFEFF' + text.replace(/\r?\n/g, '\r\n')).catch((e) => job.note(`description file: ${e.message}`));
}

/// Subtitles next to the finished file: YouTube's "iw" is Hebrew to every player as "he", and a clip's subtitles are
/// cut to the clip (the DaVinci panel does that itself, so its files stay whole).
async function tidySubs(job) {
    if (!job.opts.subs || !job.basePath) return;
    for (const f of await workFiles(job)) {
        const lang = /^\.([A-Za-z]{2,3}(?:-[\w-]+)?)\.srt$/.exec(f.rest)?.[1];
        if (!lang || ((await stat(f.file).catch(() => null))?.mtimeMs ?? 0) < job.startedAt) continue;
        try {
            if (job.range && !job.bridgeID && !job.info.isLive) {
                const cut = cutSrt(await readFile(f.file, 'utf8'), job.range[0], job.range[1]);
                if (!cut) { await removeSoon(f.file); continue; }              // nobody speaks in this part
                await writeFile(f.file, cut);
            }
            const he = f.file.replace(/\.iw((?:-[\w-]+)?)\.srt$/, '.he$1.srt');
            if (he !== f.file) await rename(f.file, he);
        } catch (e) { job.note(`subtitles: ${e.message}`); }
    }
}

async function readHead(file) {
    const h = await open(file).catch(() => null), b = Buffer.alloc(1);
    try { await h?.read(b, 0, 1, 0); } catch {} finally { await h?.close(); }
    return b;
}
/// A recording cut short by a crash or a power loss is still on disk as a working file: give it a name that opens.
async function rescueRecording(job) {
    for (const f of await workFiles(job)) {
        if (!f.rest.endsWith('.part') || sizeOf(f.file) < 2048) continue;
        // MPEG-TS starts with a "G"; the other way of recording is MP4
        const ext = (await readHead(f.file))[0] === 0x47 ? 'ts' : 'mp4';
        let n = 1, to;
        do { to = `${stem(job.basePath)} (${L('חלק', 'part')} ${n++}).${ext}`; } while (exists(to));
        for (let i = 0; ; i++) {
            try { await rename(f.file, to); job.note(`kept the earlier recording as ${to}`); break; } catch (e) {
                if (i === 6) { job.note(`couldn't keep the earlier recording: ${e.message}`); break; }
                await sleep(300 * (i + 1));
            }
        }
    }
}

async function finish(m, job, note, warning = false, processExisting = false) {
    if (!job.alreadyExisted && !processExisting) { await tidySubs(job); await writeInfoFile(job); }
    if (wantsUploadDate(job.opts) && exists(job.output) && !job.alreadyExisted) {
        const d = job.uploadDate ?? job.info.uploadDate;
        if (/^\d{8}$/.test(d ?? '')) {
            const t = new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6), 12);
            await utimes(job.output, t, t).catch((e) => job.note(`couldn't set the file's date: ${e.message}`));
        }
    }
    const step = job.opts.ffmpeg;
    if (step && !job.ffDone && (!job.alreadyExisted || processExisting) && job.output) {
        job.ffDone = true;
        job.state = 'processing';
        const r = await runFFmpeg(m, job, step, job.output);
        if (r.out) job.output = r.out;
        else {
            warning = true;
            note = r.cancelled ? L('העיבוד בוטל. נשמר הקובץ המקורי.', 'Processing cancelled. The original file was kept.') : L(`העיבוד ב-ffmpeg נכשל, נשמר הקובץ המקורי: ${r.error}`, `ffmpeg processing failed, the original file was kept: ${r.error}`);
        }
        if (r.out && !step.keepOriginal) await m.host.trash(r.input).catch(() => {});
    }
    const size = sizeOf(job.output ?? '');
    Object.assign(job, { state: 'done', progress: 1, warning, date: new Date(),
                         detail: [note ?? L('הושלם', 'Done'), size ? fileSize(size) : ''].filter(Boolean).join(' · ') });
    await cleanPartials(m, job);          // nothing half-made stays next to the finished file
    job.note(`DONE: ${job.detail}`);
    ended(m, job);
    m.notify(job.source ? L('העיבוד הושלם', 'Processing complete') : L('ההורדה הושלמה', 'Download complete'), job.info.title);
}

/// The ffmpeg step → { out, input }, { cancelled } or { error }. The file it works on isn't touched.
async function runFFmpeg(m, job, step, input, dir = path.dirname(input)) {
    const ff = Tools.find('ffmpeg');
    if (!ff) return { error: L('ffmpeg לא נמצא', 'ffmpeg not found') };
    const base = path.join(dir, path.parse(input).name), ext = step.ext || path.extname(input).slice(1), limit = (step.sizeMB ?? 0) * 1e6;
    let out = `${base} [${step.tag}].${ext}`;
    for (let n = 2; exists(out); n++) out = `${base} [${step.tag}] (${n}).${ext}`;
    const duration = (await probeMedia(input))?.duration ?? expectedDuration(job);
    let lastErr = '', r, plan = step.sizeMB ? sizePlan(step.sizeMB, duration) : null, hw = m.hw, args = step.args;
    if (step.sizeMB && !plan) return { error: L(`הסרטון ארוך מדי בשביל קובץ של ${step.sizeMB} מ״ב`, `the video is too long for a ${step.sizeMB} MB file`) };
    for (let tries = 1; ; tries++) {
        if (plan) args = smallArgs(plan, hw);
        job.detail = L('מעבד עם ffmpeg…', 'Processing with ffmpeg…');
        job.progress = null;
        job.note(`ffmpeg: ${shellJoin(args)} → ${out}`);
        m.changed();
        r = await runProcess(ff, ['-hide_banner', '-nostdin', '-y', '-i', input, ...args, '-progress', 'pipe:1', '-nostats', out], {
            captureOut: false, started: (p) => { job.process = p; if (job.cancelRequested) killTree(p); },
            onLine: (line, isErr) => {
                if (isErr) { if (line.trim()) lastErr = line; return; }
                const us = /^out_time_us=(\d+)/.exec(line);
                if (!us || !(duration > 0)) return;
                const pct = Math.min(1, us[1] / 1e6 / duration);
                job.progress = pct;
                job.detail = L(`מעבד עם ffmpeg · ${Math.floor(pct * 100)}%`, `Processing with ffmpeg · ${Math.floor(pct * 100)}%`);
                m.changed();
            } });
        job.process = null;
        const size = sizeOf(out), ok = r.status === 0 && size >= 512;
        if (job.cancelRequested) break;
        if (ok && plan && size > limit && tries < 6) {              // encoders only aim at a rate: aim lower and do it again
            job.note(`${size} bytes is over the limit of ${limit}`);
            plan = { ...plan, video: Math.floor(plan.video * (limit / size) * 0.95) };
        } else if (ok) return { out, input };
        else {
            job.note(`ffmpeg failed (${r.status}): ${lastErr}`);
            if (plan ? hw === 'cpu' : !step.fallback || args === step.fallback) break;
            hw = 'cpu';                                             // the graphics card's encoder refused this video
            args = step.fallback;
        }
        await removeSoon(out);
    }
    await removeSoon(out);
    if (!job.cancelRequested) return { error: lastErr };
    job.cancelRequested = false;
    return { cancelled: true };
}

/// Work on a file that is already on this computer. The new file goes next to it, or to the downloads folder when that
/// place can't be written to (a camera's card, a network drive).
async function runFile(m, job) {
    Object.assign(job, { state: 'processing', progress: null, errorLine: '', warning: false, fileMissing: false, detail: L('מעבד עם ffmpeg…', 'Processing with ffmpeg…') });
    m.changed();
    if (!exists(job.source)) return fail(m, job, L('הקובץ לא נמצא. הוא הועבר או נמחק.', 'File not found. It was moved or deleted.'));
    let dir = path.dirname(job.source);
    try { const t = path.join(dir, `.ytd-write-test-${randomUUID()}`); await writeFile(t, 'x'); await rm(t, { force: true, maxRetries: 5, retryDelay: 100 }); } catch { dir = jobDir(m, job); await mkdir(dir, { recursive: true }).catch(() => {}); }
    const r = await runFFmpeg(m, job, job.opts.ffmpeg, job.source, dir);
    if (r.cancelled) return markCancelled(m, job);
    if (!r.out) return fail(m, job, L(`העיבוד נכשל: ${r.error}`, `Processing failed: ${r.error}`));
    Object.assign(job, { output: r.out, ffDone: true });
    return finish(m, job, null);
}

/// The text of a video that was asked for without the video: the files yt-dlp left in the work folder become subtitles or
/// a transcript in the downloads folder. Nothing that is already there is replaced. → an error's text, or null.
async function takeText(m, job) {
    const o = job.opts, dir = jobDir(m, job), made = [];
    for (const n of (await readdir(job.workDir)).filter((f) => f.endsWith('.srt')).sort()) {
        let text = await readFile(path.join(job.workDir, n), 'utf8');
        if (job.range) text = cutSrt(text, ...job.range);
        if (o.textFormat === 'txt') text = transcript(text) ?? '';
        if (!text.trim()) continue;
        // ("en-orig" is English; "iw" is Hebrew's old code; Notepad and Excel recognize Hebrew by the mark at the start)
        const m2 = /^(.*)\.([A-Za-z]{2,3}(?:-[\w-]+)?)\.srt$/.exec(n), lang = m2 && '.' + m2[2].replace(/-orig$/, '').replace(/^iw\b/, 'he');
        const name = m2 ? m2[1] : path.parse(n).name, data = o.textFormat === 'txt' ? '\uFEFF' + text.replace(/\r?\n/g, '\r\n') : text;
        for (let i = 1; ; i++) {
            const to = path.join(dir, `${name}${i > 1 ? ` (${i})` : ''}${lang ?? ''}.${o.textFormat}`);
            if (exists(to) && await readFile(to, 'utf8').catch(() => null) !== data) continue;           // another text by that name
            job.alreadyExisted = exists(to);
            await writeFile(to, data);
            made.push(to);
            break;
        }
    }
    job.output = made[0] ?? null;
    return made.length ? null : L('אין כתוביות לסרטון הזה', 'This video has no subtitles');
}

// ---------- one download, from start to end ----------

export async function runJob(m, job) {
    if (job.source) return runFile(m, job);
    try { return await download(m, job); } finally { if (job.workDir) { await rm(job.workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); job.workDir = null; } }
}

async function download(m, job) {
    Object.assign(job, { state: 'running', ffDone: false, errorLine: '', progress: null, warning: false, alreadyExisted: false,
                         needsCookies: false, needsFolder: false, fileMissing: false, qualityUncertain: false,
                         detail: m.updates.updating ? L('ממתין לעדכון yt-dlp…', 'Waiting for yt-dlp update…') : L('מתחבר…', 'Connecting…') });
    job.note(`=== ${job.info.url} | ${job.subtitle}`);
    job.startedAt = Date.now() - 1000;
    m.changed();
    if (job.restored) await m.tidy;
    const problem = await preflight(m, job);
    if (problem) return fail(m, job, problem);

    // Playlist entries don't know their formats; look them up when the choice depends on it
    const o = job.opts, wasLive = job.restored && job.info.isLive, text = o.kind === 'subs';
    if (text) job.workDir = await mkdtemp(path.join(os.tmpdir(), 'ytd-text-'));
    if (wasLive) await rescueRecording(job);
    if (wasLive || text && !o.subTracks || formatsUnknown(job.info) && o.kind === 'video' && o.codec === 'h264' && (o.maxHeight === 0 || o.maxHeight > 1080)) {
        job.detail = L('בודק אילו איכויות זמינות…', 'Checking available qualities…');
        m.changed();
        const res = await m.fetchJSON(job.info.url, { useCookies: cookiesActive(m, job), clientStep: job.fix.extractStep === 1 ? 1 : 0 });
        if (res.obj && res.obj._type !== 'playlist') {
            job.info = videoInfo(res.obj, job.info.url);         // (a stream that ended meanwhile downloads as a regular video)
            job.learn();
        }
    }
    if (text && o.subTracks && !o.subTracks.length) return fail(m, job, L('אין כתוביות לסרטון הזה', 'This video has no subtitles'));
    const from = firstSection(o.extra ?? []), length = job.info.duration;
    if (from != null && length != null && from >= length) {
        return fail(m, job, L(`הקטע שבפרמטרים של "מתקדם" מתחיל ב-${formatTime(from)}, אבל הסרטון נגמר ב-${formatTime(length)}`, `The part in the Advanced parameters starts at ${formatTime(from)}, but the video ends at ${formatTime(length)}`));
    }
    const fix = () => job.fix;
    const renameForOther = () => {        // same name, different video → keep both
        job.nameSuffix = ` (${++job.dupCount + 1})`;
        job.note(`a different video already uses this file name → saving as${job.nameSuffix}`);
        job.output = null;
    };
    let lastError = '';
    for (let attempt = 1; ; attempt++) {
        if (job.cancelRequested) return markCancelled(m, job);
        const yt = Tools.find('yt-dlp');
        if (!yt) return fail(m, job, L('yt-dlp חסר. ייתכן שהאנטי-וירוס מחק אותו.', 'yt-dlp is missing. Your antivirus may have removed it.'));
        if (attempt > 14) return fail(m, job, friendlyError(lastError));          // never loop forever
        Object.assign(job, { state: 'running', progress: null, basePath: null, output: null, stalled: false, lastPP: null,
                             qualityAbort: null, existingFile: null, lastActivity: Date.now(), attemptAt: Date.now() - 20 });
        if (attempt === 1) job.detail = L('מתחבר…', 'Connecting…');
        job.note(`--- attempt ${attempt}: ${describeRemedies(fix())}`);
        m.changed();

        // the signed-in account: a private file for this one run, gone as soon as yt-dlp exits
        let cookies = { args: [], file: null };
        if (cookiesActive(m, job)) {
            cookies = await m.cookieArgs();
            if (job.cancelRequested) { dropCookieFile(cookies.file); continue; }
            if (cookies.error) { job.note(`browser account not readable: ${cookies.error} → continuing without it`); fix().noCookies = true; }
        }
        const hw = o.kind === 'video' && o.codec === 'h264' ? await detectEncoder() : 'cpu';
        const unwatch = startWatchdog(job);
        const r = await runProcess(yt, buildArgs(m, job, { attempt, cookies: cookies.args, hw }),
            { captureOut: false, started: (p) => { job.process = p; if (job.cancelRequested) stop(job); }, onLine: (l, isErr) => handleLine(m, job, l, isErr) });
        unwatch();
        job.process = null;
        dropCookieFile(cookies.file);
        const err = r.err.split('\n').filter((l) => l && !l.startsWith('POST|') && !l.includes('Unknown codec') && !/^\s*WARNING:/.test(l)).join('\n');
        // ("Interrupted by user" after YTD itself stopped yt-dlp isn't what went wrong)
        if (job.existingFile || job.qualityAbort || job.stalled) job.errorLine = ''; else if (err) lastError = err;
        job.note(`exit code ${r.status}`);

        // a mistake in the advanced parameters won't fix itself by retrying: say which one
        if (r.status !== 0 && o.extra?.length) {
            const bad = err.split('\n').find((l) => /yt-dlp\S*: error:|Unsafe conversion|Invalid format specification/.test(l) || (overridesFormat(o) && l.includes('Requested format is not available')));
            if (bad) return fail(m, job, L(`yt-dlp לא קיבל את הפרמטרים המתקדמים: \u2066${bad}\u2069`, `yt-dlp rejected the advanced parameters: ${bad}`));
        }
        if (job.cancelRequested) {
            // stopping a live recording keeps what was recorded so far
            if (job.info.isLive) {
                const { v } = await validate(m, job, false);
                if (v === 'ok') return finish(m, job, L('ההקלטה נשמרה', 'Recording saved'));
                if (v === 'noVideo') return finish(m, job, L('ההקלטה נשמרה, אבל בלי תמונה', 'Recording saved, but without a picture'), true);
                if (v === 'noAudio') return finish(m, job, L('ההקלטה נשמרה, אבל בלי קול', 'Recording saved, but without sound'), true);
            }
            if (job.cancelledByUser) await cleanPartials(m, job);
            return markCancelled(m, job);
        }

        // We stopped it ourselves because a file with this name already exists: look at what it is
        if (!job.qualityAbort && job.existingFile) {
            job.output = job.existingFile;
            job.existingFile = null;
            await cleanPartials(m, job);
            if (job.info.isLive) { renameForOther(); continue; }              // an earlier recording of the same stream: keep both
            const { v } = await validate(m, job, true);
            if (v === 'ok') {
                // an ffmpeg step was asked for: run it on the existing file
                if (o.ffmpeg) return finish(m, job, L('מעובד מהקובץ הקיים', 'Processed from existing file'), false, true);
                job.alreadyExisted = true;
                return finish(m, job, L('הקובץ כבר היה קיים', 'File already existed'));
            }
            if (v === 'otherVideo') { renameForOther(); if (job.dupCount < 200) attempt--; continue; }          // (nothing went wrong: it doesn't count as a try)
            job.note('the existing file is incomplete or damaged → replacing it');
            fix().forceOverwrite = true;
            job.output = null;
            continue;
        }
        // We stopped it ourselves because YouTube offered too little: try to get the real quality
        if (job.qualityAbort) {
            const gap = job.qualityAbort;
            job.qualityAbort = null;
            await dropStoppedAttempt(m, job);
            if (await qualityRemedy(m, job, gap)) continue;
            fix().acceptLow = true;                     // nothing gave more → take the best there was, and say so
            job.qualityUncertain = !gap.certain;
            if (fix().bestStep != null) fix().extractStep = fix().bestStep;
            continue;
        }

        const failure = job.stalled ? 'network' : r.status === 0 ? null : classify(err, job.lastPP);
        if (text && !failure) {
            const problem = await takeText(m, job);
            return problem ? fail(m, job, problem) : finish(m, job, job.alreadyExisted ? L('הקובץ כבר היה קיים', 'File already existed') : null);
        }
        // Judge by the file, not only by the exit code: yt-dlp can report an error after the video itself is safely on
        // disk (a subtitle or cover failed), and can report success for a broken file.
        if (!text && (!failure || (job.output && failure !== 'convert'))) {
            const { v, got, want } = await validate(m, job, false);
            const again = (max, text) => {
                if (fix().validationTries >= max) return false;
                fix().validationTries++;
                fix().forceOverwrite = true;
                job.detail = text;
                m.changed();
                return true;
            };
            if (v === 'ok') {
                if (failure) return finish(m, job, L('הסרטון ירד, אבל חלק מהתוספות נכשלו', 'The video was saved, but some extras failed'), true);
                // nobody stopped it: the stream ended, or the connection to it did
                if (job.info.isLive) return finish(m, job, L('השידור הסתיים או התנתק. ההקלטה נשמרה', 'The stream ended or disconnected. Recording saved'));
                return finish(m, job, ...successNote(m, job));
            }
            if (v === 'otherVideo') { renameForOther(); continue; }
            if (v === 'truncated') {
                const g = formatTime(got), w = formatTime(want);
                job.note(`file is short: ${g} of ${w}`);
                // the same length twice: this is simply how long the video is
                if (fix().lastDuration != null && Math.abs(fix().lastDuration - got) < 1.5) return finish(m, job, ...successNote(m, job));
                fix().lastDuration = got;
                if (again(2, L(`הקובץ ירד חלקי (${g} מתוך ${w}). מוריד שוב…`, `The file came out short (${g} of ${w}). Downloading again…`))) continue;
                return fail(m, job, L(`הקובץ ירד חלקי: ${g} מתוך ${w}`, `The file is incomplete: ${g} of ${w}`));
            }
            if (v === 'corrupt' || v === 'noVideo') {
                job.note('downloaded file is unreadable or has no picture');
                if (again(2, L('הקובץ שירד פגום. מוריד שוב…', 'The downloaded file is damaged. Downloading again…'))) continue;
                return fail(m, job, L('הקובץ שירד פגום', 'The downloaded file is damaged'));
            }
            if (v === 'noAudio') {
                job.note('downloaded file has no sound');
                if (again(1, L('הקובץ ירד בלי אודיו. מוריד שוב…', 'The file came without sound. Downloading again…'))) continue;
                return finish(m, job, L('ירד בלי אודיו', 'Saved without sound'), true);
            }
            if (!failure) lastError = 'yt-dlp finished without producing a file';
        }

        job.progress = null;
        let f = failure ?? 'extraction';
        job.note(`problem: ${f}`);
        if (f === 'unavailable' || f === 'diskFull' || f === 'blocked') return fail(m, job, friendlyError(lastError, f));
        if (f === 'folder') { job.needsFolder = true; return fail(m, job, folderMessage(jobDir(m, job))); }
        if (f === 'nameTooLong') {
            if (!fix().shortName) { fix().shortName = true; continue; }
            return fail(m, job, friendlyError(lastError, f));
        }
        if (f === 'locked') {                 // antivirus and cloud sync let go after a moment
            if (++fix().lockedTries <= 2) {
                if (!await pause(m, job, 5, (s) => L(`הקובץ תפוס על ידי תוכנה אחרת. מנסה שוב בעוד ${s} שניות…`, `Another program is holding the file. Retrying in ${s}s…`))) return markCancelled(m, job);
                continue;
            }
            return fail(m, job, friendlyError(lastError, f));
        }
        if (f === 'auth') {
            if (cookiesActive(m, job)) {
                m.forgetAccount();                 // the next try reads the account anew
                const b = browserName(m.s.cookiesBrowser);
                return fail(m, job, L(`החשבון שמחובר ב-${b} לא נותן גישה לסרטון הזה`, `The account signed in to ${b} doesn't have access to this video`));
            }
            job.needsCookies = true;
            const why = m.cookieProblem ? L(` (החשבון לא נקרא: ${m.cookieProblem})`, ` (the account couldn't be read: ${m.cookieProblem})`) : '';
            return fail(m, job, L('הסרטון דורש התחברות ליוטיוב', 'This video requires signing in to YouTube') + why);
        }
        if (f === 'convert') {
            if (!fix().softwareEncode) {
                fix().softwareEncode = true;
                job.detail = L('ההמרה המהירה נכשלה. מנסה המרה רגילה (איטית יותר)…', 'Fast conversion failed. Trying the regular (slower) one…');
                continue;
            }
            // both encoders failed → better the original than nothing
            const type = convertedTo(job.opts) === 'mkv' ? 'mp4' : 'mkv', original = job.basePath && `${stem(job.basePath)}.${type}`;
            if (exists(original)) {
                job.output = original;
                return finish(m, job, L(`ההמרה ל-H.264 נכשלה. הקובץ נשמר בקודק המקורי (${type.toUpperCase()}).`, `Converting to H.264 failed. Saved in the original codec (${type.toUpperCase()}).`), true);
            }
            return fail(m, job, friendlyError(lastError, f));
        }
        if (f === 'postprocess') {
            if (!fix().cleanRetry) { fix().cleanRetry = true; fix().forceOverwrite = true; continue; }
            return fail(m, job, friendlyError(lastError, f));
        }
        if (f === 'offline' || f === 'network') {
            if (!await waitForNetwork(m, job)) return markCancelled(m, job);
            const wait = [3, 8, 20, 40][fix().networkTries++];
            if (wait) {
                if (!await pause(m, job, wait, (s) => L(`החיבור נפל. ממשיך מאותה נקודה בעוד ${s} שניות…`, `Connection dropped. Resuming in ${s}s…`))) return markCancelled(m, job);
                continue;
            }
            if (fix().extractStep < 2) { fix().extractStep = 2; continue; }      // last idea: IPv4 only
            return fail(m, job, friendlyError(lastError, f));
        }
        if (f === 'rateLimited') {
            const wait = [20, 60, 120][fix().rateTries++];
            if (wait) {
                if (!await pause(m, job, wait, (s) => L(`יוטיוב מגביל זמנית את ההורדות. מנסה שוב בעוד ${s} שניות…`, `YouTube is limiting downloads for now. Retrying in ${s}s…`))) return markCancelled(m, job);
                continue;
            }
        }
        // rateLimited (out of patience), cookies, embed, botCheck, extraction
        if (f === 'cookies' && cookiesActive(m, job)) { fix().noCookies = true; continue; }     // most videos don't need the account
        if (f === 'embed' && !fix().noEmbed) {
            fix().noEmbed = true;
            job.detail = L('מסיים בלי תמונת עטיפה…', 'Finishing without cover art…');
            continue;
        }
        if (await extractionRemedy(m, job)) continue;
        if ((f === 'botCheck' || f === 'rateLimited') && !cookiesActive(m, job)) {
            job.needsCookies = true;
            return fail(m, job, L('יוטיוב חוסם כרגע הורדות בלי התחברות. התחבר דרך הדפדפן ונסה שוב.', 'YouTube is blocking downloads without a sign-in right now. Sign in through your browser and retry.'), true);
        }
        return fail(m, job, friendlyError(lastError, f), true);
    }
}
