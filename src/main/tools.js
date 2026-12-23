// The programs YTD runs: yt-dlp, ffmpeg, ffprobe, deno. They ship inside the app; a newer yt-dlp can replace its copy.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { env, isWin, localDir, resourcesDir } from './env.js';
import { isNewer } from '../core/text.js';

const exe = (n) => (isWin ? n + '.exe' : n);

export const Tools = {
    /// A yt-dlp newer than the one that came with the app, taken from its GitHub release.
    /// Every version has a folder of its own, so a new one never waits for a download that is using the old one.
    get updatesDir() { return path.join(localDir, 'yt-dlp'); },
    get updatedVersions() { try { return readdirSync(this.updatesDir).filter((n) => /^\d[\d.]*$/.test(n)).sort((a, b) => (isNewer(a, b) ? -1 : 1)); } catch { return []; } },
    get updatedYtdlp() {
        return this.updatedVersions.map((v) => path.join(this.updatesDir, v, isWin ? 'yt-dlp.exe' : 'yt-dlp_macos')).find((f) => existsSync(f)) ?? null;
    },
    get bundledDir() { return path.join(resourcesDir(), 'tools'); },
    get bundledYtdlp() {
        const p = path.join(this.bundledDir, 'yt-dlp', exe('yt-dlp'));
        return existsSync(p) ? p : null;
    },
    find(name) {
        if (name === 'yt-dlp') {
            const newer = this.updatedYtdlp;
            if (newer) return newer;
            if (this.bundledYtdlp) return this.bundledYtdlp;
        }
        const p = path.join(this.bundledDir, 'bin', exe(name));
        if (existsSync(p)) return p;
        // running from the source folder: vendor/ on Windows, Homebrew on the developer's Mac
        const places = isWin ? [path.join(resourcesDir(), 'vendor', 'win-x64', name === 'yt-dlp' ? 'yt-dlp' : 'bin')]
                             : ['/opt/homebrew/bin', '/usr/local/bin'];
        return places.map((d) => path.join(d, exe(name))).find((f) => existsSync(f)) ?? null;
    },
    get missing() { return ['yt-dlp', 'ffmpeg', 'ffprobe', 'deno'].filter((n) => !this.find(n)); },
    get env() {
        // yt-dlp finds deno and ffmpeg on the PATH: the app's own first
        const dirs = [...new Set(['deno', 'ffmpeg'].map((n) => this.find(n)).filter(Boolean).map((f) => path.dirname(f)))];
        const e = { ...env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', NO_COLOR: '1' };
        const key = Object.keys(e).find((k) => k.toLowerCase() === 'path') ?? 'PATH';     // Windows calls it "Path"
        e[key] = [...dirs, e[key] ?? ''].join(path.delimiter);
        delete e.ELECTRON_RUN_AS_NODE;
        return e;
    },
};
