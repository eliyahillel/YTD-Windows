// Only in test runs (YTD_TEST=1): lets the script that started the app drive it (over a local connection it opened,
// YTD_TESTPORT; a Windows app has no usable stdin), one JSON line per step, e.g.
// {"do":"act","args":["download"]} · {"do":"shot","file":"/tmp/a.png","win":"settings"} · {"do":"js","code":"…"} · {"do":"state"}
import { createInterface } from 'node:readline';
import { connect } from 'node:net';

export function run({ m, win, settingsWin, openSettings, leave, writeFileSync }) {
    const target = (s) => (s.win === 'settings' ? settingsWin() : win());
    const steps = {
        act: (s) => m.actions[s.args[0]](...s.args.slice(1)),
        settings: () => openSettings(),
        leave: () => { leave(); },
        size: (s) => target(s).setContentSize(s.w, s.h),
        js: (s) => target(s).webContents.executeJavaScript(s.code, true),
        shot: async (s) => { writeFileSync(s.file, (await target(s).webContents.capturePage()).toPNG()); return s.file; },
        state: () => ({ ...m.view(), jobs: m.jobs.map((j) => ({ ...j.view(), log: j.log })) }),
        set: (s) => { Object.assign(m, s.values); m.changed(); },
        // sample rows for pictures: drawn as given, never downloaded
        rows: (s) => { m.jobs = s.rows.map((r, i) => ({ pending: false, isActive: false, info: {}, view: () => ({ id: 'r' + i, progress: null, output: null, warning: false, date: Date.now(), kind: 'video', errorLine: '', ...r }), toHistory: () => ({}), ...r, id: 'r' + i })); m.changed(); },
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
