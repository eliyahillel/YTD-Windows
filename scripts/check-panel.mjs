// The DaVinci panel together with the real app: the panel asks for downloads, YTD makes them, and the panel takes them
// into a stand-in for DaVinci (scripts/fake-resolve.cjs). Shows nothing on screen.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';
import { launch } from './drive.mjs';

if (process.platform === 'win32') process.env.Path = path.resolve(import.meta.dirname, '../vendor/win-x64/bin') + ';' + process.env.Path;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'ytd-panel-')), movie = path.join(tmp, 'movie.mp4');
// three "shots", so that scene detection has something to find
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=6', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=6', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=8', '-f', 'lavfi', '-i', 'sine=440:d=20',
    '-filter_complex', '[0][1][2]concat=n=3:v=1[v]', '-map', '[v]', '-map', '3:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', movie]);
const server = createServer((q, r) => { const d = readFileSync(movie), m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ''), a = m ? +m[1] : 0, b = m?.[2] ? +m[2] : d.length - 1;
    r.writeHead(m ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': b - a + 1, ...(m && { 'content-range': `bytes ${a}-${b}/${d.length}` }) }); r.end(q.method === 'HEAD' ? '' : d.subarray(a, b + 1)); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/movie.mp4`, base = { url, kind: 'video', maxHeight: 0, codec: 'h264', audioFormat: 'm4a', organize: 'flat', subs: 'off', retime: 'flow', scenes: 'off', sceneEngine: 'ffmpeg', track: 1 };
const app = await launch({ YTD_LANG: 'he' });
let code = 1;
try {
    await app.act('set', 'language', 'he');
    const home = path.join(tmp, 'home');
    const p = spawn(electron, [path.resolve(import.meta.dirname, 'fake-resolve.cjs')], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, YTD_TEST: '1', YTD_DATA: app.data, HOME: home, USERPROFILE: home, PANEL_SHOT: process.argv[2] ?? '',
        PANEL_REQUESTS: JSON.stringify([{ ...base, place: 'end', scenes: 'cut' }, { ...base, place: 'playhead', start: 7, end: 10 }, { ...base, kind: 'audio', place: 'playhead' }, { ...base, place: 'end' }]) } });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    await Promise.race([new Promise((r) => p.on('exit', r)), app.sleep(70_000).then(() => p.kill())]);
    const line = err.split('\n').find((l) => l.startsWith('@@'));
    assert.ok(line, 'no answer from the panel: ' + err.slice(-1500));
    const page = err.split('\n').filter((l) => l.startsWith('PAGE '));
    assert.deepEqual(page, [], 'errors in the page');
    const { context, results, recent, text, error } = JSON.parse(line.slice(2));
    assert.ok(!error, error);
    const said = JSON.stringify(results, null, 1);
    assert.equal(context.folder, path.join(home, 'Downloads', 'YTD', 'DaVinci', 'פרויקט- ניסיון'));
    assert.deepEqual(results.map((r) => r.end.state), ['imported', 'imported', 'imported', 'imported'], said);
    const [whole, part, audio, again] = results, of = (r, k) => r.log.filter((x) => x[0] === k);
    assert.equal(of(whole, 'timeline').length, 3, 'one clip per shot: ' + said);
    assert.deepEqual(of(whole, 'bin'), [['bin', 'YTD']]);
    assert.deepEqual(of(whole, 'property')[0], ['property', 'RetimeProcess', 3]);
    assert.deepEqual(of(part, 'inout'), [['inout', 60, 149]], 'two seconds are kept before the part');
    assert.equal(of(part, 'timeline')[0][2], 2, 'the first track is taken at the playhead, so the next one');
    assert.ok(of(audio, 'timeline')[0][1] === 'audio' && of(audio, 'timeline')[0][4] > 400, said);
    assert.deepEqual([of(again, 'import').length, of(again, 'timeline').length], [0, 1], 'the same video again is not downloaded or imported again');
    assert.equal(recent.length, 3);
    assert.ok(text.includes('הורד') && text.includes('אחרונים'), text);
    console.log('✔ the panel, the app and a stand-in for DaVinci work together');
    code = 0;
} catch (e) { console.log('✖ panel\n' + e.stack.slice(0, 300) + '\n' + String(e.message).slice(0, 6000) + '\n' + app.errors.slice(-10).join('\n')); }
await app.quit();
server.close();
for (const d of [tmp, app.data]) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
process.exit(code);
