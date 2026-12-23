// What only a real Windows can tell: stopping a program cleanly (a live recording), encoders, sounds, browsers.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = mkdtempSync(path.join(os.tmpdir(), 'ytd-win-'));
Object.assign(process.env, { YTD_TEST: '1', YTD_DATA: data });
const { Tools } = await import('../src/main/tools.js');
const { interrupt, killTree, runProcess, running } = await import('../src/main/run.js');
const { detectEncoder } = await import('../src/main/encoders.js');
const { browserExe, installedBrowsers } = await import('../src/main/cookies.js');
const { probeMedia } = await import('../src/main/engine.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), win = process.platform === 'win32';
let bad = 0;
const check = async (name, fn) => { try { console.log(`✔ ${name}`, (await fn()) ?? ''); } catch (e) { bad++; console.log(`✖ ${name}\n  ${e.stack}`); } };

await check('the tools are found and run', async () => {
    assert.deepEqual(Tools.missing, []);
    const v = await Promise.all([['yt-dlp', '--version'], ['ffmpeg', '-version'], ['ffprobe', '-version'], ['deno', '--version']].map(async ([n, a]) => { const r = await runProcess(Tools.find(n), [a]); assert.equal(r.status, 0, n + r.err); return `${n} ${r.out.split('\n')[0].slice(0, 40)}`; }));
    return v.join(' · ');
});
await check('fast encoder', detectEncoder);
await check('browsers', async () => installedBrowsers().map((b) => `${b.name}: ${browserExe(b.id)}`).join(' · '));

/// Signing in through Chrome or Edge, with a made-up account: the cookies are put into YTD's own profile, the way a
/// sign-in would leave them, and must come back out of a browser that was closed and opened again. Nothing is shown.
for (const { id, name } of installedBrowsers().filter((b) => b.id !== 'firefox')) await check(`the account from ${name}`, async () => {
    const signin = await import('../src/main/signin.js');
    await assert.rejects(signin.signInCookies(id), /signed in|התחברת/);
    const c = (domain, n, value) => ({ name: n, value, domain, path: '/', secure: true, httpOnly: true, expires: Date.now() / 1000 + 86400 * 300 });
    await signin.ask(id, 'Storage.setCookies', { cookies: [c('.youtube.com', 'LOGIN_INFO', 'made-up'), c('.google.com', 'SAPISID', 'made-up-2'), c('mail.google.com', 'AT', 'private')] });
    const t = Date.now(), got = await signin.signInCookies(id);
    assert.deepEqual(got.map((x) => `${x.host} ${x.name}=${x.value}`).sort(), ['.google.com SAPISID=made-up-2', '.youtube.com LOGIN_INFO=made-up']);
    signin.signOut(id);
    assert.ok(!signin.hasProfile(id));
    return `read in ${((Date.now() - t) / 1000).toFixed(1)}s`;
});

// the real window, closed before anybody signed in (shown on a test machine only)
if (win && process.env.CI) for (const { id, name } of installedBrowsers().filter((b) => b.id !== 'firefox')) await check(`the sign-in window of ${name}`, async () => {
    const signin = await import('../src/main/signin.js');
    process.env.YTD_SIGNINURL = 'about:blank';
    let answer;
    const closed = signin.openSignIn(id).then((ok) => { answer = ok; });
    await sleep(6000);
    assert.equal(answer, undefined, 'it stays open until the user closes it');
    await assert.rejects(signin.signInCookies(id), /./, 'nothing is read while it is open');
    signin.closeSignIn();
    await Promise.race([closed, sleep(30_000)]);
    assert.equal(answer, false, 'closed without signing in');
    signin.signOut(id);
});

/// A live stream: an endless playlist of short pieces, made up as it goes.
const live = path.join(data, 'live');
await check('stopping a live recording leaves a whole file', async () => {
    const { mkdirSync } = await import('node:fs');
    mkdirSync(live);
    const maker = spawn(Tools.find('ffmpeg'), ['-v', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25', '-f', 'lavfi', '-i', 'sine=440', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac',
        '-f', 'hls', '-hls_time', '1', '-hls_list_size', '6', '-hls_flags', 'delete_segments', path.join(live, 'live.m3u8')], { stdio: 'inherit' });
    const server = createServer((q, r) => { const f = path.join(live, path.basename(q.url)); if (!existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': f.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t' }); r.end(readFileSync(f)); });
    try {
        await new Promise((r) => server.listen(0, '127.0.0.1', r));
        for (let i = 0; i < 60 && !existsSync(path.join(live, 'live.m3u8')); i++) await sleep(250);
        await sleep(3000);
        const out = path.join(data, 'שידור חי.%(ext)s');
        let proc;
        const ended = runProcess(Tools.find('yt-dlp'), ['--ignore-config', '--encoding', 'utf-8', '--downloader', 'ffmpeg', '--hls-use-mpegts', '--remux-video', 'mkv', '--ffmpeg-location', path.dirname(Tools.find('ffmpeg')), '--newline',
            // the generic site doesn't say it is live, which is what makes yt-dlp finish the file after Ctrl+C
            '--parse-metadata', 'title:(?P<is_live>.+)', '-o', out, `http://127.0.0.1:${server.address().port}/live.m3u8`], { started: (p) => { proc = p; }, onLine: (l) => console.log('   ', l.slice(0, 160)) });
        await sleep(12_000);
        assert.ok(running(proc), 'still recording');
        const t = Date.now();
        interrupt(proc);
        const r = await Promise.race([ended, sleep(30_000).then(() => null)]);
        if (!r) killTree(proc);
        assert.ok(r, 'it stopped by itself');
        const files = readdirSync(data).filter((f) => f.startsWith('שידור'));
        assert.equal(files.length, 1, files.join());
        assert.ok(files[0].endsWith('.mkv'), files[0]);
        const p = await probeMedia(path.join(data, files[0]));
        assert.ok(p?.hasVideo && p.hasAudio, JSON.stringify(p));
        return `${files[0]} · ${p.duration}s · stopped in ${((Date.now() - t) / 1000).toFixed(1)}s`;
    } finally { killTree(maker); server.close(); }
});
await check('a hard stop takes the whole tree', async () => {
    let p;
    const r = runProcess(process.execPath, ['-e', 'const c=require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1e3)"]);console.log(c.pid);setInterval(()=>{},1e3)'], { started: (x) => { p = x; } });
    await sleep(1500);
    killTree(p);
    const pid = Number((await r).out);
    await sleep(700);
    assert.ok(pid > 0);
    assert.throws(() => process.kill(pid, 0), /ESRCH/);
});
if (win) await check('sounds', async () => readdirSync(path.join(process.env.SystemRoot, 'Media')).filter((f) => f.endsWith('.wav')).slice(0, 60).join(', '));
await sleep(500);
rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
process.exit(bad ? 1 : 0);
