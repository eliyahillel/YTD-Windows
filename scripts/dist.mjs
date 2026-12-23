// Builds dist/YTD-Setup.exe. Works on Windows and on a Mac.
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..'), run = (...a) => execFileSync(process.execPath, a, { cwd: root, stdio: 'inherit' });
for (const f of ['yt-dlp/yt-dlp.exe', 'bin/ffmpeg.exe', 'bin/ffprobe.exe', 'bin/deno.exe']) if (!existsSync(path.join(root, 'vendor/win-x64', f))) { run('scripts/vendor.mjs'); break; }
run('node_modules/electron-builder/cli.js', '--win', '--x64', '-c', 'electron-builder.yml', '--publish', 'never',
    ...(process.env.YTD_FAST ? ['-c.compression=store'] : []));        // test runs: bigger, but built in a fraction of the time
console.log(`✓ dist/YTD-Setup.exe  ${(statSync(path.join(root, 'dist/YTD-Setup.exe')).size / 1e6).toFixed(0)} MB`);
