// Installs dist/YTD-Setup.exe on this Windows, runs the installed app, updates it in place, removes it. For test machines only.
// YTD_FROM=<an older YTD-Setup.exe>: starts from that version, so the first update is the one people will really get.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { launch } from './drive.mjs';
import { makeFeed } from './feed.mjs';

if (process.platform !== 'win32' || !process.env.CI) throw new Error('only on a throwaway Windows test machine');
const setup = path.resolve(import.meta.dirname, '../dist/YTD-Setup.exe'), first = process.env.YTD_FROM || setup, programs = path.join(process.env.LOCALAPPDATA, 'Programs'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = () => { try { return readdirSync(programs).map((d) => path.join(programs, d, 'YTD.exe')).find((f) => existsSync(f)); } catch { return null; } };
const count = () => execFileSync('tasklist', ['/FI', 'IMAGENAME eq YTD.exe', '/FO', 'CSV', '/NH']).toString().split('\n').filter((l) => l.includes('YTD.exe')).length;

let t = Date.now();
execFileSync(first, ['/S'], { stdio: 'inherit' });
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

mkdirSync(path.join(process.env.LOCALAPPDATA, 'YTD', 'signin', 'chrome'), { recursive: true });
// the whole way of an update: the installed app finds it, downloads it, checks the signature, and hands over to it
const key = generateKeyPairSync('ed25519'), data = readFileSync(setup), signer = (text) => sign(null, Buffer.from(text), key.privateKey).toString('base64');
const fresh = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')).version;
let offered = process.env.YTD_FROM ? fresh : '9.9.9';
const server = createServer((q, r) => { if (q.url === '/update.json') r.end(makeFeed({ version: offered, url: `http://127.0.0.1:${server.address().port}/setup.exe`, installer: data }, signer)); else if (q.url === '/setup.exe') r.end(data); else { r.writeHead(404); r.end(); } });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const feed = { YTD_LANG: 'en', YTD_NOUPDATE: '', YTD_FEED: `http://127.0.0.1:${server.address().port}/update.json`, YTD_UPDATEKEY: key.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') };
/// `busy`: another program (the panel in DaVinci) is using YTD's ffmpeg for a while when the update is asked for.
async function update(name, busy = 0) {
    const before = statSync(exe).ctimeMs, old = await launch(feed, exe);
    await old.until((x) => x.updates.appState === 'available', 60_000);
    const other = busy && spawn(path.join(path.dirname(exe), 'resources', 'tools', 'bin', 'ffmpeg.exe'), ['-v', 'quiet', '-re', '-f', 'lavfi', '-i', 'testsrc2', '-t', String(busy), '-f', 'null', '-'], { stdio: 'ignore' });
    const t = Date.now(), took = () => `${((Date.now() - t) / 1000).toFixed(0)}s`;
    old.act('installApp').catch(() => {});                    // (the app is gone before it can answer)
    await new Promise((r) => (old.p.exitCode !== null ? r() : old.p.once('exit', r)));
    console.log(`  ${name}: signature checked and handed over (${took()})`);
    // back = the new files are in place, the installer is done, and YTD runs (the old one's helpers take a moment to close)
    const setupRuns = () => execFileSync('tasklist', ['/FI', `IMAGENAME eq YTD-Setup-${offered}.exe`, '/FO', 'CSV', '/NH']).toString().includes('YTD-Setup');
    const back = () => { try { return statSync(exe).ctimeMs > before && !setupRuns() && count() > 0; } catch { return false; } };
    for (let i = 0; i < 150 && !back(); i++) await sleep(1000);
    if (!back()) console.log(execFileSync('tasklist', ['/V', '/FO', 'CSV', '/NH']).toString().split('\n').filter((l) => /setup|ytd|ffmpeg|yt-dlp|deno|uninst|Un_/i.test(l)).join('\n') || '  (no installer is running)');
    assert.ok(back(), 'the app opens again after an update, with new files');
    console.log(`✔ ${name}: updated in place and opened again (${took()})`);
}
const stopApp = async () => { execFileSync('taskkill', ['/IM', 'YTD.exe', '/F', '/T'], { stdio: 'ignore' }); await sleep(2000); };
await update('an update right after opening');            // the check for a fast encoder is still running then
if (process.env.YTD_FROM) {
    const mine = path.join(process.env.APPDATA, 'YTD', 'app.json'), version = () => { try { return JSON.parse(readFileSync(mine, 'utf8')).version; } catch { return null; } };
    for (let i = 0; i < 30 && version() !== fresh; i++) await sleep(1000);
    assert.equal(version(), fresh, 'the app that opened is the new version');
    console.log(`✔ ${s.updates.appVersion} became ${fresh}`);
}
offered = '9.9.9';
await stopApp();
await update('an update while DaVinci uses the ffmpeg', 25);
server.close();
// this one runs like a user's: with real settings, clipboard and dialogs
const info = path.join(process.env.APPDATA, 'YTD', 'app.json');
await sleep(8000);
const title = () => execFileSync('tasklist', ['/V', '/FI', 'IMAGENAME eq YTD.exe', '/FO', 'CSV', '/NH']).toString();
assert.ok(count() && existsSync(info), 'still open after a few seconds');
assert.ok(/"YTD"/.test(title()) && !/error/i.test(title()), title());
console.log('✔ it runs with real settings, clipboard and dialogs');
// what an update must leave alone and a removal must take away
const account = path.join(process.env.LOCALAPPDATA, 'YTD', 'signin'), panel = path.join(process.env.PROGRAMDATA, 'Blackmagic Design', 'DaVinci Resolve', 'Support', 'Workflow Integration Plugins', 'com.eliyahillel.ytd');
assert.ok(existsSync(account), 'the sign-in profile survives an update');
const pid = JSON.parse(readFileSync(info, 'utf8')).pid;
spawn(exe, ['--background'], { detached: true, stdio: 'ignore' }).unref();
await sleep(5000);
assert.equal(JSON.parse(readFileSync(info, 'utf8')).pid, pid, 'a second start hands over to the first');
process.kill(pid, 0);
console.log('✔ starting it again in the background keeps one copy');
execFileSync('taskkill', ['/IM', 'YTD.exe', '/F', '/T'], { stdio: 'ignore' });
await sleep(1500);
mkdirSync(panel, { recursive: true });
execFileSync(path.join(path.dirname(exe), 'Uninstall YTD.exe'), ['/S'], { stdio: 'inherit' });
for (let i = 0; i < 60 && find(); i++) await sleep(1000);
assert.ok(!find(), 'removed');
await sleep(3000);
assert.ok(!existsSync(path.dirname(account)) && !existsSync(panel), 'the sign-in profile and the panel are removed too');
assert.ok(existsSync(info), 'settings and the list stay');
console.log('✔ removed');
process.exit(0);
