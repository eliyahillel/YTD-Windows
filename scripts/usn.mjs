// On a throwaway Windows machine, as administrator: what was created or written on drive C, from Windows's own journal, so
// nothing is missed. node scripts/usn.mjs start <file> · node scripts/usn.mjs show <file> <name>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const fs = (...a) => { try { return execFileSync('fsutil', a, { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) { return e.stdout?.toString() ?? ''; } };
const next = () => { const t = fs('usn', 'queryjournal', 'C:'); return /Next Usn\s*:\s*(0x[0-9a-f]+|\d+)/i.exec(t)?.[1]; };
const [, , what, file, name] = process.argv;
if (what === 'start') {
    if (!next()) fs('usn', 'createjournal', 'm=268435456', 'a=16777216', 'C:');
    if (!next()) throw new Error('no journal');
    writeFileSync(file, next());
} else {
    const t = fs('usn', 'readjournal', 'C:', `startusn=${Number(readFileSync(file, 'utf8'))}`, 'csv').split(/\r?\n/);
    const h = t.findIndex((l) => l.startsWith('Usn,'));
    if (h < 0) throw new Error('unexpected journal: ' + t.slice(0, 12).join(' | '));
    const split = (l) => [...l.matchAll(/("([^"]|"")*"|[^,]*)(,|$)/g)].map((m) => m[1].replace(/^"|"$/g, ''));
    const head = split(t[h]), col = (n) => head.findIndex((c) => c.toLowerCase() === n), N = col('file name'), R = col('reason'), P = col('parent file id'), dirs = new Map(), seen = new Map();
    const dir = (id) => { if (!dirs.has(id)) dirs.set(id, /(\\\\\?\\C:.*)$/m.exec(fs('file', 'queryFileNameById', 'C:\\', '0x' + id.replace(/^0x/, '').slice(-16)))?.[1]?.trim().replace(/^\\\\\?\\/, '') ?? `(folder gone ${id.slice(-8)})`); return dirs.get(id); };
    for (const l of t.slice(h + 1)) {
        const c = split(l);
        if (!c[P] || !/create|extend|overwrite|rename: new/i.test(c[R])) continue;
        const k = dir(c[P]) + '\\' + c[N];
        seen.set(k, seen.get(k) === 'new' || /file create|rename: new/i.test(c[R]) ? 'new' : 'written');
    }
    const lines = [...seen].map(([k, v]) => `${v.padEnd(8)}${k}`).sort();
    console.log(`##### ${name}: ${lines.length} files on C (${t.length - h} journal lines)\n` + lines.join('\n'));
}
