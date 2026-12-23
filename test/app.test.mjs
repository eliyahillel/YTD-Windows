// Parts that touch the disk or decide file names: cookies, update signatures, arguments for Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const eq = assert.deepEqual, tmp = mkdtempSync(path.join(os.tmpdir(), 'ytd-test-'));
Object.assign(process.env, { YTD_TEST: '1', YTD_DATA: tmp, YTD_FIREFOXROOT: path.join(tmp, 'ff') });
const C = await import('../src/main/cookies.js');
const { buildArgs, isPartial, titleField } = await import('../src/main/engine.js');
const { Job } = await import('../src/main/job.js');
const { signedByOwner, notesBetween } = await import('../src/main/updates.js');
const { newOptions } = await import('../src/core/options.js');
const { videoInfo } = await import('../src/core/info.js');
test.after(() => rmSync(tmp, { recursive: true, force: true }));

test('only YouTube and Google sign-in cookies', () => {
    for (const h of ['youtube.com', '.youtube.com', 'music.youtube.com', '.google.com', 'accounts.google.com', '.ACCOUNTS.GOOGLE.COM']) assert.ok(C.isYouTubeHost(h), h);
    for (const h of ['mail.google.com', 'drive.google.com', 'photos.google.com', 'pay.google.com', 'evilgoogle.com', 'notyoutube.com', 'google.com.evil.com']) assert.ok(!C.isYouTubeHost(h), h);
});

test('Firefox cookies are read while Firefox is open', () => {
    const p = path.join(tmp, 'ff', 'Profiles', 'x.default');
    mkdirSync(p, { recursive: true });
    writeFileSync(path.join(tmp, 'ff', 'profiles.ini'), '[Install1]\nDefault=Profiles/x.default\n\n[Profile0]\nName=main\nIsRelative=1\nPath=Profiles/x.default\n');
    const db = new DatabaseSync(path.join(p, 'cookies.sqlite'));           // stays open, with its journal, like a running browser's
    db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE moz_cookies (host TEXT, name TEXT, value TEXT, path TEXT, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, originAttributes TEXT);
        INSERT INTO moz_cookies VALUES ('.youtube.com','SID','v1','/',1900000000000,1,1,''),('mail.google.com','AT','secret','/',1900000000,1,1,''),('.google.com','SAPISID','v2','/',1900000000,1,0,''),('.youtube.com','SID','other','/',1900000000,1,1,'^userContextId=2')`);
    eq(C.firefoxProfiles(), [{ id: p, name: 'main' }]);
    const cs = C.firefoxCookies(p);
    db.close();
    eq(cs.map((c) => [c.host, c.name, c.value, c.expires]), [['.youtube.com', 'SID', 'v1', 1900000000], ['.google.com', 'SAPISID', 'v2', 1900000000]]);
    const f = C.writeCookieFile(cs), text = readFileSync(f, 'utf8');
    assert.ok(text.startsWith('# Netscape HTTP Cookie File\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1900000000\tSID\tv1\n'));
    C.dropCookieFile(f);
    assert.ok(!existsSync(f));
});

test('an update runs only with the owner’s signature', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519'), key = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
    const data = Buffer.from('installer'), sig = sign(null, data, privateKey).toString('base64');
    assert.ok(signedByOwner(data, sig, key)); assert.ok(!signedByOwner(Buffer.from('changed'), sig, key)); assert.ok(!signedByOwner(data, sig)); assert.ok(!signedByOwner(data, '')); assert.ok(!signedByOwner(data, 'x', 'y'));
    eq(notesBetween([{ version: '1.2.0' }, { version: '1.1.0' }, { version: '1.0.0' }], '1.0.0', '1.1.0').map((v) => v.version), ['1.1.0']);
});

const info = videoInfo({ title: 't', id: 'a', duration: 100, formats: [{ format_id: '1', vcodec: 'vp9', width: 3840, height: 2160 }, { format_id: '2', vcodec: 'avc1', width: 1920, height: 1080 }] }, 'https://youtu.be/a');
const m = { s: { outputDir: 'C:\\Users\\dana\\Downloads\\YTD 100%' } };
const val = (a, k) => a[a.lastIndexOf(k) + 1];

test('arguments', () => {
    const j = new Job(info, newOptions({ maxHeight: 1080, maxH264: 1080, videoMax: 2160, extra: ['--embed-chapters', '-r', '5M'], exactCut: true }), [60, 90.5]);
    const a = buildArgs(m, j, { win: true });
    eq(a.at(-1), 'https://youtu.be/a'); eq(a.slice(-3, -1), ['-r', '5M']);
    assert.ok(a.includes('--no-embed-chapters') && !a.includes('--embed-chapters'), 'a clip has no chapters');
    eq(val(a, '--download-sections'), '*60.000-90.500');
    assert.match(val(a, '-o'), /^C:\\Users\\dana\\Downloads\\YTD 100%%\/%\(title\)\.\d+s \[1\.00-01\.30\.5\]%\(ytd_tag& \[\{\}\]\|\)s\.%\(ext\)s$/);
    eq(val(a, '-P'), m.s.outputDir);
});

test('plain names are plain all the way', () => {
    const j = Object.assign(new Job(info, newOptions({ exactCut: true, extra: ['--restrict-filenames'] }), [60, 90]), { index: 3, rangeName: 'פתיחה Intro', nameSuffix: ' (2)' });
    assert.match(val(buildArgs(m, j, { win: true }), '-o'), /\/03_%\(title\)\.\d+s_Intro_1\.00-1\.30_%\(ytd_tag\|video\)s_2\.%\(ext\)s$/);
});

test('whole paths stay under the Windows limit', () => {
    for (const len of [20, 60, 120, 150]) for (const extras of [false, true]) for (const range of [null, [3600, 7200]]) for (const shortName of [false, true]) {
        const dir = 'C:\\' + 'd'.repeat(len - 3), j = new Job(info, newOptions({ infoFile: extras, exactCut: !!range }), range);
        j.index = 3; j.indexWidth = 3; j.fix.shortName = shortName;
        const suffix = range ? ` [${j.rangeFileLabel}]` : '', n = Number(/\.(\d+)s$/.exec(titleField(j, dir, suffix, true))[1]);
        const name = 'x'.repeat(n) + suffix, full = [dir, ...(extras ? ['003 - ' + name] : []), (extras ? '' : '003 - ') + name + ' [2160p60 H264].f137.mp4.part-Frag123.part'].join('\\');
        assert.ok(full.length < 260 || n === 20, `${len} ${extras} ${range} → ${full.length} (${n})`);
        assert.ok(n >= 20);
    }
});

test('clips never share a name', () => {
    const o = newOptions({ exactCut: true });
    assert.notEqual(new Job(info, o, [1.2, 3]).rangeFileLabel, new Job(info, o, [1.4, 3]).rangeFileLabel);
    const a = Object.assign(new Job(info, o, [0, 10]), { rangeName: 'Intro: a/b' });
    eq(a.rangeFileLabel, 'Intro a b'); a.nameTimes = true; eq(a.rangeFileLabel, 'Intro a b 0.00-0.10');
});

test('history keeps what is needed to go on', () => {
    const j = new Job({ ...info, isLive: true }, newOptions({ kind: 'audio' }), null);
    Object.assign(j, { outDir: 'D:\\p', bridgeID: 'x-1', indexWidth: 3, index: 5, folder: 'PL', basePath: 'D:\\p\\a.mp4' });
    const b = Job.fromHistory(JSON.parse(JSON.stringify(j.toHistory())));
    eq([b.outDir, b.bridgeID, b.indexWidth, b.index, b.folder, b.info.isLive, b.basePath, b.state, b.restored, b.opts.kind], ['D:\\p', 'x-1', 3, 5, 'PL', true, 'D:\\p\\a.mp4', 'cancelled', true, 'audio']);
    // a list saved by the Mac app
    const mac = Job.fromHistory({ url: 'u', title: 't', uploader: '', subtitle: 's', detail: 'd', date: '2026-12-01T10:00:00Z', audio: true, output: '/x.mp3' });
    eq([mac.state, mac.subtitle, mac.opts.kind], ['done', 's', 'audio']);
});

test('one huge line is read quickly, and lines split anywhere come out whole', async () => {
    const { lineReader, runProcess } = await import('../src/main/run.js');
    const got = [], r = lineReader((l) => got.push(l)), he = Buffer.from('שלום\n');
    for (const p of ['ab', 'c\nde', '', 'f\r\ng', 'h\n\ni']) r.feed(Buffer.from(p));
    r.feed(he.subarray(0, 3)); r.feed(he.subarray(3)); r.flush();
    eq(got, ['abc', 'def', 'gh', 'iשלום']);
    const t = Date.now(), big = await runProcess(process.execPath, ['-e', 'process.stdout.write("a".repeat(2e7))']);
    assert.ok(big.out.length === 20_000_001 && Date.now() - t < 5000, `${Date.now() - t}ms`);
});

test('working files', () => {
    for (const r of ['.mp4.part', '.f137.mp4', '.f251-drc.webm', '.f251-10.webm', '.fhls-1080p.mp4', '.mp4.ytdl', '.f137.mp4.part-Frag3', '.temp.mp4']) assert.ok(isPartial(r), r);
    assert.ok(!isPartial('.f137.mp4', true), 'kept with -k');
    for (const r of ['.mp4', '.he.srt', '.mkv', ' (2).mp4', '.info.json', '.jpg']) assert.ok(!isPartial(r), r);
});
