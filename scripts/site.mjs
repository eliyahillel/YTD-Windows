// What the end-to-end checks share: a small web server that plays the site (no internet needed), and a runner that
// gives every case an app of its own, several side by side.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch } from './drive.mjs';

// on Windows the app's own ffmpeg does the checking too
const own = process.env.YTD_EXE ? path.join(path.dirname(process.env.YTD_EXE), 'resources', 'tools', 'bin') : path.resolve(import.meta.dirname, '../vendor/win-x64/bin');
if (process.platform === 'win32') process.env.PATH = own + ';' + (process.env.PATH ?? process.env.Path);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(path.join(os.tmpdir(), 'ytd-check-'));
/// A file of the site, or a place for a test's own files.
export const F = (...n) => path.join(tmp, ...n);
export const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
const movie = (seconds, tone, file) => ff('-f', 'lavfi', '-i', `testsrc2=s=640x360:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=${tone}:d=${seconds}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-c:a', 'aac', '-shortest', F(file));
movie(20, 440, 'movie.mp4');
movie(8, 880, 'other.mp4');
ff('-f', 'lavfi', '-i', 'color=orange:s=640x360', '-frames:v', '1', F('cover.jpg'));
export const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-show_chapters', '-of', 'json', f]));
export const seconds = (f) => Number(probe(f).format.duration);

// a live stream: an endless list of short pieces, made while it is watched
mkdirSync(F('live'));
let maker = null;
export const goLive = async () => {
    maker ??= spawn('ffmpeg', ['-v', 'quiet', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25', '-f', 'lavfi', '-i', 'sine=440', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac',
        '-f', 'hls', '-hls_time', '1', '-hls_list_size', '6', '-hls_flags', 'delete_segments', F('live/live.m3u8')], { stdio: 'inherit' });
    while (!existsSync(F('live/live2.ts'))) await sleep(200);
};

/// The same in VP9, with a list that names its codecs, like a big live stream's.
let makerVP9 = null;
export const goLiveVP9 = async () => {
    mkdirSync(F('livevp9'), { recursive: true });
    writeFileSync(F('livevp9', 'master.m3u8'), '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=320x180,FRAME-RATE=25,CODECS="vp09.00.11.08,mp4a.40.2"\nlive.m3u8\n');
    makerVP9 ??= spawn('ffmpeg', ['-v', 'quiet', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25', '-f', 'lavfi', '-i', 'sine=440', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-g', '25', '-c:a', 'aac',
        '-f', 'hls', '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init.mp4', '-hls_time', '1', '-hls_list_size', '6', '-hls_flags', 'delete_segments', 'live.m3u8'], { stdio: 'inherit', cwd: F('livevp9') });
    while (!existsSync(F('livevp9', 'live2.m4s'))) await sleep(200);
};

const types = { '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.xml': 'application/rss+xml; charset=utf-8', '.json': 'application/json' };
/// Pages made by a test: address → (request number, response) => handled?
export const pages = new Map();
const hits = new Map();
let drops = 0, stallIn = 0;
/// The next real download of stall.mp4 (yt-dlp first peeks at the file) stops in the middle and says nothing more.
export const stallSoon = () => { stallIn = 2; };
const server = createServer((q, r) => {
    const u = new URL(q.url, 'http://x'), name = path.basename(u.pathname), n = (hits.get(u.pathname) ?? 0) + 1;
    hits.set(u.pathname, n);
    if (pages.get(u.pathname)?.(n, r, q)) return;
    const as = ['flaky.mp4', 'slow.mp4', 'stall.mp4', 'busy.mp4', 'down.mp4', 'changed.mp4'].includes(name) ? 'movie.mp4' : u.pathname.startsWith('/livevp9/') ? 'livevp9/' + name : name.startsWith('live') ? 'live/' + name : u.pathname.startsWith('/vp9/') ? 'vp9/' + name : name, f = F(as);
    if (!existsSync(f)) { r.writeHead(404); return r.end(); }
    const data = readFileSync(f), m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ''), from = m ? +m[1] : 0, to = m?.[2] ? Math.min(+m[2], data.length - 1) : data.length - 1;
    r.writeHead(m ? 206 : 200, { 'content-type': types[path.extname(name)] ?? 'video/mp4', 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(m && { 'content-range': `bytes ${from}-${to}/${data.length}` }) });
    if (q.method === 'HEAD') return r.end();
    if (name === 'flaky.mp4' && drops++ < 40 && drops % 2) { r.write(data.subarray(from, from + 60_000)); return setTimeout(() => r.destroy(), 50); }
    if (name === 'stall.mp4' && stallIn && --stallIn === 0) { r.write(data.subarray(from, from + 80_000)); return; }      // …and then silence
    if (name === 'slow.mp4') { let i = from; const t = setInterval(() => { if (i > to || r.destroyed) { clearInterval(t); r.end(); return; } r.write(data.subarray(i, Math.min(i + 20_000, to + 1))); i += 20_000; }, 100); return; }
    r.end(data.subarray(from, to + 1));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
export const site = `http://127.0.0.1:${server.address().port}/`;

/// Puts a link in, waits for its details, and presses Download.
export const get = async (a, name, before = async () => {}) => {
    await a.act('url', site + name);
    await a.until((s) => (s.info || s.playlist) && !s.fetching, 40_000);
    await before();
    await a.act('download');
};
export const ended = (a, n = 1, ms = process.env.CI ? 150_000 : 90_000) => a.until((s) => s.jobs.length >= n && s.jobs.every((j) => ['done', 'failed', 'cancelled'].includes(j.state)), ms);
export const out = (a) => { const d = path.join(a.data, 'out'); return existsSync(d) ? readdirSync(d, { recursive: true }).map(String).sort() : []; };
export const at = (a, f) => path.join(a.data, 'out', f);
/// How a job went, for a failed check's message.
export const story = (j) => `${j.state} · ${j.detail} · ${j.output}\n${j.log.join('\n')}`;

/// Runs the cases (name → test, or [environment, test]); words after the script's name choose among them.
/// (GitHub's Windows machines are several times slower than a Mac, so fewer run side by side there.)
export async function runCases(cases, abreast = process.env.CI ? 3 : 4) {
    const only = process.argv.slice(2), todo = Object.keys(cases).filter((n) => !only.length || only.some((o) => n.includes(o)));
    let bad = 0;
    await Promise.all(Array.from({ length: abreast }, async () => {
        for (let n; (n = todo.shift());) {
            const t = Date.now(), [env, test] = Array.isArray(cases[n]) ? cases[n] : [{}, cases[n]];
            let a;
            try { a = await launch({ YTD_LANG: 'en', ...(typeof env === 'function' ? await env() : env) }); await test(a); console.log(`✔ ${n} (${((Date.now() - t) / 1000).toFixed(0)}s)`); } catch (e) { bad++; console.log(`✖ ${n}\n  ${String(e.stack ?? e).split('\n').slice(0, 80).join('\n  ')}`); }
            finally { await a?.quit().catch(() => {}); if (a) try { rmSync(a.data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) { console.log(`  (couldn't clean up after "${n}": ${e.message})`); } }
        }
    }));
    for (const p of [maker, makerVP9]) if (p) { const e = new Promise((r) => p.once('exit', r)); p.kill('SIGKILL'); await e; }
    server.closeAllConnections();
    server.close();
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
    console.log(bad ? `${bad} failed` : 'all passed');
    process.exit(bad ? 1 : 0);
}
