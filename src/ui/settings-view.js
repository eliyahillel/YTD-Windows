// The Settings window, and the "What's new" list it shares with the main window's banner.
import { html, act, cx, Icon, Segments, Spinner, Switch, useEffect, useState } from './kit.js';
import { L, ltr } from '../core/lang.js';
import { ReportPanel } from './panels.js';

/// The versions' notes: an icon and one line per change; a small version heading when there are several.
export const NotesList = ({ versions, headings }) => html`<div class="notes">${versions.map((v) => html`<div key=${v.version}>
    ${(headings || versions.length > 1) && html`<span class="small dim">${L(`גרסה ${v.version}`, `Version ${v.version}`)}</span>`}
    ${v.items.map((i) => html`<p><${Icon} n=${i.icon} size=${16} cls="tint"/><span>${L(i.he, i.en)}</span></p>`)}</div>`)}</div>`;

const Group = ({ title, foot, children }) => html`<section class="group"><h3>${title}</h3><div class="rows">${children}</div>${foot && html`<p class="foot">${foot}</p>`}</section>`;
const Line = ({ label, children }) => html`<div class="set"><span class="label">${label}</span>${children}</div>`;
const Pick = ({ value, options, onPick, disabled, label }) => html`<select class="box" value=${value} disabled=${disabled} aria-label=${label} onChange=${(e) => onPick(e.target.value)}>${options.map(([v, t]) => html`<option key=${v} value=${v}>${t}</option>`)}</select>`;
const Note = ({ icon, color, children }) => html`<span class=${`note ${color}`}><${Icon} n=${icon}/><span>${children}</span></span>`;

export function SettingsView({ st }) {
    const s = st.settings, set = (k) => (v) => act('set', k, v), [notes, setNotes] = useState(false), [report, setReport] = useState(false);
    const b = s.cookiesBrowser, own = ['chrome', 'edge', 'brave'].includes(b), bName = st.browsers.find((x) => x.id === b)?.name ?? b;
    const p = st.plugin, u = st.updates, checking = u.ytState === 'checking' || u.ytState === 'updating' || u.appState === 'checking' || u.appState === 'installing';
    return html`<main class="settings" inert=${report}>
        <${Group} title=${L('שפה', 'Language')}><${Line} label=${L('שפת הממשק', 'Interface language')}><${Pick} value=${s.language} label=${L('שפת הממשק', 'Interface language')} onPick=${set('language')} options=${[['system', L('לפי המערכת', 'System')], ['he', 'עברית'], ['en', 'English']]}/><//><//>
        <${Group} title=${L('מראה', 'Appearance')}><${Line} label=${L('ערכת צבעים', 'Color theme')}><${Segments} value=${s.appearance} onChange=${set('appearance')} options=${[{ v: 'system', t: L('לפי המערכת', 'System') }, { v: 'light', t: L('בהיר', 'Light') }, { v: 'dark', t: L('כהה', 'Dark') }]}/><//><//>
        <${Group} title=${L('צליל', 'Sound')}><${Line} label=${L('צליל בסוף הורדה', 'Play a sound when a download ends')}><${Switch} on=${s.soundOn} onChange=${set('soundOn')} label=${L('צליל בסוף הורדה', 'Play a sound when a download ends')}/><//>
            <${Line} label=${L('צליל', 'Sound')}><${Pick} value=${s.soundName} label=${L('צליל', 'Sound')} disabled=${!s.soundOn} onPick=${set('soundName')} options=${st.sounds.map((n) => [n, n])}/><//><//>
        <${Group} title=${L('שמירה', 'Saving')}><${Line} label=${L('תיקיית הורדות', 'Downloads folder')}><bdi class="path one" dir="ltr" title=${s.outputDir}>${st.outputDir}</bdi><button type="button" class="btn" onClick=${() => act('chooseFolder')}>${L('שנה…', 'Change…')}</button><//>
            <${Line} label=${L('הטמע פרטים ותמונת עטיפה בתוך הקובץ', 'Embed details and cover art in the file')}><${Switch} on=${s.embedMeta} onChange=${set('embedMeta')} label=${L('הטמע פרטים ותמונת עטיפה בתוך הקובץ', 'Embed details and cover art in the file')}/><//><//>
        <${Group} title=${L('הדבקה', 'Pasting')}><${Line} label=${L('הדבק לבד קישור שהועתק, כשחוזרים ל-YTD', 'Paste a copied link by itself when you come back to YTD')}><${Switch} on=${s.autoPaste} onChange=${set('autoPaste')} label=${L('הדבק לבד קישור שהועתק, כשחוזרים ל-YTD', 'Paste a copied link by itself when you come back to YTD')}/><//><//>
        <${Group} title=${L('קיצור מקלדת', 'Keyboard shortcut')} foot=${L('מעתיקים קישור בדפדפן ולוחצים על הקיצור: YTD עולה לחזית עם הקישור ואפשרויות ההורדה, ו-Enter מוריד. כשזה פועל, סגירת החלון משאירה את YTD ליד השעון.', 'Copy a link in the browser and press the shortcut: YTD comes to the front with the link and the download options, and Enter downloads. While this is on, closing the window leaves YTD next to the clock.')}>
            <${Line} label=${L('פתיחת YTD מכל תוכנה, עם הקישור שהועתק', 'Open YTD from any program, with the copied link')}><${Switch} on=${s.shortcutOn} onChange=${set('shortcutOn')} label=${L('פתיחת YTD מכל תוכנה, עם הקישור שהועתק', 'Open YTD from any program, with the copied link')}/><//>
            ${s.shortcutOn && html`<${Line} label=${st.shortcutTaken ? html`<${Note} icon="triangle-alert" color="orange">${L('תוכנה אחרת כבר משתמשת בקיצור הזה', 'Another program already uses this shortcut')}<//>` : L('הקיצור', 'Shortcut')}><${Shortcut} value=${s.shortcut} onPick=${set('shortcut')}/><//>`}<//>
        <${Group} title=${L('סרטונים שדורשים התחברות', 'Videos that require sign-in')} foot=${L(
            'נחוץ רק לסרטונים עם הגבלת גיל, לחברי ערוץ או כשיוטיוב שואל "האם אתה רובוט". ב-Chrome, ב-Edge וב-Brave מתחברים פעם אחת בחלון נפרד ש-YTD פותח, כי Windows לא נותן לתוכנות אחרות לקרוא את החשבון מהדפדפן הרגיל. מ-Firefox קורא YTD את החשבון ישר מהפרופיל. בשני המקרים הוא לוקח רק את העוגיות של יוטיוב והתחברות גוגל (לא Gmail או Drive), לקובץ זמני שנמחק בסוף כל הורדה. מומלץ להתחבר עם חשבון גוגל משני: כך החשבון הראשי לא בסיכון.',
            "Only needed for age-restricted or members-only videos, or when YouTube asks whether you are a robot. With Chrome, Edge and Brave you sign in once, in a separate window YTD opens, because Windows doesn't let other programs read the account from your everyday browser. From Firefox, YTD reads the account straight from the profile. Either way it takes only YouTube and Google sign-in cookies (never Gmail or Drive), into a temporary file deleted after every download. A secondary Google account is best: your main account stays out of it.")}>
            <${Line} label=${L('חשבון יוטיוב מדפדפן', 'YouTube account from browser')}><${Pick} value=${b} label=${L('חשבון יוטיוב מדפדפן', 'YouTube account from browser')} disabled=${!!st.signingIn} onPick=${(v) => act('browser', v)} options=${[['', L('ללא', 'None')], ...st.browsers.map((x) => [x.id, x.name])]}/><//>
            ${b === 'firefox' && st.profiles.length > 1 && html`<${Line} label=${L('פרופיל', 'Profile')}><${Pick} value=${st.firefoxProfile} label=${L('פרופיל', 'Profile')} onPick=${set('firefoxProfile')} options=${st.profiles.map((x) => [x.id, x.name])}/><//>`}
            ${own && html`<div class="set">${st.signingIn ? html`<span class="label dim">${L('התחבר בחלון שנפתח, וסגור אותו כשסיימת', 'Sign in in the window that opened, then close it')}</span><${Spinner}/><button type="button" class="btn" onClick=${() => act('cancelSignIn')}>${L('ביטול', 'Cancel')}</button>`
                : st.signedIn[b] ? html`<span class="label"><${Note} icon="badge-check" color="green">${L(`מחובר דרך ${bName}`, `Signed in through ${bName}`)}<//></span><button type="button" class="btn" onClick=${() => act('signOut', b)}>${L('התנתק', 'Sign out')}</button>`
                : html`<span class="label dim">${L('עוד לא מחובר', 'Not signed in yet')}</span><button type="button" class="btn primary" onClick=${() => act('signIn', b)}>${L('התחבר…', 'Sign in…')}</button>`}</div>`}
            ${st.cookieProblem && html`<div class="set"><${Note} icon="triangle-alert" color="orange">${st.cookieProblem}<//></div>`}<//>
        ${p && html`<${Group} title="DaVinci Resolve" foot=${L('ל-DaVinci Resolve Studio. ייתכן ש-Windows יבקש אישור מנהל פעם אחת. אחרי ההתקנה פותחים מחדש את DaVinci, והפאנל נמצא ב-' + ltr('Workspace › Workflow Integrations › YTDavinci') + '.',
                'For DaVinci Resolve Studio. Windows may ask for an administrator once. Then restart DaVinci; the panel is in Workspace › Workflow Integrations › YTDavinci.')}>
            <div class="set">${p.installed ? html`<span class="label"><${Note} icon="badge-check" color="green">${L('YTDavinci מותקן', 'YTDavinci is installed')}<//></span>${p.busy ? html`<${Spinner}/>` : html`<button type="button" class="btn" onClick=${() => act('removePlugin')}>${L('הסר', 'Remove')}</button>`}`
                : html`<span class="label dim">${p.studio ? L('הורדה מתוך DaVinci, ישר לפרויקט', 'Download from inside DaVinci, straight into the project') : p.resolve ? L('מותקנת הגרסה החינמית — נדרש DaVinci Resolve Studio', 'Free edition detected — DaVinci Resolve Studio is required') : L('DaVinci Resolve לא נמצא במחשב', "DaVinci Resolve wasn't found on this computer")}</span>
                    ${p.busy ? html`<${Spinner}/>` : html`<button type="button" class="btn" disabled=${!p.studio} onClick=${() => act('installPlugin')}>${L('התקן את YTDavinci', 'Install YTDavinci')}</button>`}`}</div>
            ${p.note && html`<div class="set"><${Note} icon="triangle-alert" color="orange">${p.note}<//></div>`}<//>`}
        <${Group} title=${L('עדכונים', 'Updates')}><${Line} label=${L('בדוק עדכונים בכל פתיחה של האפליקציה', 'Check for updates every time the app opens')}><${Switch} on=${s.autoUpdate} onChange=${set('autoUpdate')} label=${L('בדוק עדכונים בכל פתיחה של האפליקציה', 'Check for updates every time the app opens')}/><//>
            <div class="set"><b class="name">YTD</b><span class="label"><${AppStatus} u=${u} busy=${st.hasActive}/></span><button type="button" class="btn" onClick=${() => setNotes(!notes)}>${L('מה חדש', "What's new")}</button>
                ${['checking', 'installing'].includes(u.appState) && html`<${Spinner}/>`}${u.appState === 'installFailed' && html`<button type="button" class="btn" onClick=${() => act('downloadPage')}>${L('לדף ההורדה', 'Download page')}</button>`}${['available', 'installFailed'].includes(u.appState) && html`<button type="button" class="btn primary" onClick=${() => act('installApp')}>${L('עדכן ופתח מחדש', 'Update & reopen')}</button>`}</div>
            ${notes && html`<div class="set allnotes"><${NotesList} versions=${u.bundledNotes} headings/></div>`}
            <div class="set"><b class="name">yt-dlp</b><span class="label"><${YtStatus} u=${u}/></span>${['checking', 'updating'].includes(u.ytState) && html`<${Spinner}/>`}
                ${u.ytState === 'available' && html`<button type="button" class="btn primary" onClick=${() => act('installYtdlp')}>${L(`עדכן ל-${u.ytLatest}`, `Update to ${u.ytLatest}`)}</button>`}
                ${u.ytState === 'installFailed' && html`<button type="button" class="btn" onClick=${() => act('installYtdlp')}>${L('נסה שוב', 'Try again')}</button>`}</div>
            <div class="set"><span class="label"/><button type="button" class="btn" disabled=${checking} onClick=${() => act('checkUpdates')}>${L('בדוק עדכונים', 'Check for updates')}</button></div><//>
        <${Group} title=${L('עזרה', 'Help')}><${Line} label=${L('משהו לא עובד?', "Something isn't working?")}><button type="button" class="btn" onClick=${() => setReport(true)}>${L('דיווח על תקלה…', 'Report a problem…')}</button><//><//></main>
        ${report && html`<${ReportPanel} id="last" close=${() => setReport(false)}/>`}`;
}

/// A button that shows the shortcut; after a click, the next keys pressed become the new one.
function Shortcut({ value, onPick }) {
    const [on, setOn] = useState(false);
    useEffect(() => {
        if (!on) return;
        const press = (e) => {
            e.preventDefault();
            if (e.key === 'Escape') return setOn(false);
            const key = /^(?:Key([A-Z])|Digit(\d)|(F\d{1,2}))$/.exec(e.code), mods = [e.ctrlKey && 'Control', e.metaKey && 'Super', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
            // with one modifier it would take over a key other programs need (Ctrl+C)
            if (!key || (!key[3] && (mods.length < 2 || !(e.ctrlKey || e.altKey || e.metaKey)))) return;
            onPick([...mods, key[1] ?? key[2] ?? key[3]].join('+'));
            setOn(false);
        }, away = () => setOn(false);
        window.addEventListener('keydown', press, true);
        window.addEventListener('blur', away);
        return () => { window.removeEventListener('keydown', press, true); window.removeEventListener('blur', away); };
    }, [on]);
    return html`<button type="button" class=${cx('btn', on && 'listening')} title=${L('לחץ כדי לשנות', 'Click to change')} onClick=${() => setOn(!on)}><${Icon} n="keyboard"/>${on ? L('לחץ על הצירוף החדש…', 'Press the new keys…') : html`<bdi dir="ltr">${value.replace('Control', 'Ctrl').replace('Super', 'Win').replaceAll('+', ' + ')}</bdi>`}</button>`;
}

const offline = () => html`<${Note} icon="wifi-off" color="orange">${L('הבדיקה נכשלה. יש חיבור לאינטרנט?', "Couldn't check. Are you online?")}<//>`;
const looking = () => html`<span class="dim">${L('בודק אם יש גרסה חדשה…', 'Checking for a newer version…')}</span>`;

function AppStatus({ u, busy }) {
    switch (u.appState) {
        case 'checking': return looking();
        case 'upToDate': return html`<${Note} icon="badge-check" color="green">${L(`הגרסה העדכנית ביותר (${u.appVersion})`, `Latest version (${u.appVersion})`)}<//>`;
        case 'available': return html`<${Note} icon="circle-arrow-down" color="tint">${L(`יש גרסה חדשה: ${u.appLatest}. מותקנת: ${u.appVersion}`, `New version: ${u.appLatest}. Installed: ${u.appVersion}`)}<//>`;
        case 'installing': return html`<span class="dim">${busy ? L('יתעדכן כשההורדות יסתיימו', 'Will update when downloads finish') : L('מעדכן… האפליקציה תיפתח מחדש', 'Updating… the app will reopen') + (u.appProgress > 0 && u.appProgress < 1 ? ` (${Math.round(u.appProgress * 100)}%)` : '')}</span>`;
        case 'failed': return offline();
        case 'installFailed': return html`<${Note} icon="triangle-alert" color="orange">${L(`העדכון נכשל: ${u.appError}`, `Update failed: ${u.appError}`)}<//>`;
        default: return L(`גרסה ${u.appVersion}`, `Version ${u.appVersion}`);
    }
}
function YtStatus({ u }) {
    const v = u.ytVersion;
    switch (u.ytState) {
        case 'checking': return looking();
        case 'upToDate': return html`<${Note} icon="badge-check" color="green">${L(`אתה על הגרסה העדכנית ביותר (${v})`, `You're on the latest version (${v})`)}<//>`;
        case 'available': return html`<${Note} icon="circle-arrow-down" color="tint">${L(`יש גרסה חדשה: ${u.ytLatest}. מותקנת: ${v}`, `New version available: ${u.ytLatest}. Installed: ${v}`)}<//>`;
        case 'updating': return html`<span class="dim">${L('מעדכן…', 'Updating…')}</span>`;
        case 'updated': return html`<${Note} icon="badge-check" color="green">${L(`עודכן. עכשיו על הגרסה העדכנית ביותר (${v})`, `Updated. Now on the latest version (${v})`)}<//>`;
        case 'installFailed': return html`<${Note} icon="wifi-off" color="orange">${L('העדכון של yt-dlp מ-GitHub נכשל. יש חיבור לאינטרנט?', 'Updating yt-dlp from GitHub failed. Are you online?')}<//>`;
        case 'failed': return offline();
        default: return L(`מותקנת גרסה ${v}`, `Installed version ${v}`);
    }
}
