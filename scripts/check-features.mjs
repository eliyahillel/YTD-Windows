// End-to-end check of the real app with real yt-dlp and ffmpeg: several links, choosing from a playlist, dubbed videos,
// only the text, files from the computer, the global shortcut, problem reports. Run: node scripts/check-features.mjs [words…]
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { F, at, ended, ff, get, out, pages, probe, runCases, seconds, site, story } from './site.mjs';

const page = (at, type, text) => pages.set(at, (_n, r) => { r.writeHead(200, { 'content-type': type }); r.end(text); return true; });
// a playlist of `n` videos
for (const n of [6, 60]) page(`/list${n}.xml`, 'application/rss+xml; charset=utf-8', `<?xml version="1.0"?><rss version="2.0"><channel><title>רשימה</title>${Array.from({ length: n }, (_, i) => `<item><title>Part ${i + 1}</title><link>${site}q${i + 1}/other.mp4</link></item>`).join('')}</channel></rss>`);
// a video with subtitles in two languages; the Hebrew ones roll like YouTube's
page('/talk.html', 'text/html; charset=utf-8', '<html><head><title>הרצאה: א/ב</title></head><body><video src="/movie.mp4"><track kind="subtitles" srclang="en" src="/en.vtt"><track kind="subtitles" srclang="he" src="/he.vtt"></video></body></html>');
page('/en.vtt', 'text/vtt', 'WEBVTT\n\n00:01.000 --> 00:03.000\nHello <i>everyone</i>.\n\n00:03.000 --> 00:05.000\n[Music]\n\n00:12.000 --> 00:14.000\nBye.\n');
page('/he.vtt', 'text/vtt; charset=utf-8', 'WEBVTT\n\n00:01.000 --> 00:03.000\nשלום לכולם\n\n00:03.000 --> 00:05.000\nשלום לכולם\nוברוכים הבאים\n');
// a video dubbed into Spanish: one picture, two soundtracks (the Spanish one in mono)
mkdirSync(F('dub'));
const hls = (name, ...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a, '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', `${name}.m3u8`], { cwd: F('dub') });
hls('v', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50');
for (const [n, ch] of [['en', 2], ['es', 1]]) hls(n, '-f', 'lavfi', '-i', 'sine=440:d=6', '-c:a', 'aac', '-ac', String(ch));
const track = (l, on) => `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="${l}",NAME="${l}",DEFAULT=${on ? 'YES' : 'NO'},AUTOSELECT=YES,URI="${l}.m3u8"\n`;
writeFileSync(F('dub', 'master.m3u8'), `#EXTM3U\n${track('en', true)}${track('es', false)}#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=320x180,CODECS="avc1.42c00d,mp4a.40.2",AUDIO="a"\nv.m3u8\n`);
for (const n of ['master.m3u8', 'v.m3u8', 'en.m3u8', 'es.m3u8', ...['v', 'en', 'es'].flatMap((x) => [0, 1, 2, 3].map((i) => `${x}${i}.ts`))]) if (existsSync(F('dub', n))) {
    pages.set('/dub/' + n, (_n, r) => { r.writeHead(200, { 'content-type': n.endsWith('.ts') ? 'video/mp2t' : 'application/vnd.apple.mpegurl' }); r.end(readFileSync(F('dub', n))); return true; });
}
const sound = (f) => probe(f).streams.find((x) => x.codec_type === 'audio');
const done = (s, n) => assert.deepEqual(s.jobs.map((j) => j.state), Array(n).fill('done'), s.jobs.map(story).join('\n\n'));
const type = (a, text) => a.js(`(() => { const i = document.querySelector('.linkfield input'); i.focus(); i.select(); document.execCommand('insertText', false, ${JSON.stringify(text)}); return i.value; })()`);

/// Waits until the window shows it: how long that takes depends on the computer.
const soon = async (a, code) => { for (let i = 0; !await a.js(code); i++) { if (i > 100) throw new Error('never came true: ' + code); await a.sleep(100); } };

const cases = {
    async 'several links in one paste, and Enter at once'(a) {
        await soon(a, `!!document.querySelector('.linkfield input')`);
        await type(a, `${site}movie.mp4\n${site}other.mp4,${site}movie.mp4\n`);
        let s = await a.until((x) => x.links === 2, 5000);
        assert.ok(s.canDownload && !s.fetching);
        await soon(a, `document.querySelector('.go').textContent.includes('Download 2')`);
        await a.js(`document.querySelector('.linkfield input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
        s = await a.until((x) => x.jobs.length === 2, 5000);
        assert.equal(s.url, '');
        s = await ended(a, 2);
        done(s, 2);
        assert.deepEqual(s.jobs.map((j) => j.title), ['movie', 'other'], 'in the order they were pasted, by their names');
        assert.equal(out(a).length, 2, out(a).join());
    },
    async 'one of the links is a playlist, one is broken'(a) {
        await a.act('set', 'kind', 'audio');
        await a.act('url', `${site}gone.mp4 ${site}list6.xml ${site}movie.mp4`);
        await a.act('download');
        let s = await a.until((x) => x.jobs.length === 8, 60_000);
        s = await ended(a, 8);
        assert.deepEqual(s.jobs.map((j) => j.state), ['failed', ...Array(7).fill('done')], s.jobs.map(story).join('\n\n'));
        assert.ok(/404/.test(s.jobs[0].detail), s.jobs[0].detail);
        assert.ok(s.jobs.slice(1, 7).every((j, i) => j.output.includes(path.join('רשימה', `0${i + 1} - `))), s.jobs.map((j) => j.output).join('\n'));
        await a.act('url', `${site}list60.xml ${site}other.mp4`);
        await a.act('download');
        s = await a.until((x) => x.jobs.length === 10 && x.jobs[0].state === 'failed' && x.jobs[1].state === 'done', 60_000);
        assert.match(s.jobs[0].detail, /playlist of 60 videos/);
    },
    async 'the list after a restart'(a) {
        const f = path.join(a.data, 'a.mp4');
        copyFileSync(F('movie.mp4'), f);
        await a.act('files', [f]);
        await a.act('set', 'fileRecipe', 'mute');
        await a.act('download');
        await a.act('set', 'kind', 'audio');
        await get(a, 'talk.html');
        const s = await ended(a, 2), { launch } = await import('./drive.mjs');
        await a.quit();
        const b = await launch({ YTD_DATA: a.data, YTD_LANG: 'en' });
        try { const t = await b.state(); assert.deepEqual(t.jobs.map((j) => [j.kind, j.local, j.subtitle, j.output]), s.jobs.map((j) => [j.kind, j.local, j.subtitle, j.output])); assert.deepEqual(t.jobs.map((j) => [j.kind, j.local]), [['audio', false], ['video', true]]); } finally { await b.quit(); }
    },
    async 'links that wait survive a restart'(a) {
        await a.act('url', `${site}slow.mp4 ${site}2/slow.mp4 ${site}3/slow.mp4`);
        await a.act('download');
        await a.until((x) => x.jobs[0]?.progress > 0, 40_000);
        const saved = JSON.parse(readFileSync(path.join(a.data, 'history.json'), 'utf8'));
        assert.equal(saved.length, 3);
        assert.ok(saved.every((h) => h.pending));
        for (const j of (await a.state()).jobs) await a.act('cancel', j.id);
        const s = await ended(a, 3);
        assert.ok(s.jobs.every((j) => j.state === 'cancelled'), s.jobs.map(story).join('\n\n'));
    },
    async 'choosing videos from a playlist'(a) {
        await a.act('set', 'kind', 'audio');
        await a.act('url', site + 'list6.xml');
        await a.until((x) => x.playlist, 40_000);
        const press = (text) => soon(a, `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify(text)})); b?.click(); return !!b; })()`), chosen = (n) => soon(a, `document.querySelectorAll('.pick.on').length === ${n}`);
        await press('Choose videos');
        await chosen(6);
        await press('Clear all');
        await chosen(0);
        for (const [i, shift, n] of [[1, false, 1], [3, true, 3], [2, false, 2]]) { await a.js(`document.querySelectorAll('.pick')[${i}].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: ${shift} }))`); await chosen(n); }
        await press('Done');
        let s = await a.until((x) => x.playlist?.chosen === 2, 5000);
        await a.act('download');
        s = await ended(a, 2);
        done(s, 2);
        assert.deepEqual(out(a).filter((f) => f.endsWith('.mp3')).map((f) => path.basename(f).slice(0, 4)), ['02 -', '04 -'], 'numbered as in the list');
    },
    async 'a dubbed video: the original, or another language'(a) {
        await a.act('url', site + 'dub/master.m3u8');
        let s = await a.until((x) => x.info, 40_000);
        assert.deepEqual([...s.info.audioLangs].sort(), ['en', 'es']);
        await a.act('audioLang', 'es');
        s = await a.state();
        assert.equal(s.audioLang, s.info.audioLangs[0] === 'es' ? null : 'es');
        await a.act('download');
        s = await ended(a);
        done(s, 1);
        const want = s.jobs[0].subtitle.includes('Spanish') ? 1 : 2;
        assert.equal(sound(s.jobs[0].output).channels, want, story(s.jobs[0]));
        await a.act('set', 'kind', 'audio');
        await a.act('url', site + 'dub/master.m3u8');
        s = await a.until((x) => x.info, 40_000);
        assert.equal(s.audioLang, null, 'a new video starts from its original again');
        const other = s.info.audioLangs[1];
        await a.act('audioLang', other);
        await a.act('download');
        s = await ended(a, 2);
        done(s, 2);
        assert.equal(sound(s.jobs[0].output).channels, other === 'es' ? 1 : 2, story(s.jobs[0]));
    },
    async 'files from this computer'(a) {
        const dir = path.join(a.data, 'סרטים שלי');
        mkdirSync(dir);
        copyFileSync(F('movie.mp4'), path.join(dir, 'טיול.mp4'));
        writeFileSync(path.join(dir, 'notes.txt'), 'hello');
        await a.act('files', [path.join(dir, 'notes.txt'), F('cover.jpg')]);
        let s = await a.state();
        assert.match(s.fetchError ?? '', /isn't a video/);
        await a.act('files', [path.join(dir, 'טיול.mp4')]);
        s = await a.state();
        assert.ok(!s.fetchError && s.files.length === 1 && s.canDownload);
        await a.act('set', 'fileRecipe', 'mp3');
        await a.act('download');
        s = await ended(a);
        done(s, 1);
        assert.equal(s.jobs[0].output, path.join(dir, 'טיול [MP3].mp3'));
        // a size that isn't passed, also when the encoder misses
        for (const [mb, name] of [['1', 'טיול [small].mp4'], ['1.5', 'טיול [small] (2).mp4']]) {
            await a.act('files', [path.join(dir, 'טיול.mp4')]);
            await a.act('set', 'fileRecipe', 'small');
            await a.act('set', 'ffSize', mb);
            await a.act('download');
            s = await ended(a, 2);
            assert.equal(s.jobs[0].output, path.join(dir, name), story(s.jobs[0]));
            assert.ok(statSync(s.jobs[0].output).size <= mb * 1e6 && Math.abs(seconds(s.jobs[0].output) - 20) < 0.5, `${statSync(s.jobs[0].output).size} for ${mb} MB`);
        }
        assert.ok(readFileSync(path.join(dir, 'טיול.mp4')).equals(readFileSync(F('movie.mp4'))), 'the original is untouched');
        // stopping, trying again, and a file that is gone
        ff('-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=60', '-c:v', 'libx264', '-preset', 'ultrafast', path.join(dir, 'long.mp4'));
        await a.act('files', [path.join(dir, 'long.mp4')]);
        await a.act('set', 'fileRecipe', 'prores');
        await a.act('download');
        s = await a.until((x) => x.jobs[0].progress > 0, 40_000);
        await a.act('cancel', s.jobs[0].id);
        s = await ended(a, 4);
        assert.equal(s.jobs[0].state, 'cancelled', story(s.jobs[0]));
        assert.ok(!existsSync(path.join(dir, 'long [ProRes].mov')) && existsSync(path.join(dir, 'long.mp4')));
        // sound alone offers only what fits sound
        await a.act('files', [path.join(dir, 'טיול [MP3].mp3')]);
        s = await a.state();
        assert.deepEqual([s.fileRecipes, s.fileRecipe], [['mp3', 'loudnorm', 'custom'], 'mp3']);
        await a.act('url', site + 'movie.mp4');
        s = await a.state();
        assert.equal(s.files.length, 0, 'a link takes their place');
    },
    async 'the "small" recipe after a download'(a) {
        await a.act('set', 'ffRecipe', 'small');
        await a.act('set', 'ffSize', '1');
        await get(a, 'movie.mp4');
        const s = await ended(a);
        done(s, 1);
        assert.ok(statSync(s.jobs[0].output).size <= 1e6 && s.jobs[0].output.endsWith('[small].mp4'), story(s.jobs[0]));
    },
    'the shortcut from any program': [{ YTD_SHOW: '' }, async (a) => {
        assert.equal((await a.state()).settings.shortcutOn, false, 'off until it is switched on');
        await a.act('set', 'shortcutOn', true);
        const shows = () => a.errors.filter((l) => l === 'SHOW').length, shown = async (n) => { for (let i = 0; i < 40 && shows() < n; i++) await a.sleep(100); assert.equal(shows(), n, 'YTD comes to the front'); };
        const said = async (what) => { for (let i = 0; i < 40 && !what.test(a.errors.filter((l) => l.startsWith('TELL|')).at(-1) ?? ''); i++) await a.sleep(100); assert.match(a.errors.filter((l) => l.startsWith('TELL|')).at(-1) ?? '', what); };
        await a.send({ do: 'clipboard', text: 'nothing here' });
        await a.send({ do: 'shortcut' });
        await shown(1);
        assert.equal((await a.state()).url, '', 'without a link it only comes to the front');
        await a.send({ do: 'clipboard', text: `look: ${site}slow.mp4 and ${site}other.mp4` });
        await a.send({ do: 'shortcut' });
        await shown(2);
        let s = await a.until((x) => x.info, 40_000);
        assert.deepEqual([s.jobs.length, s.url], [0, site + 'slow.mp4'], 'the first link of a text, with its details, and nothing downloads by itself');
        await a.send({ do: 'shortcut' });
        await shown(3);
        assert.ok((await a.state()).info, 'the same link again: what was read stays');
        await a.send({ do: 'leave' });                      // closing leaves it running
        await said(/keeps running/);
        await a.send({ do: 'clipboard', text: `${site}movie.mp4\n${site}other.mp4` });
        await a.send({ do: 'shortcut' });
        await shown(4);
        s = await a.until((x) => x.links === 2, 5000);
        assert.equal(s.jobs.length, 0);
        await a.act('set', 'shortcutOn', false);
        await a.send({ do: 'leave' });
        await new Promise((r) => (a.p.exitCode !== null ? r() : a.p.once('exit', r)));
    }],
    'a link pasted over the one that filled in by itself': [() => ({ YTD_CLIPBOARD: site + 'movie.mp4' }), async (a) => {
        const X = site + 'movie.mp4', field = () => a.js(`document.querySelector('.linkfield input').value`);
        // what Ctrl+V does: the event, and then the text at the cursor (`from` to `to` were selected)
        const paste = (text, from, to = from) => a.js(`(() => { const i = document.querySelector('.linkfield input'), d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)}); i.focus(); i.setSelectionRange(${from}, ${to});
            i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true })); document.execCommand('insertText', false, ${JSON.stringify(text)}); })()`);
        const once = async () => { for (let i = 0; i < 40 && await field() !== X; i++) await a.sleep(50); const s = await a.state(); assert.deepEqual([await field(), s.url, s.links], [X, X, 1]); return s; };
        await a.until((x) => x.info, 40_000);
        assert.equal((await once()).autoPasteQuestion, false, 'nothing is asked before a paste');
        for (const at of [X.length, 0, 12]) {
            await paste(X, at);
            const s = await once();
            assert.ok(s.info && s.autoPasteQuestion, 'the details stay, and the question comes');
        }
        await soon(a, `[...document.querySelectorAll('.card b')].some((b) => b.textContent === 'Turn off automatic pasting?')`);
        if (process.env.YTD_SHOTS) await a.shot(path.join(process.env.YTD_SHOTS, 'win-question.png'));
        await a.act('keepAutoPaste', true);
        await paste(X, 0, X.length);
        assert.equal((await once()).autoPasteQuestion, false, 'after "Keep" it is not asked again');
        // another link next to it is still a second link
        await paste(' ' + site + 'other.mp4', X.length);
        assert.equal((await a.until((x) => x.links === 2, 5000)).autoPasteQuestion, false);
    }],
    'turning automatic pasting off': [() => ({ YTD_CLIPBOARD: site + 'movie.mp4' }), async (a) => {
        const X = site + 'movie.mp4';
        await a.until((x) => x.url === X, 5000);
        await a.act('pasted', X);                           // over the selected link: nothing changes in the field
        assert.equal((await a.state()).autoPasteQuestion, true);
        await soon(a, `[...document.querySelectorAll('.card button')].some((b) => b.textContent === 'Turn off' && (b.click(), true))`);
        let s = await a.until((x) => !x.autoPasteQuestion, 5000);
        assert.deepEqual([s.settings.autoPaste, s.url], [false, X]);
        const { launch } = await import('./drive.mjs');
        await a.quit();
        const b = await launch({ YTD_DATA: a.data, YTD_LANG: 'en', YTD_CLIPBOARD: X });
        try { await b.sleep(1500); s = await b.state(); assert.deepEqual([s.settings.autoPaste, s.url], [false, ''], 'it stays off, and nothing fills in'); } finally { await b.quit(); }
    }],
    async 'parameters that were meant for one video'(a) {
        // a whole command: its part and its name are for its own video
        await a.act('url', `yt-dlp -r 9M --download-sections "*0:02-0:06" --force-keyframes-at-cuts -o "My talk.%(ext)s" --merge-output-format mp4 ${site}movie.mp4`);
        await a.until((x) => x.info, 40_000);
        await a.act('download');
        let s = await ended(a);
        done(s, 1);
        assert.equal(path.basename(s.jobs[0].output), 'My talk.mp4');
        assert.ok(Math.abs(seconds(s.jobs[0].output) - 4) < 0.3, String(seconds(s.jobs[0].output)));
        assert.equal(s.settings.advText, '-r 9M --merge-output-format mp4', 'the rest stays on');
        await get(a, 'other.mp4');
        s = await ended(a, 2);
        done(s, 2);
        assert.ok(path.basename(s.jobs[0].output).startsWith('other') && Math.abs(seconds(s.jobs[0].output) - 8) < 0.3, story(s.jobs[0]));
        // the same name for another video: both are kept (this went round and round, and said "Interrupted by user")
        await a.act('advText', '-o "My talk.%(ext)s"');
        await get(a, 'other.mp4');
        s = await ended(a, 3);
        done(s, 3);
        assert.equal(path.basename(s.jobs[0].output), 'My talk (2).mp4', story(s.jobs[0]));
        assert.ok(Math.abs(seconds(s.jobs[1].output) - 8) < 0.3);
        // another link instead of the command's own: its part and its name go with it
        await a.act('url', `yt-dlp -r 9M --download-sections "*0:02-0:06" ${site}movie.mp4`);
        await a.act('url', site + 'other.mp4');
        assert.equal((await a.state()).settings.advText, '-r 9M');
        // a part that begins after the end is said plainly
        await a.act('advText', '--download-sections "*48:47-52:15"');
        await get(a, 'dub/master.m3u8');
        s = await ended(a, 4);
        assert.equal(s.jobs[0].state, 'failed');
        assert.match(s.jobs[0].detail, /starts at 48:47, but the video ends at 0:06/);
        // several videos can't share one name
        await a.act('advText', '-o "My talk.%(ext)s"');
        await a.act('url', `${site}movie.mp4 ${site}other.mp4`);
        await a.act('download');
        s = await ended(a, 6);
        assert.deepEqual(s.jobs.slice(0, 2).map((j) => path.basename(j.output).slice(0, 5)), ['movie', 'other'], s.jobs.slice(0, 2).map(story).join('\n\n'));
    },
    'a newer build of yt-dlp is offered, and only then': [{ YTD_NIGHTLY: '2099.1.1.1' }, async (a) => {
        await a.act('url', site + 'gone.mp4');
        await a.act('download');
        let s = await a.until((x) => x.fetchError, 40_000);
        assert.equal(s.updates.nightly, null, 'a missing page is not yt-dlp\'s fault');
        pages.set('/odd.html', (_n, r) => { r.writeHead(403); r.end(); return true; });
        await a.act('url', `${site}odd.html ${site}other.mp4`);
        await a.act('download');
        s = await a.until((x) => x.updates.nightly, 60_000);
        assert.deepEqual(s.updates.nightly, { tag: '2099.1.1.1', state: 'offered' });
        await a.act('installNightly');                      // there is no such build: it says so and nothing else changes
        s = await a.state();
        assert.equal(s.updates.nightly.state, 'failed');
        await a.act('closeNightly');
        s = await a.state();
        assert.equal(s.updates.nightly, null);
    }],
    async 'a problem report'(a) {
        await a.act('url', `${site}gone.mp4?token=SECRET ${site}other.mp4`);
        await a.act('download');
        const s = await ended(a, 2), text = await a.act('report', s.jobs[0].id);
        assert.equal(s.jobs[0].state, 'failed');
        assert.ok(text.includes('404') && text.includes('yt-dlp') && !text.includes('SECRET'), text);
        assert.equal(await a.act('report', 'last'), text, 'from Settings: about the last failure');
        await a.act('sendReport', 'מה קרה\n' + text + '\n' + 'a long log line '.repeat(2000));
        while (!a.errors.some((l) => l.startsWith('URL|'))) await a.sleep(100);
        const url = a.errors.filter((l) => l.startsWith('URL|')).at(-1).slice(4);
        assert.ok(url.startsWith('https://github.com/eliyahillel/YTD-Windows/issues/new?') && url.length <= (process.platform === 'win32' ? 2000 : 7000), `${url.length} ${url.slice(0, 200)}`);
        assert.ok(new URL(url).searchParams.get('body').startsWith('מה קרה\nYTD '));
    },
    async 'searching a long list'(a) {
        await a.send({ do: 'rows', rows: Array.from({ length: 12 }, (_, i) => ({ state: 'done', title: i % 3 ? `Video ${i}` : `ראיון עִם דָּוִד ${i}`, subtitle: 'MP3', detail: 'Done' })) });
        await soon(a, `!!document.querySelector('.search input')`);
        await a.js(`(() => { const i = document.querySelector('.search input'); i.value = 'דוד ראיון'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        await soon(a, `document.querySelectorAll('.job').length === 4`);
        assert.equal(await a.js(`[...document.querySelectorAll('.list button')].some((b) => b.textContent === 'Clear list')`), false, 'no clearing of what is out of sight');
    },
};

await runCases(cases);
