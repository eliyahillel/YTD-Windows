// Draws the app icon (build/icon.png and the multi-size build/icon.ico). Same artwork as the Mac app's makeicon.swift;
// Windows icons have no margin around the tile, so it is cropped to the tile. Run: npx electron scripts/icons.mjs
import { app, BrowserWindow, nativeImage } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
// the Mac icon's 1024 space with y flipped; the tile is 100…924
export const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="92 92 840 840" width="1024" height="1024">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff3333"/><stop offset="1" stop-color="#cc000d"/></linearGradient></defs>
<rect x="100" y="100" width="824" height="824" rx="185" fill="#fafafa"/>
<rect x="101" y="101" width="822" height="822" rx="184" fill="none" stroke="#000" stroke-opacity=".08" stroke-width="2"/>
<rect x="190" y="244" width="644" height="450" rx="130" fill="url(#g)"/>
<rect x="486" y="331.500" width="52" height="140" rx="20" fill="#fff"/>
<path d="M426 456.500H598Q624 456.500 607.300 476.400L528.700 586.500Q512 606.500 495.300 586.500L416.700 476.400Q400 456.500 426 456.500Z" fill="#fff"/>
<rect x="330" y="735" width="364" height="44" rx="22" fill="#cc000d"/></svg>`;

app.dock?.hide();
app.whenReady().then(async () => {
    const w = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
    await w.loadURL('data:text/html,<body style="margin:0"><canvas id=c></canvas>');
    const draw = (n) => w.webContents.executeJavaScript(`new Promise((res) => { const i = new Image(); i.onload = () => {
        const c = document.createElement('canvas'); c.width = c.height = ${n}; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
        x.drawImage(i, 0, 0, ${n}, ${n}); res(c.toDataURL('image/png')); }; i.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))}; })`)
        .then((u) => Buffer.from(u.split(',')[1], 'base64'));
    mkdirSync(path.join(root, 'build'), { recursive: true });
    writeFileSync(path.join(root, 'build/icon.png'), await draw(512));
    const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256], pngs = [];
    for (const s of sizes) pngs.push(await draw(s));
    const head = Buffer.alloc(6 + 16 * sizes.length);
    head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
    let at = head.length;
    sizes.forEach((s, i) => {
        const o = 6 + 16 * i;
        head[o] = head[o + 1] = s % 256;
        head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
        head.writeUInt32LE(pngs[i].length, o + 8); head.writeUInt32LE(at, o + 12);
        at += pngs[i].length;
    });
    writeFileSync(path.join(root, 'build/icon.ico'), Buffer.concat([head, ...pngs]));
    console.log('✓ build/icon.png, build/icon.ico', nativeImage.createFromBuffer(pngs[8]).getSize());
    app.quit();
});
