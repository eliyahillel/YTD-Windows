// The Advanced panel: yt-dlp parameters (a catalog and a command line) and ffmpeg processing after the download.
import { html, act, cx, Field, Icon, IconButton, Link, Segments, Switch, useEffect, useRef, useState } from './kit.js';
import { L, ltr } from '../core/lang.js';
import { fileSize } from '../core/text.js';
import { MTIME_FLAG, advSections, ffRecipes, ffStep, optionFlags, shellJoin, sizeLimit, sizePlan, smallArgs, ytdlpCatalog } from '../core/advanced.js';

let lastTab = 'ytdlp';

export function AdvancedPanel({ st, close }) {
    const [tab, setTab] = useState(lastTab), box = useRef();
    lastTab = tab;
    useEffect(() => { box.current.focus(); }, []);
    return html`<div class="veil" onKeyDown=${(e) => { if (e.key === 'Escape') close(); }}><div class="sheet" role="dialog" aria-modal="true" aria-label=${L('מתקדם', 'Advanced')} tabindex="-1" ref=${box}>
        <header><${Segments} value=${tab} onChange=${setTab} options=${[{ v: 'ytdlp', t: 'yt-dlp' }, { v: 'ffmpeg', t: 'ffmpeg' }]}/></header>
        <div class="body" key=${tab}>${tab === 'ytdlp' ? html`<${YtdlpPane} st=${st}/>` : html`<${FFmpegPane} st=${st}/>`}</div>
        <footer><button type="button" class="btn" disabled=${!st.advancedCount} onClick=${() => act('resetAdvanced')}>${L('אפס הכול', 'Reset all')}</button><span class="grow"/>
            <button type="button" class="btn primary" onClick=${close}>${L('סיום', 'Done')}</button></footer></div></div>`;
}

const Code = ({ children }) => html`<pre class="code" dir="ltr">${children}</pre>`;

function YtdlpPane({ st }) {
    const x = st.extra, shown = x.args.filter((a) => a !== MTIME_FLAG);
    return html`<p class="dim">${L('הפרמטרים האלה נוספים לכל הורדה, מעל מה שנבחר במסך הראשי.', "These parameters are added to every download, on top of what's chosen on the main screen.")}</p>
        ${advSections.map((s, i) => html`<section><h3>${L(...s)}</h3>${ytdlpCatalog.filter((o) => o.section === i).map((o) => html`<${Option} key=${o.id} o=${o} st=${st}/>`)}</section>`)}
        <section><h3>${L('פרמטרים נוספים', 'More parameters')}</h3>
            <p class="dim">${L('כל פרמטר של yt-dlp, או פקודה שלמה שהעתקת. קישור שבתוך הפקודה עובר לשורת הקישור.', 'Any yt-dlp parameter, or a whole command you copied. A link inside the command moves to the link field.')}</p>
            <${Field} area dir="ltr" class="mono" rows="2" value=${st.settings.advText} rev=${st.rev} onText=${(v) => act('advText', v)} placeholder="--embed-metadata --limit-rate 5M" aria-label=${L('פרמטרים נוספים', 'More parameters')}/>
            <${History} list=${st.settings.ytdlpHistory} name="ytdlpHistory"/>
            <p><${Link} to="https://github.com/yt-dlp/yt-dlp#usage-and-options">${L('כל הפרמטרים של yt-dlp', 'All yt-dlp parameters')}<//></p></section>
        ${x.removed.length > 0 && html`<p class="note orange"><${Icon} n="triangle-alert"/>${L(`הושמטו כי האפליקציה מנהלת אותם בעצמה: ${ltr(x.removed.join(' '))}`, `Left out because the app handles them itself: ${x.removed.join(' ')}`)}</p>`}
        ${shown.length > 0 && html`<section><h3>${L('מה שיתווסף לפקודה', 'Added to the command')}</h3><${Code}>yt-dlp … ${shellJoin(shown)}<//></section>`}`;
}

function Option({ o, st }) {
    const v = st.settings.advValues[o.id] ?? '', set = (x) => act('advValue', o.id, x), [table, setTable] = useState(false), name = L(...o.t);
    // a value the table wrote has to reach the text field too
    const [mine, setMine] = useState(0);
    return html`<div class="option"><div class="grow"><b>${name}</b><p class="dim">${L(...o.h)}</p><p class="mono faint" dir=${o.flags ? null : 'ltr'}>${optionFlags(o)}</p></div>
        ${o.kind === 'toggle' ? html`<${Switch} on=${v === '1'} label=${name} onChange=${(on) => set(on ? '1' : '')}/>`
        : o.kind.choice ? html`<select class="box" value=${v} aria-label=${name} onChange=${(e) => set(e.target.value)}><option value="">${L('רגיל', 'Default')}</option>${o.kind.choice.map((c) => html`<option value=${c}>${c}</option>`)}</select>`
        : html`<div class="line">${o.id === 'format' && st.formatRows.length > 0 && html`<button type="button" class="btn" onClick=${() => setTable(true)}>${L('בחר מהסרטון…', 'Choose…')}</button>`}
            <${Field} dir="ltr" class="mono short" value=${v} rev=${`${st.rev}/${mine}`} placeholder=${o.kind.text} aria-label=${name} onText=${set}/></div>`}
        ${table && html`<${Formats} rows=${st.formatRows} value=${v} close=${() => setTable(false)} pick=${(x) => { set(x); setTimeout(() => setMine((n) => n + 1), 120); }}/>`}</div>`;
}

/// What clicking a row does: a video row and an audio row join; a row that has both stands alone. Clicking again undoes it.
export function pickFormat(rows, value, r) {
    const chosen = value.split('+').filter(Boolean);
    if (r.kind === 'both') return chosen.includes(r.id) ? '' : r.id;
    const has = (k) => chosen.find((id) => rows.find((x) => x.id === id)?.kind === k) ?? null;
    const pick = { video: has('video'), audio: has('audio') };
    pick[r.kind] = pick[r.kind] === r.id ? null : r.id;
    return [pick.video, pick.audio].filter(Boolean).join('+');
}

function Formats({ rows, value, pick, close }) {
    const chosen = value.split('+'), box = useRef();
    useEffect(() => { box.current.focus(); }, []);
    return html`<div class="veil inner" onKeyDown=${(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}><div class="sheet formats" role="dialog" aria-modal="true" tabindex="-1" ref=${box}>
        <header class="line"><p class="dim grow">${L('לחץ על שורת וידאו ועל שורת אודיו. הן יתחברו לקובץ אחד.', "Click a video row and an audio row. They'll be joined into one file.")}</p>
            <button type="button" class="btn primary" onClick=${close}>${L('סיום', 'Done')}</button></header>
        <div class="body"><table class="mono" dir="ltr"><thead><tr>${['ID', '', L('רזולוציה', 'Resolution'), 'FPS', L('וידאו', 'Video'), L('אודיו', 'Audio'), 'kbps', L('גודל', 'Size'), ''].map((t) => html`<th>${t}</th>`)}</tr></thead>
            <tbody>${[...rows].reverse().map((r) => html`<tr key=${r.id} class=${chosen.includes(r.id) ? 'on' : ''} tabindex="0" onClick=${() => pick(pickFormat(rows, value, r))}
                onKeyDown=${(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(pickFormat(rows, value, r)); } }}>
                <td><b>${r.id}</b></td><td>${r.ext}</td><td>${r.res ?? html`<bdi>${L('אודיו', 'audio')}</bdi>`}</td><td>${r.fps}</td><td>${r.vcodec}</td><td>${r.acodec}</td><td>${r.kbps}</td><td>${r.size != null && html`<bdi>${fileSize(r.size)}</bdi>`}</td><td class="dim">${r.note}</td></tr>`)}</tbody></table></div></div></div>`;
}

/// "At most … MB", for the "small" recipe.
export const SizeField = ({ st }) => html`<label class="line"><span>${L('עד', 'Up to')}</span><${Field} dir="ltr" class="mono size" value=${st.settings.ffSize} rev=${st.rev} tidy=${(v) => String(sizeLimit(v))} onText=${(v) => act('set', 'ffSize', v)} onEnter=${() => act('download')} aria-label=${L('הגודל המרבי במגה-בייט', 'The largest size in megabytes')}/><span>${L('מ״ב', 'MB')}</span></label>`;

export function CustomCommand({ st }) {
    const s = st.settings, set = (k) => (v) => act('set', k, v);
    return html`<section class="stack"><p class="dim">${L('הפרמטרים שבין הקובץ שירד לקובץ החדש. אפשר גם להדביק פקודה שלמה: הקלט והפלט יוחלפו לבד.', 'The parameters between the downloaded file and the new one. You can also paste a whole command: its input and output are replaced automatically.')}</p>
        <${Field} area dir="ltr" class="mono" rows="2" value=${s.ffCustom} rev=${st.rev} onText=${set('ffCustom')} placeholder="-vf hflip -c:v libx264 -crf 18 -c:a copy" aria-label=${L('פקודה משלך', 'Your own command')}/>
        <${History} list=${s.ffHistory} name="ffHistory"/>
        <div class="line"><span>${L('סוג הקובץ החדש', 'New file type')}</span><${Field} dir="ltr" class="mono short" value=${s.ffExt} rev=${st.rev} onText=${set('ffExt')} placeholder=${L('כמו המקור', 'Same as source')} aria-label=${L('סוג הקובץ החדש', 'New file type')}/><span class="grow"/>
            <${Link} to="https://ffmpeg.org/ffmpeg.html">${L('התיעוד של ffmpeg', 'ffmpeg documentation')}<//></div></section>`;
}

function FFmpegPane({ st }) {
    const s = st.settings, step = ffStep(s, st.hw);
    // the "small" recipe depends on the length: its command is shown once a video is there
    const plan = step?.sizeMB && st.info?.duration ? sizePlan(step.sizeMB, st.info.duration) : null, args = step?.sizeMB ? plan && smallArgs(plan, st.hw) : step?.args;
    const card = (id, title, help) => html`<button type="button" key=${id} class=${cx('recipe', s.ffRecipe === id && 'on')} role="radio" aria-checked=${s.ffRecipe === id} onClick=${() => act('set', 'ffRecipe', id)}><i class="radio"/><div><b>${title}</b><p class="dim">${help}</p></div></button>`;
    return html`<p class="dim">${L('כשההורדה מסתיימת, ffmpeg מעבד את הקובץ ושומר אותו כקובץ חדש לידו.', 'When the download finishes, ffmpeg processes the file and saves the result as a new file next to it.')}</p>
        <div class="recipes" role="radiogroup">${card('', L('בלי עיבוד', 'No processing'), L('הקובץ נשמר כמו שירד.', 'The file is kept as downloaded.'))}
            ${ffRecipes.filter((r) => !r.fileOnly && r.make(s.kind, s.audioFormat, st.hw)).map((r) => [card(r.id, L(...r.t), L(...r.h)), r.id === 'small' && s.ffRecipe === 'small' && html`<div class="inset"><${SizeField} st=${st}/></div>`])}
            ${card('custom', L('פקודה משלך', 'Your own command'), L('כל מה ש-ffmpeg יודע לעשות: פילטרים, קודקים, חיתוך, מיפוי ערוצים.', 'Anything ffmpeg can do: filters, codecs, trimming, stream mapping.'))}</div>
        ${s.ffRecipe === 'custom' && html`<${CustomCommand} st=${st}/>`}
        ${s.ffRecipe !== '' && html`<label class="check"><input type="checkbox" checked=${s.ffKeep} onChange=${(e) => act('set', 'ffKeep', e.target.checked)}/>${L('שמור גם את הקובץ המקורי', 'Also keep the original file')}</label>
            ${args?.length ? html`<section><h3>${L('הפקודה שתרוץ', 'The command that will run')}</h3><${Code}>ffmpeg -i "video.mp4" ${shellJoin(args)} "video [${step.tag}].${step.ext || 'mp4'}"<//></section>`
                   : s.ffRecipe === 'custom' ? html`<p class="dim">${L('כתוב פרמטרים כדי להפעיל.', 'Type some parameters to turn this on.')}</p>`
                   : step?.sizeMB && st.info?.duration > 0 && html`<p class="note orange"><${Icon} n="triangle-alert"/>${L('הסרטון ארוך מדי בשביל הגודל הזה.', 'The video is too long for this size.')}</p>`}`}`;
}

/// Recent and pinned commands under a command field: click to use, pin to keep on top, ✕ to forget.
function History({ list, name }) {
    if (!list.length) return null;
    const sorted = [...list].sort((a, b) => b.pinned - a.pinned || b.used - a.used);
    return html`<div class="history"><span class="small dim">${L('פקודות אחרונות', 'Recent commands')}</span>${sorted.map((c) => html`<div key=${c.id} class=${cx('line', c.pinned && 'pinned')}>
        <button type="button" class="mono cmd" dir="ltr" title=${L('השתמש בפקודה הזו', 'Use this command')} onClick=${() => act('useCommand', name, c.id)}>${c.text}${c.ext && html`<span class="dim"> → .${c.ext}</span>`}</button>
        <${IconButton} icon="pin" size=${15} solid=${false} cls=${c.pinned ? 'tint pinfill' : ''} title=${c.pinned ? L('בטל הצמדה', 'Unpin') : L('הצמד למעלה', 'Pin to the top')} onClick=${() => act('pinCommand', name, c.id)}/>
        <${IconButton} icon="x" size=${15} solid=${false} title=${L('מחק מההיסטוריה', 'Remove from history')} onClick=${() => act('forgetCommand', name, c.id)}/></div>`)}</div>`;
}
