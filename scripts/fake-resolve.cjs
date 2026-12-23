// Runs the real panel (panel/main.js) in Electron with a stand-in for DaVinci Resolve: just enough of its scripting
// objects to take a file into a bin and onto a timeline. Started by scripts/check-panel.mjs; draws nothing on screen.
const Module = require('module');
const electron = require('electron');
const path = require('path');
const { execFileSync } = require('child_process');

const log = [], FPS = 25;
const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]));
class Clip {
    constructor(file) { this.file = file; const p = probe(file); this.audio = !p.streams.some((s) => s.codec_type === 'video' && !s.disposition.attached_pic); this.frames = Math.round(p.format.duration * 30); }
    async GetClipProperty(k) {
        const p = { 'File Path': this.file.toUpperCase().replaceAll('\\', '/'), FPS: this.audio ? '' : '30', Frames: this.audio ? '' : String(this.frames), Duration: '00:00:20:00', Type: this.audio ? 'Audio' : 'Video + Audio' };
        if (process.platform !== 'win32') p['File Path'] = this.file;
        return k ? p[k] : p;
    }
    async SetMetadata(m) { log.push(['metadata', m.Comments]); return true; }
    async SetThirdPartyMetadata() { return true; }
    async AddMarker(f, color) { log.push(['marker', color, f]); return true; }
    async SetMarkInOut(a, b) { log.push(['inout', a, b]); return true; }
}
class Folder {
    constructor(name) { this.name = name; this.subs = []; this.clips = []; }
    async GetName() { return this.name; }
    async GetSubFolderList() { return this.subs; }
    async GetClipList() { return this.clips; }
}
const root = new Folder('Master'), items = { video: [[]], audio: [[]], subtitle: [] };
class Item {
    constructor(clip, start, len, track) { Object.assign(this, { clip, start, len, track, id: String(Math.random()) }); }
    async GetStart() { return this.start; }
    async GetEnd() { return this.start + this.len; }
    async GetUniqueId() { return this.id; }
    async GetPosition() { return { trackType: this.clip.audio ? 'audio' : 'video', trackIndex: this.track }; }
    async SetProperty(k, v) { log.push(['property', k, v]); return true; }
}
let current = root;
const pool = {
    GetRootFolder: async () => root,
    AddSubFolder: async (p, n) => { const f = new Folder(n); p.subs.push(f); log.push(['bin', n]); return f; },
    SetCurrentFolder: async (f) => { current = f; return true; },
    ImportMedia: async (files) => files.map((f) => { const c = new Clip(f); current.clips.push(c); log.push(['import', path.basename(f), current.name]); return c; }),
    SetSelectedClip: async () => true,
    AppendToTimeline: async (parts) => parts.map((p) => {
        const type = p.mediaPoolItem.audio ? 'audio' : 'video', t = p.trackIndex ?? 1, from = p.startFrame ?? 0, len = Math.round(((p.endFrame ?? p.mediaPoolItem.frames) - from) * FPS / 30);
        while (items[type].length < t) items[type].push([]);
        const at = p.recordFrame ?? Math.max(0, ...items[type].flat().map((i) => i.start + i.len)), it = new Item(p.mediaPoolItem, at, len, t);
        items[type][t - 1].push(it);
        log.push(['timeline', type, t, at, len]);
        return it;
    }),
};
const timeline = {
    GetName: async () => 'Timeline 1', GetTrackCount: async (t) => items[t].length, GetSetting: async () => String(FPS), GetCurrentTimecode: async () => '00:00:02:00',
    GetItemListInTrack: async (t, n) => items[t][n - 1] ?? [], AddTrack: async (t) => { items[t].push([]); return true; }, SetTrackName: async () => true,
};
const project = { GetName: async () => 'פרויקט: ניסיון', GetCurrentTimeline: async () => timeline, SetCurrentTimeline: async () => true, GetMediaPool: async () => pool };
const fake = { InitializePromise: async () => true, GetResolvePromise: () => ({ GetProjectManager: async () => ({ GetCurrentProject: async () => project }) }), CleanUp() {} };

class HiddenWindow extends electron.BrowserWindow { constructor(o) { super({ ...o, show: false }); HiddenWindow.last = this; this.webContents.on('console-message', (e) => { if (e.level === 'error') process.stderr.write(`PAGE ${e.message} (${e.sourceId}:${e.lineNumber})\n`); }); } }
const patched = new Proxy(electron, { get: (t, k) => (k === 'BrowserWindow' ? HiddenWindow : k === 'clipboard' ? { readText: async () => '' } : t[k]) });
const load = Module._load;
Module._load = (request, ...rest) => (request.endsWith('WorkflowIntegration.node') ? fake : request === 'electron' ? patched : load(request, ...rest));

electron.app.setPath('userData', path.join(process.env.YTD_DATA, 'panel-session'));
if (process.platform === 'darwin') electron.app.setActivationPolicy('accessory');
electron.app.setAppPath(path.join(__dirname, '../panel'));       // as when DaVinci opens it
require('../panel/main.js');
electron.app.whenReady().then(async () => {
    const say = (o) => process.stderr.write('@@' + JSON.stringify(o) + '\n');
    try {
        while (!HiddenWindow.last || HiddenWindow.last.webContents.isLoading()) await new Promise((r) => setTimeout(r, 100));
        const page = HiddenWindow.last.webContents, run = (code) => page.executeJavaScript(code, true);
        const context = await run('ytd.context()'), results = [];
        for (const req of JSON.parse(process.env.PANEL_REQUESTS)) {
            log.length = 0;
            const end = await run(`new Promise(async (res) => { let id; ytd.onJob((j) => { if (j.id === id && ['imported', 'failed', 'cancelled'].includes(j.state)) res(j); }); const r = await ytd.download(${JSON.stringify(req)}); if (!r.ok) return res(r); id = r.id; })`);
            results.push({ end, log: [...log] });
        }
        say({ context, results, recent: await run('ytd.recent()'), text: await run('document.body.innerText'), shot: process.env.PANEL_SHOT ? (require('fs').writeFileSync(process.env.PANEL_SHOT, (await page.capturePage()).toPNG()), true) : false });
    } catch (e) { say({ error: e.stack }); }
    electron.app.exit(0);
});
