// What yt-dlp tells about a video or a playlist, reduced to what YTD uses. Plain data, safe to send to a window.
import { L } from './lang.js';
import { looksLikeURL, safeName } from './text.js';
import { codecFamily, needsConversion, overridesFormat } from './options.js';

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const str = (v) => (typeof v === 'string' ? v : null);

/// One row of a video's format table.
function formatRow(f) {
    if (!f.format_id) return null;
    const vc = f.vcodec ?? '', ac = f.acodec ?? '';                 // missing = the site doesn't say; "none" = there is none
    if (vc === 'none' && ac === 'none') return null;                 // storyboards and the like
    if ((f.protocol || '').includes('mhtml')) return null;
    const w = num(f.width) || 0, h = num(f.height) || 0, fps = Math.round(num(f.fps) || 0);
    const hdr = f.dynamic_range && f.dynamic_range !== 'SDR' ? f.dynamic_range : null;
    return { id: f.format_id, ext: f.ext ?? '', res: vc === 'none' ? null : w && h ? `${w}×${h}` : (f.resolution ?? ''), fps: fps || null,
             vcodec: vc === 'none' ? '' : vc.split('.')[0], acodec: ac === 'none' ? '' : ac.split('.')[0],
             kbps: num(f.tbr) != null ? Math.round(f.tbr) : null, size: num(f.filesize) ?? num(f.filesize_approx),
             note: [f.format_note, hdr].filter(Boolean).join(' · '),
             kind: vc === 'none' ? 'audio' : ac === 'none' ? 'video' : 'both' };
}

/// One Hebrew and one English track: the creator's own before an automatic one, the plain language before a regional one.
export function pickSubTracks(manual, automatic) {
    return [['he', 'iw'], ['en']].map((codes) => {
        const from = (list) => list.find((l) => codes.includes(l)) ?? list.find((l) => codes.some((c) => l.startsWith(c + '-')));
        return from(manual) ?? from(automatic);
    }).filter(Boolean);
}

const langBase = (l) => { const b = String(l ?? '').toLowerCase().split('-')[0]; return b === 'iw' ? 'he' : b; };

/// The languages the video can be heard in, the original first. Empty when there is nothing to choose.
export function audioLanguages(formats) {
    const rank = new Map();
    for (const f of formats) {
        const l = str(f.language);
        if (!l || !/^[A-Za-z0-9-]+$/.test(l) || f.acodec === 'none') continue;
        rank.set(l, Math.max(rank.get(l) ?? -Infinity, num(f.language_preference) ?? -1));
    }
    const list = [...rank.keys()].sort((a, b) => rank.get(b) - rank.get(a) || (a < b ? -1 : 1));
    // (an original in "en-US" is also in some formats as plain "en": the same sound)
    const others = list.slice(1).filter((l) => l !== list[0].split('-')[0]);
    return others.length ? [list[0], ...others] : [];
}

/// The subtitles to choose from when only the text is wanted → [{ code, auto }], the best first: in the video's own
/// language, then the creator's others (Hebrew and English first), then YouTube's automatic Hebrew and English.
export function subtitleChoices(manual, automatic, language) {
    const own = manual.filter((l) => l !== 'live_chat'), orig = automatic.find((l) => l.endsWith('-orig')), spoken = langBase(language ?? orig), list = [];
    const add = (code, auto) => { if (code && !list.some((x) => x.code === code || (auto && langBase(x.code) === langBase(code)))) list.push({ code, auto }); };
    if (spoken) {
        add(own.find((l) => l === language) ?? own.find((l) => langBase(l) === spoken), false);
        if (!list.length) add(orig ?? automatic.find((l) => langBase(l) === spoken), true);
    }
    for (const l of [...pickSubTracks(own, []), ...own]) add(l, false);
    for (const l of pickSubTracks([], automatic)) add(l, true);
    return list;
}

const blank = { uploader: '', duration: null, thumbnail: null, maxHeight: null, heights: [], maxH264: 100_000, codecMax: {}, fps: null,
                id: null, chapters: [], liveStatus: null, isLive: false, hasAudio: null, videoFormatCount: 0, formatRows: [],
                clientStep: 0, uploadDate: null, subTracks: null, idIsFileName: false, audioLangs: [], subChoices: null };

/// Resolutions are the short side, the way YouTube names them: 1080 = "1080p", also for vertical videos.
export function videoInfo(json, url) {
    const formats = Array.isArray(json.formats) ? json.formats : [];
    const hs = new Set(), codecMax = {};
    let h264 = 0, count = 0, topFps = 0;
    for (const f of formats) {
        const h = num(f.height);
        if (!f.vcodec || f.vcodec === 'none' || !h) continue;
        const res = num(f.width) ? Math.min(f.width, h) : h;
        count++;
        hs.add(res);
        topFps = Math.max(topFps, num(f.fps) || 0);
        const fam = codecFamily(f.vcodec);
        if (fam) codecMax[fam] = Math.max(codecMax[fam] || 0, res);
        if (fam === 'h264') h264 = Math.max(h264, res);
    }
    const manual = Object.keys(json.subtitles ?? {}), automatic = Object.keys(json.automatic_captions ?? {});
    const heights = [...hs].sort((a, b) => b - a);
    const maxHeight = heights[0] ?? num(json.height);
    return { ...blank, url, title: str(json.title) ?? L('ללא שם', 'Untitled'), uploader: str(json.uploader) ?? str(json.channel) ?? '',
             duration: num(json.duration), thumbnail: str(json.thumbnail), heights, maxHeight,
             maxH264: count ? h264 : (maxHeight ?? 100_000),       // no codec info: assume what the site serves is compatible
             codecMax, fps: topFps > 0 ? Math.round(topFps) : null, id: str(json.id),
             chapters: (json.chapters || []).filter((c) => num(c.start_time) != null && num(c.end_time) > c.start_time)
                 .map((c) => ({ title: str(c.title) ?? '', start: c.start_time, end: c.end_time })),
             liveStatus: str(json.live_status), isLive: json.live_status === 'is_live', idIsFileName: json.extractor_key === 'Generic',
             hasAudio: formats.length ? formats.some((f) => (f.acodec ?? 'none') !== 'none') : null,
             videoFormatCount: count, formatRows: formats.map(formatRow).filter(Boolean), uploadDate: str(json.upload_date),
             audioLangs: audioLanguages(formats),
             subTracks: { all: pickSubTracks(manual, automatic), own: pickSubTracks(manual, []) }, subChoices: subtitleChoices(manual, automatic, str(json.language)) };
}

/// A video listed inside a playlist: we know its name and link, not yet its formats.
function playlistEntry(e) {
    const u = str(e?.url) ?? str(e?.webpage_url), t = str(e?.title);
    if (!u || !looksLikeURL(u) || !t || t.startsWith('[Private video]') || t.startsWith('[Deleted video]')) return null;
    if (e.ie_key === 'YoutubeTab' || e._type === 'playlist') return null;       // a list inside a list, not a video
    return { ...blank, url: u, title: t, uploader: str(e.uploader) ?? str(e.channel) ?? '', duration: num(e.duration),
             thumbnail: str(e.thumbnails?.at?.(-1)?.url) ?? str(e.thumbnail), id: str(e.id), liveStatus: str(e.live_status),
             isLive: e.live_status === 'is_live' };
}

/// A channel's home page lists its tabs, each one a list of its own → the link of its videos.
export function channelTab(json) {
    if (json._type !== 'playlist' || !json.entries?.length || !json.entries.every((e) => e?._type === 'playlist' && !e.entries)) return null;
    const links = json.entries.map((e) => str(e.webpage_url) ?? str(e.url)).filter(Boolean);
    return links.find((l) => /\/videos\/?$/.test(l)) ?? links[0] ?? null;
}

export function playlistInfo(json) {
    if (json._type !== 'playlist') return null;
    const title = str(json.title) ?? L('פלייליסט', 'Playlist');
    // a channel's home page lists its tabs, each with videos of its own: take the videos, each once
    const flat = (json.entries || []).flatMap((e) => (e?._type === 'playlist' ? e.entries ?? [] : [e])), seen = new Set();
    const entries = flat.map(playlistEntry).filter((e) => e && !seen.has(e.url) && seen.add(e.url));
    return entries.length ? { title, entries, folderName: safeName(title, 80, 'Playlist') } : null;
}

/// A link whose details haven't been read yet.
export const linkInfo = (url) => ({ ...blank, url, title: url.replace(/^https?:\/\/(www\.)?/, '') });
/// A file that is already on this computer.
export const fileInfo = (f) => ({ ...blank, url: f.path, title: f.name.replace(/\.[^.]+$/, ''), duration: f.duration, id: null });

/// A download restored from the saved list.
export function historyInfo(h) {
    return { ...blank, url: h.url, title: h.title, uploader: h.uploader ?? '', duration: h.pending?.duration ?? null, isLive: !!h.pending?.live, idIsFileName: !!h.idIsFileName,
             thumbnail: h.thumbnail ?? null, id: h.videoID ?? null };
}

/// YouTube sometimes hands out a crippled list (one 360p stream) instead of the real one.
export const looksDegraded = (i) => i.videoFormatCount > 0 && i.videoFormatCount <= 2 && (i.maxHeight ?? 0) <= 360;
/// True when formats weren't loaded yet (playlist entries, restored downloads).
export const formatsUnknown = (i) => !i.heights.length && !Object.keys(i.codecMax).length;

/// May a live stream be written as MPEG-TS while it is recorded? Only when the picture will be H.264.
export function recordsInMpegts(i, o) {
    const cm = i.codecMax, have = Object.keys(cm);
    if (!have.length || o.kind !== 'video') return true;
    if (overridesFormat(o)) return have.length === 1 && have[0] === 'h264';
    return o.codec === 'h264' ? !needsConversion(o) : cm[o.codec] == null && cm.h264 === i.maxHeight;
}

/// The resolution a download with these choices should come out at.
export function expectedRes(i, cap, h264Native, converting) {
    if (!i.heights.length) return null;
    const pool = h264Native ? i.heights.filter((h) => h <= i.maxH264) : i.heights;
    if (!pool.length) return null;
    let limit = cap === 0 ? Infinity : cap;
    if (converting) limit = Math.min(limit, 2160);
    const fits = pool.filter((h) => h <= limit);
    return fits.length ? Math.max(...fits) : Math.min(...pool);
}

/// Is it the same video, going by its link or its id? Ids mean something only within one site.
export function sameVideoLink(a, b) {
    const site = (u) => { try { return new URL(u).hostname.replace(/^(www|m)\./, ''); } catch { return u; } }, yt = (u) => /(^|\.)(youtube\.com|youtu\.be)$/.test(site(u));
    if (a.url === b.url) return true;
    return !!a.id && a.id === b.id && !a.idIsFileName && !b.idIsFileName && (site(a.url) === site(b.url) || (yt(a.url) && yt(b.url)));
}

/// The codec the site serves at its best quality (at equal resolution: AV1, then VP9, then H.264, like yt-dlp).
export function originalCodec(i) {
    const vals = Object.values(i?.codecMax ?? {});
    if (!vals.length) return null;
    const top = Math.max(...vals);
    return ['av1', 'vp9', 'h264'].find((c) => i.codecMax[c] === top);
}
