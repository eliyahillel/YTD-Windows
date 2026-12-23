// Fetches the Windows tools YTD carries inside the app, into vendor/win-x64/.
// Pinned versions, each checked against the checksum its publisher lists. To bump a version, change the URL and
// the sha256 together (the publisher's checksum, never one computed from the download itself).
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm, cp, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const V = path.join(root, 'vendor');
const DL = path.join(V, 'dl');
const OUT = path.join(V, 'win-x64');

const FILES = {
    'yt-dlp_win.zip': {
        url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_win.zip',
        sums: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/SHA2-256SUMS' },
    'deno.zip': {
        url: 'https://github.com/denoland/deno/releases/download/v2.9.10/deno-x86_64-pc-windows-msvc.zip',
        sha256: 'a450f28de01bcad49005eb4a1963883e871c19a0a1f642292882e5d079f3482d' },
    'ffmpeg.zip': {
        url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip',
        sha256: 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd' },
};

async function sha(file) {
    const h = createHash('sha256');
    await pipeline(createReadStream(file), h);
    return h.digest('hex');
}

async function get(name, { url, sha256, sums }) {
    let want = sha256;
    if (sums) {
        const text = await (await fetch(sums)).text();
        want = text.split('\n').find((l) => l.trim().endsWith(' ' + name))?.split(/\s+/)[0];
    }
    if (!want) throw new Error(`no published checksum for ${name}`);
    const file = path.join(DL, name);
    if (existsSync(file) && await sha(file) === want) return file;
    console.log('→', name);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    await pipeline(Readable.fromWeb(r.body), createWriteStream(file + '.part'));
    if (await sha(file + '.part') !== want) { await rm(file + '.part'); throw new Error(`checksum mismatch: ${name}`); }
    await rename(file + '.part', file);
    return file;
}

// bsdtar (macOS and Windows both ship it as `tar`) reads zip files
function unzip(file, dir) { execFileSync('tar', ['-xf', file, '-C', dir]); }

await mkdir(DL, { recursive: true });
const [yt, deno, ff] = await Promise.all(Object.entries(FILES).map(([n, f]) => get(n, f)));

await rm(OUT, { recursive: true, force: true });
await mkdir(path.join(OUT, 'yt-dlp'), { recursive: true });
await mkdir(path.join(OUT, 'bin'), { recursive: true });
unzip(yt, path.join(OUT, 'yt-dlp'));
unzip(deno, path.join(OUT, 'bin'));
const tmp = path.join(V, 'ff-tmp');
await rm(tmp, { recursive: true, force: true });
await mkdir(tmp);
unzip(ff, tmp);
const inner = path.join(tmp, (await readdir(tmp))[0]);
for (const f of ['ffmpeg.exe', 'ffprobe.exe']) await cp(path.join(inner, 'bin', f), path.join(OUT, 'bin', f));
await cp(path.join(inner, 'LICENSE'), path.join(OUT, 'FFMPEG-LICENSE.txt'));
await rm(tmp, { recursive: true, force: true });
console.log('✓ vendor ready:', await readdir(path.join(OUT, 'bin')), await readdir(path.join(OUT, 'yt-dlp')));
