// Two panels over the window: choosing videos from a playlist, and a problem report.
import { html, act, cx, Icon, IconButton, Picture, useEffect, useRef, useState } from './kit.js';
import { L } from '../core/lang.js';
import { formatTime, matchesSearch } from '../core/text.js';

function Sheet({ label, close, children }) {
    const box = useRef();
    useEffect(() => { box.current.focus(); }, []);
    return html`<div class="veil" onKeyDown=${(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}><div class="sheet" role="dialog" aria-modal="true" aria-label=${label} tabindex="-1" ref=${box}>${children}</div></div>`;
}

/// The playlist's videos with a check next to each. Shift + click marks everything between two clicks.
export function PlaylistPicker({ pl, close }) {
    const [list, setList] = useState([]), [picked, setPicked] = useState(new Set()), [query, setQuery] = useState(''), last = useRef(null);
    useEffect(() => { act('entries').then((l) => { setList(l); setPicked(new Set(l.map((e) => e.url).filter((u) => !pl.skipped.includes(u)))); }); }, []);
    const shown = query.trim() ? list.filter((e) => matchesSearch(query, `${e.title} ${e.uploader}`)) : list, all = shown.every((e) => picked.has(e.url));
    const mark = (urls, on) => { const s = new Set(picked); for (const u of urls) if (on) s.add(u); else s.delete(u); setPicked(s); };
    const click = (ev, i) => {
        const on = !picked.has(shown[i].url), from = ev.shiftKey && last.current != null ? last.current : i;
        mark(shown.slice(Math.min(from, i), Math.max(from, i) + 1).map((e) => e.url), on);
        last.current = i;
    };
    const done = () => { if (!picked.size) return; act('choose', [...picked]); close(); };
    return html`<${Sheet} label=${L('בחירת סרטונים…', 'Choose videos…')} close=${close}>
        <header class="picker"><div class="grow"><b class="one" dir="auto">${pl.title}</b><p class="dim small">${L(`נבחרו ${picked.size} מתוך ${list.length}`, `${picked.size} of ${list.length} chosen`)}</p></div>
            ${list.length > 15 && html`<label class="search"><${Icon} n="search" size=${15} cls="dim"/><input type="text" spellcheck="false" placeholder=${L('חיפוש', 'Search')} aria-label=${L('חיפוש ברשימה', 'Search the list')} onInput=${(e) => { setQuery(e.target.value); last.current = null; }}/></label>`}
            <button type="button" class="btn" onClick=${() => mark(shown.map((e) => e.url), !all)}>${all ? L('נקה הכול', 'Clear all') : L('סמן הכול', 'Select all')}</button></header>
        <div class="body picks">${shown.map((e, i) => { const on = picked.has(e.url); return html`<button type="button" key=${e.url} class=${cx('pick', on && 'on')} role="checkbox" aria-checked=${on} onClick=${(ev) => click(ev, i)}>
            <${Icon} n=${on ? 'circle-check' : 'circle'} size=${20} solid=${on} cls=${on ? 'tint' : 'faint'}/><span class="num faint">${list.indexOf(e) + 1}</span><${Picture} src=${e.thumbnail} cls="tiny"/>
            <span class="grow one" dir="auto">${e.title}</span>${e.duration != null && html`<span class="dim small">${formatTime(e.duration)}</span>`}</button>`; })}</div>
        <footer><button type="button" class="btn" onClick=${close}>${L('ביטול', 'Cancel')}</button><span class="grow"/><button type="button" class="btn primary" disabled=${!picked.size} onClick=${done}>${L('סיום', 'Done')}</button></footer><//>`;
}

/// Everything that would be sent, to read and change first. GitHub's page opens with it, and it is sent from there.
export function ReportPanel({ id, close }) {
    const [text, setText] = useState(''), [what, setWhat] = useState(''), [copied, setCopied] = useState(false);
    useEffect(() => { act('report', id).then(setText); }, []);
    const whole = () => `${what.trim() ? what.trim() + '\n\n' : ''}\`\`\`\n${text.trim()}\n\`\`\``;
    return html`<${Sheet} label=${L('דיווח על תקלה', 'Report a problem')} close=${close}><header class="line"><b class="grow">${L('דיווח על תקלה', 'Report a problem')}</b><${IconButton} icon="x" size=${17} solid=${false} title=${L('סגור', 'Close')} onClick=${close}/></header>
        <div class="body report"><label class="stack"><b>${L('מה קרה?', 'What happened?')}</b><textarea rows="2" dir="auto" value=${what} onInput=${(e) => setWhat(e.target.value)}></textarea></label>
            <label class="stack grow"><b>${L('מה שיצורף', "What's attached")}</b><span class="dim small">${L('אפשר לערוך ולמחוק. התיקייה האישית, כתובות מייל וסיסמאות כבר הוסרו.', 'You can edit or delete anything. Your home folder, email addresses and passwords are already removed.')}</span>
                <textarea class="mono" dir="ltr" value=${text} onInput=${(e) => setText(e.target.value)}></textarea></label>
            <p class="dim small">${L('הדיווח ייפתח מוכן באתר GitHub, ונשלח רק כשתלחץ שם על Create. הוא גלוי לכולם, ודורש חשבון GitHub.', "The report opens ready-made on GitHub and is sent only when you press Create there. It is public, and needs a GitHub account.")}</p></div>
        <footer><button type="button" class="btn" onClick=${() => { act('copyText', whole()); setCopied(true); }}><${Icon} n=${copied ? 'check' : 'clipboard-copy'}/>${copied ? L('הועתק', 'Copied') : L('העתק', 'Copy')}</button><span class="grow"/>
            <button type="button" class="btn primary" onClick=${() => { act('sendReport', whole()); close(); }}>${L('המשך ל-GitHub', 'Continue on GitHub')}</button></footer><//>`;
}
