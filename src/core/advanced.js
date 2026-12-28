// Advanced mode: the yt-dlp parameter catalog, the command parser, ffmpeg recipes and saved commands.
import { L } from './lang.js';
import { looksLikeURL, parseTime } from './text.js';

/// Undoes what "smart" typing does to commands copied from notes or web pages.
export function plainCommandText(s) {
    return s.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replaceAll('—', '--').replaceAll('–', '-').replaceAll('\u00A0', ' ');
}

/// Splits a command line: quotes, escapes, line continuations (bash `\`, cmd `^`, PowerShell backtick).
/// A backslash is an escape only before a quote or a line end, so Windows paths (C:\Videos) survive.
export function shellSplit(s) {
    const out = [];
    const c = [...plainCommandText(s).replace(/\r\n?/g, '\n')];
    let cur = '', inToken = false, quote = null;
    for (let i = 0; i < c.length; i++) {
        const ch = c[i], next = c[i + 1];
        if (quote) {
            if (ch === quote) quote = null;
            else if (ch === '\\' && quote === '"' && next !== undefined && '"\\$`'.includes(next)) cur += c[++i];
            else cur += ch;
        } else if (ch === "'" || ch === '"') {
            quote = ch; inToken = true;
        } else if ('\\^`'.includes(ch) && next === '\n') {
            i++;
            if (inToken) { out.push(cur); cur = ''; inToken = false; }
        } else if (ch === '\\' && (next === '"' || next === "'")) {
            cur += c[++i]; inToken = true;
        } else if (/\s/.test(ch)) {
            if (inToken) { out.push(cur); cur = ''; inToken = false; }
        } else {
            cur += ch; inToken = true;
        }
    }
    if (inToken) out.push(cur);
    return out;
}

/// The reverse: a readable command line in Windows style, quoting only what needs it. shellSplit(shellJoin(x)) = x.
export function shellJoin(args) {
    return args.map((a) => {
        if (a === '') return '""';
        if (/^[\p{L}\p{N}\-_.,:=/+%@\\]+$/u.test(a)) return a;
        let q = '';
        for (let i = 0; i < a.length; i++) {
            const ch = a[i], next = a[i + 1];
            if (ch === '"') q += '\\"';
            else if (ch === '\\' && (next === undefined || '"\\$`'.includes(next))) q += '\\\\';
            else q += ch;
        }
        return `"${q}"`;
    }).join(' ');
}

/// Options the app itself depends on (progress, file names, one video per job): flag → how many values follow it.
const appOwnedFlags = {
    '-q': 0, '--quiet': 0, '--no-progress': 0, '-j': 0, '--dump-json': 0, '-J': 0, '--dump-single-json': 0,
    '-s': 0, '--simulate': 0, '--skip-download': 0, '--no-download': 0, '-U': 0, '--update': 0,
    '-F': 0, '--list-formats': 0, '--list-subs': 0, '--flat-playlist': 0, '--yes-playlist': 0,
    '--newline': 0, '--progress': 0,
    '-O': 1, '--print': 1, '--progress-template': 1, '-a': 1, '--batch-file': 1, '--update-to': 1, '--encoding': 1,
    '--print-to-file': 2,
};
/// Options whose value is itself a link (so that link isn't mistaken for the video).
const urlValueFlags = new Set(['--proxy', '--geo-verification-proxy', '--referer', '--add-headers', '--add-header',
                               '--source-address', '--xff', '--cn-verification-proxy']);

const baseName = (s) => s.split(/[\\/]/).at(-1).toLowerCase();
export function isYtdlpName(s) { return ['yt-dlp', 'yt-dlp.exe', 'yt-dlp_macos', 'youtube-dl', 'youtube-dl.exe'].includes(baseName(s)); }
const isLinkAt = (t, i) => !t[i].startsWith('-') && looksLikeURL(t[i]) && !(i > 0 && urlValueFlags.has(t[i - 1]));

export function parseYtdlpArgs(text) {
    const t = shellSplit(text);
    if (t.length && isYtdlpName(t[0])) t.shift();
    const r = { args: [], removed: [], link: null };
    for (let i = 0; i < t.length; i++) {
        const a = t[i], name = a.startsWith('--') ? a.split('=')[0] : a;
        if (Object.hasOwn(appOwnedFlags, name)) {
            r.removed.push(name);
            i += a.includes('=') ? 0 : appOwnedFlags[name];
        } else if (isLinkAt(t, i)) {
            r.link ??= a;
        } else r.args.push(a);
    }
    return r;
}

/// A pasted "yt-dlp … <link>" command: the parameters without the program name and the link, plus the link.
export function splitCommand(text) {
    const t = shellSplit(text);
    if (t.length && isYtdlpName(t[0])) t.shift();
    let link = null;
    const rest = t.filter((a, i) => { if (link == null && isLinkAt(t, i)) { link = a; return false; } return true; });
    return { params: shellJoin(rest), link };
}

/// The parameters one by one: { flag, value (null: none, or not one of `valued`), words }.
function* eachParameter(args, valued) {
    for (let i = 0; i < args.length; i++) {
        const a = args[i], long = a.startsWith('--'), eq = long ? a.indexOf('=') : -1, flag = !long ? a.slice(0, 2) : eq > 0 ? a.slice(0, eq) : a;
        if (!valued.includes(flag)) { yield { flag: a, value: null, words: [a] }; continue; }
        const attached = long ? (eq > 0 ? a.slice(eq + 1) : null) : a.length > 2 ? a.slice(2) : null;
        yield { flag, value: attached ?? args[i + 1] ?? '', words: attached != null ? [a] : args.slice(i, i + 2) };
        if (attached == null) i++;
    }
}
const nameFlags = ['-o', '--output'];
/// ("-o subtitle:…" and the like name other files, not the video)
const namesVideo = (p) => nameFlags.includes(p.flag) && !/^(subtitle|thumbnail|description|annotation|infojson|link|chapter|pl_\w+):/.test(p.value);
/// A name without anything of the video in it, such as "My talk.%(ext)s".
const isFixedName = (p) => namesVideo(p) && !/%\((?!ext\))/.test(p.value);

/// Splits advanced parameters: those that fit every video, and those that were meant for one, a part of it
/// (--download-sections) or a fixed file name. Left on, they would cut and name the next videos too.
export function forOneVideo(args) {
    const all = [...eachParameter(args, ['--download-sections', ...nameFlags])], part = all.some((p) => p.flag === '--download-sections');
    const cuts = all.some((p) => /^--(sponsorblock-remove|remove-chapters)/.test(p.flag));
    const one = (p) => p.flag === '--download-sections' || isFixedName(p) || (part && !cuts && p.flag === '--force-keyframes-at-cuts');
    return { lasting: all.filter((p) => !one(p)).flatMap((p) => p.words), once: all.filter(one).flatMap((p) => p.words) };
}
/// For several videos at once: a fixed name can't fit them all, so YTD names them.
export const withoutFixedName = (args) => [...eachParameter(args, nameFlags)].filter((p) => !isFixedName(p)).flatMap((p) => p.words);
/// The user's own name for the file, with `suffix` before its type: "talk.%(ext)s" → "talk (2).%(ext)s".
export const withNameSuffix = (args, suffix) => (suffix ? [...eachParameter(args, nameFlags)].flatMap((p) => (namesVideo(p) ? [p.flag, p.value.replace(/(\.%\(ext\)s|\.[A-Za-z0-9]{2,4})?$/, (e) => suffix + e)] : p.words)) : args);
/// Where the first part asked for with --download-sections begins, in seconds; null = no such parameter, or one that isn't plain times.
export function firstSection(args) {
    const parts = [...eachParameter(args, ['--download-sections'])].filter((p) => p.value != null).flatMap((p) => (p.value.startsWith('*') ? p.value.slice(1).split(',') : [null]));
    const starts = parts.map((x) => { const m = /^\s*\*?([0-9:.]+)\s*-/.exec(x ?? ''); return m ? parseTime(m[1]) : null; });
    return starts.length && starts.every((x) => x != null) ? Math.min(...starts) : null;
}

/// YouTube still calls Hebrew by its old code, "iw": asking for "he" alone finds nothing there.
export const hebrewToo = (args) => args.map((a, i) => {
    const flags = ['--sub-langs', '--sub-lang', '--srt-langs', '--srt-lang'], eq = a.indexOf('=');
    if (flags.includes(args[i - 1])) return subLangs(a);
    return eq > 0 && flags.includes(a.slice(0, eq)) ? a.slice(0, eq + 1) + subLangs(a.slice(eq + 1)) : a;
});
export const subLangs = (list) => list.split(',').flatMap((l) => (l.trim() === 'he' ? ['he', 'iw'] : [l.trim()])).filter((l, i, a) => l && a.indexOf(l) === i).join(',');

/// Not a yt-dlp parameter: YTD itself sets the finished file's date (the Mac app runs `touch` for this).
export const MTIME_FLAG = '--ytd-upload-date';

export const advSections = [['פורמט ואיכות', 'Format & quality'], ['תוכן', 'Content'], ['רשת', 'Network'], ['קבצים', 'Files']];

const opt = (id, section, kind, t, h, build, x = {}) => ({ id, section, kind, t, h, build, ...x });
export const ytdlpCatalog = [
    opt('format', 0, { text: '137+140' }, ['קוד פורמט', 'Format code'],
        ['בחירה ידנית של הזרמים להורדה. אפשר לבחור מהטבלה של הסרטון. גובר על הרזולוציה והקודק שבמסך הראשי.',
         "Picks exactly which streams to download. You can choose from the video's table. Overrides the resolution and codec on the main screen."],
        (v) => ['-f', v]),
    opt('merge', 0, { choice: ['mp4', 'mkv', 'webm', 'mov'] }, ['סוג קובץ לחיבור', 'Merge into'],
        ['סוג הקובץ שמתקבל כשמחברים וידאו ואודיו נפרדים.', 'The file type used when separate video and audio are joined.'],
        (v) => ['--merge-output-format', v]),
    opt('remux', 0, { choice: ['mp4', 'mkv', 'mov'] }, ['העברה לסוג קובץ אחר', 'Remux to'],
        ['משנה את סוג הקובץ בלי לקודד מחדש: מהיר ובלי איבוד איכות.', 'Changes the file type without re-encoding: fast, with no quality loss.'],
        (v) => ['--remux-video', v]),
    opt('sbremove', 1, 'toggle', ['הסרת קטעי חסות', 'Cut out sponsor segments'],
        ['חותך פרסומות מובנות, קידום עצמי ובקשות להירשם לערוץ, לפי מאגר SponsorBlock.',
         'Removes in-video ads, self-promotion and subscribe reminders, using the SponsorBlock database.'],
        () => ['--sponsorblock-remove', 'sponsor,selfpromo,interaction']),
    opt('sbmark', 1, 'toggle', ['סימון קטעי חסות כפרקים', 'Mark sponsor segments as chapters'],
        ['לא חותך כלום. רק מוסיף פרקים, כדי שיהיה קל לדלג.', "Doesn't cut anything; adds chapters so they're easy to skip."],
        () => ['--sponsorblock-mark', 'all']),
    opt('embedchapters', 1, 'toggle', ['פרקים בתוך הקובץ', 'Chapters inside the file'],
        ['שומר את הפרקים של הסרטון בקובץ, כדי לקפוץ ביניהם בנגן.', "Keeps the video's chapters in the file so players can jump between them."],
        () => ['--embed-chapters']),
    opt('splitchapters', 1, 'toggle', ['קובץ לכל פרק', 'A file per chapter'],
        ['בנוסף לקובץ המלא, שומר כל פרק כקובץ נפרד.', 'Besides the full file, saves each chapter as its own file.'],
        () => ['--split-chapters']),
    opt('embedsubs', 1, { text: 'he,en' }, ['כתוביות בתוך הקובץ', 'Subtitles inside the file'],
        ['מטמיע כתוביות בשפות שכתובות כאן, כולל כתוביות אוטומטיות. אפשר להדליק ולכבות אותן בנגן.',
         'Embeds subtitles in the languages listed, including auto-generated ones. They can be switched on and off in the player.'],
        (v) => ['--embed-subs', '--write-subs', '--write-auto-subs', '--sub-langs', subLangs(v)]),
    opt('mtime', 1, 'toggle', ['תאריך הקובץ = תאריך ההעלאה', 'File date = upload date'],
        ['במקום תאריך ההורדה, הקובץ יקבל את התאריך שבו הסרטון עלה ליוטיוב.', "The file gets the date the video was uploaded instead of today's date."],
        () => [MTIME_FLAG], { flags: ['נעשה על ידי YTD בסוף ההורדה', 'done by YTD when the download ends'] }),
    opt('rate', 2, { text: '5M' }, ['הגבלת מהירות', 'Speed limit'],
        ['מגביל את קצב ההורדה (5M = חמישה מגה-בייט בשנייה), כדי שהאינטרנט בבית לא ייחנק.',
         'Caps the download rate (5M = five megabytes per second) so the rest of the network stays usable.'],
        (v) => ['-r', v]),
    opt('frags', 2, { choice: ['1', '8', '16'] }, ['חלקים במקביל', 'Parallel pieces'],
        ['כמה חלקים מורידים בבת אחת (רגיל: 4). יותר יכול להאיץ, ופחות יכול לעזור בחיבור חלש.',
         'How many pieces download at once (normally 4). More can be faster; fewer can help on a weak connection.'],
        (v) => ['-N', v]),
    opt('ipv4', 2, 'toggle', ['רק IPv4', 'IPv4 only'],
        ['לפעמים פותר חסימות או איטיות של יוטיוב.', 'Sometimes fixes YouTube blocks or slowness.'], () => ['-4']),
    opt('proxy', 2, { text: 'socks5://127.0.0.1:1080' }, ['פרוקסי', 'Proxy'],
        ['מוריד דרך שרת פרוקסי או VPN.', 'Downloads through a proxy server or VPN.'], (v) => ['--proxy', v]),
    opt('restrict', 3, 'toggle', ['שמות קבצים באנגלית בלבד', 'Plain ASCII file names'],
        ['בלי עברית, רווחים ותווים מיוחדים. למערכות ולתוכנות ישנות.', 'No Hebrew, spaces or special characters. For old systems and software.'],
        () => ['--restrict-filenames']),
    opt('infojson', 3, 'toggle', ['קובץ נתונים מלא (JSON)', 'Full metadata (JSON)'],
        ['כל המידע שיש על הסרטון בקובץ JSON, למשל לארכיון.', 'Everything known about the video in a JSON file, e.g. for archiving.'],
        () => ['--write-info-json']),
];

/// What an option adds to the command, shown small under its explanation.
export function optionFlags(o) {
    if (o.flags) return L(o.flags[0], o.flags[1]);
    return shellJoin(o.build(o.kind === 'toggle' ? '1' : o.kind.text ?? o.kind.choice[0]));
}

/// The catalog's choices plus the typed parameters, in the order they join the command.
export function ytdlpExtra(advValues, advText) {
    const a = [];
    for (const o of ytdlpCatalog) { const v = (advValues[o.id] || '').trim(); if (v) a.push(...o.build(v)); }
    const r = parseYtdlpArgs(advText);
    return { ...r, args: [...a, ...r.args] };
}

// ---------- ffmpeg ----------

/// Hardware encoders YTD knows, best first, with settings close to the Mac app's (`-q:v 60` on Apple's chip).
/// `libx264`/`libx265` always work. Which one this computer really has is tested by the app (main/encoders.js).
export const encoders = {
    h264: {
        nvenc: ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '0'],
        qsv: ['-c:v', 'h264_qsv', '-preset', 'medium', '-global_quality', '19'],
        amf: ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', '19', '-qp_p', '21'],
        cpu: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'],
    },
    hevc: {
        nvenc: ['-c:v', 'hevc_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '24', '-b:v', '0'],
        qsv: ['-c:v', 'hevc_qsv', '-preset', 'medium', '-global_quality', '24'],
        amf: ['-c:v', 'hevc_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', '24', '-qp_p', '26'],
        cpu: ['-c:v', 'libx265', '-preset', 'fast', '-crf', '24'],
    },
    // a fixed bitrate, for the "small" recipe
    h264rate: {
        nvenc: ['-c:v', 'h264_nvenc', '-preset', 'p5', '-b:v', '2500k'],
        qsv: ['-c:v', 'h264_qsv', '-preset', 'medium', '-b:v', '2500k'],
        amf: ['-c:v', 'h264_amf', '-quality', 'quality', '-b:v', '2500k'],
        cpu: ['-c:v', 'libx264', '-preset', 'fast', '-b:v', '2500k'],
    },
};
export const enc = (kind, hw) => encoders[kind][hw] ?? encoders[kind].cpu;

const main = ['-map', '0:V:0', '-map', '0:a:0?'];      // the real video (not the cover picture) and its sound
const video = (f) => (k, a, hw) => (k === 'video' ? f(hw) : null);

/// A file of at most `mb` megabytes for this many seconds → { video, audio } in kbit/s and the height that looks best at that
/// rate; null = the video is too long for the size.
export function sizePlan(mb, seconds) {
    if (!(mb > 0) || !(seconds > 0)) return null;
    const total = (mb * 8000 * 0.95) / seconds;                  // 5% for the file's own structure
    const audio = total >= 1500 ? 128 : total >= 600 ? 96 : total >= 300 ? 64 : 48, video = Math.min(4000, Math.floor(total - audio));
    return video < 100 ? null : { video, audio, height: video >= 3000 ? 1080 : video >= 1000 ? 720 : video >= 450 ? 480 : 360 };
}
/// The size typed for the "small" recipe, in megabytes (25 when it isn't a number).
export const sizeLimit = (v) => { const n = Number(String(v ?? '').replace(/[^0-9.]/g, '')); return n >= 1 && n <= 100_000 ? n : 25; };
/// The "small" recipe's parameters for a plan.
export const smallArgs = (p, hw) => [...main, '-vf', `scale=-2:'min(${p.height},ih)'`, ...enc('h264rate', hw).map((x) => (x === '2500k' ? `${p.video}k` : x)), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', `${p.audio}k`, '-movflags', '+faststart'];

/// `make(kind, audioFormat, hw)` → { args, ext } or null when it doesn't apply to this kind of file.
/// `fileOnly`: for a file that is already on the computer (a download has these choices on the main screen).
export const ffRecipes = [
    { id: 'mp4', fileOnly: true, t: ['\u200FMP4 רגיל', 'Regular MP4'], tag: 'H264',
      h: ['H.264 עם קול AAC. נפתח בכל תוכנה ובכל מכשיר.', 'H.264 with AAC sound. Opens in every app and on every device.'],
      make: video((hw) => ({ args: [...main, ...enc('h264', hw), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart'], ext: 'mp4' })) },
    { id: 'mp3', fileOnly: true, t: ['\u200FMP3, רק הקול', 'MP3, sound only'], tag: 'MP3',
      h: ['פס הקול לבד, באיכות הגבוהה ביותר של MP3.', "The soundtrack alone, at MP3's highest quality."],
      make: () => ({ args: ['-map', '0:a:0', '-c:a', 'libmp3lame', '-q:a', '0'], ext: 'mp3' }) },
    { id: 'prores', t: ['\u200FProRes לעריכה', 'ProRes for editing'], tag: 'ProRes',
      h: ['קובץ גדול שרץ חלק ב-DaVinci Resolve וב-Premiere. ההמרה נעשית במעבד, אז היא לוקחת זמן.',
          'A large file that edits smoothly in DaVinci Resolve and Premiere. Converted on the processor, so it takes a while.'],
      make: video(() => ({ args: [...main, '-c:v', 'prores_ks', '-profile:v', '2', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le', '-c:a', 'pcm_s16le'], ext: 'mov' })) },
    { id: 'hevc', t: ['\u200FHEVC: חצי מהגודל', 'HEVC: half the size'], tag: 'HEVC',
      h: ['בערך אותה איכות בחצי מקום. נפתח בטלפונים ובטלוויזיות חדשים. ב-Windows ייתכן שתצטרך נגן כמו VLC.',
          'About the same quality in half the space. Opens on recent phones and TVs. On Windows you may need a player such as VLC.'],
      make: video((hw) => ({ args: [...main, ...enc('hevc', hw), '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'], ext: 'mp4' })) },
    { id: 'small', t: ['קטן לשליחה', 'Small, for sharing'], tag: 'small',
      h: ['קובץ שלא עובר את הגודל שתבחר, לוואטסאפ ולמייל. האיכות מחושבת לפי אורך הסרטון.', "A file that stays under the size you choose, for WhatsApp and email. The quality follows from the video's length."],
      make: video(() => ({ args: [], ext: 'mp4' })) },                    // worked out when the length is known: sizePlan, smallArgs
    { id: 'vertical', t: ['אנכי 9:16', 'Vertical 9:16'], tag: '9x16',
      h: ['חותך את מרכז התמונה לפורמט של סטוריז, שורטס וטיקטוק.', 'Crops the middle of the picture to the Stories, Shorts and TikTok format.'],
      make: video((hw) => ({ args: [...main, '-vf', "crop='min(iw,ih*9/16)':ih,scale=1080:1920,setsar=1", ...enc('h264', hw), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k'], ext: 'mp4' })) },
    { id: 'loudnorm', t: ['השוואת עוצמת הקול', 'Even out the volume'], tag: 'loudnorm',
      h: ['מביא את הקול לעוצמה אחידה, לפי התקן של שירותי הסטרימינג. התמונה לא משתנה.',
          "Brings the sound to a steady level, to the streaming-services standard. The picture isn't touched."],
      make: (k, a) => {
          const f = ['-af', 'loudnorm=I=-16:TP=-1.5:LRA=11'];
          if (k === 'video') return { args: [...main, '-c:v', 'copy', ...f, '-c:a', 'aac', '-b:a', '256k'], ext: 'mp4' };
          return a === 'mp3' ? { args: ['-map', '0:a:0', ...f, '-c:a', 'libmp3lame', '-q:a', '0'], ext: 'mp3' }
                             : { args: ['-map', '0:a:0', ...f, '-c:a', 'aac', '-b:a', '256k'], ext: 'm4a' };
      } },
    { id: 'fps30', t: ['30 פריימים לשנייה', '30 frames per second'], tag: '30fps',
      h: ['ממיר סרטון של 60 פריימים ל-30, לתוכנות או למכשירים שמתקשים איתו.', 'Turns a 60 fps video into 30 fps, for software or devices that struggle with it.'],
      make: video((hw) => ({ args: [...main, '-vf', 'fps=30', ...enc('h264', hw), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k'], ext: 'mp4' })) },
    { id: 'mute', t: ['בלי קול', 'No sound'], tag: 'no audio',
      h: ['מוריד את פס הקול. התמונה נשארת בדיוק כמו שהיא.', 'Drops the soundtrack. The picture stays exactly as it is.'],
      make: video(() => ({ args: ['-map', '0:V:0', '-c:v', 'copy', '-an'], ext: '' })) },
    { id: 'gif', t: ['GIF', 'GIF'], tag: 'GIF',
      h: ['אנימציה ברוחב 480 פיקסלים. מתאים לקטעים של כמה שניות, אז כדאי לשלב עם "רק קטע".',
          'A 480-pixel-wide animation. Best for a few seconds, so combine it with "Clip only".'],
      make: video(() => ({ args: ['-map', '0:V:0', '-vf', 'fps=12,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse', '-loop', '0'], ext: 'gif' })) },
];

/// A pasted ffmpeg command: keeps only the processing part (no program name, input, overwrite flag or output file).
export function parseFFmpegArgs(text) {
    const t = shellSplit(text);
    if (t.length && ['ffmpeg', 'ffmpeg.exe'].includes(baseName(t[0]))) t.shift();
    const args = [];
    let ext = null;
    for (let i = 0; i < t.length; i++) {
        const a = t[i];
        if (a === '-i') { i++; continue; }
        if (['-y', '-n', '-hide_banner', '-nostdin'].includes(a)) continue;
        // the last word is the output file when it looks like a file name
        if (i === t.length - 1 && !a.startsWith('-') && !a.includes('=') && isNaN(Number(a))) {
            const m = /\.([A-Za-z][A-Za-z0-9]{1,4})$/.exec(a);
            if (m) { ext = m[1].toLowerCase(); continue; }
        }
        args.push(a);
    }
    return { args, ext };
}

/// The ffmpeg step the current choices ask for, or null: { args, ext, tag, keepOriginal, fallback?, sizeMB? }.
/// `sizeMB`: the most the new file may weigh; its parameters are worked out from the length (`smallArgs`).
/// `fallback`: the same step on the processor, if the graphics card's encoder refuses this video.
export function ffStep({ ffRecipe, ffCustom, ffExt, ffKeep, ffSize, kind, audioFormat }, hw = 'cpu') {
    if (kind === 'subs') return null;
    if (ffRecipe === 'custom') {
        const p = parseFFmpegArgs(ffCustom);
        if (!p.args.length) return null;
        const e = ffExt.trim().replace(/^\.+|\.+$/g, '');
        return { args: p.args, ext: e ? e.toLowerCase() : (p.ext ?? ''), tag: 'ffmpeg', keepOriginal: ffKeep };
    }
    const r = ffRecipes.find((x) => x.id === ffRecipe);
    const made = r?.make(kind, audioFormat, hw);
    if (!made) return null;
    const step = { ...made, tag: r.tag, keepOriginal: ffKeep };
    if (r.id === 'small') return { ...step, sizeMB: sizeLimit(ffSize) };
    const cpu = r.make(kind, audioFormat, 'cpu').args;
    if (cpu.join(' ') !== made.args.join(' ')) step.fallback = cpu;
    return step;
}
