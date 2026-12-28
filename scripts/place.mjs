// For the portable build. `before`: every place the checks write to must really be off the system drive (links are followed),
// else exit 2 and nothing runs. `after`: which files appeared or changed on the system drive meanwhile, in the places
// programs usually write to and this user can read. Windows itself also writes there, so a line is a question, not a verdict.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const env = process.env, one = env.YTD_ONEFOLDER, sys = (env.SystemDrive || 'C:').toUpperCase(), mark = path.join(one, 'started');
if (process.argv[2] === 'before') {
    const at = Object.fromEntries(['YTD_ONEFOLDER', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'DENO_DIR', 'XDG_CACHE_HOME', 'CUDA_CACHE_PATH', 'YTD_EXE'].map((k) => [k, env[k]]));
    at['this folder'] = process.cwd(); at.results = path.resolve('results');
    const bad = [];
    for (const [k, p] of Object.entries(at)) {
        let real;
        try { real = realpathSync.native(p); } catch (e) { bad.push(`${k}: ${p} (${e.message})`); continue; }
        if (real.replace(/^\\\\\?\\/, '').slice(0, 2).toUpperCase() === sys) bad.push(`${k}: ${p} is really ${real}`);
    }
    if (bad.length) { console.error(`Nothing was run: these would go to ${sys}\n  ` + bad.join('\n  ')); process.exit(2); }
    let kind = '';
    try { const d = process.cwd().slice(0, 2); kind = execFileSync('fsutil', ['fsinfo', 'drivetype', d]).toString().trim() + ' · ' + execFileSync(env.ComSpec || 'cmd.exe', ['/d', '/c', 'vol', d]).toString().replace(/\s+/g, ' ').trim(); } catch {}
    writeFileSync(mark, String(Date.now()));
    console.log(`Every place is off ${sys}. ${kind}`);
} else {
    const since = Number(readFileSync(mark, 'utf8')), found = [], closed = [];
    const walk = (d, deep) => {
        let list;
        try { list = readdirSync(d, { withFileTypes: true }); } catch { closed.push(d); return; }
        for (const f of list) {
            const p = path.join(d, f.name);
            if (f.isSymbolicLink()) continue;
            if (f.isDirectory()) { if (deep > 0) walk(p, deep - 1); continue; }
            try { const s = statSync(p); if (s.birthtimeMs >= since) found.push('new      ' + p); else if (s.mtimeMs >= since) found.push('changed  ' + p); } catch {}
        }
    };
    walk(sys + '\\', 0);
    walk(env.YTD_REALPROFILE, 30);
    walk(env.ProgramData || sys + '\\ProgramData', 12);
    walk(path.join(env.SystemRoot || sys + '\\Windows', 'Temp'), 6);
    const ours = found.filter((l) => /ytd|yt-dlp|deno|ffmpeg|electron|eliyahillel/i.test(l.slice(9)));
    console.log(`Files that appeared or changed on ${sys} since the start, by any program: ${found.length} (${closed.length} folders can't be read)`);
    console.log(found.sort().reverse().map((l) => '  ' + l).join('\n'));
    console.log(ours.length ? `\n✖ these carry the name of YTD or its tools:\n  ` + ours.join('\n  ') : '\n✔ none carries the name of YTD or its tools');
    process.exit(ours.length ? 1 : 0);
}
