// The first look at a computer YTD was just installed on. Changes nothing: it reads what could get in the way (Windows's
// own blocks, missing pieces), and tries YTD's encoders, browsers and tools. Run by the kit (scripts/kit.mjs).
import { execFileSync } from 'node:child_process';
import { launch } from './drive.mjs';

const win = process.platform === 'win32', out = (exe, ...a) => { try { return execFileSync(exe, a, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };
const reg = (key, name) => { const m = /REG_DWORD\s+0x([0-9a-f]+)/i.exec(out('reg', 'query', key, '/v', name)); return m ? parseInt(m[1], 16) : null; };
// (PowerShell and the browsers keep files of their own on drive C, so the one-folder kit does without them)
const one = !!process.env.YTD_ONEFOLDER, ps = (code) => one ? 'not asked' : out('powershell', '-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' + code);
const lines = [], warn = [], say = (k, v) => lines.push(`${k.padEnd(22)} ${v}`);

if (win) {
    const sac = reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy', 'VerifiedAndReputablePolicyState');
    say('Smart App Control', { 0: 'off', 1: 'ON', 2: 'evaluation' }[sac] ?? 'not there');
    if (sac === 1) warn.push('Smart App Control is on: it can block YTD altogether, since the app is not signed.');
    const cfa = reg('HKLM\\SOFTWARE\\Microsoft\\Windows Defender\\Windows Defender Exploit Guard\\Controlled Folder Access', 'EnableControlledFolderAccess');
    say('Ransomware protection', cfa === 1 ? 'ON' : 'off');
    if (cfa === 1) warn.push('Controlled folder access is on: YTD needs to be allowed before it can save to Downloads, Videos or Documents.');
    say('Long paths', reg('HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem', 'LongPathsEnabled') === 1 ? 'on' : 'off (normal)');
    say('Antivirus', ps("(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct).displayName -join ', '") || 'unknown');
    say('Graphics', ps("(Get-CimInstance Win32_VideoController).Name -join ', '"));
    say('Resolve', ps('(Get-Item "$env:ProgramFiles\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe" -ErrorAction SilentlyContinue).VersionInfo.ProductVersion') || 'not found');
}
const a = await launch({ YTD_LANG: 'en' });
let bad = 0;
try {
    const s = await a.until((x) => x.updates.ytVersion || x.missing.length, 90_000), r = await a.send({ do: 'report' });
    say('System', r.system);
    say('YTD', `${s.updates.appVersion}  ${r.exe}`);
    for (const [k, v] of Object.entries(r.versions)) say(k, v);
    if (s.missing.length || Object.values(r.versions).some((v) => !v)) { bad++; warn.push('a tool is missing or does not run (an antivirus?): ' + (s.missing.join(', ') || JSON.stringify(r.versions))); }
    say('Encoder in use', r.encoder);
    for (const [hw, t] of Object.entries(r.encoders)) say('  ' + hw, Object.entries(t).map(([k, ok]) => `${k} ${ok ? 'yes' : 'no'}`).join(', '));
    if (Object.values(r.encoders.cpu).includes(false)) { bad++; warn.push('an encoder that must always work does not'); }
    if (r.encoder !== 'cpu' && Object.values(r.encoders[r.encoder]).includes(false)) warn.push(`${r.encoder} refuses some of YTD's settings; the processor steps in for those`);
    say('Browsers', r.browsers.map((b) => b.join(': ')).join('\n' + ' '.repeat(23)) || 'none');
    say('Firefox profiles', r.firefox);
    say('Sound', `${r.sound} (of ${r.sounds})`);
    say('DaVinci panel', r.plugin.studio ? 'can be installed' : r.plugin.resolve ? 'needs the Studio edition' : 'no DaVinci here');
    const account = one ? {} : await a.send({ do: 'account' });
    for (const [n, v] of Object.entries(account)) { say('  account in ' + n, v); if (v !== '.google.com .youtube.com') { bad++; warn.push(`a made-up account did not come back from ${n}`); } }
} catch (e) { bad++; warn.push(String(e.message)); }
await a.quit();
console.log(lines.join('\n') + '\n' + (warn.length ? '\n! ' + warn.join('\n! ') : '\n✔ nothing in the way'));
process.exit(bad ? 1 : 0);
