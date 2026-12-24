// Small building blocks shared by every view: icons, text fields, chips, menus. All controls are drawn here, so they
// look the same on every Windows version.
import { html, useEffect, useLayoutEffect, useRef, useState } from '../../node_modules/htm/preact/standalone.module.js';
import { icons } from './icons.js';
export { html, useEffect, useLayoutEffect, useRef, useState };
export { render } from '../../node_modules/htm/preact/standalone.module.js';

export const act = (name, ...args) => window.ytd.act(name, ...args);
export const cx = (...c) => c.filter(Boolean).join(' ');

/// `solid`: filled in the text color, with the drawing inside it cut out in white.
export function Icon({ n, size = 16, solid = false, cls = '' }) {
    return html`<svg class=${cx('ico', solid && 'solid', cls)} width=${size} height=${size} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: icons[n] ?? icons['circle-help'] }}></svg>`;
}
export const Spinner = () => html`<span class="spinner" role="progressbar"></span>`;

/// A text field that keeps what is being typed; it takes the app's text only when the app itself changed it (`rev`).
export function Field({ value, rev, onText, onEnter, onLeave, area = false, tidy, ...rest }) {
    const el = useRef();
    useLayoutEffect(() => { if (el.current.value !== value) el.current.value = value; }, [rev]);
    const settle = () => { const t = tidy?.(el.current.value); if (t != null && t !== el.current.value) { el.current.value = t; onText(t); } };
    const props = { ref: el, spellcheck: false, autocomplete: 'off', onInput: (e) => onText(e.target.value), onBlur: () => { settle(); onLeave?.(); },
                    onKeyDown: (e) => { if (e.key === 'Enter' && !area) { settle(); onEnter?.(); } }, ...rest };
    return area ? html`<textarea ...${props}></textarea>` : html`<input type="text" ...${props}/>`;
}

export const Chip = ({ on, onClick, icon, title, disabled, children }) => html`
    <button type="button" class=${cx('chip', on && 'on')} aria-pressed=${!!on} onClick=${onClick} title=${title} disabled=${disabled}><${Icon} n=${icon} size=${15}/>${children}</button>`;
export const Tag = ({ icon, children }) => html`<span class="tag"><${Icon} n=${icon} size=${14}/>${children}</span>`;
export const Switch = ({ on, onChange, label }) => html`
    <button type="button" role="switch" class=${cx('switch', on && 'on')} aria-checked=${!!on} aria-label=${label} onClick=${() => onChange(!on)}><i/></button>`;
export const IconButton = ({ icon, title, onClick, size = 26, solid = true, cls = '' }) => html`
    <button type="button" class=${cx('iconbtn', cls)} title=${title} aria-label=${title} onClick=${onClick}><${Icon} n=${icon} size=${size} solid=${solid}/></button>`;

/// Two or three choices side by side, with a highlight that slides to the chosen one.
export function Segments({ value, options, onChange, cls = '' }) {
    const box = useRef(), thumb = useRef();
    const place = () => {
        const b = box.current?.querySelector('.on');
        if (!b) return;
        Object.assign(thumb.current.style, { width: b.offsetWidth + 'px', transform: `translateX(${b.offsetLeft}px)` });
    };
    useLayoutEffect(place);
    useEffect(() => {
        const o = new ResizeObserver(place);
        o.observe(box.current);
        requestAnimationFrame(() => thumb.current?.classList.add('ready'));       // no slide on the first picture
        return () => o.disconnect();
    }, []);
    return html`<div class=${cx('segs', cls)} ref=${box}><i class="thumb" ref=${thumb}/>
        ${options.map((o) => html`<button type="button" key=${o.v} class=${o.v === value ? 'on' : ''} aria-pressed=${o.v === value} onClick=${() => o.v !== value && onChange(o.v)}>
            ${o.icon && html`<${Icon} n=${o.icon} size=${15}/>`}<span>${o.t}</span></button>`)}</div>`;
}

/// A button that opens a short list. `items`: { t, on } or null for a divider.
export function Menu({ label, icon, items, cls = 'btn' }) {
    const [open, setOpen] = useState(false), box = useRef();
    useEffect(() => {
        if (!open) return;
        const away = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !box.current.contains(e.target)) setOpen(false); };
        for (const t of ['pointerdown', 'keydown', 'blur', 'resize']) window.addEventListener(t, away);
        // placed on the window itself, so the scrolling area the button sits in never cuts it
        const list = box.current.querySelector('.menu'), b = box.current.getBoundingClientRect(), w = Math.max(list.offsetWidth, b.width), rtl = document.documentElement.dir === 'rtl';
        const below = innerHeight - b.bottom - 12, above = b.top - 12, up = list.scrollHeight > below && above > below;
        const left = Math.max(8, Math.min(innerWidth - 8 - w, rtl ? b.right - w : b.left));
        Object.assign(list.style, { left: left + 'px', minWidth: b.width + 'px', maxHeight: Math.min(320, up ? above : below) + 'px', ...(up ? { bottom: innerHeight - b.top + 4 + 'px' } : { top: b.bottom + 4 + 'px' }), visibility: 'visible' });
        const scrolled = (e) => { if (e.target !== list) setOpen(false); };
        window.addEventListener('scroll', scrolled, true);
        list.querySelector('button')?.focus({ preventScroll: true });
        return () => { for (const t of ['pointerdown', 'keydown', 'blur', 'resize']) window.removeEventListener(t, away); window.removeEventListener('scroll', scrolled, true); };
    }, [open]);
    const keys = (e) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const all = [...box.current.querySelectorAll('.menu button')];
        all.at((all.indexOf(document.activeElement) + step) % all.length)?.focus();
    };
    return html`<div class="menubox" ref=${box} onKeyDown=${open ? keys : null}>
        <button type="button" class=${cls} aria-haspopup="menu" aria-expanded=${open} onClick=${() => setOpen(!open)}>${icon && html`<${Icon} n=${icon}/>`}${label}<${Icon} n="chevron-down" size=${13} cls="dim"/></button>
        ${open && html`<div class="menu" role="menu">${items.map((i) => (i ? html`<button type="button" role="menuitem" onClick=${() => { setOpen(false); i.on(); }}>${i.t}</button>` : html`<hr/>`))}</div>`}</div>`;
}

/// A pill with a list behind it, like the quality pills: an icon, and what is chosen when it isn't the usual (`text`).
export const PillSelect = ({ icon, text, value, options, onPick, title }) => html`<div class="pill alone" title=${title}><span class="measure"><${Icon} n=${icon} size=${15}/>${text && html`<span dir="auto">${text}</span>`}<${Icon} n="chevrons-up-down" size=${12} cls="dim"/></span>
    <select value=${value} aria-label=${title} onChange=${(e) => onPick(e.target.value)}>${options.map(([v, t]) => html`<option key=${v} value=${v}>${t}</option>`)}</select></div>`;

/// A picture from the site; a plain tile until it loads, or if it can't.
export function Picture({ src, cls, children }) {
    const [loaded, setLoaded] = useState(null);
    return html`<div class=${cx('pic', cls)}>${src && html`<img src=${src} alt="" loading="lazy" class=${loaded === src ? 'in' : ''} onLoad=${() => setLoaded(src)} referrerpolicy="no-referrer"/>`}${children}</div>`;
}
export const Link = ({ to, children }) => html`<a href="#" onClick=${(e) => { e.preventDefault(); window.ytd.openURL(to); }}>${children}<${Icon} n="external-link" size=${12}/></a>`;
