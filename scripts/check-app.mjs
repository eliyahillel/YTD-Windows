// End-to-end check of the real app with real yt-dlp and ffmpeg: everyday use. Run: node scripts/check-app.mjs [words…]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launch } from './drive.mjs';
import { F, at, ended, get, goLive, out, probe, runCases, seconds, site } from './site.mjs';

const cases = {
    async 'video, then the same video again'(a) {
        await get(a, 'movie.mp4');
        let s = await ended(a);
        assert.equal(s.jobs[0].state, 'done', s.jobs[0].detail + s.jobs[0].log.join('\n'));
        assert.equal(out(a).length, 1, out(a).join());
        assert.ok(Math.abs(seconds(s.jobs[0].output) - 20) < 0.5);
        assert.equal(s.url, '');
        await a.act('url', site + 'movie.mp4');
        s = await a.until((x) => x.previous);
        await a.act('download');
        s = await ended(a, 2);
        assert.ok(s.jobs[0].alreadyExisted, s.jobs[0].detail);
        assert.equal(out(a).length, 1, out(a).join());
        await a.act('retry', s.jobs[0].id, { overwrite: true });
        s = await ended(a, 2);
        assert.ok(s.jobs[0].state === 'done' && !s.jobs[0].alreadyExisted);
    },
    async 'mp3 and m4a'(a) {
        await a.act('set', 'kind', 'audio');
        await get(a, 'movie.mp4');
        await ended(a);
        await a.act('set', 'audioFormat', 'm4a');
        await get(a, 'movie.mp4');
        const s = await ended(a, 2);
        assert.deepEqual(s.jobs.map((j) => path.extname(j.output)), ['.m4a', '.mp3']);
        assert.deepEqual(s.jobs.map((j) => probe(j.output).streams.find((x) => x.codec_type === 'audio').codec_name), ['aac', 'mp3']);
    },
    async 'two clips, exact, with a link that has a time'(a) {
        await a.act('url', site + 'movie.mp4?t=5');
        let s = await a.until((x) => x.info);
        assert.ok(s.useRanges && s.ranges[0].start === '00:05', JSON.stringify(s.ranges));
        await a.act('range', s.ranges[0].id, 'end', '8.5');
        await a.act('addRange');
        s = await a.state();
        await a.act('range', s.ranges[1].id, 'start', '10');
        await a.act('range', s.ranges[1].id, 'end', '12');
        await a.act('download');
        s = await ended(a, 2);
        assert.deepEqual(s.jobs.map((j) => j.state), ['done', 'done'], s.jobs.map((j) => j.detail + j.log.join('\n')).join());
        assert.ok(Math.abs(seconds(s.jobs[0].output) - 3.5) < 0.15 && Math.abs(seconds(s.jobs[1].output) - 2) < 0.15, s.jobs.map((j) => seconds(j.output)).join());
    },
    async 'extras in a folder, Hebrew folder name, upload date, ffmpeg step'(a) {
        for (const k of ['wantInfo', 'wantThumb']) await a.act('set', k, true);
        await a.act('set', 'ffRecipe', 'mute');
        await get(a, 'movie.mp4');
        const s = await ended(a);
        assert.equal(s.jobs[0].state, 'done', s.jobs[0].log.join('\n'));
        const files = out(a);
        assert.ok(files.some((f) => f.endsWith('_info.txt')) && files.some((f) => f.endsWith('[no audio].mp4')), files.join());
        assert.ok(readFileSync(at(a, files.find((f) => f.endsWith('_info.txt'))), 'utf8').includes('URL: ' + site));
        assert.ok(!probe(s.jobs[0].output).streams.some((x) => x.codec_type === 'audio'));
    },
    async 'the queue keeps going past a failure'(a) {
        await get(a, 'slow.mp4');
        await a.act('url', site + 'gone.mp4');
        let s = await a.until((x) => x.fetchError, 40_000);
        assert.ok(/404/.test(s.fetchError), s.fetchError);
        await get(a, 'other.mp4');
        s = await a.state();
        assert.deepEqual(s.jobs.map((j) => j.state), ['queued', 'running']);
        await a.act('cancel', s.jobs[1].id);
        s = await ended(a, 2);
        assert.deepEqual(s.jobs.map((j) => j.state), ['done', 'cancelled'], s.jobs.map((j) => j.detail).join());
        await a.sleep(800);
        assert.deepEqual(out(a).filter((f) => f.includes('part') || f.includes('slow')), []);
    },
    async 'a connection that keeps dropping'(a) {
        await get(a, 'flaky.mp4');
        const s = await ended(a);
        assert.equal(s.jobs[0].state, 'done', s.jobs[0].detail + s.jobs[0].log.join('\n'));
        assert.ok(Math.abs(seconds(s.jobs[0].output) - 20) < 0.5);
    },
    async 'another video with the same name'(a) {
        // told apart by the link inside the file, and with nothing inside it, by YTD's own list
        for (const [embed, n] of [[true, 1], [false, 3]]) {
            await a.act('set', 'embedMeta', embed);
            if (!embed) await a.act('set', 'kind', 'audio');
            await get(a, 'movie.mp4');
            const first = (await ended(a, n)).jobs[0].output, before = readFileSync(first);
            await get(a, 'again/movie.mp4');
            const s = await ended(a, n + 1);
            assert.ok(readFileSync(first).equals(before), 'the file that was there is untouched');
            assert.ok(s.jobs[0].state === 'done' && !s.jobs[0].alreadyExisted && path.basename(s.jobs[0].output).includes(' (2)'), s.jobs[0].output + s.jobs[0].detail);
        }
        assert.equal(out(a).length, 4, out(a).join());
    },
    async 'a broken file with the same name is replaced'(a) {
        await get(a, 'movie.mp4');
        let s = await ended(a);
        writeFileSync(s.jobs[0].output, readFileSync(s.jobs[0].output).subarray(0, 50_000));
        await get(a, 'movie.mp4');
        s = await ended(a, 2);
        assert.ok(s.jobs[0].state === 'done' && Math.abs(seconds(s.jobs[0].output) - 20) < 0.5, s.jobs[0].detail);
    },
    async 'closing and opening again keeps the list'(a) {
        await get(a, 'slow.mp4');
        await a.until((s) => s.jobs[0].progress > 0, 40_000);
        await a.quit();
        const b = await launch({ YTD_DATA: a.data, YTD_LANG: 'en' });
        try {
            let s = await b.state();
            assert.ok(s.jobs[0].restored && s.jobs[0].state === 'cancelled', s.jobs[0].detail);
            await b.act('retryAll');
            s = await ended(b);
            assert.equal(s.jobs[0].state, 'done', s.jobs[0].detail);
            assert.ok(Math.abs(seconds(s.jobs[0].output) - 20) < 0.5);
        } finally { await b.quit(); }
    },
    async 'a live recording, with other downloads meanwhile'(a) {
        await goLive();
        await get(a, 'live.m3u8');
        let s = await a.until((x) => x.jobs[0]?.isLive && x.jobs[0].detail.startsWith('Recording'), 30_000);
        await a.act('url', site + 'gone.mp4');                    // a failure meanwhile must not hold up anything
        await a.until((x) => x.fetchError, 40_000);
        await get(a, 'other.mp4');
        s = await a.until((x) => x.jobs[0].state === 'done' && x.jobs[1].state === 'running', 40_000);
        await a.sleep(3000);
        await a.act('cancel', s.jobs[1].id);
        s = await ended(a, 2);
        const live = s.jobs[1];
        assert.ok(live.state === 'done' && live.output.endsWith('.mkv'), `${live.state} ${live.output} ${live.detail} ${live.log.join('\n')}`);
        assert.ok(seconds(live.output) > 4, String(seconds(live.output)));
        assert.equal(out(a).length, 2, out(a).join());
    },
    async 'clicking through the window'(a) {
        const click = async (text, inside = 'body') => assert.equal(await a.js(`(() => { const b = [...document.querySelectorAll('${inside} button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)}) || x.title === ${JSON.stringify(text)}); if (!b) return 'no button; there are: ' + [...document.querySelectorAll('${inside} button')].map((x) => x.textContent || x.title).join(' | '); b.click(); return 'ok'; })()`), 'ok', text);
        const type = (sel, text) => a.js(`(() => { const i = document.querySelector('${sel}'); i.focus(); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        const enter = (sel) => a.js(`document.querySelector('${sel}').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
        while (!await a.js(`!!document.querySelector('.linkfield input')`)) await a.sleep(100);
        // not a link: said only after Enter
        await type('.linkfield input', 'hello there');
        await a.sleep(300);
        assert.ok(!(await a.state()).fetchError);
        await enter('.linkfield input');
        await a.until((s) => /look like a link/.test(s.fetchError ?? ''), 5000);
        // Enter before the details arrive: the download starts by itself; audio chosen by a click
        await click('Audio');
        await type('.linkfield input', site + 'movie.mp4');
        await a.sleep(100);
        await enter('.linkfield input');
        let s = await a.until((x) => x.jobs[0]?.state === 'done', 40_000);
        assert.ok(s.jobs[0].output.endsWith('.mp3'));
        await a.sleep(200);
        assert.equal(await a.js(`document.querySelector('.linkfield input').value`), '', 'the field empties itself');
        // a whole command pasted into the link field: parameters go to Advanced, the link stays
        await type('.linkfield input', `yt-dlp -r 9M --no-mtime ${site}slow.mp4`);
        s = await a.until((x) => x.info, 40_000);
        assert.deepEqual([s.url, s.settings.advText, s.advancedCount], [site + 'slow.mp4', '-r 9M --no-mtime', 1]);
        await a.sleep(200);
        assert.equal(await a.js(`document.querySelector('.linkfield input').value`), site + 'slow.mp4');
        // a clip time typed as digits
        await click('Clip only');
        await a.sleep(200);
        await type('.time', '5');
        await a.js(`document.querySelector('.time').dispatchEvent(new FocusEvent('blur'))`);         // (an invisible window has no real focus)
        await a.until((x) => x.ranges[0].start === '00:05', 5000);
        await click('Clip only');
        await click('Download');
        await a.until((x) => x.jobs[0].progress > 0, 40_000);
        // closing during a download asks first
        await a.send({ do: 'leave' });
        await a.until((x) => x.modal, 5000);
        await a.sleep(200);
        await click('Keep downloading', '.question');
        await a.until((x) => !x.modal && x.jobs[0].state === 'running', 5000);
        await click('Cancel', '.job');
        await a.until((x) => x.jobs[0].state === 'cancelled', 20_000);
        assert.equal(s.advancedCount, 1);
        await click('Advanced');
        await a.sleep(200);
        await click('Reset all', '.sheet');
        await click('Done', '.sheet');
        await a.until((x) => x.advancedCount === 0, 5000);
        await click('Clear list');
        await a.until((x) => x.jobs.length === 0, 5000);
        await a.send({ do: 'leave' });                    // nothing running: it just closes
        await new Promise((r) => (a.p.exitCode !== null ? r() : a.p.once('exit', r)));
    },
    'the first download says where files go': [() => ({ YTD_FOLDERNOTICE: '1', YTD_CHOOSE: F('chosen') }), async (a) => {
        await a.act('url', site + 'movie.mp4');
        await a.until((s) => s.info, 40_000);
        a.act('download');
        let s = await a.until((x) => x.modal, 5000);
        assert.ok(s.modal.title.startsWith('Downloads are saved in') && !s.jobs.length);
        await a.act('answer', s.modal.id, 1);             // "Choose another folder…"
        s = await ended(a);
        assert.equal(path.dirname(s.jobs[0].output), F('chosen'));
    }],
    async 'the DaVinci bridge'(a) {
        const dir = path.join(a.data, 'bridge'), outDir = path.join(a.data, 'פרויקט 1');
        const ask = (r) => writeFileSync(path.join(dir, 'jobs', r.id + '.json'), JSON.stringify(r)), st = (id) => { try { return JSON.parse(readFileSync(path.join(dir, 'status', id + '.json'), 'utf8')); } catch { return {}; } };
        ask({ id: 'p-1', url: site + 'movie.mp4', kind: 'video', maxHeight: 0, codec: 'h264', outDir, start: 6, end: 9, handles: 2, subs: 'off' });
        ask({ id: 'p-2', url: site + 'gone.mp4', outDir });
        await a.until(() => st('p-1').state === 'done' && st('p-2').state === 'failed', 60_000);
        const s = st('p-1');
        assert.deepEqual([s.rangeStart, s.rangeEnd, path.dirname(s.file), s.kind], [4, 11, outDir, 'video']);
        assert.ok(Math.abs(seconds(s.file) - 7) < 0.15);
        ask({ id: 'p-3', url: site + 'slow.mp4', outDir });
        await a.until(() => st('p-3').state === 'running');
        ask({ id: 'p-3-c', cancel: true, target: 'p-3', url: '', outDir: '' });
        await a.until(() => st('p-3').state === 'cancelled', 20_000);
    },
};

await runCases(cases);
