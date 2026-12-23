// Only in test runs (YTD_TEST=1): lets a script drive the app over stdin, one JSON line per step, e.g.
// {"do":"act","args":["download"]} · {"do":"shot","file":"/tmp/a.png","win":"settings"} · {"do":"js","code":"…"} · {"do":"state"}
import { createInterface } from 'node:readline';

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
    createInterface({ input: process.stdin }).on('line', async (line) => {
        let r;
        try { const s = JSON.parse(line); r = { ok: true, value: await steps[s.do](s) }; } catch (e) { r = { ok: false, error: e.message }; }
        process.stdout.write('@@' + JSON.stringify(r) + '\n');
    });
    process.stdout.write('@@{"ready":true}\n');
}
