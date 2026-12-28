// Installs the YTDavinci panel into DaVinci Resolve Studio and keeps it in step with this version of YTD.
// Resolve loads panels from a folder under ProgramData. If Windows doesn't let YTD write there, the folder is created
// once with an administrator's approval and handed to the user, so updates never ask again.
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { L } from '../core/lang.js';
import { env, isWin, portableRoot, resourcesDir } from './env.js';
import { runProcess } from './run.js';

const ID = 'com.eliyahillel.ytd';
const LIB = 'WorkflowIntegration.node';
const root = env.YTD_RESOLVEROOT || (isWin ? path.join(env.ProgramData || 'C:\\ProgramData', 'Blackmagic Design', 'DaVinci Resolve', 'Support') : '/nonexistent');
const dir = path.join(root, 'Workflow Integration Plugins', ID);
const src = () => path.join(resourcesDir(), 'panel');

/// Blackmagic's own library, from the user's Resolve (not shipped with YTD). Only the Studio edition's kit has it.
const library = () => ['SamplePromisePlugin', 'SamplePlugin', 'CompatibleSamplePlugin']
    .map((n) => path.join(root, 'Developer', 'Workflow Integrations', 'Examples', n, LIB)).find((f) => existsSync(f));

const needStudio = () => L('נדרש DaVinci Resolve Studio (בגרסה החינמית אין תמיכה בפאנלים)', "DaVinci Resolve Studio is required (the free version doesn't support panels)");

export class ResolvePlugin {
    constructor(version) { this.version = version; }
    get studio() { return !!library(); }
    get resolve() { return existsSync(root) || existsSync(path.join(env.ProgramFiles || 'C:\\Program Files', 'Blackmagic Design', 'DaVinci Resolve', 'Resolve.exe')); }
    get installed() { return existsSync(path.join(dir, 'manifest.xml')); }
    get #stampFile() { return path.join(dir, '.ytd-stamp'); }
    get upToDate() { try { return readFileSync(this.#stampFile, 'utf8') === this.version; } catch { return false; } }

    async install() {
        // DaVinci loads panels only from its own folder under ProgramData
        if (portableRoot && !env.YTD_RESOLVEROOT) return L('בגרסה הניידת אי אפשר להתקין את הפאנל, כי DaVinci טוען אותו רק מכונן C', "The portable version can't install the panel: DaVinci loads it only from drive C");
        if (!existsSync(path.join(src(), 'main.js'))) return L('קובצי הפאנל חסרים בתוך YTD', "The panel's files are missing from YTD");
        if (!this.studio) return needStudio();
        if (!await this.#writable()) { const e = await this.#askAdmin(); if (e) return e; }
        return this.refresh();
    }

    async #writable() {
        try {
            await mkdir(dir, { recursive: true });
            const t = path.join(dir, '.ytd-write-test');
            await writeFile(t, 'x');
            await rm(t);
            return true;
        } catch { return false; }
    }

    /// Creates the folder as administrator and gives this user full control of it (nothing else is changed).
    async #askAdmin() {
        const sys = path.join(env.SystemRoot || 'C:\\Windows', 'System32');
        const who = await runProcess(path.join(sys, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh']);
        const sid = /S-1-[0-9-]+/.exec(who.out)?.[0];
        if (!sid) return L('ההתקנה נכשלה', 'The install failed');
        const q = (s) => `'${s.replaceAll("'", "''")}'`;
        const inner = `New-Item -ItemType Directory -Force -Path ${q(dir)} | Out-Null; & icacls.exe ${q(dir)} /grant ${q(`*${sid}:(OI)(CI)F`)} | Out-Null; exit $LASTEXITCODE`;
        const encoded = Buffer.from(inner, 'utf16le').toString('base64');
        const outer = `try { $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'; exit $p.ExitCode } catch { exit 1223 }`;
        const r = await runProcess(path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', outer]);
        if (r.status === 1223) return L('בוטל', 'Cancelled');
        return r.status === 0 && await this.#writable() ? null : L('אין הרשאה לתיקיית הפאנל', "No permission for the panel's folder");
    }

    /// Writes the panel's files. Blackmagic's library is locked while the panel is open, so it is replaced only when it
    /// really changed. The stamp goes last: a refresh that stopped midway is done again next time.
    async refresh() {
        const lib = library();
        if (!lib) return needStudio();
        try {
            const names = (await readdir(src())).filter((n) => !n.startsWith('.'));
            for (const n of names) await copyFile(path.join(src(), n), path.join(dir, n));
            const manifest = path.join(dir, 'manifest.xml');
            await writeFile(manifest, (await readFile(manifest, 'utf8')).replace(/<Version>.*<\/Version>/, `<Version>${this.version}</Version>`));
            for (const n of await readdir(dir)) if (![...names, LIB, '.ytd-stamp'].includes(n)) await rm(path.join(dir, n), { recursive: true, force: true });
            const have = await readFile(path.join(dir, LIB)).catch(() => null);
            if (!have || !have.equals(await readFile(lib))) await copyFile(lib, path.join(dir, LIB));
            await writeFile(this.#stampFile, this.version);
            return null;
        } catch (e) {
            if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) return L('הפאנל פתוח כרגע ב-DaVinci. סגור אותו ונסה שוב.', 'The panel is open in DaVinci right now. Close it and try again.');
            return e.message;
        }
    }

    async uninstall() {
        try { await rm(dir, { recursive: true, force: true, maxRetries: 2 }); return null; } catch {
            return L('הפאנל פתוח כרגע ב-DaVinci. סגור אותו ונסה שוב.', 'The panel is open in DaVinci right now. Close it and try again.');
        }
    }
}
