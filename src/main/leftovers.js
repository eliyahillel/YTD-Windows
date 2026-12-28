// When YTD itself is killed or crashes, Windows lets the programs it started live on: a live recording would go on for
// ever with nobody to stop it, and hold its file. A small mark on disk tells the next start that the last one didn't end
// properly; then every program that runs from YTD's own tools folders and whose parent is gone is stopped.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { env, isWin, localDir, portableRoot } from './env.js';
import { runProcess } from './run.js';
import { Tools } from './tools.js';

const mark = path.join(localDir, 'running');

/// Runs PowerShell, for what only Windows can tell, with these at hand: `Ours $p` (does this program run from YTD's own
/// folders?), `All` (every process now) and `Left $p $gone $goneName` (one of ours that nobody waits for any more, and
/// `$gone` is known to have ended). Resolves with its lines.
/// Windows gives a number that was used before to new processes, so a "parent" younger than its child isn't one.
async function askWindows(script) {
    const dirs = [...new Set([...['yt-dlp', 'ffmpeg'].map((n) => Tools.find(n)).filter(Boolean).map((f) => path.dirname(f)), Tools.updatesDir, Tools.bundledDir])];
    const list = dirs.map((d) => `'${(d + path.sep).replaceAll("'", "''")}'`).join(',');
    const full = `$dirs = @(${list}); $by = @{}
function All { $script:by = @{}; $a = @(); for ($t = 0; $t -lt 5 -and $a.Count -lt 5; $t++) { if ($t) { Start-Sleep 1 }; $a = @(Get-CimInstance Win32_Process) }; foreach ($p in $a) { $script:by[[int64]$p.ProcessId] = $p }; $a }
function Ours($p) { if ($p.ExecutablePath) { foreach ($d in $dirs) { if ($p.ExecutablePath.StartsWith($d, 'OrdinalIgnoreCase')) { return $true } } }; $false }
# (a program that is just ending has no path any more, only a name)
function Tool($p) { (Ours $p) -or (-not $p.ExecutablePath -and $p.Name -match '^(yt-dlp|ffmpeg|ffprobe|deno)\\.exe$') }
function Left($p, $gone, $goneName) {
    if (-not (Ours $p)) { return $false }
    for ($i = 0; $i -lt 20; $i++) {
        $q = $by[[int64]$p.ParentProcessId]
        if (-not $q -or $q.CreationDate -gt $p.CreationDate) { return $true }
        if ($q.ProcessId -eq $gone -and $q.Name -eq $goneName) { return $true }
        if (-not (Tool $q)) { return $false }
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
    let old = null;
    try { old = parseInt(readFileSync(mark, 'utf8')) || 0; } catch {}
    try { mkdirSync(localDir, { recursive: true }); writeFileSync(mark, String(process.pid)); } catch {}
    if (old == null || !isWin || portableRoot) return;          // (PowerShell keeps files of its own on drive C)
    // The panel in DaVinci also runs this ffmpeg; DaVinci is alive, so it is left alone. Looks again until nothing is found:
    // when yt-dlp ends by itself in the middle of this, the ffmpeg it started stays.
    // Right after a crash Windows may still list the YTD that crashed: its number, from the mark, counts as gone.
    const names = await askWindows(`$clean = 0
for ($n = 0; $n -lt 8 -and $clean -lt 2; $n++) {
    if ($n) { Start-Sleep -Milliseconds 1200 }
    $all = @(All); $found = @($all | Where-Object { Left $_ ${old} '${path.basename(process.execPath)}' })
    if (-not $found.Count) { $clean++; continue }
    $clean = 0
    foreach ($p in $found) { $p.Name; Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    Wait-Process -Id @($found | ForEach-Object { $_.ProcessId }) -Timeout 10 -ErrorAction SilentlyContinue
}
foreach ($p in All) { if (Ours $p) { $q = $by[[int64]$p.ParentProcessId]; "? $($p.Name) $($p.ProcessId) of $($q.Name) $($p.ParentProcessId)" } }
exit 0`);
    const spared = names.filter((n) => n.startsWith('? ')), stopped = names.filter((n) => !n.startsWith('? '));
    if (stopped.length) console.error('stopped what the last run left behind:', stopped.join(', '));
    if (spared.length) console.error('left alone:', spared.map((n) => n.slice(2)).join(', '));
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
