// Pure text helpers: times, links, versions, sizes. Shared by the app, its windows and the tests.
import { Lang } from './lang.js';

// ---------- versions ----------

/// "1.0.10" is newer than "1.0.9"; also handles dates like "2026.12.12" vs "2026.02.04".
export function isNewer(a, b) {
    const n = (v) => String(v).split('.').filter(Boolean).map((p) => (/^\d+$/.test(p) ? Number(p) : 0));
    const x = n(a), y = n(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const p = x[i] ?? 0, q = y[i] ?? 0;
        if (p !== q) return p > q;
    }
    return false;
}

// ---------- times ----------

/// "1m30s", "1:30", "90" (seconds) → seconds, or null. Used for `?t=` in links. Nothing lasts a thousand hours.
export function parseTime(raw) { const t = readTime(raw); return t != null && t <= 3.6e6 ? t : null; }
function readTime(raw) {
    const s = String(raw).replace(/ /g, '').toLowerCase();
    if (!s) return null;
    if (/^([0-9]+(\.[0-9]+)?[hms])+$/.test(s)) {
        let total = 0;
        for (const m of s.matchAll(/([0-9]+(?:\.[0-9]+)?)([hms])/g)) total += Number(m[1]) * { h: 3600, m: 60, s: 1 }[m[2]];
        return total;
    }
    if (/^[0-9]+(\.[0-9]+)?(:[0-9]+(\.[0-9]+)?){0,2}$/.test(s)) return s.split(':').reduce((t, p) => t * 60 + Number(p), 0);
    return null;
}

/// A clip time as the user types it. Digits only read like a clock without the colons:
/// "12" → 0:12, "145" → 1:45, "13000" → 1:30:00. Anything else as `parseTime`.
export function parseTypedTime(raw) {
    const s = String(raw).replace(/ /g, '');
    if (/^[0-9]+$/.test(s)) {
        const d = s.padStart(6, '0');
        const t = Number(d.slice(0, -4)) * 3600 + Number(d.slice(-4, -2)) * 60 + Number(d.slice(-2));
        return t <= 3.6e6 ? t : null;
    }
    return parseTime(raw);
}

const p2 = (n) => String(n).padStart(2, '0');

/// How a clip time is shown in its field: 00:12, 01:45, 1:30:00 (fractions of a second are kept).
export function fieldTime(t) {
    t = Math.round(t * 1000) / 1000;
    const whole = Math.floor(t), h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), sec = whole % 60;
    let out = h > 0 ? `${h}:${p2(m)}:${p2(sec)}` : `${p2(m)}:${p2(sec)}`;
    const frac = t - whole;
    if (frac >= 0.0005) out += frac.toFixed(3).replace(/0+$/, '').slice(1);
    return out;
}

export function formatTime(t) {
    const s = Math.round(t), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h > 0 ? `${h}:${p2(m)}:${p2(sec)}` : `${m}:${p2(sec)}`;
}

/// A clip's two fields → [start, end|null] in seconds, or null if invalid. Empty start = 0, empty end = till the end.
export function parseRange(r) {
    let s = 0;
    if (r.start.trim()) { s = parseTypedTime(r.start); if (s == null) return null; }
    const e = r.end.trim();
    if (!e || e.toLowerCase() === 'inf') return [s, null];
    const ev = parseTypedTime(e);
    return ev == null || ev <= s ? null : [s, ev];
}

// ---------- labels ----------

export function qualityLabel(h) { return h >= 2160 ? '4K' : h >= 1440 ? '1440p' : `${h}p`; }
export function heightLabel(h) { return h >= 2160 ? `${h}p · 4K` : h >= 1440 ? `${h}p · 2K` : `${h}p`; }

/// "240 KB" / "240 ק״ב" in the app's language, not the system's (decimal units, like the Mac app).
export function fileSize(bytes) {
    const units = Lang.hebrew ? ['בייט', 'ק״ב', 'מ״ב', 'ג״ב', 'ט״ב'] : ['bytes', 'KB', 'MB', 'GB', 'TB'];
    let v = Math.max(0, bytes), i = 0;
    while (v >= 999.5 && i < units.length - 1) { v /= 1000; i++; }
    const digits = i < 2 ? 0 : i === 2 ? 1 : 2;
    return `${Number(v.toFixed(digits))} ${units[i]}`;
}

/// "אנגלית" for "en", in the app's language.
export function languageName(code) {
    const c = String(code).replace(/-orig$/, '');
    try { return new Intl.DisplayNames([Lang.hebrew ? 'he' : 'en'], { type: 'language' }).of(c) ?? c; } catch { return c; }
}

// ---------- links ----------

export function looksLikeURL(s) { return /^https?:\/\//.test(s) && !/[ \n]/.test(s); }
export function isYouTube(url) { return url.includes('youtube.com') || url.includes('youtu.be'); }

/// Pulls a usable link out of whatever was pasted: text around it, a missing "https://", a bare channel address.
export function normalizeLink(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return null;
    let l = /https?:\/\/[^\s<>"']+/.exec(text)?.[0] ?? null;
    if (!l && !/[ \n]/.test(text) && /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+\/\S+$/.test(text)) l = 'https://' + text;
    if (!l) return null;
    while (l && '.,;)]>'.includes(l.at(-1))) l = l.slice(0, -1);
    // A channel's home page lists tabs, not videos → go straight to its videos
    const home = /^https?:\/\/(?:www\.|m\.)?youtube\.com\/(@[^/?#]+|(?:channel|c|user)\/[^/?#]+|[^/?#]+)(?:\/featured)?\/?(?:[?#].*)?$/.exec(l)?.[1];
    if (home && !youtubePages.has(home.toLowerCase())) l = `https://www.youtube.com/${home}/videos`;
    return l;
}
/// The same video, however its link is written (youtu.be/…, shorts/…, with a time or a list): one key.
export const videoKey = (l) => { const id = /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/.exec(l)?.[1]; return id ? 'youtube ' + id : l; };
/// Every link in a text, in order, each video once. A text with one link gives what `normalizeLink` gives.
export function linksIn(raw) {
    // the same text twice in a row, whatever it ends with ("…/https://…"); links that were pasted one right after the other, or with only a comma between them
    const text = String(raw ?? '').trim().replace(/^(https?:\/\/\S+?)(?:\s*\1)+$/, '$1').replace(/[,;|](?=https?:\/\/)/g, ' ').replace(/([A-Za-z0-9_-])(?=https?:\/\/)/g, '$1 '), seen = new Set();
    const found = (text.match(/https?:\/\/[^\s<>"']+|(?<!\S)(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/[^\s<>"']+/g) ?? []).map(normalizeLink);
    return (found.length ? found : [normalizeLink(text)]).filter((l) => l && !seen.has(videoKey(l)) && seen.add(videoKey(l)));
}
/// The link field went from `before` to `after`: was the link that is already there pasted into it again (after it, before it or
/// in the middle of it)? → what was pasted, which is all the field should hold; null = something else was typed or pasted.
export function pastedAgain(before, after) {
    const n = after.length - before.length, keys = linkKeys(before);
    if (n <= 0 || !keys) return null;
    for (let k = 0; k <= before.length && after.startsWith(before.slice(0, k)); k++) {
        if (after.slice(k + n) !== before.slice(k)) continue;
        const pasted = after.slice(k, k + n).trim();
        if (pasted === before.trim() || (pasted.split(/\s+/).every(looksLikeURL) && linkKeys(pasted) === keys)) return pasted;
    }
    return null;
}
/// Which videos a text's links lead to, to compare two texts ("" = none).
export const linkKeys = (text) => linksIn(text).map(videoKey).join('\n');
/// First words of YouTube addresses that aren't a channel's old-style name (youtube.com/SomeChannel).
const youtubePages = new Set(['watch', 'playlist', 'shorts', 'live', 'feed', 'results', 'embed', 'v', 'e', 'clip', 'hashtag', 'gaming', 'music', 'movies',
    'premium', 'account', 'attribution_link', 'redirect', 'source', 'channel', 'c', 'user', 'post', 'oembed', 'news', 'sports', 'learning', 'podcasts', 'about']);
/// Links to lists can take minutes to read (a channel with thousands of videos).
export const isListLink = (u) => /youtube\.com\/(@|channel\/|c\/|user\/|playlist)|\/videos$/.test(u);

// ---------- searching the list ----------

/// Every word of the search is somewhere in the text. Letter case, vowel points and quote marks don't matter.
export function matchesSearch(query, text) {
    const plain = (s) => s.toLowerCase().replace(/[\u05BE\u2010-\u2015-]/g, ' ').replace(/[\u0591-\u05C7"'`\u05F3\u05F4\u2018-\u201F]/g, '');
    const t = plain(text);
    return plain(query).split(/\s+/).every((w) => t.includes(w));
}

/// The part of a text that plain ASCII names can carry, with "_" for the rest ("" when nothing is left).
export const asciiName = (s, max = 60) => String(s ?? '').normalize('NFKD').replace(/[^A-Za-z0-9.()-]+/g, '_').replace(/_{2,}/g, '_').slice(0, max).replace(/^[_.]+|[_.]+$/g, '');

/// Characters Windows doesn't allow in a file or folder name, and names it reserves for devices.
export function safeName(s, max = 80, fallback = 'Untitled') {
    let t = String(s ?? '').replace(/[\/:\\?%*|"<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
    t = [...t].slice(0, max).join('').replace(/[. ]+$/, '');       // Windows drops trailing dots and spaces
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(t)) t = '_' + t;
    return t || fallback;
}
