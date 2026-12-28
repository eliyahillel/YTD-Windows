// End-to-end check of the real app when things go wrong, and of what is used rarely: recovery, conversion, every ffmpeg
// recipe, the Advanced options, playlists, updates, installing the panel. Run: node scripts/check-hard.mjs [words…]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launch } from './drive.mjs';
import { makeFeed } from './feed.mjs';
import { F, at, ended, ff, get, goLive, goLiveVP9, out, pages, probe, runCases, seconds, site, sleep, stallSoon, story } from './site.mjs';

const video = (f) => probe(f).streams.find((s) => s.codec_type === 'video' && !s.disposition.attached_pic), audio = (f) => probe(f).streams.find((s) => s.codec_type === 'audio');
const state = (s, i = 0) => s.jobs[i];

// a page with a video, a cover and a title full of what Windows forbids in names
const html = (r, body) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(body); return true; };
pages.set('/page.html', (_n, r) => html(r, `<html><head><meta property="og:title" content="חלק א/ב: &quot;שלום&quot; &lt;1&gt; | מה? *סוף*..."><meta property="og:image" content="${site}cover.jpg"><meta property="og:video" content="${site}movie.mp4"><meta property="og:video:type" content="video/mp4"></head><body></body></html>`));
pages.set('/long.html', (_n, r) => html(r, `<html><head><meta property="og:title" content="${'שם ארוך מאוד של סרטון '.repeat(14)}"><meta property="og:image" content="${site}cover.jpg"><meta property="og:video" content="${site}other.mp4"><meta property="og:video:type" content="video/mp4"></head><body></body></html>`));
// a stream with H.264 up to 360p and VP9 up to 720p, like YouTube's
mkdirSync(F('vp9'));
process.chdir(F('vp9'));             // relative names: ffmpeg on Windows loses the folder of the first piece otherwise
ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-g', '60', '-f', 'hls', '-hls_segment_type', 'fmp4', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_fmp4_init_filename', 'v9.mp4', 'v9.m3u8');
ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '60', '-f', 'hls', '-hls_segment_type', 'fmp4', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_fmp4_init_filename', 'v264.mp4', 'v264.m3u8');
ff('-f', 'lavfi', '-i', 'sine=440:d=6', '-c:a', 'aac', '-f', 'hls', '-hls_segment_type', 'fmp4', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_fmp4_init_filename', 'a.mp4', 'a.m3u8');

writeFileSync(F('vp9', 'both.m3u8'), `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="main",DEFAULT=YES,URI="a.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,FRAME-RATE=30,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="a"\nv264.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720,FRAME-RATE=30,CODECS="vp09.00.31.08,mp4a.40.2",AUDIO="a"\nv9.m3u8\n`);
// the same picture as one ready-made file with its sound, which yt-dlp has nothing to join
ff('-i', 'v9.m3u8', '-i', 'a.m3u8', '-map', '0:v', '-map', '1:a', '-c', 'copy', '-f', 'hls', '-hls_segment_type', 'fmp4', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_fmp4_init_filename', 'one.mp4', 'one-v.m3u8');
writeFileSync(F('vp9', 'one.m3u8'), '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720,FRAME-RATE=30,CODECS="vp09.00.31.08,mp4a.40.2"\none-v.m3u8\n');
const hls = 'vp9/both.m3u8';
process.chdir(import.meta.dirname);
// a playlist: three videos (and one of 60)
const feed = (n) => (_n, r) => { r.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' }); r.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>רשימה: טיול / 2026?</title>${Array.from({ length: n }, (_, i) => `<item><title>Part ${i + 1}</title><link>${site}p${i + 1}/other.mp4</link></item>`).join('')}</channel></rss>`); return true; };
pages.set('/three.xml', feed(3));
pages.set('/sixty.xml', feed(60));
// "slow down", once
pages.set('/busy.mp4', (n, r) => { if (n === 3) { r.writeHead(429); r.end(); return true; } });

const key = generateKeyPairSync('ed25519'), publicKey = key.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const update = Buffer.from('MZ this would be an installer');
const signer = (text) => sign(null, Buffer.from(text), key.privateKey).toString('base64');
const offer = (page, more, change = (t) => t) => pages.set(page, (_n, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(change(makeFeed({ version: '9.9.9', url: site + 'setup.exe', installer: update, ...more }, signer))); return true; });
offer('/update.json', { somethingNew: 1 });
let served = update;
pages.set('/setup.exe', (_n, r) => { r.writeHead(200); r.end(served); return true; });
pages.set('/news.json', (_n, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ versions: [{ version: '9.9.9', items: [{ icon: 'tag', he: 'חדש', en: 'New' }] }, { version: '9.0.0', items: [{ icon: 'tag', he: 'ב', en: 'b' }] }, { version: '1.0.0', items: [{ icon: 'tag', he: 'א', en: 'a' }] }] })); return true; });

const cases = {
    async 'a title full of forbidden characters, with a cover'(a) {
        for (const k of ['wantThumb', 'wantInfo']) await a.act('set', k, true);
        await get(a, 'page.html');
        const s = await ended(a), j = state(s);
        assert.equal(j.state, 'done', story(j));
        assert.ok(!j.warning, story(j));
        const files = out(a);
        assert.ok(files.some((f) => f.endsWith('.mp4')) && files.some((f) => f.endsWith('.jpg')) && files.some((f) => f.endsWith('_info.txt')), files.join('\n'));
        assert.ok(probe(j.output).streams.some((x) => x.disposition.attached_pic), 'the cover is inside');
        for (const f of files) assert.ok(!/[<>:"|?*]/.test(f), f);
    },
    async 'the upload date, a clip, and the description file'(a) {
        pages.set('/dated.html', (_n, r) => html(r, `<html><head><title>x</title><script type="application/ld+json">{"@context":"https://schema.org","@type":"VideoObject","name":"Dated","description":"שורה 1\\nשורה 2","uploadDate":"2020-05-17","duration":"PT20S","thumbnailUrl":"${site}cover.jpg","contentUrl":"${site}movie.mp4"}</script></head><body></body></html>`));
        await a.act('advValue', 'mtime', '1');
        await a.act('set', 'wantInfo', true);
        await get(a, 'dated.html');
        const s = await ended(a), f = state(s).output;
        assert.equal(state(s).state, 'done', story(state(s)));
        const d = statSync(f).mtime;
        assert.deepEqual([d.getFullYear(), d.getMonth() + 1, d.getDate()], [2020, 5, 17]);
        const text = readFileSync(path.join(path.dirname(f), '_info.txt'), 'utf8');
        assert.ok(text.includes('Date: 2020-05-17\r\n') && text.includes('שורה 1\r\nשורה 2'), text);
        // a link that starts at a time past the end is not a clip
        await a.act('url', site + 'dated.html?t=50');
        assert.equal((await a.until((x) => x.info, 40_000)).useRanges, false);
    },
    'a very long title in a deep folder': [() => ({ YTD_OUT: F('עמוק', 'תיקייה '.repeat(6).trim(), 'x'.repeat(40)) }), async (a) => {
        for (const k of ['wantThumb', 'wantInfo']) await a.act('set', k, true);
        await a.act('set', 'ffRecipe', 'mute');
        await a.act('url', site + 'long.html');
        let s = await a.until((x) => x.info, 40_000);
        await a.act('useRanges', true);
        s = await a.state();
        await a.act('range', s.ranges[0].id, 'start', '1');
        await a.act('range', s.ranges[0].id, 'end', '4');
        await a.act('download');
        s = await ended(a);
        assert.ok(state(s).state === 'done' && !state(s).warning && existsSync(state(s).output), story(state(s)));
        if (process.platform === 'win32') assert.ok(state(s).output.length < 260, String(state(s).output.length));
        await a.act('open', state(s).id);
        assert.ok(!(await a.state()).jobs[0].fileMissing);
    }],
    "a cover that can't be written": [{ YTD_FAULT: 'embed' }, async (a) => {
        await get(a, 'page.html');
        const s = await ended(a), j = state(s);
        assert.ok(j.state === 'done' && existsSync(j.output), story(j));
        assert.deepEqual(out(a).length, 1, out(a).join('\n'));
    }],
    async 'H.264 where the site has only VP9: converted'(a) {
        await a.act('set', 'maxHeight', 720);
        await a.act('url', site + hls);
        let s = await a.until((x) => x.info, 40_000);
        assert.deepEqual([s.info.maxHeight, s.info.maxH264, s.info.codecMax], [720, 360, { h264: 360, vp9: 720 }]);
        await a.act('download');
        s = await ended(a);
        const j = state(s);
        assert.equal(j.state, 'done', story(j));
        assert.deepEqual([video(j.output).codec_name, video(j.output).height, path.extname(j.output)], ['h264', 720, '.mp4'], story(j));
        assert.ok(path.basename(j.output).includes('[720p30 H264]'), j.output);
        await a.act('set', 'codec', 'vp9');
        await get(a, hls);
        s = await ended(a, 2);
        assert.equal(video(state(s).output).codec_name, 'vp9');
        assert.ok(path.basename(state(s).output).includes('[720p30 VP9]'), state(s).output);
        await a.act('set', 'codec', 'av1');              // the site has no AV1: the name says what came instead
        await a.act('clearFinished');
        await get(a, hls);
        s = await ended(a);
        assert.ok(path.basename(state(s).output).includes('VP9]'), story(state(s)));
    },
    async 'one ready-made VP9 file: converted too'(a) {
        await a.act('set', 'maxHeight', 720);
        for (const [merge, ext] of [['', '.mp4'], ['mkv', '.mkv']]) {
            await a.act('advValue', 'merge', merge);
            await get(a, 'vp9/one.m3u8');
            const s = await ended(a, merge ? 2 : 1), j = state(s);
            assert.deepEqual([j.state, video(j.output)?.codec_name, path.extname(j.output)], ['done', 'h264', ext], story(j));
        }
    },
    async 'a live stream in VP9'(a) {
        await goLiveVP9();
        await a.act('set', 'codec', 'vp9');
        await get(a, 'livevp9/master.m3u8');
        let s = await a.until((x) => state(x)?.detail.startsWith('Recording'), 30_000);
        assert.ok(state(s).isLive);
        await sleep(7000);
        await a.act('cancel', state(s).id);
        s = await ended(a);
        const j = state(s);
        assert.ok(j.state === 'done' && video(j.output)?.codec_name === 'vp9' && audio(j.output) && seconds(j.output) > 3, story(j));
    },
    'a fast encoder that fails': [{ YTD_FAULT: 'convert' }, async (a) => {
        await a.act('set', 'maxHeight', 720);
        await get(a, hls);
        const s = await ended(a), j = state(s);
        assert.ok(j.state === 'done' && video(j.output).codec_name === 'h264', story(j));
        assert.ok(j.log.some((l) => l.includes('software-encode')), story(j));
    }],
    'a file that comes short': [{ YTD_FAULT: 'truncated' }, async (a) => {
        await get(a, hls);
        const s = await ended(a), j = state(s);
        assert.ok(j.state === 'done' && j.log.some((l) => l.includes('file is short')), story(j));
    }],
    'a download that goes silent': [{ YTD_STALL_SECS: '6' }, async (a) => {
        await get(a, 'stall.mp4', stallSoon);
        const s = await ended(a), j = state(s);
        assert.ok(j.state === 'done' && Math.abs(seconds(j.output) - 20) < 0.5, story(j));
        assert.ok(j.log.some((l) => l.includes('watchdog')), story(j));
    }],
    'no internet, then it is back': [() => { writeFileSync(F('offline'), ''); return { YTD_OFFLINE: F('offline') }; }, async (a) => {
        // the preview fails and waits
        pages.set('/down.mp4', (_n, r) => { if (existsSync(F('offline'))) { r.destroy(); return true; } });
        await a.act('url', site + 'down.mp4');
        await a.until((s) => s.fetchError, 60_000);
        rmSync(F('offline'));
        await a.until((s) => s.info, 40_000);            // picked up again by itself
        // the download fails and waits
        writeFileSync(F('offline'), '');
        await a.act('download');
        await a.until((s) => /No internet connection/.test(state(s)?.detail ?? ''), 60_000);
        rmSync(F('offline'));
        const s = await ended(a);
        assert.equal(state(s).state, 'done', story(state(s)));
    }],
    async 'a site that says slow down'(a) {
        await get(a, 'busy.mp4');
        const s = await ended(a), j = state(s);
        assert.equal(j.state, 'done', story(j));
    },
    async 'every ffmpeg recipe, and a command of one\'s own'(a) {
        const want = {
            prores: (f) => assert.deepEqual([video(f).codec_name, audio(f).codec_name, path.extname(f)], ['prores', 'pcm_s16le', '.mov']),
            hevc: (f) => assert.deepEqual([video(f).codec_name, video(f).codec_tag_string], ['hevc', 'hvc1']),
            small: (f) => assert.deepEqual([video(f).codec_name, video(f).height], ['h264', 360]),          // never enlarged
            vertical: (f) => assert.deepEqual([video(f).width, video(f).height], [1080, 1920]),
            loudnorm: (f) => assert.deepEqual([video(f).codec_name, audio(f).codec_name], ['h264', 'aac']),
            fps30: (f) => assert.equal(video(f).r_frame_rate, '30/1'),
            mute: (f) => assert.ok(!audio(f)),
            gif: (f) => assert.deepEqual([video(f).codec_name, video(f).width], ['gif', 480]),
        };
        let n = 0;
        for (const [id, check] of Object.entries(want)) {
            await a.act('set', 'ffRecipe', id);
            await get(a, 'other.mp4');
            const s = await ended(a, ++n), j = state(s);
            assert.ok(j.state === 'done' && !j.warning, id + ' ' + story(j));
            check(j.output);
            assert.ok(Math.abs(seconds(j.output) - 8) < 0.6, `${id} ${seconds(j.output)}`);
        }
        await a.act('set', 'ffRecipe', 'custom');
        await a.act('set', 'ffCustom', 'ffmpeg -i in.mp4 -vf "scale=320:-2,hflip" -c:a copy out.mkv');
        await a.act('set', 'ffKeep', false);
        await get(a, 'other.mp4');
        let s = await ended(a, ++n);
        assert.deepEqual([video(state(s).output).width, path.extname(state(s).output)], [320, '.mkv'], story(state(s)));
        assert.ok(!out(a).includes('other.mp4'), 'the original is gone: ' + out(a).join(' | '));
        assert.deepEqual(s.settings.ffHistory.map((c) => c.text), ['-vf scale=320:-2,hflip -c:a copy']);
        await a.act('set', 'ffCustom', '-c:v no_such_encoder');        // refused: the original stays
        await get(a, 'other.mp4');
        s = await ended(a, ++n);
        assert.ok(state(s).warning && existsSync(state(s).output) && /failed/.test(state(s).detail), story(state(s)));
        await a.act('set', 'kind', 'audio');
        await a.act('set', 'ffRecipe', 'loudnorm');
        await get(a, 'other.mp4');
        s = await ended(a, ++n);
        assert.ok(state(s).output.endsWith('[loudnorm].mp3') && audio(state(s).output).codec_name === 'mp3', story(state(s)));
    },
    async 'the Advanced options together'(a) {
        for (const [k, v] of Object.entries({ merge: 'mkv', sbmark: '1', embedchapters: '1', splitchapters: '1', embedsubs: 'he,en', mtime: '1', rate: '50M', frags: '8', ipv4: '1', restrict: '1', infojson: '1' })) await a.act('advValue', k, v);
        await get(a, hls);
        let s = await ended(a), j = state(s);
        assert.ok(j.state === 'done' && path.basename(j.output) === 'both_720p30_H264.mkv', story(j));
        assert.equal(video(j.output).codec_name, 'h264');
        for (const f of out(a)) assert.match(f, /^[\w.\-]+$/);
        assert.ok(out(a).some((f) => f.endsWith('.info.json')), out(a).join());
        await a.act('resetAdvanced');
        await a.act('advValue', 'remux', 'mov');
        await get(a, 'other.mp4');
        s = await ended(a, 2);
        assert.equal(path.extname(state(s).output), '.mov', story(state(s)));
        await a.act('resetAdvanced');
        await a.act('url', site + hls);
        s = await a.until((x) => x.formatRows.length, 40_000);
        const v = s.formatRows.find((r) => r.kind === 'video' && r.res === '640×360').id, au = s.formatRows.find((r) => r.kind === 'audio').id;
        await a.act('advValue', 'format', `${v}+${au}`);
        await a.act('download');
        s = await ended(a, 3);
        assert.ok(state(s).state === 'done' && video(state(s).output).height === 360 && path.basename(state(s).output).includes(`${v}+${au}`), story(state(s)));
        await a.act('advValue', 'format', '');
        await a.act('advText', '-t mp3');
        await get(a, 'other.mp4');
        s = await ended(a, 4);
        assert.ok(state(s).state === 'done' && state(s).output.endsWith('.mp3') && !state(s).warning, story(state(s)));
        await a.act('advText', '--no-such-option');       // said at once, not after a round of retries
        await get(a, 'movie.mp4');
        s = await ended(a, 5);
        assert.ok(state(s).state === 'failed' && /no such option/.test(state(s).detail) && !state(s).log.some((l) => l.includes('attempt 2')), story(state(s)));
        assert.deepEqual(s.settings.ytdlpHistory.map((c) => c.text), ['-t mp3', '--no-such-option']);
    },
    async 'a playlist, in order, in its own folder'(a) {
        await get(a, 'three.xml');
        let s = await ended(a, 3);
        assert.deepEqual(s.jobs.map((j) => j.state), ['done', 'done', 'done'], s.jobs.map(story).join('\n\n'));
        assert.deepEqual(out(a).map((f) => f.split(path.sep)).filter((p) => p[1]).map((p) => [p[0], p[1].slice(0, 5)]), [['רשימה טיול 2026', '01 - '], ['רשימה טיול 2026', '02 - '], ['רשימה טיול 2026', '03 - ']], out(a).join('\n'));
        await a.act('clearFinished');
        await a.act('url', site + 'sixty.xml');
        await a.until((x) => x.playlist?.count === 60, 40_000);
        a.act('download');
        s = await a.until((x) => x.modal, 5000);
        assert.ok(s.modal.title.includes('60'));
        await a.act('answer', s.modal.id, 1);
        await sleep(300);
        assert.equal((await a.state()).jobs.length, 0);
    },
    'a folder that cannot be written': [() => { writeFileSync(F('not-a-folder'), 'x'); return { YTD_OUT: F('not-a-folder', 'sub'), YTD_CHOOSE: F('better') }; }, async (a) => {
        await get(a, 'other.mp4');
        let s = await ended(a);
        assert.ok(state(s).state === 'failed' && state(s).needsFolder, story(state(s)));
        await a.act('chooseFolderAndRetry', state(s).id);
        s = await a.until((x) => state(x).state === 'done', 40_000);
        assert.equal(path.dirname(state(s).output), F('better'));
    }],
    async 'a crash in the middle of a live recording'(a) {
        await goLive();
        await get(a, 'live.m3u8');
        await a.until((s) => state(s)?.detail.startsWith('Recording'), 30_000);
        await sleep(6000);
        a.p.kill('SIGKILL');
        await sleep(1500);
        const b = await launch({ YTD_DATA: a.data, YTD_LANG: 'en' });
        try {
            let s = await b.state();
            assert.ok(state(s).restored && state(s).isLive, story(state(s)));
            await b.act('retryAll');
            await b.until((x) => state(x).detail.startsWith('Recording'), 40_000);
            await sleep(4000);
            await b.act('cancel', state(s).id);
            s = await ended(b);
            assert.ok(state(s).state === 'done' && seconds(state(s).output) > 2, story(state(s)) + '\n' + b.errors.join('\n'));
            const rescued = out(a).find((f) => f.endsWith('.ts'));
            assert.ok(rescued && seconds(at(a, rescued)) > 2, out(a).join('\n') + '\n' + story(state(s)) + '\n' + b.errors.slice(0, 5).join('\n'));
            if (process.platform === 'win32') assert.ok(b.errors.some((l) => l.includes('left behind')), b.errors.slice(0, 5).join('\n'));
        } catch (e) {
            // who is still there?
            const said = b.errors.filter((l) => !/cache/i.test(l)).join('\n');
            const list = process.platform === 'win32' ? execFileSync('powershell', ['-NoProfile', '-Command', `"the app that was killed: ${a.p.pid}, the new one: ${b.p.pid}"; Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'yt-dlp|ffmpeg|electron|YTD' } | ForEach-Object { "$($_.ProcessId) from $($_.ParentProcessId) $($_.CreationDate.ToString('HH:mm:ss.fff')) $($_.Name) $(([string]$_.CommandLine)[0..260] -join '')" }`]).toString() : '';
            throw new Error(`${e.message}\n--- the app said\n${said}\n--- running now\n${list}`);
        } finally { await b.quit(); }
    },
    'damaged settings and list': [() => { const d = F('damaged'); mkdirSync(d); writeFileSync(path.join(d, 'settings.json'), '{"language": "en", "kind'); writeFileSync(path.join(d, 'history.json'), '[{"title": "x"'); return { YTD_DATA: d }; }, async (a) => {
        await a.act('set', 'kind', 'audio');
        await sleep(200);
        assert.ok(existsSync(path.join(a.data, 'settings.broken.json')) && existsSync(path.join(a.data, 'history.broken.json')));
        assert.equal(JSON.parse(readFileSync(path.join(a.data, 'settings.json'), 'utf8')).kind, 'audio');
    }],
    'a newer yt-dlp, from GitHub': [{ YTD_YTVERSION: '2020.01.01', YTD_NOUPDATE: '' }, async (a) => {
        const s = await a.until((x) => x.updates.ytState === 'updated', 110_000);
        assert.match(s.updates.ytVersion, /^20(2[6-9]|[3-9]\d)\./);
        const dirs = readdirSync(path.join(a.data, 'local', 'yt-dlp'));
        assert.deepEqual(dirs, [s.updates.ytVersion]);
        await get(a, 'other.mp4');
        assert.equal(state(await ended(a)).state, 'done');
    }],
    "last night's build of yt-dlp, from GitHub, and what failed is tried again": [async () => ({ YTD_NIGHTLY: (await fetch('https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest')).url.split('/').at(-1) }), async (a) => {
        let fixed = false;
        pages.set('/changed.mp4', (_n, r) => { if (fixed) return false; r.writeHead(403); r.end(); return true; });
        await a.act('url', `${site}changed.mp4 ${site}other.mp4`);
        await a.act('download');
        let s = await a.until((x) => x.updates.nightly && x.jobs.every((j) => ['done', 'failed'].includes(j.state)), 60_000);
        assert.equal(s.jobs[0].state, 'failed');
        fixed = true;
        const tag = s.updates.nightly.tag;
        a.act('installNightly').catch(() => {});
        s = await a.until((x) => !x.updates.nightly && x.jobs.every((j) => j.state === 'done'), 110_000);
        assert.equal(s.updates.ytVersion, tag);
    }],
    'an update of YTD: notes, signature, and a forged file': [() => ({ YTD_NOUPDATE: '', YTD_FEED: site + 'update.json', YTD_WHATSNEWURL: site + 'news.json', YTD_UPDATEKEY: publicKey, YTD_WHATSNEWSEEN: '0.9.0' }), async (a) => {
        let s = await a.until((x) => x.updates.appState === 'available' && x.updates.notes.hasPreview, 40_000);
        assert.deepEqual([s.updates.appLatest, s.updates.notes.mode], ['9.9.9', 'updated']);         // this version's own notes come first
        await a.act('toggleNotes');
        await a.act('closeNotes');
        await a.act('previewNotes');
        s = await a.state();
        assert.deepEqual([s.updates.notes.mode, s.updates.notes.shown.map((v) => v.version), s.updates.notes.hasEarlier], ['preview', ['9.9.9', '9.0.0'], true]);
        served = Buffer.from('MZ this one was changed on the way!');
        await a.act('installApp');
        s = await a.until((x) => x.updates.appState === 'installFailed', 20_000);
        assert.match(s.updates.appError, /right one/);
        served = update;
        if (process.platform !== 'win32') {              // (on Windows check-installer.mjs goes all the way)
            await a.act('installApp');
            s = await a.until((x) => x.updates.appState === 'installFailed' && !/right one/.test(x.updates.appError), 20_000);
            assert.match(s.updates.appError, /only on Windows/);
        }
    }],
    'feeds that are not the owner\'s, and an update that did not finish': [() => ({ YTD_NOUPDATE: '', YTD_FEED: site + 'forged-1.json', YTD_UPDATEKEY: publicKey }), async (a) => {
        offer('/forged-1.json', {}, (t) => t.replace('9.9.9', '9.9.8'));                                 // changed after signing
        offer('/other-app.json', { app: 'com.somebody.else' });
        offer('/old.json', { version: '0.5.0' });                                                       // an old installer, honestly signed
        pages.set('/unsigned.json', (_n, r) => { r.writeHead(200); r.end(JSON.stringify({ version: '9.9.9', url: site + 'setup.exe', edSignature: signer(update) })); return true; });
        await a.until((x) => x.updates.appState === 'failed', 40_000);
        const again = async (feed, want, data) => {
            const b = await launch({ YTD_LANG: 'en', YTD_NOUPDATE: '', YTD_FEED: site + feed, YTD_UPDATEKEY: publicKey, ...(data && { YTD_DATA: data }) });
            try { return await b.until((x) => x.updates.appState === want, 40_000); } finally { await b.quit(); }
        };
        await Promise.all([again('other-app.json', 'failed'), again('old.json', 'upToDate'), again('unsigned.json', 'failed'), again('nothing-here.json', 'upToDate')]);
        // an installer whose download goes silent in the middle
        offer('/silent.json', { url: site + 'silent.exe' });
        pages.set('/silent.exe', (_n, r) => { r.writeHead(200, { 'content-length': update.length }); r.write(update.subarray(0, 10)); return true; });
        const c = await launch({ YTD_LANG: 'en', YTD_NOUPDATE: '', YTD_SILENCE: '1500', YTD_FEED: site + 'silent.json', YTD_UPDATEKEY: publicKey });
        try {
            await c.until((x) => x.updates.appState === 'available', 40_000);
            await c.act('installApp');
            assert.match((await c.until((x) => x.updates.appState === 'installFailed', 20_000)).updates.appError, /stopped in the middle/);
        } finally { await c.quit(); }
        const d = F('half-updated');
        mkdirSync(d);
        writeFileSync(path.join(d, 'settings.json'), JSON.stringify({ language: 'en', updating: '9.9.9' }));
        assert.match((await again('update.json', 'installFailed', d)).updates.appError, /didn't finish/);
        assert.equal(JSON.parse(readFileSync(path.join(d, 'settings.json'), 'utf8')).updating, null);
        const left = F('temp', 'YTD-update');                        // the installer of an update that is over
        mkdirSync(left, { recursive: true }); writeFileSync(path.join(left, 'YTD-Setup-1.0.0.exe'), 'x');
        const e = await launch({ YTD_LANG: 'en', TEMP: F('temp'), TMP: F('temp'), TMPDIR: F('temp') });
        try { await e.until((x) => x.updates.ytVersion, 40_000); assert.ok(!existsSync(left), 'the old installer is gone'); } finally { await e.quit(); }
    }],
    'the panel into a DaVinci folder': [() => {
        const lib = F('resolve', 'Developer', 'Workflow Integrations', 'Examples', 'SamplePromisePlugin');
        mkdirSync(lib, { recursive: true });
        writeFileSync(path.join(lib, 'WorkflowIntegration.node'), 'their library');
        return { YTD_RESOLVEROOT: F('resolve') };
    }, async (a) => {
        const dir = F('resolve', 'Workflow Integration Plugins', 'com.eliyahillel.ytd');
        let s = await a.state();
        assert.deepEqual([s.plugin.installed, s.plugin.studio], [false, true]);
        await a.act('installPlugin');
        s = await a.state();
        assert.deepEqual([s.plugin.installed, s.plugin.note], [true, null]);
        const panel = process.env.YTD_EXE ? path.join(path.dirname(process.env.YTD_EXE), 'resources', 'panel') : path.resolve(import.meta.dirname, '../panel');
        const want = [...readdirSync(panel), 'WorkflowIntegration.node', '.ytd-stamp'].sort();
        assert.deepEqual(readdirSync(dir).sort(), want);
        const hash = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
        assert.equal(hash(path.join(dir, 'icon.png')), hash(path.join(panel, 'icon.png')));
        assert.ok(readFileSync(path.join(dir, 'manifest.xml'), 'utf8').includes(`<Version>${s.updates.appVersion}</Version>`));
        writeFileSync(path.join(dir, 'left-over.js'), 'old');           // a file an older version had
        await a.act('installPlugin');
        assert.ok(!existsSync(path.join(dir, 'left-over.js')));
        await a.act('removePlugin');
        assert.ok(!existsSync(dir) && !(await a.state()).plugin.installed);
    }],
};
if (process.env.YTD_ONEFOLDER) delete cases['a crash in the middle of a live recording'];        // its clean-up uses PowerShell, which writes to drive C
await runCases(cases);
