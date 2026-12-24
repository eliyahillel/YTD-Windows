// Pictures of the interface in both languages and themes, with sample data. Run: node scripts/shots.mjs <folder>
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { launch } from './drive.mjs';

const dir = path.resolve(process.argv[2] ?? 'shots');
mkdirSync(dir, { recursive: true });
const pic = (c) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${c}"/><stop offset="1" stop-color="#113"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><circle cx="230" cy="70" r="34" fill="#fff" opacity=".7"/></svg>`)}`;
const blank = { uploader: '', maxHeight: null, heights: [], maxH264: 1e5, codecMax: {}, fps: null, id: null, chapters: [], liveStatus: null, isLive: false, hasAudio: true, videoFormatCount: 0, formatRows: [], clientStep: 0 };
const info = (he) => ({ ...blank, url: 'https://youtu.be/x', id: 'x', title: he ? 'טיול בגליל: שלושה ימים בין נחלים, הרים וכפרים קטנים' : 'Three days in the Galilee: streams, mountains and small villages', uploader: he ? 'ערוץ הטיולים' : 'The travel channel', duration: 754, thumbnail: pic('#3a8'),
    maxHeight: 2160, heights: [2160, 1440, 1080, 720, 480], maxH264: 1080, codecMax: { h264: 1080, vp9: 2160, av1: 2160 }, fps: 60, videoFormatCount: 12, chapters: [{ title: he ? 'פתיחה' : 'Opening', start: 0, end: 60 }, { title: he ? 'נחל עמוד' : 'Amud stream', start: 60, end: 300 }],
    formatRows: [{ id: '140', ext: 'm4a', res: null, fps: null, vcodec: '', acodec: 'mp4a', kbps: 130, size: 12e6, note: 'medium', kind: 'audio' }, { id: '137', ext: 'mp4', res: '1920×1080', fps: 30, vcodec: 'avc1', acodec: '', kbps: 4400, size: 410e6, note: '1080p', kind: 'video' }, { id: '313', ext: 'webm', res: '3840×2160', fps: 60, vcodec: 'vp9', acodec: '', kbps: 18000, size: 1.6e9, note: '2160p60', kind: 'video' }] });
const history = (he) => {
    const j = (title, detail, x) => ({ ...x, title, detail });
    return [j(he ? 'ראיון מלא עם הצלם' : 'The full interview', '12.4MiB/s · ' + (he ? 'נותרו 00:41' : '00:41 left'), { state: 'running', progress: 0.62, thumbnail: pic('#c63'), subtitle: '1080p · H.264 · ' + (he ? 'כתוביות' : 'Subtitles') }),
        j(he ? 'שיר ערש' : 'A lullaby', he ? 'הושלם · 7.2 מ״ב' : 'Done · 7.2 MB', { state: 'done', kind: 'audio', thumbnail: pic('#85c'), subtitle: 'MP3', alreadyExisted: true }),
        j('Big Buck Bunny', he ? 'ירד רק ב-720p. יוטיוב לא נותן כרגע את האיכות המלאה. נסה שוב מאוחר יותר.' : "Only 720p. YouTube isn't giving full quality right now. Try again later.", { state: 'done', warning: true, thumbnail: pic('#5a3'), subtitle: '4K · VP9' }),
        j(he ? 'סרטון לחברי ערוץ' : 'A members-only video', he ? 'הסרטון דורש התחברות ליוטיוב' : 'This video requires signing in to YouTube', { state: 'failed', needsCookies: true, errorLine: 'Join this channel to get access to members-only content like this video', subtitle: '1080p · H.264' })];
};
const settle = (a, ms = 450) => a.sleep(ms);

async function set(he, theme) {
    const n = (s) => path.join(dir, `${he ? 'he' : 'en'}-${theme}-${s}.png`), a = await launch({ YTD_LANG: he ? 'he' : 'en', YTD_APPEARANCE: theme });
    try {
        await a.until((s) => s.updates.ytVersion); await a.send({ do: 'size', w: 760, h: 720 }); await settle(a);
        await a.shot(n('1-empty'));
        await a.send({ do: 'set', values: { url: 'https://www.youtube.com/watch?v=x', info: info(he), useRanges: true, playlist: { title: he ? 'טיולים בצפון' : 'Trips up north', entries: Array(24).fill({ thumbnail: null }), folderName: 'x' } } });
        await a.send({ do: 'rows', rows: history(he) }); await settle(a);
        await a.shot(n('2-full'));
        await a.send({ do: 'set', values: { useRanges: false, playlist: null } }); await a.act('set', 'maxHeight', 2160); await settle(a, 700);
        await a.shot(n('3-list'));
        const press = (t) => a.js(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(t)}) || b.title.includes(${JSON.stringify(t)})).click()`);
        // a list to choose from, several links, a dubbed video, only the text, files, a long list, a report
        const entries = Array.from({ length: 24 }, (_, i) => ({ ...blank, url: 'https://youtu.be/' + i, title: (he ? 'טיול מספר ' : 'Trip number ') + (i + 1), uploader: '', duration: 200 + i * 37, thumbnail: pic(['#c63', '#38a', '#5a3'][i % 3]) }));
        await a.send({ do: 'set', values: { url: 'https://www.youtube.com/playlist?list=PL1', info: null, playlist: { title: he ? 'טיולים בצפון' : 'Trips up north', entries, folderName: 'x' } } }); await settle(a);
        await press(he ? 'בחירת סרטונים' : 'Choose videos'); await settle(a);
        await a.js(`for (const i of [1, 4]) document.querySelectorAll('.pick')[i].click()`); await settle(a); await a.js(`document.querySelectorAll('.pick')[6].click()`); await settle(a);
        await a.shot(n('9-choose'));
        await a.js(`document.querySelector('.sheet .primary').click()`); await settle(a);
        await a.shot(n('10-chosen'));
        await a.send({ do: 'set', values: { playlist: null, url: 'https://youtu.be/aaaaaaaaaaa https://youtu.be/bbbbbbbbbbb https://vimeo.com/1' } }); await settle(a);
        await a.shot(n('11-links'));
        const dubbed = { ...info(he), audioLangs: ['en-US', 'es', 'he'], subChoices: [{ code: 'en', auto: false }, { code: 'iw', auto: true }] };
        await a.send({ do: 'set', values: { url: 'https://youtu.be/x', info: dubbed, audioLang: 'es' } }); await a.act('set', 'maxHeight', 1080); await settle(a, 700);
        await a.shot(n('12-language'));
        await a.act('set', 'kind', 'subs'); await a.act('set', 'textFormat', 'txt'); await settle(a, 900);
        await a.shot(n('13-text'));
        await a.act('set', 'kind', 'video');
        await a.send({ do: 'set', values: { url: '', info: null, files: [{ path: '/x/a.mov', name: he ? 'ראיון עם סבא.mov' : 'Interview with grandpa.mov', hasVideo: true, duration: 1290, size: 2.1e9 }] } }); await a.act('set', 'fileRecipe', 'small'); await settle(a, 700);
        await a.shot(n('14-file'));
        await a.send({ do: 'rows', rows: [...history(he), ...history(he), ...history(he)] }); await a.send({ do: 'set', values: { files: [], url: '' } }); await settle(a, 700);
        await a.js(`(() => { const i = document.querySelector('.search input'); i.value = ${JSON.stringify(he ? 'צלם' : 'interview')}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`); await settle(a);
        await a.shot(n('15-search'));
        await a.js(`document.querySelector('.search .iconbtn').click()`); await settle(a);
        await press(he ? 'דווח על התקלה' : 'Report the problem'); await settle(a);
        await a.shot(n('16-report'));
        await a.js(`document.querySelector('.sheet .iconbtn').click()`); await a.send({ do: 'rows', rows: history(he) }); await a.send({ do: 'set', values: { url: 'https://youtu.be/x', info: info(he) } }); await settle(a);
        await a.js(`[...document.querySelectorAll('.chip')].at(-1).click()`); await settle(a);
        await a.act('advValue', 'sbremove', '1'); await a.act('advValue', 'rate', '5M'); await settle(a);
        await a.shot(n('4-advanced'));
        await a.js(`[...document.querySelectorAll('.option button.btn')][0].click()`); await settle(a);
        await a.shot(n('5-formats'));
        await a.js(`document.querySelector('.formats .primary').click()`); await settle(a, 100); await a.act('set', 'ffRecipe', 'small'); await settle(a, 150);
        await a.js(`[...document.querySelectorAll('.sheet > header .segs button')][1].click()`); await settle(a, 700);
        await a.shot(n('6-ffmpeg'));
        await a.act('set', 'shortcutOn', true); await a.send({ do: 'settings' }); await a.until(() => true); await settle(a, 1200);
        await a.shot(n('7-settings'), 'settings');
        await a.js(`document.querySelector('main').scrollTo(0, 9999)`, 'settings'); await settle(a);
        await a.shot(n('8-settings-end'), 'settings');
    } finally { await a.quit(); }
}
const all = [[true, 'light'], [true, 'dark'], [false, 'light'], [false, 'dark']];
if (process.env.YTD_SHOW) for (const x of all) await set(...x); else await Promise.all(all.map((x) => set(...x)));       // windows on screen would cover each other
console.log('✓', dir);
