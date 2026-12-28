// The Electron side: windows, dialogs, notifications, the taskbar button, and the way in and out of the app.
import { app, BrowserWindow, Menu, Notification, Tray, clipboard, dialog, globalShortcut, ipcMain, nativeImage, nativeTheme, net, powerSaveBlocker, screen, session, shell } from 'electron';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { L, Lang } from '../core/lang.js';
import { looksLikeURL } from '../core/text.js';
import { dataDir, env, isTest, isWin, localDir, portableRoot } from './env.js';
import { Model, writeJSON } from './model.js';
import { Bridge } from './bridge.js';
import { ResolvePlugin } from './resolve-plugin.js';
import { Tools } from './tools.js';
import { clearCookieFiles } from './cookies.js';
import { cleanExit, stopLeftovers } from './leftovers.js';
import { stopFully } from './engine.js';

app.setName('YTD');
app.setPath('userData', dataDir);
app.setPath('sessionData', path.join(localDir, 'session'));      // Chromium's own caches stay out of the settings folder
if (isWin) app.setAppUserModelId('com.eliyahillel.ytd.windows');
const background = process.argv.includes('--background');        // started by the DaVinci panel: stay out of the way
const linkIn = (argv) => argv.slice(1).find(looksLikeURL);
if (isTest && !isWin) app.setActivationPolicy('accessory');        // test runs never take the focus or a place in the Dock
// Portable: Windows keeps its cache of compiled shaders on drive C, so it isn't used.
if (isWin && (isTest || portableRoot)) app.disableHardwareAcceleration();
if (isTest && isWin) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');      // so covered test windows can be photographed
if (!isTest && !app.requestSingleInstanceLock()) app.exit(0);

const ui = path.join(import.meta.dirname, '..', 'ui');
let win = null, settingsWin = null, m = null, quitting = false;
const windows = () => [win, settingsWin].filter((w) => w && !w.isDestroyed());
const alive = () => win && !win.isDestroyed();

// ---------- sounds ----------

const soundDir = isWin ? path.join(env.SystemRoot || 'C:\\Windows', 'Media') : '/System/Library/Sounds';
let soundList = null;
function sounds() {
    if (!soundList) {
        try { soundList = readdirSync(soundDir).filter((f) => /\.(wav|aiff)$/i.test(f)).map((f) => f.replace(/\.\w+$/, '')).sort((a, b) => a.localeCompare(b)); } catch { soundList = []; }
    }
    return soundList;
}
const defaultSound = () => ['Windows Notify System Generic', 'Windows Notify', 'chimes', 'notify', 'Purr'].find((n) => sounds().includes(n)) ?? sounds()[0] ?? '';
function playSound(name) {
    const f = ['.wav', '.aiff'].map((e) => path.join(soundDir, name + e)).find((x) => existsSync(x));
    if (f && alive() && !isTest) win.webContents.send('ytd:play', pathToFileURL(f).href);
}

// ---------- the taskbar button: how many downloads, how far along ----------

let ticker = null, awake = null, fill = 0, phase = 0, lastDrawn = '';
function activity() {
    const busy = m.jobs.filter((j) => j.pending);
    if (busy.length && awake == null) awake = powerSaveBlocker.start('prevent-app-suspension');       // a long download must not die because the computer went to sleep
    if (!busy.length && awake != null) { powerSaveBlocker.stop(awake); awake = null; }
    if (busy.length && !ticker) { fill = 0; ticker = setInterval(tick, 250); }
}
function tick() {
    if (!alive()) return;
    const busy = m.jobs.filter((j) => j.pending);
    if (!busy.length) {
        clearInterval(ticker);
        ticker = null;
        lastDrawn = '';
        win.setProgressBar(-1);
        if (isWin) { win.setOverlayIcon(null, ''); win.setIcon(path.join(ui, 'icon.png')); } else app.dock?.setBadge('');
        return;
    }
    // the average of what's known; nothing known yet (fetching, converting, live) → a running light
    const known = busy.filter((j) => j.isActive && j.progress != null).map((j) => j.progress);
    if (known.length) fill += (known.reduce((a, b) => a + b, 0) / known.length - fill) * 0.5;
    else phase = (phase + 0.08) % 1;
    win.setProgressBar(known.length ? Math.max(0.01, fill) : 2);          // over 1 = "busy, amount unknown"
    const d = { fill: known.length ? Math.round(fill * 50) / 50 : null, phase, count: busy.length }, key = JSON.stringify(d);
    if (key !== lastDrawn) { lastDrawn = key; win.webContents.send('ytd:draw', d); }
}
ipcMain.on('ytd:drawn', (_e, d) => {
    if (!alive() || !ticker) return;
    if (!isWin) { app.dock?.setBadge(String(d.count)); return; }
    win.setIcon(nativeImage.createFromDataURL(d.icon));
    win.setOverlayIcon(nativeImage.createFromDataURL(d.badge), L(`${d.count} הורדות`, `${d.count} downloads`));
});

// ---------- what the model asks of the outside world ----------

const shown = new Set();
const host = {
    fetch: (u, o) => net.fetch(u, o),
    isOnline: () => (env.YTD_OFFLINE ? !existsSync(env.YTD_OFFLINE) : net.isOnline()),
    systemLanguage: () => app.getPreferredSystemLanguages()[0] ?? app.getLocale(),
    readClipboard: async () => (isTest ? env.YTD_CLIPBOARD ?? '' : await clipboard.readText()),
    writeClipboard: async (t) => (isTest ? console.error('CLIPBOARD|' + t.split('\n')[0]) : await clipboard.writeText(t)),
    openPath: (p) => (isTest ? console.error('OPEN|' + p) : shell.openPath(p)),
    reveal: (p) => (isTest ? console.error('REVEAL|' + p) : shell.showItemInFolder(p)),
    openURL: (u) => (isTest ? console.error('URL|' + u) : shell.openExternal(u)),
    trash: (p) => (isTest ? rm(p) : shell.trashItem(p)),            // a test's files don't belong in the user's recycle bin
    sounds, playSound, activity,
    async chooseFolder(from) {
        if (isTest) return env.YTD_CHOOSE || null;
        const r = await dialog.showOpenDialog(settingsWin?.isFocused() ? settingsWin : win, { properties: ['openDirectory', 'createDirectory'], defaultPath: from });
        return r.canceled ? null : r.filePaths[0] ?? null;
    },
    async chooseFiles() {
        if (isTest) return env.YTD_CHOOSE ? [env.YTD_CHOOSE] : [];
        const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
        return r.canceled ? [] : r.filePaths;
    },
    /// The shortcut that works in every program, or none (null) → false when another program has it.
    setShortcut(keys, pressed) {
        if (isTest) return keys !== env.YTD_TAKEN;
        globalShortcut.unregisterAll();
        try { return !keys || globalShortcut.register(keys, pressed); } catch { return false; }
    },
    show() { if (isTest) console.error('SHOW'); else showMain(); },
    tell(title, body) { if (isTest) console.error(`TELL|${title}|${body}`); else banner(title, body); },
    notify(title, body) {
        if (m.s.soundOn) playSound(m.s.soundName);
        if (isTest || (alive() && win.isFocused())) return;
        banner(title, body);
        if (alive() && win.isVisible()) win.flashFrame(true);
    },
    themeChanged(s) {
        nativeTheme.themeSource = s.appearance;
        settingsWin?.setTitle(L('הגדרות', 'Settings'));
        trayMenu();
    },
    quit() { quitting = true; app.quit(); },
};
function banner(title, body) {
    const n = new Notification({ title, body, silent: true });
    shown.add(n);                        // kept until it is gone, or a click on it could be lost
    for (const e of ['click', 'close', 'failed']) n.on(e, () => shown.delete(n));
    n.on('click', showMain);
    n.show();
}

// ---------- in the background: with the global shortcut on, closing the window leaves YTD next to the clock ----------

let tray = null;
function trayMenu() { tray?.setContextMenu(Menu.buildFromTemplate([{ label: L('פתח את YTD', 'Open YTD'), click: showMain }, { type: 'separator' }, { label: L('צא', 'Quit'), click: () => { if (m.hasActive) showMain(); leave(true); } }])); }
function toBackground() {
    win.hide();
    settingsWin?.close();
    if (!tray && !isTest) {
        tray = new Tray(nativeImage.createFromPath(path.join(ui, 'icon.png')).resize({ width: 16, height: 16 }));
        tray.setToolTip('YTD');
        tray.on('click', showMain);
        trayMenu();
    }
    if (m.s.backgroundNoticeShown) return;
    m.save('backgroundNoticeShown', true);
    host.tell(L('YTD ממשיך לפעול ברקע', 'YTD keeps running in the background'), L('כדי שקיצור המקלדת יעבוד. יוצאים דרך הסמל שליד השעון.', 'So the keyboard shortcut works. To quit, use the icon next to the clock.'));
}

// ---------- windows ----------

const colors = () => ({ backgroundColor: nativeTheme.shouldUseDarkColors ? '#1f1f21' : '#f3f3f4' });
const page = { preload: path.join(import.meta.dirname, 'preload.cjs'), backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', spellcheck: false };

function secure(w) {
    w.setMenuBarVisibility(false);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.webContents.on('context-menu', (_e, p) => {
        if (!p.isEditable && !p.selectionText) return;
        Menu.buildFromTemplate([
            ...(p.isEditable ? [{ role: 'cut', label: L('גזור', 'Cut'), enabled: p.editFlags.canCut }] : []),
            { role: 'copy', label: L('העתק', 'Copy'), enabled: p.editFlags.canCopy },
            ...(p.isEditable ? [{ role: 'paste', label: L('הדבק', 'Paste'), enabled: p.editFlags.canPaste }, { type: 'separator' },
                                { role: 'selectAll', label: L('בחר הכול', 'Select all') }] : []),
        ]).popup({ window: w });
    });
    w.webContents.on('before-input-event', (e, i) => {
        if (i.type !== 'keyDown' || !(i.control || i.meta) || i.alt) return;
        if (i.key === ',') { openSettings(); e.preventDefault(); }
        if (i.code === 'KeyO' && w === win) { m.actions.chooseFiles(); e.preventDefault(); }
    });
}

function openMain() {
    const b = m.s.windowBounds;
    // a saved place on a screen that is no longer connected is no place to open
    const seen = b && screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80);
    win = new BrowserWindow({ width: 760, height: 720, ...(seen ? b : {}), minWidth: 660, minHeight: 560, title: 'YTD', icon: path.join(ui, 'icon.png'), show: false, ...colors(), webPreferences: page });
    secure(win);
    win.loadFile(path.join(ui, 'index.html'));
    win.once('ready-to-show', () => {
        if (isTest && !env.YTD_SHOW) return;                  // test runs stay invisible: the page draws all the same
        if (isTest) return win.showInactive();
        if (background) win.minimize(); else win.show();
    });
    win.on('focus', () => { win.flashFrame(false); m.checkClipboard(); });
    const remember = () => { if (!win.isMinimized() && !win.isMaximized()) m.save('windowBounds', win.getBounds()); };
    win.on('moved', remember);
    win.on('resized', remember);
    win.on('close', (e) => { if (!quitting) { e.preventDefault(); leave(); } });
    win.on('session-end', () => m.killAll());                 // Windows is shutting down or signing out
    win.on('closed', () => app.quit());
}
function openSettings() {
    if (settingsWin && !settingsWin.isDestroyed()) return settingsWin.show();
    settingsWin = new BrowserWindow({ width: 560, height: 700, minWidth: 480, minHeight: 420, parent: win, title: L('הגדרות', 'Settings'), minimizable: false, maximizable: false, fullscreenable: false,
                                      show: false, ...colors(), webPreferences: page });
    secure(settingsWin);
    settingsWin.on('page-title-updated', (e) => e.preventDefault());
    settingsWin.loadFile(path.join(ui, 'index.html'), { hash: 'settings' });
    settingsWin.once('ready-to-show', () => { if (!isTest) settingsWin.show(); else if (env.YTD_SHOW) settingsWin.showInactive(); });
    settingsWin.on('closed', () => { settingsWin = null; });
    m.refreshBrowsers();
}
function showMain() {
    if (!alive()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
}

/// Closing the window quits the app (unless the global shortcut needs it). Downloads in progress: ask first. A live
/// recording gets time to finish its file.
async function leave(really = false) {
    if (m.s.shortcutOn && !really) return toBackground();
    if (m.hasActive) {
        const recording = m.jobs.some((j) => j.isActive && j.info.isLive);
        const i = await m.ask({ title: L('יש הורדות פעילות', 'Downloads are in progress'),
                                text: recording ? L('לצאת? ההקלטה החיה תיעצר ותישמר, ושאר ההורדות יבוטלו.', 'Quit? The live recording stops and is saved; other downloads are cancelled.') : L('לצאת ולבטל אותן?', 'Quit and cancel them?'),
                                buttons: [L('צא', 'Quit'), L('המשך להוריד', 'Keep downloading')], primary: 1 });
        if (i !== 0) return;
        const live = m.jobs.filter((j) => j.isActive && j.info.isLive);
        if (live.length) {
            win.hide();
            for (const j of live) { j.cancelRequested = true; stopFully(j); }
            while (live.some((j) => j.isActive)) await new Promise((r) => setTimeout(r, 500));
        }
    }
    quitting = true;
    app.quit();
}

// ---------- state → windows: only what changed, at most every 60 ms ----------

let pushTimer = null;
const sent = new Map();                    // window id → { key: JSON }
function pushSoon() { pushTimer ??= setTimeout(() => { pushTimer = null; push(); }, 60); }
function push() {
    if (!m) return;
    const v = m.view(), rows = m.jobs.map((j) => j.view());
    for (const w of windows()) {
        const had = sent.get(w.webContents.id);
        if (!had) continue;                                 // it hasn't asked for the first picture yet
        const d = {};
        for (const [k, x] of Object.entries(v)) { const t = JSON.stringify(x); if (had[k] !== t) { had[k] = t; d[k] = x; } }
        const order = rows.map((r) => r.id), ids = order.join();
        if (had.$ids !== ids) { had.$ids = ids; d.order = order; }
        const fresh = rows.filter((r) => { const t = JSON.stringify(r); if (had.$rows.get(r.id) === t) return false; had.$rows.set(r.id, t); return true; });
        if (fresh.length) d.rows = fresh;
        if (Object.keys(d).length) w.webContents.send('ytd:state', d);
    }
}

ipcMain.handle('ytd:init', (e) => { sent.set(e.sender.id, { $rows: new Map(), $ids: null }); pushSoon(); return { test: isTest, win: isWin }; });
ipcMain.handle('ytd:act', async (_e, name, args) => {
    if (!Object.hasOwn(m.actions, name)) return;
    const answer = await m.actions[name](...args);
    if (typeof answer === 'string' || Array.isArray(answer)) return answer;
});
ipcMain.on('ytd:settings', openSettings);
ipcMain.on('ytd:openURL', (_e, u) => { if (/^https:\/\//.test(u)) host.openURL(u); });
ipcMain.on('ytd:drag', (e, id) => { const f = m.actions.dragPath(id); if (f) e.sender.startDrag({ file: f, icon: nativeImage.createFromPath(path.join(ui, 'icon.png')).resize({ width: 48 }) }); });
ipcMain.on('ytd:jobMenu', (e, id) => {
    const j = m.jobs.find((x) => x.id === id), a = m.actions;
    if (!j) return;
    Menu.buildFromTemplate([
        ...(j.state === 'done' ? [{ label: L('פתח', 'Open'), click: () => a.open(id) }, { label: L('הצג בתיקייה', 'Show in folder'), click: () => a.reveal(id) }] : []),
        ...(j.source ? [] : [{ label: L('העתק קישור', 'Copy link'), click: () => a.copyLink(id) }]),
        { label: L('העתק את יומן ההורדה', 'Copy the download log'), click: () => a.copyDetails(id) },
        { type: 'separator' },
        { label: L('הסר מהרשימה', 'Remove from list'), click: () => a.remove(id) },
    ]).popup({ window: BrowserWindow.fromWebContents(e.sender) });
});

// ---------- start ----------

app.on('second-instance', (_e, argv) => {
    if (argv.includes('--background')) return;
    showMain();
    const u = linkIn(argv);
    if (u) m.setUrl(u);
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    m?.bridge?.stop();
    m?.killAll();
    clearCookieFiles();
    cleanExit();
});

app.whenReady().then(() => {
    // no menu bar on Windows; a Mac (development) needs one for copy and paste to work
    Menu.setApplicationMenu(isWin ? null : Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]));
    // YTD doesn't check spelling, but Electron still opens Windows's spelling with the first window, and Windows then writes the
    // user's own word lists anew (%APPDATA%\\Microsoft\\Spelling). Only an empty list of languages keeps it away.
    if (isWin) { session.defaultSession.setSpellCheckerLanguages([]); session.defaultSession.setSpellCheckerEnabled(false); }
    m = new Model(host, { appVersion: app.getVersion(), onChange: pushSoon });
    if (!m.s.soundName) m.s.soundName = defaultSound();
    nativeTheme.themeSource = m.s.appearance;
    nativeTheme.on('updated', () => { for (const w of windows()) w.setBackgroundColor(colors().backgroundColor); });
    m.tidy = stopLeftovers().catch(() => {});
    m.plugin = new ResolvePlugin(app.getVersion());
    m.bridge = new Bridge(m);
    clearCookieFiles(true);
    // tells the DaVinci panel where this app and its ffmpeg are
    writeJSON(path.join(dataDir, 'app.json'), { exe: process.execPath, args: process.defaultApp ? [app.getAppPath()] : [], ffmpeg: Tools.find('ffmpeg'), pid: process.pid, version: app.getVersion() });
    openMain();
    m.launch();
    m.bridge.start();
    if (m.plugin.installed && !m.plugin.upToDate && !isTest) m.plugin.refresh();
    const u = linkIn(process.argv) ?? env.YTD_URLTEXT;
    if (u) m.setUrl(u);
    if (isTest) import('./testhooks.js').then((t) => t.run({ m, win: () => win, settingsWin: () => settingsWin, openSettings, leave, writeFileSync }));
});
