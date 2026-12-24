// The pure logic: times, links, versions, commands, errors, options. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Lang } from '../src/core/lang.js';
import * as T from '../src/core/text.js';
import * as A from '../src/core/advanced.js';
import * as O from '../src/core/options.js';
import * as I from '../src/core/info.js';
import { classify, friendlyError } from '../src/core/errors.js';
import { cutSrt } from '../src/core/srt.js';
const eq = assert.deepEqual;

test('times', () => {
    for (const [raw, t] of [['12', 12], ['145', 105], ['90', 90], ['1230', 750], ['13000', 5400], ['1:30', 90], ['1.5', 1.5], ['1m30s', 90], ['abc', null], ['', null]]) eq(T.parseTypedTime(raw), t, raw);
    eq(T.parseTime('90'), 90);
    for (const [t, s] of [[12, '00:12'], [105, '01:45'], [5400, '1:30:00'], [1.5, '00:01.5'], [59.9999, '01:00'], [75.25, '01:15.25']]) eq(T.fieldTime(t), s);
    eq(T.parseRange({ start: '', end: '' }), [0, null]);
    eq(T.parseRange({ start: '1:00', end: '130' }), [60, 90]);
    eq(T.parseRange({ start: '2:00', end: '1:00' }), null);
    eq([T.parseTypedTime('9'.repeat(20)), T.parseTime('9'.repeat(20)), T.parseTypedTime('1000000')], [null, null, 360_000]);
});

test('links', () => {
    const c = 'https://www.youtube.com/';
    for (const [raw, want] of [['https://youtu.be/abc?t=5', 'https://youtu.be/abc?t=5'], [`look at this ${c}watch?v=abc, nice`, `${c}watch?v=abc`], ['youtube.com/watch?v=abc', 'https://youtube.com/watch?v=abc'],
        [`${c}@Blender`, `${c}@Blender/videos`], [`${c}@Blender/`, `${c}@Blender/videos`], [`${c}@Blender?si=xyz`, `${c}@Blender/videos`], [`${c}@Blender/featured`, `${c}@Blender/videos`],
        [`${c}BlenderFoundation`, `${c}BlenderFoundation/videos`], [`${c}channel/UC123`, `${c}channel/UC123/videos`], [`${c}@Blender/streams`, `${c}@Blender/streams`], [`${c}playlist?list=PL1`, `${c}playlist?list=PL1`],
        [`${c}shorts/xyz`, `${c}shorts/xyz`], [`${c}live/xyz`, `${c}live/xyz`], [`${c}watch?v=a&list=PL1`, `${c}watch?v=a&list=PL1`], ['hello world', null], ['v1.2', null], ['', null]]) eq(T.normalizeLink(raw), want, raw);
});

test('versions', () => {
    assert.ok(T.isNewer('1.0.10', '1.0.9')); assert.ok(!T.isNewer('1.0.9', '1.0.10')); assert.ok(!T.isNewer('1.2.1', '1.2.1'));
    assert.ok(T.isNewer('2026.12.12', '2026.02.04')); assert.ok(T.isNewer('1.2.1.1', '1.2.1'));
});

test('names Windows accepts', () => {
    eq(T.safeName('a/b:c*?"<>|d'), 'a b c d'); eq(T.safeName('CON'), '_CON'); eq(T.safeName('list. . '), 'list'); eq(T.safeName('???', 80, 'Playlist'), 'Playlist'); eq(T.safeName('חתונה: חלק א'), 'חתונה חלק א');
    eq([T.asciiName('חתונה 2026: Day 1!'), T.asciiName('שלום'), T.asciiName('Café __ x')], ['2026_Day_1', '', 'Cafe_x']);
});

test('commands', () => {
    const p = A.parseYtdlpArgs("yt-dlp -f 'bv*+ba' --embed-chapters https://youtu.be/abc");
    eq(p, { args: ['-f', 'bv*+ba', '--embed-chapters'], removed: [], link: 'https://youtu.be/abc' });
    eq(A.parseYtdlpArgs('--proxy http://1.2.3.4:8080 -r 5M https://youtu.be/x'), { args: ['--proxy', 'http://1.2.3.4:8080', '-r', '5M'], removed: [], link: 'https://youtu.be/x' });
    eq(A.parseYtdlpArgs('C:\\Tools\\yt-dlp.exe -q --no-download --print title --sponsorblock-remove sponsor “https://youtu.be/q”'), { args: ['--sponsorblock-remove', 'sponsor'], removed: ['-q', '--no-download', '--print'], link: 'https://youtu.be/q' });
    eq(A.parseYtdlpArgs('—embed-subs --sub-langs he,en').args, ['--embed-subs', '--sub-langs', 'he,en']);
    // line continuations of bash, cmd and PowerShell
    for (const c of ['\\', '^', '`']) eq(A.shellSplit(`yt-dlp ${c}\r\n  -x ${c}\r\n  --audio-format mp3`), ['yt-dlp', '-x', '--audio-format', 'mp3']);
    // Windows paths survive
    eq(A.shellSplit('-o "C:\\Videos\\%(title)s.%(ext)s" -P D:\\Clips\\new'), ['-o', 'C:\\Videos\\%(title)s.%(ext)s', '-P', 'D:\\Clips\\new']);
    for (const args of [['a b', '', "it's", 'say "hi"', 'C:\\dir with space\\', '\\\\server\\share x', 'a\\"b', '$x `y`', 'עברית', '100%', 'x\\$y z']]) eq(A.shellSplit(A.shellJoin(args)), args);
    eq(A.splitCommand('yt-dlp -x https://youtu.be/z'), { params: '-x', link: 'https://youtu.be/z' });
    eq(A.parseFFmpegArgs('ffmpeg.exe -y -i in.mp4 -vf hflip -c:a copy out.mov'), { args: ['-vf', 'hflip', '-c:a', 'copy'], ext: 'mov' });
    eq(A.parseFFmpegArgs('-q:a 0.5'), { args: ['-q:a', '0.5'], ext: null });
    eq(A.ytdlpExtra({ rate: '5M', mtime: '1' }, '--embed-chapters').args, [A.MTIME_FLAG, '-r', '5M', '--embed-chapters']);
    const s = { ffRecipe: 'small', ffCustom: '', ffExt: '', ffKeep: true, kind: 'video', audioFormat: 'mp3' };
    const v = { ...s, ffRecipe: 'vertical' };
    assert.ok(A.ffStep(v, 'nvenc').args.includes('h264_nvenc')); assert.ok(A.ffStep(v, 'nvenc').fallback.includes('libx264')); eq(A.ffStep(v, 'cpu').fallback, undefined); eq(A.ffStep({ ...v, kind: 'audio' }), null);
    eq(A.ffStep({ ...s, ffSize: '16 MB' }, 'nvenc').sizeMB, 16); eq(A.ffStep({ ...s, ffSize: 'x' }).sizeMB, 25); eq(A.ffStep({ ...s, kind: 'subs' }), null);
    assert.ok(A.smallArgs(A.sizePlan(25, 60), 'nvenc').join(' ').includes('h264_nvenc -preset p5 -b:v 3038k'));
});

test('what went wrong', () => {
    for (const [err, pp, want] of [
        ["ERROR: [youtube] x: Sign in to confirm you're not a bot.", null, 'botCheck'], ['ERROR: [youtube] x: Sign in to confirm your age.', null, 'auth'], ['ERROR: [youtube] x: Private video.', null, 'auth'],
        ['ERROR: [youtube] x: Video unavailable.', null, 'unavailable'], ['ERROR: unable to download video data: HTTP Error 403: Forbidden', null, 'extraction'], ['ERROR: HTTP Error 429: Too Many Requests', null, 'rateLimited'],
        ['ERROR: The read operation timed out', null, 'network'], ['ERROR: Postprocessing: Conversion failed!', 'EmbedThumbnail', 'embed'], ['ERROR: Postprocessing: Conversion failed!', 'VideoConvertor', 'convert'],
        ['ERROR: Nothing was written into output file', null, 'postprocess'], ['ERROR: ffmpeg exited with code 1', null, 'network'], ['ERROR: fragment 12 not found, unable to continue', null, 'network'],
        // Windows: by number, whatever language Windows speaks
        ['ERROR: unable to open for writing: [WinError 112] אין די מקום בדיסק', null, 'diskFull'], ["ERROR: [WinError 5] הגישה נדחתה: 'C:\\\\x'", null, 'folder'], ['ERROR: [WinError 32] הקובץ בשימוש', null, 'locked'],
        ['ERROR: [WinError 206] שם הקובץ ארוך מדי', null, 'nameTooLong'], ['ERROR: <urlopen error [Errno 11001] getaddrinfo failed>', null, 'offline'], ['ERROR: [WinError 10054] החיבור נסגר', null, 'network'], ["ERROR: unable to open for writing: [Errno 13] Permission denied: 'x'", null, 'folder'],
        ['spawn C:\\x\\yt-dlp.exe EACCES', null, 'blocked'], ['spawn UNKNOWN', null, 'blocked'],
        ["WARNING: [youtube] Sign in to confirm you're not a bot\nERROR: [youtube] x: Requested format is not available", null, 'botCheck'], ['WARNING: HTTP Error 429: Too Many Requests\nERROR: nothing specific', null, 'rateLimited'],
        ['ERROR: [youtube] x: This live stream recording is not available.', null, 'unavailable'],
        // a warning isn't the reason
        ['WARNING: [youtube] x: Some formats are DRM protected\nERROR: The read operation timed out', null, 'network'], ['ERROR: [generic] Unable to download webpage: HTTP Error 404: Not Found', null, 'unavailable'], ['ERROR: unable to download video data: HTTP Error 404: Not Found', null, 'extraction'],
    ]) eq(classify(err, pp), want, err);
    Lang.hebrew = true;
    assert.match(friendlyError('ERROR: [generic] Unable to download webpage: HTTP Error 404: Not Found'), /404/);
    assert.match(friendlyError('WARNING: DRM protected\nERROR: something odd'), /something odd/);
});

const yt = { title: 't', id: 'abc', duration: 100, formats: [{ format_id: '137', vcodec: 'avc1.64', acodec: 'none', width: 1920, height: 1080, fps: 30 }, { format_id: '313', vcodec: 'vp9', acodec: 'none', width: 3840, height: 2160, fps: 60 },
    { format_id: '401', vcodec: 'av01.0', acodec: 'none', width: 2560, height: 1440 }, { format_id: '140', vcodec: 'none', acodec: 'mp4a.40', tbr: 129.6 }, { format_id: 'sb', vcodec: 'none', acodec: 'none' }] };

test('video details', () => {
    const v = I.videoInfo(yt, 'u');
    eq([v.maxHeight, v.maxH264, v.codecMax, v.fps, v.formatRows.length], [2160, 1080, { h264: 1080, vp9: 2160, av1: 1440 }, 60, 4]);
    eq(I.originalCodec(v), 'vp9');
    eq(I.videoInfo({ formats: [{ format_id: 'a', vcodec: 'none' }, { format_id: 'b' }, { format_id: 's', vcodec: 'none', acodec: 'none' }] }, 'u').formatRows.map((r) => [r.id, r.kind, r.acodec]), [['a', 'audio', ''], ['b', 'both', '']]);
    eq(I.expectedRes(v, 1080, true, false), 1080); eq(I.expectedRes(v, 0, false, true), 2160);
    // a channel's home page: tabs, each a list of its own
    const pl = I.playlistInfo({ _type: 'playlist', title: 'A/B', entries: [{ _type: 'playlist', title: 'Videos', url: 'https://y/videos', entries: [{ url: 'https://y/1', title: 'one' }] }, { _type: 'playlist', title: 'Shorts', url: 'https://y/shorts' }, { url: 'https://y/1', title: 'one' }, { url: 'https://y/2', title: '[Private video]' }] });
    eq(I.channelTab({ _type: 'playlist', entries: [{ _type: 'playlist', webpage_url: 'https://y/@T/shorts' }, { _type: 'playlist', webpage_url: 'https://y/@T/videos' }] }), 'https://y/@T/videos');
    eq(pl.entries.map((e) => e.title), ['one']); eq(pl.folderName, 'A B');
});

test('the same video?', () => {
    const v = (url, id, x) => ({ url, id, ...x }), g = { idIsFileName: true };
    for (const [a, b, yes] of [[v('https://youtu.be/a', 'a'), v('https://www.youtube.com/watch?v=a&t=5', 'a'), true], [v('https://youtu.be/a', 'a'), v('https://youtu.be/b', 'b'), false], [v('https://vimeo.com/1', '1'), v('https://other.com/1', '1'), false],
        [v('https://x.com/a/movie.mp4', 'movie', g), v('https://x.com/b/movie.mp4', 'movie', g), false], [v('https://x.com/a.mp4', 'a', g), v('https://x.com/a.mp4', 'a', g), true], [v('u', null), v('w', null), false]]) eq(I.sameVideoLink(a, b), yes, a.url + ' ' + b.url);
});

test('options → arguments', () => {
    const clip = O.newOptions({ maxHeight: 2160, maxH264: 1080, videoMax: 2160, exactCut: true });
    assert.ok(!O.optionArgs(clip).includes('--recode-video'), 'a clip is not encoded twice');
    const full = { ...clip, exactCut: false };
    assert.ok(O.optionArgs(full, { hw: 'qsv' }).join(' ').includes('h264_qsv')); assert.ok(O.optionArgs(full, { hw: 'qsv', softwareEncode: true }).join(' ').includes('libx264 -crf 17'));
    const live = O.optionArgs(full, { isLive: true }).join(' ');
    assert.ok(live.includes('--hls-use-mpegts') && live.includes('--remux-video mkv') && !live.includes('--recode-video'), 'a recording is never converted');
    eq(I.pickSubTracks(['en', 'iw'], ['en', 'en-orig', 'iw']), ['iw', 'en']); eq(I.pickSubTracks(['en-GB'], ['en', 'iw']), ['iw', 'en-GB']); eq(I.pickSubTracks(['fr'], []), []);
    assert.ok(O.optionArgs(O.newOptions({ subs: true, subTracks: ['iw', 'en-GB'] })).includes('iw,en-GB,-live_chat')); assert.ok(O.optionArgs(O.newOptions({ subs: true })).some((a) => a.includes('iw')));
    eq(A.hebrewToo(['--sub-langs', 'he,en', '-r', '5M', '--sub-langs=he']), ['--sub-langs', 'he,iw,en', '-r', '5M', '--sub-langs=he,iw']);
    for (const [extra, ext] of [[['--merge-output-format', 'mkv'], 'mkv'], [['--remux-video=mov'], 'mov'], [['-t', 'mp3'], 'mp3'], [['-tmp3'], 'mp3'], [['-t', 'sleep'], null], [['--merge-output-format', 'webm', '--remux-video', 'mkv'], 'mkv'], [['-x', '--audio-format', 'opus'], 'opus'], [null, null]]) eq(O.overriddenExtension(O.newOptions({ extra })), ext);
    eq(O.needsConversion({ ...full, extra: ['-f', '137'] }), false, 'picked streams stay as they are');
    const vp9 = I.videoInfo(yt, 'u'), h264only = I.videoInfo({ formats: [yt.formats[0]] }, 'u');
    eq([I.recordsInMpegts(vp9, O.newOptions({ codec: 'vp9' })), I.recordsInMpegts(vp9, O.newOptions({ maxHeight: 1080, maxH264: 1080, videoMax: 2160 })), I.recordsInMpegts(vp9, full), I.recordsInMpegts(h264only, O.newOptions({ codec: 'av1' }))], [false, true, false, true]);
    assert.ok(O.optionArgs(O.newOptions({ codec: 'vp9' }), { isLive: true, mpegts: false }).join(' ').includes('--no-hls-use-mpegts'));
    // "Merge into" also decides where a converted video goes, when H.264 can live there
    for (const [m, ext] of [['mkv', 'mkv'], ['webm', 'mp4']]) { const o = { ...full, extra: ['--merge-output-format', m] }, a = O.optionArgs(o); eq([O.overriddenExtension(o), a[a.indexOf('--recode-video') + 1]], [ext, ext]); assert.notEqual(a[a.indexOf('--merge-output-format') + 1], ext, 'or yt-dlp would skip the conversion'); eq(O.extraArgs(o), []); }
    for (const [t, yes] of [['-t mp3', 1], ['-tmp3', 1], ['--preset-alias=aac', 1], ['-f137+140', 1], ['--format=22', 1], ['-t sleep', 0], ['-r 5M', 0], ['--sub-langs en', 0]]) eq(O.overridesFormat(O.newOptions({ extra: A.parseYtdlpArgs(t).args })), !!yes, t);
});

test("a clip's subtitles", () => {
    const srt = '1\r\n00:00:01,000 --> 00:00:03,000\r\nראשון\r\n\r\n2\r\n00:01:00,500 --> 00:01:04,000\r\nשני\r\n \r\nשורה\r\n\r\n3\r\n00:01:09,000 --> 00:01:20,000\r\nשלישי\r\n';
    eq(cutSrt(srt, 60, 70), '1\n00:00:00,500 --> 00:00:04,000\nשני\nשורה\n\n2\n00:00:09,000 --> 00:00:10,000\nשלישי\n');
    eq(cutSrt(srt, 200, null), '');
});

test('file sizes', () => { Lang.hebrew = false; eq([T.fileSize(240_000), T.fileSize(5_300_000), T.fileSize(1_234_000_000), T.fileSize(999_999)], ['240 KB', '5.3 MB', '1.23 GB', '1 MB']); });
