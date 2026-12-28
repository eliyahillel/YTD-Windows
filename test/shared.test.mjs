// Runs shared/cases.json: the logic both apps must agree on. The file is a copy; the original is in the Mac app's folder
// (../YTD/shared), whose Tests/shared_cases.swift runs the same cases. Edit it there and run ../YTD/sync.mjs.
// A case is { fn, in, out }. Where the systems really differ, "mac" and "win" replace "out" and "why" says why.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Lang } from '../src/core/lang.js';
import * as A from '../src/core/advanced.js';
import * as I from '../src/core/info.js';
import * as O from '../src/core/options.js';
import * as T from '../src/core/text.js';
import { classify, friendlyError } from '../src/core/errors.js';
import { cutSrt, transcript } from '../src/core/srt.js';
import { fitReport, redact } from '../src/core/report.js';

const data = mkdtempSync(path.join(os.tmpdir(), 'ytd-shared-'));
Object.assign(process.env, { YTD_TEST: '1', YTD_DATA: data });
const { isYouTubeHost } = await import('../src/main/cookies.js');
const { Job } = await import('../src/main/job.js');
const { decodeNotes, notesBetween } = await import('../src/main/updates.js');
test.after(() => rmSync(data, { recursive: true, force: true }));

const options = ({ extra, ...o } = {}) => O.newOptions({ ...o, ...(extra != null && { extra: A.parseYtdlpArgs(extra).args }) });
const video = (json) => I.videoInfo(json ?? {}, 'https://example.com/v');
/// The encoder is each computer's own; everything around it is shared.
const encoderAside = (a) => a.map((x) => x.replace(A.enc('h264', 'cpu').join(' '), '{encoder}'));

/// The app's answers, as JSON values.
const fns = {
    parseTypedTime: T.parseTypedTime, parseTime: T.parseTime, fieldTime: T.fieldTime, formatTime: T.formatTime,
    isNewer: ([a, b]) => T.isNewer(a, b), normalizeLink: T.normalizeLink, isYouTubeHost,
    linksIn: T.linksIn, matchesSearch: ([q, t]) => T.matchesSearch(q, t), languageName: ({ code }) => T.languageName(code),
    transcript, audioLanguages: I.audioLanguages, subtitleChoices: ({ manual = [], automatic = [], language = null }) => I.subtitleChoices(manual, automatic, language),
    networkArgs: (t) => O.networkArgs(A.parseYtdlpArgs(t).args), sizePlan: ([mb, s]) => A.sizePlan(mb, s), sizeLimit: A.sizeLimit,
    forOneVideo: (t) => A.forOneVideo(A.parseYtdlpArgs(t).args), withoutFixedName: (t) => A.withoutFixedName(A.parseYtdlpArgs(t).args),
    withNameSuffix: ([t, x]) => A.withNameSuffix(A.parseYtdlpArgs(t).args, x), firstSection: (t) => A.firstSection(A.parseYtdlpArgs(t).args),
    smallArgs: ([mb, s]) => A.smallArgs(A.sizePlan(mb, s), 'cpu'),
    redact: ({ text, home }) => redact(text, home ?? null), fitReport: ({ text, max }) => fitReport(text, max),
    fileSize: ({ bytes }) => T.fileSize(bytes), qualityLabel: T.qualityLabel, heightLabel: T.heightLabel,
    classify: ([err, pp]) => classify(err, pp ?? null), friendlyError: ({ err }) => friendlyError(err),
    shellSplit: A.shellSplit,
    parseYtdlpArgs: (t) => { const { args, removed, link } = A.parseYtdlpArgs(t); return { args, removed, link: link ?? null }; },
    splitCommand: (t) => { const { params, link } = A.splitCommand(t); return { params, link: link ?? null }; },
    parseFFmpegArgs: (t) => { const { args, ext } = A.parseFFmpegArgs(t); return { args, ext: ext ?? null }; },
    overridesFormat: (extra) => O.overridesFormat(options({ extra })), overriddenExtension: (extra) => O.overriddenExtension(options({ extra })), changesLength: (extra) => O.changesLength(options({ extra })),
    optionArgs: ({ live, softwareEncode, ...o }) => encoderAside(O.optionArgs(options(o), { isLive: !!live, softwareEncode: !!softwareEncode })),
    optionsSummary: ({ lang, ...o }) => O.optionsSummary(options(o)),
    pickSubtitleTracks: ({ manual = [], automatic = [] }) => I.pickSubTracks(manual, automatic),
    clipSubtitles: ({ srt, from, to }) => cutSrt(srt, from, to ?? null) || null,
    videoInfo: (json) => { const v = video(json); return { title: v.title, uploader: v.uploader, duration: v.duration, maxHeight: v.maxHeight, heights: v.heights, maxH264: v.maxH264, codecs: v.codecMax, fps: v.fps,
        chapters: v.chapters.map((c) => c.title), live: v.isLive, hasAudio: v.hasAudio, formats: v.formatRows.map((r) => r.id), degraded: I.looksDegraded(v) }; },
    expectedRes: ({ video: v, cap = 0, h264Native = false, converting = false }) => I.expectedRes(video(v), cap, h264Native, converting),
    recordsInMpegts: ({ video: v, options: o }) => I.recordsInMpegts(video(v), options(o)),
    playlist: (json) => { const p = I.playlistInfo(json); return p && { title: p.title, folder: p.folderName, entries: p.entries.map((e) => e.title) }; },
    channelTab: (json) => I.channelTab(json),
    clipName: ({ from, to, chapter }) => Object.assign(new Job(video(), options(), [from ?? 0, to ?? null]), { rangeName: chapter ?? null }).rangeFileLabel,
    catalog: ({ id, value }) => { const o = A.ytdlpCatalog.find((x) => x.id === id); return o && A.hebrewToo(o.build(value)); },
    recipe: ({ id, kind, audioFormat }) => { const r = A.ffRecipes.find((x) => x.id === id), m = r?.make(kind, audioFormat ?? 'mp3', 'cpu'); return m ? { args: m.args, ext: m.ext, tag: r.tag } : null; },
    newNotes: ({ versions, after, upTo }) => notesBetween(decodeNotes(JSON.stringify({ versions: versions.map((version) => ({ version, items: [] })) })), after ?? null, upTo).map((v) => v.version),
};
const answer = (fn, x) => { Lang.hebrew = x?.lang !== 'en'; return JSON.parse(JSON.stringify(fns[fn](x) ?? null)); };

const cases = JSON.parse(readFileSync(new URL('../shared/cases.json', import.meta.url), 'utf8'));
// for making new cases: write this app's answers instead of comparing (see ../YTD/sync.mjs)
if (process.env.YTD_CASES_OUT) writeFileSync(process.env.YTD_CASES_OUT, JSON.stringify(cases.map((c) => (fns[c.fn] ? answer(c.fn, c.in) : '?'))));
else for (const [fn, list] of Map.groupBy(cases, (c) => c.fn)) test(`the same as on the Mac: ${fn}`, () => {
    for (const c of list) assert.deepEqual(answer(fn, c.in), 'win' in c ? c.win : c.out, `${fn} ${JSON.stringify(c.in).slice(0, 200)}`);
});
