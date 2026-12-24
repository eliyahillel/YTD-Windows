// The quality pills: one pill (audio format) that splits into two (resolution + codec) like a drop.
// Both backgrounds are drawn in one blurred and thresholded layer, so as the second pill leaves the first they stay
// joined by a stretching neck that snaps, then settle apart. Same stages and timing as the Mac app.
import { html, Icon, act, useEffect, useLayoutEffect, useRef } from './kit.js';
import { L } from '../core/lang.js';
import { heightLabel, qualityLabel } from '../core/text.js';
import { CODECS, audioTitle, codecTitle, textTitle } from '../core/options.js';
import { originalCodec } from '../core/info.js';

const H = 30, GAP = 10, DURATION = 550;
const clamp = (v, a = 0, b = 1) => Math.min(Math.max(v, a), b);

/// cubic-bezier(0.45, 0, 0.4, 1): one curve for the whole move (easing each stage too made the end sluggish).
function ease(t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let u = t;
    for (let i = 0; i < 8; i++) {
        const x = 3 * (1 - u) ** 2 * u * 0.45 + 3 * (1 - u) * u ** 2 * 0.4 + u ** 3 - t;
        const dx = 3 * (1 - u) ** 2 * 0.45 + 6 * (1 - u) * u * (0.4 - 0.45) + 3 * u ** 2 * 0.6;
        u -= x / (dx || 1);
    }
    return 3 * (1 - u) * u ** 2 + u ** 3;
}

/// Where everything is when the split is at `s` (0 = one pill, 1 = two). Pure, so its frames can be checked.
export function geometry(s, wRes, wCodec, wAud) {
    const full = wRes + GAP + wCodec, t1 = clamp(s / 0.45), t2 = clamp((s - 0.45) / 0.55);
    const stretched = wAud + (full * 0.94 - wAud) * t1;
    const pull = 16 * Math.sin(Math.PI * t2);                    // the halves pull past their places, then settle back
    const wA = Math.max(stretched + (wRes - stretched) * t2 - pull, 1);
    const x = stretched * 0.5 + (wRes + GAP - stretched * 0.5) * t2 + pull, right = stretched + (full - stretched) * t2;
    const thin = 1 - 0.1 * t1 * (1 - t2) - 0.12 * Math.sin(Math.PI * t2);
    return { wA, x, wB: Math.max(right - x, 1), h: H * thin, total: Math.max(wA, right),
             res: clamp((s - 0.6) / 0.3), aud: clamp((0.3 - s) / 0.25), codec: clamp((s - 0.7) / 0.3) };
}

export function codecLabel(c, info) {
    const cm = info?.codecMax ?? {};
    if (!Object.keys(cm).length) return codecTitle[c];
    return cm[c] == null ? L(`${codecTitle[c]} · לא זמין בסרטון הזה`, `${codecTitle[c]} · not available for this video`) : `\u2066${codecTitle[c]} ≤ ${qualityLabel(cm[c])}\u2069`;
}

export function FormatPills({ st }) {
    const { info, settings: s } = st, video = s.kind === 'video';
    const text = useRef(false);                         // what the one pill is about (it stays so while it splits)
    if (!video) text.current = s.kind === 'subs';
    const root = useRef(), at = useRef(video ? 1 : 0), shown = useRef(null), raf = useRef(0);

    const draw = () => {
        const el = root.current;
        if (!el) return;
        const w = [...el.querySelectorAll('.measure')].map((m) => Math.ceil(m.getBoundingClientRect().width) + 28);
        const g = geometry(at.current, ...w), rtl = document.documentElement.dir === 'rtl';
        const place = (x, width) => (rtl ? g.total - x - width : x);
        el.style.width = g.total + 'px';
        const [a, b] = el.querySelectorAll('rect'), y = 10 + (H - g.h) / 2;
        for (const [r, x, width] of [[a, 0, g.wA], [b, g.x, at.current > 0.01 ? g.wB : 0]]) {
            r.setAttribute('x', place(x, width) + 10); r.setAttribute('width', width); r.setAttribute('y', y); r.setAttribute('height', g.h);
        }
        const set = (i, x, width, o) => Object.assign(el.querySelectorAll('.pill')[i].style, { transform: `translateX(${place(x, width)}px)`, width: width + 'px', opacity: o, visibility: o > 0.02 ? 'visible' : 'hidden' });
        set(0, 0, g.wA, g.res); set(1, g.x, g.wB, g.codec); set(2, 0, g.wA, g.aud);
    };
    useLayoutEffect(() => {
        const to = video ? 1 : 0;
        if (shown.current === null || shown.current === to || matchMedia('(prefers-reduced-motion: reduce)').matches) {
            if (shown.current !== to) at.current = to;
            shown.current = to;
            if (!raf.current) draw();
            return;
        }
        shown.current = to;
        const from = at.current, t0 = performance.now();
        cancelAnimationFrame(raf.current);
        const step = (now) => {
            const t = clamp((now - t0) / DURATION);
            at.current = from + (to - from) * ease(t);
            draw();
            raf.current = t < 1 ? requestAnimationFrame(step) : 0;
        };
        raf.current = requestAnimationFrame(step);
    });
    useEffect(() => { document.fonts?.ready.then(draw); window.__pillsAt = (v) => { at.current = v; draw(); }; return () => cancelAnimationFrame(raf.current); }, []);

    // resolutions: what this video actually has, or a standard list before it loads
    let hs = (info?.heights ?? []).filter((h) => h >= 240);
    if (!hs.length) hs = [2160, 1440, 1080, 720, 480, 360];
    if (s.maxHeight && !hs.includes(s.maxHeight)) hs = [...hs, s.maxHeight].sort((a, b) => b - a);
    const best = info?.maxHeight ? L(`הכי טוב (${qualityLabel(info.maxHeight)})`, `Best (${qualityLabel(info.maxHeight)})`) : L('הכי טוב', 'Best');
    const res = (h) => heightLabel(h) + (s.codec === 'h264' && info && Math.min(h, info.maxHeight ?? h) > info.maxH264 ? L(' · המרה', ' · converted') : '');
    const have = Object.keys(info?.codecMax ?? {});
    const codecs = have.length ? CODECS.filter((c) => have.includes(c) || c === s.codec) : CODECS, original = originalCodec(info);

    const pill = (text, value, onPick, options, title) => html`<div class="pill"><span class="measure"><span dir="auto">${text}</span><${Icon} n="chevrons-up-down" size=${12} cls="dim"/></span>
        <select value=${value} title=${title} aria-label=${title} onChange=${(e) => onPick(e.target.value)}>${options}</select></div>`;
    const o = (v, t) => html`<option key=${v} value=${v}>${t}</option>`;
    return html`<div class="pills" ref=${root}>
        <svg class="goo" aria-hidden="true"><defs><filter id="goo" x="-20%" y="-50%" width="140%" height="200%" color-interpolation-filters="sRGB">
            <feGaussianBlur in="SourceGraphic" stdDeviation="4"/><feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -11.500"/></filter></defs>
            <g filter="url(#goo)"><rect rx="3"/><rect rx="3"/></g></svg>
        ${pill(s.maxHeight === 0 ? best : res(s.maxHeight), s.maxHeight, (v) => act('set', 'maxHeight', Number(v)), [o(0, best), html`<hr/>`, ...hs.map((h) => o(h, res(h)))], L('רזולוציה', 'Resolution'))}
        ${pill(codecLabel(s.codec, info), s.codec, (v) => act('set', 'codec', v), codecs.map((c) => o(c, codecLabel(c, info) + (c === original ? L(' (מקורי)', ' (original)') : ''))),
               L('H.264 נפתח בכל תוכנה. VP9 ו-AV1 מגיעים עד 4K בלי המרה, אבל לא כל תוכנה פותחת אותם.', 'H.264 opens in every app. VP9 and AV1 go up to 4K without conversion, but not every app can open them.'))}
        ${text.current ? pill(textTitle(s.textFormat), s.textFormat, (v) => act('set', 'textFormat', v), ['srt', 'txt'].map((f) => o(f, textTitle(f))), L('כתוביות עם זמנים, או תמלול נקי לקריאה', 'Subtitles with times, or a clean transcript to read'))
                       : pill(audioTitle(s.audioFormat), s.audioFormat, (v) => act('set', 'audioFormat', v), ['mp3', 'm4a'].map((f) => o(f, audioTitle(f))), L('סוג קובץ', 'File type'))}
    </div>`;
}
