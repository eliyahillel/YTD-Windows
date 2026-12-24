// The windows talk to the app only through these calls.
const { contextBridge, ipcRenderer, webUtils } = require('electron/renderer');

contextBridge.exposeInMainWorld('ytd', {
    init: () => ipcRenderer.invoke('ytd:init'),
    act: (name, ...args) => ipcRenderer.invoke('ytd:act', name, args),
    pathOf: (file) => webUtils.getPathForFile(file),
    settings: () => ipcRenderer.send('ytd:settings'),
    jobMenu: (id) => ipcRenderer.send('ytd:jobMenu', id),
    drag: (id) => ipcRenderer.send('ytd:drag', id),
    openURL: (u) => ipcRenderer.send('ytd:openURL', u),
    drawn: (d) => ipcRenderer.send('ytd:drawn', d),
    onState: (fn) => ipcRenderer.on('ytd:state', (_e, d) => fn(d)),
    onPlay: (fn) => ipcRenderer.on('ytd:play', (_e, u) => fn(u)),
    onDraw: (fn) => ipcRenderer.on('ytd:draw', (_e, d) => fn(d)),
});
