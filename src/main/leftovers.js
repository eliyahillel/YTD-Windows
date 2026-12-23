// When YTD itself is killed or crashes, Windows lets the programs it started live on: a live recording would go on for
// ever with nobody to stop it, and hold its file. A small mark on disk tells the next start that the last one didn't end
// properly; then every program that runs from YTD's own tools folders and whose parent is gone is stopped.
import { mkdirSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { env, isWin, localDir } from './env.js';
import { runProcess } from './run.js';
import { Tools } from './tools.js';

const mark = path.join(localDir, 'running');

const sys = (...p) => path.join(env.SystemRoot || 'C:\\Windows', 'System32', ...p);
/// PowerShell, for what only Windows can tell: which programs run from YTD's own folders. `each`: what to do with them.
async function ourPrograms(filter, each) {
    const dirs = [...new Set([...['yt-dlp', 'ffmpeg'].map((n) => Tools.find(n)).filter(Boolean).map((f) => path.dirname(f)), Tools.updatesDir, Tools.bundledDir])];
    const list = dirs.map((d) => `'${(d + path.sep).replaceAll("'", "''")}'`).join(',');
    const script = `$dirs = @(${list}); $all = @(Get-CimInstance Win32_Process); $ids = @($all | ForEach-Object { $_.ProcessId });
$all | Where-Object { $p = $_; $p.ExecutablePath -and ($dirs | Where-Object { $p.ExecutablePath.StartsWith($_, 'OrdinalIgnoreCase') }) ${filter} } |
ForEach-Object { ${each}; $_.Name }`;
    const r = await runProcess(sys('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
    return r.out.split('\n').map((l) => l.trim()).filter(Boolean);
}

/// Call once per start, when no other copy of YTD is open. Resolves when nothing is left over.
export async function stopLeftovers() {
    const unclean = existsSync(mark);
    try { mkdirSync(localDir, { recursive: true }); writeFileSync(mark, String(process.pid)); } catch {}
    if (!unclean || !isWin) return;
    // (the panel in DaVinci also runs this ffmpeg; its parent is alive, so it is left alone)
    const names = await ourPrograms('-and ($ids -notcontains $p.ParentProcessId)', `& '${sys('taskkill.exe')}' /PID $_.ProcessId /T /F | Out-Null`);
    if (names.length) console.error('stopped what the last run left behind:', names.join(', '));
}
/// An update replaces YTD's folder, which Windows refuses while a program in it runs: the panel in DaVinci may be looking
/// for scene cuts with YTD's ffmpeg. Waits for that to end; false = it is still going after `minutes`.
export async function toolsFree(minutes = 5) {
    if (!isWin) return true;
    for (const end = Date.now() + minutes * 60e3; ;) {
        if (!(await ourPrograms('', '')).length) return true;
        if (Date.now() > end) return false;
        await new Promise((r) => setTimeout(r, 3000));
    }
}
/// The app is closing in order.
export function cleanExit() { try { rmSync(mark, { force: true }); } catch {} }
