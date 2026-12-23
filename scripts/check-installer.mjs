// Installs dist/YTD-Setup.exe on this Windows, runs the installed app, updates it in place, removes it. For test machines only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { launch } from './drive.mjs';

if (process.platform !== 'win32' || !process.env.CI) throw new Error('only on a throwaway Windows test machine');
const setup = path.resolve(import.meta.dirname, '../dist/YTD-Setup.exe'), programs = path.join(process.env.LOCALAPPDATA, 'Programs'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = () => { try { return readdirSync(programs).map((d) => path.join(programs, d, 'YTD.exe')).find((f) => existsSync(f)); } catch { return null; } };
const count = () => execFileSync('tasklist', ['/FI', 'IMAGENAME eq YTD.exe', '/FO', 'CSV', '/NH']).toString().split('\n').filter((l) => l.includes('YTD.exe')).length;

let t = Date.now();
execFileSync(setup, ['/S'], { stdio: 'inherit' });
for (let i = 0; i < 60 && !find(); i++) await sleep(1000);
const exe = find();
assert.ok(exe, 'installed');
console.log(`✔ installed in ${((Date.now() - t) / 1000).toFixed(0)}s: ${exe}`);
if (count()) execFileSync('taskkill', ['/IM', 'YTD.exe', '/F', '/T']);

const a = await launch({ YTD_LANG: 'en' }, exe);
const s = await a.until((x) => x.updates.ytVersion, 60_000);
assert.deepEqual(s.missing, []);
console.log(`✔ the installed app runs: YTD ${s.updates.appVersion}, yt-dlp ${s.updates.ytVersion}, panel files ${existsSync(path.join(path.dirname(exe), 'resources', 'panel', 'main.js'))}`);
await a.quit();

t = Date.now();
execFileSync(setup, ['--updated', '/S', '--force-run'], { stdio: 'inherit' });
for (let i = 0; i < 60 && !count(); i++) await sleep(1000);
assert.ok(count(), 'the app opens again after an update');
console.log(`✔ an update in place reopens the app (${((Date.now() - t) / 1000).toFixed(0)}s)`);
execFileSync('taskkill', ['/IM', 'YTD.exe', '/F', '/T'], { stdio: 'ignore' });
await sleep(1500);
execFileSync(path.join(path.dirname(exe), 'Uninstall YTD.exe'), ['/S'], { stdio: 'inherit' });
for (let i = 0; i < 60 && find(); i++) await sleep(1000);
assert.ok(!find(), 'removed');
console.log('✔ removed');
process.exit(0);
