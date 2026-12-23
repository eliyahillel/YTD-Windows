// Runs the app in test mode and drives it (see src/main/testhooks.js). Used by the scripts that check the interface.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';

/// `exe`: an installed copy to run instead of the source folder.
export async function launch(env = {}, exe = null) {
    const data = env.YTD_DATA ?? mkdtempSync(path.join(os.tmpdir(), 'ytd-win-test-'));
    const p = spawn(exe ?? electron, exe ? [] : [path.resolve(import.meta.dirname, '..')], { env: { ...process.env, YTD_TEST: '1', YTD_DATA: data, YTD_NOUPDATE: '1', YTD_OUT: path.join(data, 'out'), ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    const waiting = [], errors = [];
    createInterface({ input: p.stderr }).on('line', (l) => { errors.push(l); if (env.VERBOSE) console.error(l); });
    createInterface({ input: p.stdout }).on('line', (l) => { if (l.startsWith('@@')) waiting.shift()?.(JSON.parse(l.slice(2))); });
    const failed = [];
    p.on('exit', () => { for (const f of failed) f(new Error('the app exited: ' + errors.slice(-5).join('\n'))); });
    const next = () => new Promise((res, rej) => { waiting.push(res); failed.push(rej); });
    const ready = next();
    const send = async (step) => { const n = next(); p.stdin.write(JSON.stringify(step) + '\n'); const r = await n; if (!r.ok) throw new Error(r.error); return r.value; };
    await ready;
    const app = { p, data, errors, send, act: (...args) => send({ do: 'act', args }), js: (code, win) => send({ do: 'js', code, win }), state: () => send({ do: 'state' }),
        shot: (file, win) => send({ do: 'shot', file, win }), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        async until(fn, ms = 60_000) { const end = Date.now() + ms; for (;;) { const s = await app.state(); if (fn(s)) return s; if (Date.now() > end) throw new Error('timed out; ' + JSON.stringify({ e: s.fetchError, jobs: s.jobs.map((j) => [j.state, j.detail]) })); await app.sleep(250); } },
        async quit() { p.kill(); await new Promise((r) => (p.exitCode !== null || p.signalCode ? r() : p.once('exit', r))); } };
    return app;
}
