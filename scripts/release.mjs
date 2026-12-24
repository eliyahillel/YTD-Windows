// Publishes a version of the Windows app. Run on the owner's Mac, only when the owner says so:
//
//   node scripts/release.mjs 1.3.0              builds and tries it on GitHub's Windows, signs it here, publishes it
//   node scripts/release.mjs 1.3.0 --dry-run    everything but publishing: no commit, no release, a throwaway key
//
// The file that is published is the very file that was tried (.github/workflows/release.yml). It is signed here, because the
// key (the Mac app's Sparkle key, in the login keychain) never leaves this computer. Stops at the first thing that is wrong.
// A bad version is fixed by publishing the earlier code under a higher number: the app only ever goes forward.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFeed } from './feed.mjs';

const REPO = 'eliyahillel/YTD-Windows', root = path.resolve(import.meta.dirname, '..'), mac = path.resolve(root, '../YTD');
const [version, ...flags] = process.argv.slice(2), dry = flags.includes('--dry-run');
/// The oldest Windows the app runs on (Windows 10). Raise it when Electron drops versions: older ones aren't offered the update.
const MIN_BUILD = 10240;
const stop = (t) => { console.error(`✗ ${t}`); process.exit(1); };
const step = (t) => console.log(`→ ${t}`);
const out = (cmd, ...a) => execFileSync(cmd, a, { cwd: root, encoding: 'utf8' }).trim();
const show = (cmd, a, cwd = root) => { if (spawnSync(cmd, a, { cwd, stdio: 'inherit' }).status !== 0) stop(`${path.basename(cmd)} ${a.join(' ')} failed`); };
const json = (f) => JSON.parse(readFileSync(path.join(root, f), 'utf8'));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number), i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) stop('usage: node scripts/release.mjs <x.y.z> [--dry-run]');

// ---------- 1. is everything ready? ----------

step('Checking');
const signTool = path.join(mac, 'vendor/Sparkle/bin/sign_update');
if (!existsSync(signTool)) stop(`${signTool} is missing: run ./vendor.sh in the Mac folder`);
const publicKey = readFileSync(path.join(root, 'UPDATE_PUBLIC_KEY'), 'utf8').trim();
if (publicKey !== readFileSync(path.join(mac, 'SPARKLE_PUBLIC_KEY'), 'utf8').trim()) stop("UPDATE_PUBLIC_KEY isn't the Mac app's key");
const repo = JSON.parse(out('gh', 'api', `repos/${REPO}`));
if (repo.private && !dry) stop(`${REPO} is private, so nobody's app could download the update. The owner decides when it becomes public`);
if (out('git', 'branch', '--show-current') !== 'main') stop('not on main');
if (out('git', 'status', '--porcelain')) stop('there are changes that are not committed');
out('git', 'fetch', '--quiet', 'origin', 'main');
if (out('git', 'rev-list', '--count', 'HEAD..origin/main') !== '0') stop('GitHub has commits that are not here: pull first');
const notes = json('whatsnew.json').versions.find((v) => v.version === version);
if (!notes) stop(`"What's new" has nothing for ${version}: add it to shared/whatsnew.json in the Mac folder and run ./sync.mjs there`);
const latest = JSON.parse(out('gh', 'release', 'list', '--repo', REPO, '--exclude-drafts', '--limit', '1', '--json', 'tagName'))[0]?.tagName ?? '';
if (latest && !newer(version, latest.slice(1))) stop(`${latest} is already out, and ${version} isn't newer`);
// Electron gets security fixes for its three newest major versions only
const major = (v) => Number(v.split('.')[0]), mine = json('node_modules/electron/package.json').version, theirs = out('npm', 'view', 'electron', 'version');
if (major(theirs) - major(mine) > 2) stop(`Electron ${mine} gets no more fixes (${theirs} is out): update it, then run all checks`);
show('./sync.mjs', ['--release', version, 'windows'], mac);

// ---------- 2. the version ----------

if (json('package.json').version !== version) {
    if (dry) stop(`package.json says ${json('package.json').version}; a dry run doesn't change it`);
    out('npm', 'version', version, '--no-git-tag-version');
    out('git', 'commit', '-am', `YTD ${version} for Windows`);
}
if (out('git', 'rev-list', '--count', 'origin/main..HEAD') !== '0') { if (dry) stop('there are commits that are not on GitHub yet'); show('git', ['push', 'origin', 'main']); }
const commit = out('git', 'rev-parse', 'HEAD');

// ---------- 3. built and tried on GitHub's Windows ----------

step(`Building and trying ${version} on GitHub${latest ? `, with an update from ${latest}` : ' (there is no earlier release, so the update starts from the same app under an older number)'}`);
const runs = () => JSON.parse(out('gh', 'run', 'list', '--repo', REPO, '--workflow', 'release.yml', '--limit', '10', '--json', 'databaseId,headSha,status,conclusion'));
const before = new Set(runs().map((r) => r.databaseId));
out('gh', 'workflow', 'run', 'release.yml', '--repo', REPO, '--ref', 'main', '-f', `version=${version}`, '-f', `from=${latest}`);
let run = null;
for (let i = 0; i < 30 && !run; i++) { await sleep(3000); run = runs().find((r) => !before.has(r.databaseId)); }
if (!run) stop("the build didn't start on GitHub");
if (run.headSha !== commit) stop(`GitHub builds ${run.headSha}, not ${commit}`);
console.log(`  https://github.com/${REPO}/actions/runs/${run.databaseId}`);
for (let said = ''; ;) {
    const r = JSON.parse(out('gh', 'run', 'view', String(run.databaseId), '--repo', REPO, '--json', 'status,conclusion,jobs')), now = r.jobs.map((j) => `${j.name}: ${j.conclusion || j.status}`).join(', ');
    if (now !== said) console.log('  ' + (said = now));
    if (r.status === 'completed') { if (r.conclusion !== 'success') stop(`the checks on Windows ended with "${r.conclusion}"`); break; }
    await sleep(20_000);
}

// ---------- 4. the same file, signed here ----------

const dir = path.join(root, 'dist', 'release');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
out('gh', 'run', 'download', String(run.databaseId), '--repo', REPO, '--name', 'setup', '--dir', dir);
const setup = path.join(dir, 'YTD-Setup.exe'), installer = readFileSync(setup), built = JSON.parse(readFileSync(path.join(dir, 'build.json'), 'utf8'));
if (built.commit !== commit || built.version !== version || built.sha256 !== sha(installer)) stop("the downloaded installer isn't the one that was tried");
step(`Signing${dry ? ' with a throwaway key' : ''}`);
const tmp = mkdtempSync(path.join(os.tmpdir(), 'ytd-release-')), test = dry ? generateKeyPairSync('ed25519') : null;
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
if (dry) writeFileSync(path.join(tmp, 'key'), test.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('base64'), { mode: 0o600 });
const key = dry ? test.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') : publicKey;
const signer = (text) => {
    const f = path.join(tmp, 'manifest');
    writeFileSync(f, text);
    const sig = out(signTool, '-p', ...(dry ? ['-f', path.join(tmp, 'key')] : []), f);
    if (readFileSync(f, 'utf8') !== text) stop('the signing tool changed the file it signed');
    return sig;
};
const tag = `v${version}`, url = `https://github.com/${REPO}/releases/download/${tag}/YTD-Setup.exe`;
writeFileSync(path.join(dir, 'update.json'), makeFeed({ version, url, installer, minBuild: MIN_BUILD }, signer));
writeFileSync(path.join(dir, 'whatsnew.json'), readFileSync(path.join(root, 'whatsnew.json')));
// read back exactly as the app does
Object.assign(process.env, { YTD_TEST: '1', YTD_DATA: tmp });
const { signedByOwner } = await import('../src/main/updates.js');
/// → the manifest of an update.json, if it is signed and names this version and this file.
function good(text) {
    const feed = JSON.parse(text);
    if (!signedByOwner(Buffer.from(feed.manifest), feed.edSignature, key)) return null;
    const m = JSON.parse(feed.manifest);
    return m.version === version && m.url === url && m.sha256 === built.sha256 && m.size === installer.length ? m : null;
}
if (!good(readFileSync(path.join(dir, 'update.json'), 'utf8'))) stop("the app wouldn't accept this update.json");
if (dry) { console.log(`✓ ${version} could be published: ${dir} (${(installer.length / 1e6).toFixed(0)} MB, signed with a throwaway key). Nothing was.`); process.exit(0); }

// ---------- 5. published ----------

step('Publishing');
const text = path.join(tmp, 'notes.md'), list = (l) => notes.items.map((i) => `- ${i[l]}`).join('\n');
writeFileSync(text, `## What's new\n\n${list('en')}\n\n<div dir="rtl">\n\n## מה חדש\n\n${list('he')}\n\n</div>\n\n## Install\n\nDownload **YTD-Setup.exe** below and open it. Windows doesn't know the app yet: if it says "Windows protected your PC", press More info, then Run anyway. After that YTD updates itself. Windows 10 or later, 64-bit.\n`);
out('gh', 'release', 'create', tag, setup, path.join(dir, 'update.json'), path.join(dir, 'whatsnew.json'), '--repo', REPO, '--target', commit, '--title', `YTD ${version}`, '--notes-file', text, '--draft');
out('gh', 'release', 'edit', tag, '--repo', REPO, '--draft=false', '--latest');

// ---------- 6. what people's apps see now ----------

step('Reading it back from the internet');
const get = async (u) => { const r = await fetch(u, { cache: 'no-store' }); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; };
let seen = null;
for (let i = 0; i < 20 && !seen; i++) { const b = await get(`https://github.com/${REPO}/releases/latest/download/update.json`); seen = b && good(b.toString()); if (!seen) await sleep(5000); }
if (!seen) stop(`${tag} is published, but the app can't read its update.json. Look at https://github.com/${REPO}/releases now`);
if (sha(await get(seen.url) ?? '') !== built.sha256) stop(`${tag} is published, but its installer isn't the right file. Look at https://github.com/${REPO}/releases now`);
console.log(`✓ Released ${version}: https://github.com/${REPO}/releases/tag/${tag}`);
