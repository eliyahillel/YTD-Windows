// When YTD itself is killed or crashes, Windows lets the programs it started live on: a live recording would go on for
// ever with nobody to stop it, and hold its file. A small mark on disk tells the next start that the last one didn't end
// properly; then every program that runs from YTD's own tools folders and whose parent is gone is stopped.
import { mkdirSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { env, isWin, localDir } from './env.js';
import { runProcess } from './run.js';
import { Tools } from './tools.js';

const mark = path.join(localDir, 'running');

/// Runs PowerShell, for what only Windows can tell, with these at hand: `Ours $p` (does this program run from YTD's own
/// folders?), `All` (every process now) and `Left $p` (one of ours that nobody waits for any more). Resolves with its lines.
/// Windows gives a number that was used before to new processes, so a "parent" younger than its child isn't one.
async function askWindows(script) {
    const dirs = [...new Set([...['yt-dlp', 'ffmpeg'].map((n) => Tools.find(n)).filter(Boolean).map((f) => path.dirname(f)), Tools.updatesDir, Tools.bundledDir])];
    const list = dirs.map((d) => `'${(d + path.sep).replaceAll("'", "''")}'`).join(',');
    const full = `$dirs = @(${list}); $by = @{}
function All { $script:by = @{}; $a = @(); for ($t = 0; $t -lt 5 -and $a.Count -lt 5; $t++) { if ($t) { Start-Sleep 1 }; $a = @(Get-CimInstance Win32_Process) }; foreach ($p in $a) { $script:by[[int64]$p.ProcessId] = $p }; $a }
function Ours($p) { if ($p.ExecutablePath) { foreach ($d in $dirs) { if ($p.ExecutablePath.StartsWith($d, 'OrdinalIgnoreCase')) { return $true } } }; $false }
function Left($p) {
    if (-not (Ours $p)) { return $false }
    for ($i = 0; $i -lt 20; $i++) {
        $q = $by[[int64]$p.ParentProcessId]
        if (-not $q -or $q.CreationDate -gt $p.CreationDate) { return $true }
        if (-not (Ours $q)) { return $false }
        $p = $q
    }
    $false
}
${script}`;
    const ps = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const r = await runProcess(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')]);
    if (r.status !== 0) console.error('PowerShell:', r.err.slice(0, 500));
    return r.out.split('\n').map((l) => l.trim()).filter(Boolean);
}

/// Call once per start, when no other copy of YTD is open. Resolves when nothing is left over.
export async function stopLeftovers() {
    const unclean = existsSync(mark);
    try { mkdirSync(localDir, { recursive: true }); writeFileSync(mark, String(process.pid)); } catch {}
    if (!unclean || !isWin) return;
    // The panel in DaVinci also runs this ffmpeg; DaVinci is alive, so it is left alone. Looks again until nothing is found:
    // when yt-dlp ends by itself in the middle of this, the ffmpeg it started stays.
    const names = await askWindows(`for ($n = 0; $n -lt 6; $n++) {
    $found = @(All | Where-Object { Left $_ })
    if (-not $found.Count) { break }
    foreach ($p in $found) { $p.Name; Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    Wait-Process -Id @($found | ForEach-Object { $_.ProcessId }) -Timeout 10 -ErrorAction SilentlyContinue
}
exit 0`);
    if (names.length) console.error('stopped what the last run left behind:', names.join(', '));
}
/// An update replaces YTD's folder, which Windows refuses while a program in it runs: the panel in DaVinci may be looking
/// for scene cuts with YTD's ffmpeg. Waits for that to end; false = it is still going after `minutes`.
export async function toolsFree(minutes = 5) {
    if (!isWin) return true;
    for (const end = Date.now() + minutes * 60e3; ;) {
        if (!(await askWindows('foreach ($p in All) { if (Ours $p) { $p.Name } }; exit 0')).length) return true;
        if (Date.now() > end) return false;
        await new Promise((r) => setTimeout(r, 3000));
    }
}
/// The app is closing in order.
export function cleanExit() { try { rmSync(mark, { force: true }); } catch {} }
