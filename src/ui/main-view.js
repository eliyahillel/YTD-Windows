// The main window: banners, the link and its options, the downloads list, the footer.
import { html, act, cx, Chip, Field, Icon, IconButton, Menu, Picture, PillSelect, Segments, Spinner, Tag, useEffect, useRef, useState } from './kit.js';
import { L, Lang, ltr } from '../core/lang.js';
import { ffRecipes, sizeLimit, sizePlan } from '../core/advanced.js';
import { fieldTime, fileSize, formatTime, languageName, matchesSearch, parseRange, parseTypedTime, qualityLabel } from '../core/text.js';
import { codecTitle, needsConversion, targetHeight } from '../core/options.js';
import { FormatPills } from './pills.js';
import { AdvancedPanel, CustomCommand, SizeField } from './advanced-view.js';
import { PlaylistPicker, ReportPanel } from './panels.js';
import { NotesList } from './settings-view.js';

export function MainView({ st }) {
    // panel: null, 'advanced', 'videos' (choosing from a playlist) or { report } (a problem report, about one download or none)
    const [panel, setPanel] = useState(null), [over, setOver] = useState(false), close = () => setPanel(null);
    const drop = (e) => {
        setOver(false);
        const files = [...e.dataTransfer.files].map(window.ytd.pathOf).filter(Boolean);
        if (files.length) return act('files', files);
        const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
        if (t) act('drop', t.split('\n').filter((l) => !l.startsWith('#')).join('\n'));
    };
    const dragging = (e) => { if (e.dataTransfer.types.some((t) => ['Files', 'text/uri-list', 'text/plain'].includes(t))) setOver(true); };
    const blocked = !!panel || !!st.modal;
    return html`<div class=${cx('main', over && 'over')} onDrop=${drop} onDragOver=${dragging} onDragLeave=${(e) => { if (!e.relatedTarget) setOver(false); }}>
        <div class="page" inert=${blocked}>
            ${st.missing.length > 0 && html`<${MissingTools} st=${st}/>`}
            ${st.updates.nightly && html`<${NightlyBanner} n=${st.updates.nightly} busy=${st.hasActive}/>`}
            ${st.updates.notes.mode && html`<${NotesBanner} st=${st}/>`}
            <${InputSection} st=${st} open=${setPanel}/>
            <${Downloads} st=${st} report=${(id) => setPanel({ report: id })}/>
            <${Footer} st=${st}/>
        </div>
        ${panel === 'advanced' && html`<${AdvancedPanel} st=${st} close=${close}/>`}
        ${panel === 'videos' && st.playlist && html`<${PlaylistPicker} pl=${st.playlist} close=${close}/>`}
        ${panel?.report && html`<${ReportPanel} id=${panel.report} close=${close}/>`}
        ${st.modal && html`<${Question} key=${st.modal.id} q=${st.modal}/>`}
    </div>`;
}

function MissingTools({ st }) {
    const busy = st.updates.ytState === 'updating' || st.updates.updating;
    return html`<div class="banner orange"><${Icon} n="triangle-alert" size=${20}/>
        <span class="grow">${L(`חסרים רכיבים: ${ltr(st.missing.join(', '))}. ייתכן שהאנטי-וירוס מחק אותם.`, `Missing components: ${st.missing.join(', ')}. Your antivirus may have removed them.`)}</span>
        ${busy ? html`<${Spinner}/>` : html`<button type="button" class="btn" onClick=${() => act('repairTools')}>${L('תקן', 'Repair')}</button>`}</div>`;
}

/// After a download that yt-dlp couldn't read: the build of last night may already have the fix.
function NightlyBanner({ n }) {
    const date = n.tag.split('.').slice(0, 3).map(Number).reverse().join('.'), busy = n.state === 'installing';
    return html`<div class="banner accent"><${Icon} n="flask-conical" size=${19} cls="tint"/>
        <span class="grow">${busy ? L('מוריד את yt-dlp מ-GitHub…', 'Downloading yt-dlp from GitHub…') : n.state === 'failed' ? L('ההורדה מ-GitHub נכשלה. יש חיבור לאינטרנט?', 'The download from GitHub failed. Are you online?')
            : L(`ייתכן שהתיקון כבר קיים: יש גרסת פיתוח של yt-dlp מ-${ltr(date)}.`, `The fix may already exist: there is a development build of yt-dlp from ${date}.`)}</span>
        ${busy ? html`<${Spinner}/>` : html`<button type="button" class="btn" onClick=${() => act('installNightly')}>${L('התקן ונסה שוב', 'Install and retry')}</button>
            <${IconButton} icon="x" size=${16} solid=${false} title=${L('סגור', 'Close')} onClick=${() => act('closeNightly')}/>`}</div>`;
}

/// One line at the top: "YTD is now version X" after an update, "What's new in X" before one. Folded, so it is never in
/// the way of paste → Enter.
function NotesBanner({ st }) {
    const n = st.updates.notes, preview = n.mode === 'preview';
    return html`<div class="banner accent column"><div class="line"><${Icon} n="sparkles" size=${19} cls="tint"/>
            <b class="grow">${preview ? L(`מה חדש בגרסה ${n.version}`, `What's new in version ${n.version}`) : L(`האפליקציה עודכנה לגרסה ${n.version}`, `YTD is now version ${n.version}`)}</b>
            <button type="button" class="btn" onClick=${() => act('toggleNotes')}>${n.open ? L('הסתר', 'Hide') : L('מה חדש', "What's new")}</button>
            <${IconButton} icon="x" size=${16} solid=${false} title=${L('סגור', 'Close')} onClick=${() => act('closeNotes')}/></div>
        ${n.open && html`<div class="notesbox"><${NotesList} versions=${n.shown} headings=${n.all}/></div>
            <div class="line">${n.hasEarlier && html`<button type="button" class="text indent" onClick=${() => act('allNotes')}>${n.all ? L('רק מה שחדש', "Only what's new") : L('גרסאות קודמות', 'Earlier versions')}</button>`}
            <span class="grow"/>${preview && html`<button type="button" class="btn primary" onClick=${() => act('installApp')}>${L('עדכן ופתח מחדש', 'Update & reopen')}</button>`}</div>`}</div>`;
}

// ---------- link, preview, options ----------

function InputSection({ st, open }) {
    const o = st.options, { info } = st, live = !!info?.isLive, t = targetHeight(o);
    const first = /\p{L}/u.exec(st.url)?.[0], latin = !!first && !/[\u0590-\u08FF]/.test(first);
    const quality = t != null ? qualityLabel(t) : L('האיכות הזו', 'This quality');
    const files = st.files.length, several = st.links > 1, many = st.downloadsPlaylist || several;
    const n = files || (st.downloadsPlaylist ? st.playlist.chosen : several ? st.links : st.useRanges ? st.ranges.length : 1);
    const go = () => act('download');
    useEffect(() => { if (st.focus) document.querySelector('.linkfield input')?.focus(); }, [st.focus]);
    return html`<section class="input">
        <div class="linkfield"><${Icon} n="link" size=${17} cls="tint"/>
            <${Field} value=${st.url} rev=${st.rev} onText=${(v) => act('url', v)} onEnter=${go} onPaste=${(e) => act('pasted', e.clipboardData.getData('text'))} dir=${latin ? 'ltr' : null} autofocus aria-label=${L('קישור', 'Link')}
                placeholder=${L('הדבק קישור ולחץ Enter', 'Paste a link and press Enter')}/>
            ${st.fetching && html`<${Spinner}/>`}
            ${st.url && html`<${IconButton} icon="circle-x" size=${17} cls="faint" title=${L('נקה', 'Clear')} onClick=${() => { act('url', ''); clearField(); }}/>`}
            <button type="button" class="go" disabled=${!st.canDownload} onClick=${go}><${Icon} n=${st.pendingDownload ? 'hourglass' : 'arrow-down'} size=${16}/>
                <span>${st.pendingDownload ? L('ממתין', 'Waiting') : (files ? L('עבד', 'Process') : L('הורד', 'Download')) + (n > 1 ? ` ${n}` : '')}</span></button></div>
        ${st.signingIn && html`<${SigningIn} b=${st.signingIn} st=${st}/>`}
        ${st.autoPasteQuestion && html`<${AutoPasteQuestion}/>`}
        ${several && html`<div class="card line"><${Icon} n="list-ordered" size=${20} cls="tint"/><div class="grow"><b>${L(`${st.links} קישורים`, `${st.links} links`)}</b><p class="dim">${L('יירדו אחד אחרי השני, עם הבחירות שלמטה.', "They'll download one after the other, with the choices below.")}</p></div></div>`}
        ${files > 0 ? html`<${Files} st=${st}/>` : html`<${Preview} st=${st} open=${open}/>
        ${info && st.playlist && html`<${PlaylistQuestion} st=${st} open=${open}/>`}
        ${st.previous && html`<${AlreadyDownloaded} p=${st.previous}/>`}
        <div class="row"><${Segments} cls="kind" value=${st.settings.kind} onChange=${(v) => act('set', 'kind', v)}
                options=${[{ v: 'video', t: L('וידאו', 'Video'), icon: 'film' }, { v: 'audio', t: L('אודיו', 'Audio'), icon: 'music' }]}/>
            <${FormatPills} st=${st}/><${LanguagePill} st=${st}/></div>
        <div class="row chips"><span class="dim">${L('להוריד גם:', 'Also get:')}</span>
            ${[['wantSubs', 'captions', L('כתוביות', 'Subtitles'), L('כתוביות בעברית ובאנגלית (קובצי SRT)', 'Hebrew and English subtitles (SRT files)')],
               ['wantThumb', 'image', L('תמונה', 'Thumbnail'), L('התמונה הממוזערת של הסרטון (JPG)', "The video's thumbnail (JPG)")],
               ['wantInfo', 'file-text', L('תיאור', 'Description'), L('קובץ טקסט עם התיאור, הערוץ, התאריך ומספר הצפיות', 'A text file with the description, channel, date and view count')]]
                .map(([k, icon, name, tip]) => html`<${Chip} key=${k} on=${st.settings[k]} icon=${icon} title=${tip} onClick=${() => act('set', k, !st.settings[k])}>${name}<//>`)}
            <span class="grow"/>
            <${Chip} on=${st.useRanges} icon="scissors" title=${L('הורד רק קטע מהסרטון', 'Download only part of the video')} disabled=${many || live} onClick=${() => act('useRanges', !st.useRanges)}>${L('רק קטע', 'Clip only')}<//>
            <${Chip} on=${st.advancedCount > 0} icon="sliders-horizontal" title=${L('פרמטרים של yt-dlp ועיבוד ב-ffmpeg', 'yt-dlp parameters and ffmpeg processing')} onClick=${() => open('advanced')}>${L('מתקדם', 'Advanced')}${st.advancedCount > 0 && ` · ${st.advancedCount}`}<//></div>
        ${st.useRanges && !many && !live && html`<${Ranges} st=${st}/>`}
        ${live && html`<p class="note red"><${Icon} n="radio"/>${L('זה שידור חי. ההקלטה מתחילה מעכשיו ונמשכת עד שתעצור אותה, והקובץ נשמר כשעוצרים.', 'This is a live stream. Recording starts now and runs until you stop it; the file is saved when you stop.')}</p>`}
        ${needsConversion(o) && !live && html`<p class="note orange"><${Icon} n="triangle-alert"/>${L(`${quality} ב-H.264 דורש המרה במחשב, וזה איטי. כדי לקבל את הקובץ מהר: 1080p, או VP9/AV1.`,
            `${quality} in H.264 has to be converted on your computer, which is slow. For a fast download pick 1080p, or VP9/AV1.`)}</p>`}`}
    </section>`;
}

/// The language to hear the video in, when it was dubbed: only an icon until another one is chosen.
function LanguagePill({ st }) {
    const i = st.info;
    if (!i || st.downloadsPlaylist) return null;
    return i.audioLangs?.length > 1 && html`<${PillSelect} icon="languages" text=${st.audioLang && languageName(st.audioLang)} value=${st.audioLang ?? i.audioLangs[0]} onPick=${(v) => act('audioLang', v)}
        options=${i.audioLangs.map((l, n) => [l, languageName(l) + (n ? '' : L(' (מקורי)', ' (original)'))])} title=${L('שפת הדיבור', 'Spoken language')}/>`;
}

/// Files dropped on the window: what they are, and what to do with them.
function Files({ st }) {
    const list = st.files, f = list[0], s = st.settings, id = st.fileRecipe, seconds = list.reduce((a, x) => Math.max(a, x.duration ?? 0), 0);
    const names = { ...Object.fromEntries(ffRecipes.map((r) => [r.id, r.t])), custom: ['פקודה משלך', 'Your own command'] }, help = ffRecipes.find((r) => r.id === id)?.h;
    return html`<div class="card line"><${Icon} n=${f.hasVideo ? 'file-video' : 'file-audio'} size=${26} cls="tint"/>
            <div class="grow"><b class="one" dir="auto">${list.length > 1 ? L(`${list.length} קבצים`, `${list.length} files`) : f.name}</b>
                <p class="dim one">${list.length > 1 ? list.map((x) => x.name).join(' · ') : [f.duration != null && formatTime(f.duration), fileSize(f.size)].filter(Boolean).join(' · ')}</p></div>
            <${IconButton} icon="x" size=${16} solid=${false} title=${L('סגור', 'Close')} onClick=${() => act('files', [])}/></div>
        <div class="row chips" role="radiogroup">${st.fileRecipes.map((r) => html`<${Chip} key=${r} on=${id === r} icon=${recipeIcons[r]} onClick=${() => act('set', 'fileRecipe', r)}>${L(...names[r])}<//>`)}</div>
        ${id === 'custom' ? html`<${CustomCommand} st=${st}/>` : html`<div class="line wrap"><p class="dim">${help && L(...help)}</p>${id === 'small' && html`<${SizeField} st=${st}/>`}</div>`}
        ${id === 'small' && seconds > 0 && !sizePlan(sizeLimit(s.ffSize), seconds) && html`<p class="note orange"><${Icon} n="triangle-alert"/>${L('הסרטון ארוך מדי בשביל הגודל הזה.', 'The video is too long for this size.')}</p>`}
        <p class="faint small">${L('הקובץ המקורי לא משתנה. החדש נשמר לידו.', "The original file isn't changed. The new one is saved next to it.")}</p>`;
}
const recipeIcons = { mp4: 'film', mp3: 'music', prores: 'clapperboard', hevc: 'file-archive', small: 'send', vertical: 'smartphone', loudnorm: 'audio-lines', fps30: 'gauge', mute: 'volume-x', gif: 'images', custom: 'square-terminal' };
/// The ✕ in the link field: the field keeps its own text, so it is emptied here and gets the cursor back.
function clearField() { const i = document.querySelector('.linkfield input'); i.value = ''; i.focus(); }

function SigningIn({ b, st }) {
    const name = st.browsers.find((x) => x.id === b)?.name ?? b;
    return html`<div class="card tinted line"><${Icon} n="log-in" size=${20} cls="tint"/><div class="grow"><b>${L(`התחבר לחשבון יוטיוב בחלון של ${name}`, `Sign in to YouTube in the ${name} window`)}</b>
        <p class="dim">${L('כשסיימת, סגור את החלון ו-YTD ימשיך לבד.', 'When you are done, close that window and YTD continues by itself.')}</p></div>
        <button type="button" class="btn" onClick=${() => act('cancelSignIn')}>${L('ביטול', 'Cancel')}</button></div>`;
}
const signInItems = (st, on) => st.browsers.map((b) => ({ t: b.name, on: () => on(b.id) }));

const ChooseVideos = ({ open }) => html`<button type="button" class="btn" onClick=${() => open('videos')}><${Icon} n="list-checks"/>${L('בחירת סרטונים…', 'Choose videos…')}</button>`;
const countOf = (pl) => (pl.chosen < pl.count ? L(`${pl.chosen} מתוך ${pl.count} סרטונים`, `${pl.chosen} of ${pl.count} videos`) : L(`${pl.count} סרטונים`, `${pl.count} videos`));

function Preview({ st, open }) {
    const { info: i, playlist: pl } = st;
    if (i) return html`<div class="card preview"><${Picture} src=${i.thumbnail} cls="big"/><div class="about">
        <h2 dir="auto">${i.title}</h2>${i.uploader && html`<p class="dim" dir="auto">${i.uploader}</p>`}
        <div class="tags">${i.isLive && html`<${Tag} icon="radio">${L('שידור חי', 'LIVE')}<//>`}
            ${i.duration != null && html`<${Tag} icon="clock">${formatTime(i.duration)}<//>`}
            ${i.maxHeight != null && html`<${Tag} icon="tv">${qualityLabel(i.maxHeight)}<//>`}
            ${i.fps > 30 && html`<${Tag} icon="gauge">${i.fps}fps<//>`}
            ${i.chapters.length > 0 && html`<${Tag} icon="list">${L(`${i.chapters.length} פרקים`, `${i.chapters.length} chapters`)}<//>`}</div></div></div>`;
    if (pl) return html`<div class="card preview"><${Picture} src=${pl.thumbnail} cls="big"/><div class="about"><h2 dir="auto">${pl.title}</h2>
        <div class="tags"><${Tag} icon="list-video">${L('פלייליסט', 'Playlist')} · ${countOf(pl)}<//></div>
        <p class="dim">${L('הסרטונים יירדו לתיקייה בשם הפלייליסט', 'The videos will be saved to a folder named after the playlist')}</p></div><${ChooseVideos} open=${open}/></div>`;
    if (st.fetchError) return html`<div class="card line orange"><${Icon} n="triangle-alert" size=${18}/><span class="grow">${st.fetchError}</span>
        ${st.fetchNeedsLogin && !st.signingIn && html`<${Menu} label=${L('התחבר דרך…', 'Sign in via…')} items=${signInItems(st, (b) => act('signInAndRefetch', b))}/>`}
        ${st.fetchCanRetry && html`<button type="button" class="btn" onClick=${() => act('refetch')}>${L('נסה שוב', 'Try again')}</button>`}</div>`;
    return null;
}

function PlaylistQuestion({ st, open }) {
    const pl = st.playlist, part = pl.chosen < pl.count;
    return html`<div class="card tinted line wrap"><${Icon} n="list-video" size=${20} cls="tint"/>
        <div class="grow"><b>${L('הסרטון הזה הוא חלק מפלייליסט. מה להוריד?', 'This video is part of a playlist. What should be downloaded?')}</b><p class="dim one" dir="auto">${pl.title} · ${countOf(pl)}</p></div>
        <${Segments} value=${st.wholePlaylist} onChange=${(v) => act('wholePlaylist', v)} options=${[{ v: false, t: L('רק את הסרטון הזה', 'Just this video') }, { v: true, t: part ? countOf(pl) : L(`את כל הפלייליסט (${pl.count})`, `The whole playlist (${pl.count})`) }]}/>
        <${ChooseVideos} open=${open}/></div>`;
}

const when = (ms) => new Date(ms).toLocaleString(Lang.hebrew ? 'he-IL' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' });
/// The link was pasted by hand although YTD had already filled it in. Stays until it is answered; Enter still downloads.
const AutoPasteQuestion = () => html`<div class="card line"><${Icon} n="clipboard" size=${20} cls="tint"/>
    <div class="grow"><b>${L('לבטל את ההדבקה האוטומטית?', 'Turn off automatic pasting?')}</b><p class="dim">${L('הדבקת קישור ש-YTD כבר הכניס לבד. אפשר לשנות את זה גם בהגדרות.', 'You pasted a link that YTD had already filled in. You can also change this in Settings.')}</p></div>
    <button type="button" class="btn" onClick=${() => act('keepAutoPaste', false)}>${L('כן, לבטל', 'Turn off')}</button>
    <button type="button" class="btn" onClick=${() => act('keepAutoPaste', true)}>${L('לא, להשאיר', 'Keep')}</button></div>`;

const AlreadyDownloaded = ({ p }) => html`<div class="card warm line"><${Icon} n="history" size=${20} cls="orange"/>
    <div class="grow"><b>${L('כבר הורדת את הסרטון הזה', 'You already downloaded this video')}${p.count > 1 && L(` (${p.count} פעמים)`, ` (${p.count} times)`)}</b><p class="dim one">${when(p.date)} · ${p.subtitle}</p></div>
    <button type="button" class="btn" onClick=${() => act('reveal', p.id)}>${L('הצג בתיקייה', 'Show in folder')}</button></div>`;

function Ranges({ st }) {
    const s = st.settings, chapters = st.info?.chapters ?? [];
    const tidy = (v) => { const t = parseTypedTime(v); return v.trim() && t != null ? fieldTime(t) : null; };
    const field = (r, k, hint, label) => html`<${Field} key=${k} value=${r[k]} rev=${st.rev} dir="ltr" class="time" placeholder=${hint} aria-label=${label} tidy=${tidy} onText=${(v) => act('range', r.id, k, v)} onEnter=${() => act('download')}/>`;
    return html`<div class="card ranges">${st.ranges.map((r) => {
        const p = parseRange(r);
        return html`<div class="line" key=${r.id}><${Icon} n="scissors" cls="tint"/><span>${L('מ-', 'From')}</span>${field(r, 'start', '00:00', L('התחלה', 'Start'))}<span>${L('עד', 'to')}</span>${field(r, 'end', L('הסוף', 'end'), L('סוף', 'End'))}
            ${r.problem ? html`<span class="note red"><${Icon} n="circle-alert"/>${r.problem}</span>`
                        : html`<span class="dim">${p?.[1] != null ? L(`משך ${formatTime(p[1] - p[0])}`, `Length ${formatTime(p[1] - p[0])}`) : L('עד סוף הסרטון', 'to the end of the video')}</span>`}
            <span class="grow"/>${st.ranges.length > 1 && html`<${IconButton} icon="circle-minus" size=${20} title=${L('הסר קטע', 'Remove clip')} onClick=${() => act('removeRange', r.id)}/>`}</div>`;
    })}
        <div class="line"><button type="button" class="text" onClick=${() => act('addRange')}><${Icon} n="plus" size=${15}/>${L('קטע נוסף', 'Another clip')}</button>
            ${chapters.length > 0 && html`<${Menu} label=${L('בחר פרק', 'Pick a chapter')} icon="list" items=${[...chapters.map((c, i) => ({ t: html`<span class="mono">${formatTime(c.start)}</span> <bdi>${c.title}</bdi>`, on: () => act('addChapter', i) })), null,
                { t: L(`כל ${chapters.length} הפרקים, קובץ לכל פרק`, `All ${chapters.length} chapters, one file each`), on: () => act('addAllChapters') }]}/>`}
            <span class="grow"/><span class="faint small">${s.kind === 'video' && s.codec !== 'h264'
                ? L(`קטע נחתך במדויק, ולכן נשמר כ-H.264 ולא כ-${codecTitle[s.codec]}`, `Clips are cut exactly, so they are saved as H.264 rather than ${codecTitle[s.codec]}`)
                : L(`אפשר לכתוב ${ltr('145 → 01:45')} · ${ltr('1:30')} · ${ltr('1:02:03')} · ${ltr('1m30s')}`, 'You can type 145 → 01:45 · 1:30 · 1:02:03 · 1m30s')}</span></div></div>`;
}

// ---------- the list ----------

function Empty({ st }) {
    const tip = (icon, title, text) => html`<div class="tip"><span class="disc"><${Icon} n=${icon} size=${18}/></span><div><b>${title}</b><p class="dim">${text}</p></div></div>`;
    return html`<div class="empty"><span class="disc huge"><${Icon} n="arrow-down-to-line" size=${42}/></span><div class="tips">
        ${tip('list-music', L('כמה סרטונים בבת אחת', 'Several videos at once'), L('קישור לפלייליסט, שלם או רק מה שתבחר, או כמה קישורים בהדבקה אחת.', 'A playlist link, all of it or the videos you choose, or several links in one paste.'))}
        ${tip('scissors', L('רק קטע', 'Just a part'), L('לפי זמנים או לפי פרק. קישור עם זמן מתחיל את הקטע משם.', 'By time or chapter. A link with a timestamp starts the clip there.'))}
        ${tip('radio', L('שידורים חיים', 'Live streams'), L('מקליט מהרגע שלוחצים עד שעוצרים, והקובץ נשמר כשעוצרים.', 'Records from when you press Download until you stop, then saves the file.'))}
        ${st.settings.autoPaste && tip('clipboard', L('בלי להדביק', 'No pasting needed'), L('העתקת קישור? הוא נכנס לבד כשחוזרים לאפליקציה.', 'Copied a link? It fills in by itself when you come back to the app.'))}
        ${tip('file-video', L('קובץ מהמחשב', 'A file on this computer'), L('גרור סרטון לחלון כדי להמיר אותו, להקטין אותו לשליחה או להוציא ממנו MP3.', 'Drag a video onto the window to convert it, shrink it for sharing or take an MP3 out of it.'))}
        ${tip('lock-open', L('סרטונים נעולים', 'Locked videos'), L('הגבלת גיל או חברי ערוץ: בהגדרות מתחברים דרך הדפדפן.', 'Age-restricted or members-only: sign in through your browser in Settings.'))}</div></div>`;
}

/// From this many downloads on, the list has a search field.
const LONG_LIST = 9;
function Downloads({ st, report }) {
    const [query, setQuery] = useState(''), { jobs } = st, long = jobs.length >= LONG_LIST, q = long ? query.trim() : '';
    const found = q ? jobs.filter((j) => matchesSearch(q, `${j.title} ${j.uploader ?? ''} ${j.subtitle}`)) : jobs, open = jobs.filter((j) => j.state === 'failed' || j.state === 'cancelled').length;
    if (!jobs.length) return html`<section class="list"><${Empty} st=${st}/></section>`;
    return html`<section class="list"><div class="line head"><h3>${L('הורדות', 'Downloads')}</h3><span class="count">${q ? ltr(`${found.length} / ${jobs.length}`) : jobs.length}</span><span class="grow"/>
            ${long && html`<label class="search"><${Icon} n="search" size=${15} cls="dim"/><input type="text" value=${query} spellcheck="false" placeholder=${L('חיפוש', 'Search')} aria-label=${L('חיפוש ברשימה', 'Search the list')} onInput=${(e) => setQuery(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Escape') setQuery(''); }}/>
                ${query && html`<${IconButton} icon="x" size=${14} solid=${false} title=${L('נקה', 'Clear')} onClick=${() => setQuery('')}/>`}</label>`}
            ${!q && open > 1 && html`<button type="button" class="text" onClick=${() => act('retryAll')}>${L(`המשך הכול (${open})`, `Continue all (${open})`)}</button>`}
            ${!q && jobs.some((j) => ['done', 'failed', 'cancelled'].includes(j.state)) && html`<button type="button" class="text" onClick=${() => act('clearFinished')}>${L('נקה רשימה', 'Clear list')}</button>`}</div>
        ${found.map((j) => html`<${Row} key=${j.id} j=${j} st=${st} report=${report}/>`)}
        ${q && !found.length && html`<p class="dim none">${L('לא נמצאו הורדות', 'No downloads found')}</p>`}</section>`;
}

function Row({ j, st, report }) {
    const active = j.state === 'running' || j.state === 'processing';
    const status = j.state === 'done' ? (j.fileMissing ? ['circle-help', 'orange'] : j.warning ? ['triangle-alert', 'orange', false] : ['circle-check', 'green'])
        : { failed: ['circle-alert', 'red'], cancelled: ['circle-x', 'dim', false], queued: ['clock', 'dim', false] }[j.state];
    const tell = html`<${IconButton} icon="message-square-warning" size=${22} solid=${false} title=${L('דווח על התקלה…', 'Report the problem…')} onClick=${() => report(j.id)}/>`;
    const again = (t = L('נסה שוב', 'Try again')) => html`<${IconButton} icon="rotate-cw" size=${22} solid=${false} title=${t} onClick=${() => act('retry', j.id)}/>`;
    const actions = () => {
        if (j.state === 'done') return html`${j.alreadyExisted && html`<${IconButton} icon="circle-arrow-down" title=${L('הורד שוב והחלף את הקובץ הקיים', 'Download again and replace the existing file')} onClick=${() => act('retry', j.id, { overwrite: true })}/>`}
            <${IconButton} icon="circle-play" title=${L('פתח', 'Open')} onClick=${() => act('open', j.id)}/><${IconButton} icon="folder" size=${23} solid=${false} title=${L('הצג בתיקייה', 'Show in folder')} onClick=${() => act('reveal', j.id)}/>`;
        if (j.state === 'failed') {
            if (j.needsCookies) return html`<${Menu} label=${L('נסה עם החשבון מ…', 'Retry with account from…')} items=${signInItems(st, (b) => act('retry', j.id, { browser: b }))}/>${tell}${again()}`;
            if (j.needsFolder) return html`<button type="button" class="btn" onClick=${() => act('chooseFolderAndRetry', j.id)}>${L('בחר תיקייה', 'Choose folder')}</button>${tell}`;
            return html`${tell}${again()}`;
        }
        if (j.state === 'cancelled') return again(j.restored ? L('המשך', 'Continue') : undefined);
        return j.isLive && active ? html`<${IconButton} icon="circle-stop" title=${L('עצור ושמור את מה שהוקלט', 'Stop and keep what was recorded')} onClick=${() => act('cancel', j.id)}/>`
                                  : html`<${IconButton} icon="circle-x" title=${L('בטל', 'Cancel')} onClick=${() => act('cancel', j.id)}/>`;
    };
    return html`<article class="card job" draggable=${j.state === 'done'} onDragStart=${(e) => { e.preventDefault(); window.ytd.drag(j.id); }}
            onDblClick=${(e) => { if (!e.target.closest('button')) act('open', j.id); }} onContextMenu=${(e) => { if (!getSelection().toString()) { e.preventDefault(); window.ytd.jobMenu(j.id); } }}>
        <${Picture} src=${j.thumbnail} cls="small">${(j.kind !== 'video' || !j.thumbnail) && html`<${Icon} n=${j.kind === 'audio' ? 'music' : 'film'} size=${22} cls=${j.thumbnail ? 'over' : 'dim'}/>`}<//>
        <div class="about"><h4 class="one" dir="auto">${j.title}</h4><p class="dim one">${j.subtitle}</p>
            ${active && html`<div class=${cx('bar', j.progress == null && 'busy')} role="progressbar" aria-valuenow=${j.progress != null ? Math.round(j.progress * 100) : null}><i style=${{ width: j.progress != null ? `${(j.progress * 100).toFixed(1)}%` : '' }}/></div>`}
            <p class=${cx('state', j.state === 'failed' ? 'red' : j.warning ? 'orange' : 'dim')}>${status && html`<${Icon} n=${status[0]} size=${15} cls=${status[1]} solid=${status[2] !== false}/>`}<span>${j.detail}</span></p>
            ${j.state === 'failed' && j.errorLine && !j.detail.includes(j.errorLine.slice(0, 40)) && html`<p class="mono dim raw" dir="ltr" title=${j.errorLine}>${j.errorLine}</p>`}</div>
        <div class="actions">${actions()}</div></article>`;
}

// ---------- footer, questions ----------

function Footer({ st }) {
    const u = st.updates;
    return html`<footer><button type="button" class="text dim" title=${L('פתח את תיקיית ההורדות', 'Open the downloads folder')} onClick=${() => act('openFolder')}><${Icon} n="folder" size=${15}/><bdi dir="ltr">${st.outputDir}</bdi></button>
        ${u.updating && html`<span class="line dim"><${Spinner}/>${L('מעדכן את yt-dlp…', 'Updating yt-dlp…')}</span>`}<span class="grow"/>
        ${u.appState === 'available' && html`<button type="button" class="text tint" title=${L('מעדכן ופותח את האפליקציה מחדש', 'Updates and reopens the app')} onClick=${() => act('installApp')}><${Icon} n="circle-arrow-down" size=${15}/>${L(`גרסה ${u.appLatest} זמינה · עדכן`, `Version ${u.appLatest} is out · Update`)}</button>
            ${u.notes.hasPreview && !u.notes.mode && html`<button type="button" class="text dim" title=${L('מה תקבל בעדכון, לפני שמעדכנים', 'What the update brings, before you update')} onClick=${() => act('previewNotes')}>${L('מה חדש?', "What's new?")}</button>`}`}
        ${u.appState === 'installing' && html`<span class="line dim"><${Spinner}/>${st.hasActive ? L('YTD יתעדכן כשההורדות יסתיימו', 'YTD will update when downloads finish') : L('מעדכן את YTD…', 'Updating YTD…') + (u.appProgress > 0 && u.appProgress < 1 ? ` ${Math.round(u.appProgress * 100)}%` : '')}</span>`}
        ${u.appState === 'installFailed' && html`<button type="button" class="text orange" title=${u.appError} onClick=${() => act('installApp')}><${Icon} n="triangle-alert" size=${15}/>${L('העדכון נכשל · נסה שוב', 'Update failed · Try again')}</button>`}
        <button type="button" class="text dim" title=${L('הגדרות (Ctrl+,)', 'Settings (Ctrl+,)')} onClick=${() => window.ytd.settings()}><${Icon} n="settings" size=${15}/>${L('הגדרות', 'Settings')}</button></footer>`;
}

function Question({ q }) {
    const box = useRef();
    useEffect(() => { box.current.querySelector('.primary')?.focus(); }, []);
    const answer = (i) => act('answer', q.id, i);
    return html`<div class="veil" onKeyDown=${(e) => { if (e.key === 'Escape') answer(q.buttons.length - 1); }}><div class="question" role="alertdialog" aria-modal="true" ref=${box}>
        <h2>${q.title}</h2><p class="dim">${q.text}</p>
        <div class="line">${q.buttons.map((t, i) => html`<button type="button" class=${cx('btn', i === q.primary && 'primary')} onClick=${() => answer(i)}>${t}</button>`)}</div></div></div>`;
}
