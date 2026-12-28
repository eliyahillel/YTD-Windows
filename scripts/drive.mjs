// Runs the app in test mode, invisibly, and drives it (see src/main/testhooks.js). Used by the scripts that check it.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/// Windows on ARM runs YTD through translation, several times slower.
const pace = /ARM/i.test(process.env.PROCESSOR_IDENTIFIER ?? '') ? 3 : 1;

/// `exe`: an installed copy to run instead of the source folder (also through YTD_EXE).
export async function launch(env = {}, exe = process.env.YTD_EXE || null) {
    const electron = exe ? null : (await import('electron')).default;
    const data = env.YTD_DATA ?? mkdtempSync(path.join(os.tmpdir(), 'ytd בדיקה '));        // like a user with a Hebrew name
    const server = createServer(), wire = new Promise((r) => server.once('connection', r));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    // in the portable build: no shader cache, which Windows keeps on drive C whatever it is told
    const quiet = process.env.YTD_ONEFOLDER ? ['--disable-gpu', '--disable-gpu-shader-disk-cache'] : [];
    const p = spawn(exe ?? electron, exe ? quiet : [path.resolve(import.meta.dirname, '..')], { stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, YTD_TEST: '1', YTD_DATA: data, YTD_TESTPORT: String(server.address().port), YTD_NOUPDATE: '1', YTD_OUT: path.join(data, 'out'), ...env } });
    const errors = [], waiting = new Map(), failed = [];
    let last = 0;
    createInterface({ input: p.stderr }).on('line', (l) => { errors.push(l); if (env.VERBOSE) console.error(l); });
    const gone = new Promise((_, rej) => { failed.push(rej); });
    p.on('exit', (code) => { server.close(); for (const f of failed) f(new Error(`the app exited (${code}): ${errors.slice(-8).join('\n')}`)); });
    const slow = (what, ms) => sleep(ms * pace).then(() => { throw new Error(`no answer within ${ms / 1000}s: ${what}\n${errors.slice(-8).join('\n')}`); });
    try {
        const sock = await Promise.race([wire, gone, slow('starting', 45_000)]);
        const answer = (id) => new Promise((res) => waiting.set(id, res)), ready = answer(0);
        sock.on('error', () => {});
        createInterface({ input: sock }).on('error', () => {}).on('line', (l) => { const r = JSON.parse(l); waiting.get(r.id)?.(r); waiting.delete(r.id); });
        const send = async (step) => {
            const id = ++last, n = answer(id);
            sock.write(JSON.stringify({ ...step, id }) + '\n');
            const r = await Promise.race([n, gone, slow(JSON.stringify(step).slice(0, 200), 60_000)]);
            if (!r.ok) throw new Error(r.error);
            return r.value;
        };
        await Promise.race([ready, gone, slow('ready', 20_000)]);
        const state = () => send({ do: 'state' });
        return { p, data, errors, send, sleep, state, act: (...args) => send({ do: 'act', args }), js: (code, win) => send({ do: 'js', code, win }), shot: (file, win) => send({ do: 'shot', file, win }),
            async until(fn, ms = 60_000) {
                for (const end = Date.now() + ms * pace; ;) {
                    const s = await state();
                    if (fn(s)) return s;
                    if (Date.now() > end) throw new Error('timed out; ' + JSON.stringify({ e: s.fetchError, fetching: s.fetching, missing: s.missing, updates: [s.updates.ytVersion, s.updates.ytState, s.updates.appState, s.updates.appError], errors: errors.slice(-5), jobs: s.jobs.map((j) => [j.state, j.detail, ...j.log.slice(-6)]) }));
                    await sleep(250);
                }
            },
            async quit() { gone.catch(() => {}); if (p.exitCode === null && !p.signalCode) { const e = new Promise((r) => p.once('exit', r)); p.kill(); await e; } } };
    } catch (e) { gone.catch(() => {}); p.kill(); throw e; }
}
