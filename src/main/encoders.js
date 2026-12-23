// Which fast video encoder this computer really has: NVIDIA (nvenc), Intel (qsv), AMD (amf), else the processor.
// ffmpeg lists all of them whatever the hardware, so each is tried on a tiny made-up picture.
import { runProcess } from './run.js';
import { Tools } from './tools.js';
import { enc } from '../core/advanced.js';
import { isWin } from './env.js';

let found = null;
export function detectEncoder() {
    found ??= (async () => {
        const ff = Tools.find('ffmpeg');
        if (!ff || !isWin) return 'cpu';
        for (const hw of ['nvenc', 'qsv', 'amf']) {
            const r = await runProcess(ff, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x360:r=30:d=0.2',
                                            ...enc('h264', hw), '-pix_fmt', 'yuv420p', '-f', 'null', '-']);
            if (r.status === 0) return hw;
        }
        return 'cpu';
    })();
    return found;
}
