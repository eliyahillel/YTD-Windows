// Running programs: line-by-line output, a clean stop (Ctrl+C) and a hard stop (the whole process tree).
import { spawn, spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import path from 'node:path';
import { helperFile, isWin } from './env.js';
import { Tools } from './tools.js';

/// Splits a byte stream into lines (on \n or \r); a character cut between two chunks stays whole.
export function lineReader(handler) {
    const dec = new StringDecoder('utf8');
    let held = [];                   // pieces of a line that hasn't ended yet, joined once (a long list's details are one huge line)
    const eat = (s) => {
        const parts = s.split(/[\r\n]/);
        held.push(parts[0]);
        if (parts.length === 1) return;
        parts[0] = held.join('');
        held = [parts.pop()];
        for (const l of parts) if (l) handler(l);
    };
    return { feed: (d) => eat(dec.write(d)), flush: () => { eat(dec.end()); const l = held.join(''); held = []; if (l) handler(l); } };
}

const children = new Set();                // everything started here that is still running
export const running = (p) => !!p && p.exitCode === null && p.signalCode === null;

/// Runs a program to its end → { status, out, err }. `captureOut: false` for long downloads that stream through
/// `onLine(line, isErr)`. Never throws: a program that can't start gives status -1.
export function runProcess(exe, args, { captureOut = true, maxErr = 512 * 1024, started, onLine, cwd } = {}) {
    return new Promise((resolve) => {
        let p, err = '', settled = false;
        const out = [];
        const end = (status) => { if (!settled) { settled = true; resolve({ status, out: out.join(''), err }); } };
        try {
            p = spawn(exe, args, { env: Tools.env, cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        } catch (e) { err = String(e.message); return end(-1); }
        const o = lineReader((l) => { if (captureOut) out.push(l, '\n'); onLine?.(l, false); });
        const e = lineReader((l) => { err += l + '\n'; if (err.length > maxErr) err = err.slice(-maxErr / 2); onLine?.(l, true); });
        p.stdout.on('data', o.feed);
        p.stderr.on('data', e.feed);
        p.on('error', (x) => { children.delete(p); err += String(x.message); end(-1); });
        children.add(p);
        p.on('close', (code) => { children.delete(p); o.flush(); e.flush(); end(code ?? -1); });
        if (p.pid) started?.(p);
    });
}

/// Stops a program and everything it started, at once.
export function killTree(p, { sync = false } = {}) {
    if (!running(p) || !p.pid) return;
    if (isWin) {
        const tk = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
        const a = ['/PID', String(p.pid), '/T', '/F'];
        if (sync) spawnSync(tk, a, { windowsHide: true, timeout: 5000 });
        else spawn(tk, a, { windowsHide: true, stdio: 'ignore' }).on('error', () => p.kill());
        return;
    }
    spawnSync('/usr/bin/pkill', ['-TERM', '-P', String(p.pid)]);
    p.kill('SIGTERM');
}

/// Stops everything that is still running, small helpers too: a program of YTD's that is in use would block an update.
export function killChildren() { for (const p of children) killTree(p, { sync: true }); }

/// Asks a program to finish cleanly, as Ctrl+C would: a live recording closes its file properly.
/// Windows has no signals between programs, so a small helper joins the program's (hidden) console and presses it there.
export function interrupt(p) {
    if (!running(p) || !p.pid) return;
    if (!isWin) { p.kill('SIGINT'); return; }
    const deno = Tools.find('deno');
    if (!deno) { killTree(p); return; }
    const h = spawn(deno, ['run', '--no-config', '--no-lock', '--allow-ffi', helperFile('ctrlc.js'), String(p.pid)], { windowsHide: true, stdio: 'ignore' });
    h.on('error', () => killTree(p));
    h.on('close', (code) => { if (code !== 0) killTree(p); });
}
