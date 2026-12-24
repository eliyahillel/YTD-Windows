// Only in test runs (YTD_TEST=1): lets the script that started the app drive it (over a local connection it opened,
// YTD_TESTPORT; a Windows app has no usable stdin), one JSON line per step, e.g.
// {"do":"act","args":["download"]} · {"do":"shot","file":"/tmp/a.png","win":"settings"} · {"do":"js","code":"…"} · {"do":"state"}
import { createInterface } from 'node:readline';
import { connect } from 'node:net';
import os from 'node:os';
import { encoders } from '../core/advanced.js';
import { browserExe, installedBrowsers, ownWindow } from './cookies.js';
import { detectEncoder } from './encoders.js';
import { runProcess } from './run.js';
import * as signin from './signin.js';
import { Tools } from './tools.js';

export function run({ m, win, settingsWin, openSettings, leave, writeFileSync }) {
    const target = (s) => (s.win === 'settings' ? settingsWin() : win());
    const steps = {
        act: (s) => m.actions[s.args[0]](...s.args.slice(1)),
        settings: () => openSettings(),
        leave: () => { leave(); },
        shortcut: () => m.downloadCopied(),
        clipboard: (s) => { process.env.YTD_CLIPBOARD = s.text; },
        shown: () => win().isVisible(),
        size: (s) => target(s).setContentSize(s.w, s.h),
        js: (s) => target(s).webContents.executeJavaScript(s.code, true),
        shot: async (s) => {
            for (let i = 0; ; i++) {                // on a busy machine the picture sometimes isn't ready (UnknownVizError)
                try { writeFileSync(s.file, (await target(s).webContents.capturePage()).toPNG()); return s.file; } catch (e) { if (i === 5) throw e; await new Promise((r) => setTimeout(r, 500)); }
            }
        },
        state: () => ({ ...m.view(), jobs: m.jobs.map((j) => ({ ...j.view(), log: j.log })) }),
        /// What this computer has, seen from inside the app. Reads only; every encoder is tried on a made-up picture.
        report: async () => {
            const ff = Tools.find('ffmpeg'), tried = {};
            for (const [kind, by] of Object.entries(encoders)) for (const [hw, args] of Object.entries(by)) {
                const r = await runProcess(ff, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=1280x720:r=30:d=0.3', ...args, '-pix_fmt', 'yuv420p', '-f', 'null', '-']);
                (tried[hw] ??= {})[kind] = r.status === 0;
            }
            const versions = {};
            for (const [n, a] of [['yt-dlp', '--version'], ['ffmpeg', '-version'], ['ffprobe', '-version'], ['deno', '--version']]) versions[n] = (await runProcess(Tools.find(n), [a])).out.split('\n')[0];
            return { system: `${os.version()} ${os.release()} ${os.arch()}`, exe: process.execPath, encoder: await detectEncoder(), encoders: tried, versions, sounds: m.host.sounds().length, sound: m.s.soundName,
                     browsers: installedBrowsers().map((b) => [b.name, browserExe(b.id)]), firefox: m.profiles.length, plugin: { resolve: m.plugin.resolve, studio: m.plugin.studio, installed: m.plugin.installed } };
        },
        /// A made-up account goes into YTD's own profile of each browser and must come back; then the profile is removed.
        account: async () => {
            const done = {};
            for (const { id, name } of installedBrowsers().filter((b) => ownWindow(b.id))) {
                try {
                    await signin.ask(id, 'Storage.setCookies', { cookies: [['.youtube.com', 'LOGIN_INFO'], ['.google.com', 'SAPISID'], ['mail.google.com', 'AT']].map(([domain, n]) => ({ name: n, value: 'made-up', domain, path: '/', secure: true, expires: Date.now() / 1000 + 1e6 })) });
                    done[name] = (await signin.signInCookies(id)).map((c) => c.host).sort().join(' ');
                } catch (e) { done[name] = 'failed: ' + e.message; }
                signin.signOut(id);
            }
            return done;
        },
        set: (s) => { Object.assign(m, s.values); m.changed(); },
        // sample rows for pictures: drawn as given, never downloaded
        rows: (s) => { m.jobs = s.rows.map((r, i) => ({ pending: false, isActive: false, info: {}, log: ['=== a sample'], subtitle: r.subtitle, view: () => ({ id: 'r' + i, progress: null, output: null, warning: false, date: Date.now(), kind: 'video', errorLine: '', ...r }), toHistory: () => ({}), ...r, id: 'r' + i })); m.changed(); },
    };
    if (!process.env.YTD_TESTPORT) return;
    const wire = connect(Number(process.env.YTD_TESTPORT), '127.0.0.1');
    wire.on('error', () => {});
    wire.on('close', () => process.exit(0));            // the script that started this run is gone
    createInterface({ input: wire }).on('error', () => {}).on('line', async (line) => {
        let r;
        const s = JSON.parse(line);
        try { r = { ok: true, value: await steps[s.do](s) }; } catch (e) { r = { ok: false, error: e.message }; }
        wire.write(JSON.stringify({ ...r, id: s.id }) + '\n');          // a step that waits (a question) doesn't hold up the others
    });
    wire.write('{"id":0}\n');
}
