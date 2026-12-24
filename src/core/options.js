// What to download and how: the choices of the main screen → yt-dlp arguments.
import { L } from './lang.js';
import { languageName, qualityLabel } from './text.js';
import { enc, MTIME_FLAG } from './advanced.js';

export const CODECS = ['h264', 'vp9', 'av1'];
export const codecTitle = { h264: 'H.264', vp9: 'VP9', av1: 'AV1' };
const sortName = { h264: 'h264', vp9: 'vp9', av1: 'av01' };       // yt-dlp's names in -S sorting
export function codecFamily(vcodec) {
    const v = vcodec.toLowerCase();
    if (v.startsWith('avc') || v.startsWith('h264')) return 'h264';
    if (v.startsWith('vp9') || v.startsWith('vp09')) return 'vp9';
    if (v.startsWith('av01') || v.startsWith('av1')) return 'av1';
    return null;
}
export const textTitle = (f) => (f === 'txt' ? L('תמלול (TXT)', 'Transcript (TXT)') : L('כתוביות (SRT)', 'Subtitles (SRT)'));
export const audioTitle = (f) => (f === 'mp3' ? 'MP3' : L('M4A (מקורי)', 'M4A (original)'));

/// Options of one download. Plain data (saved with unfinished downloads):
/// kind ('video', 'audio', or 'subs': only the text), maxHeight (0 = best), codec, audioFormat, textFormat (srt or txt),
/// audioLang (null: the language the video was made in), subs, thumb, infoFile, maxH264 (the highest height this video has
/// natively in H.264), videoMax, exactCut (a clip: cut precisely, which re-encodes to H.264), embed, autoSubs
/// (null/true: also automatic subtitles), subTracks (the video's own Hebrew and English tracks; null = not known), extra (more yt-dlp parameters), ffmpeg (a step after the download).
export function newOptions(o = {}) {
    return { kind: 'video', maxHeight: 0, codec: 'h264', audioFormat: 'mp3', textFormat: 'srt', audioLang: null, subs: false, thumb: false, infoFile: false,
             maxH264: 100_000, videoMax: null, exactCut: false, embed: true, autoSubs: null, subTracks: null, extra: null, ffmpeg: null, ...o };
}

const flagName = (a) => (a.startsWith('--') ? a.split('=')[0] : a);

/// The advanced parameters pick the streams themselves, so the app's quality checks don't apply.
export const overridesFormat = (o) => (o.extra || []).some((a, i, ex) => {
    const long = a.startsWith('--'), n = long ? flagName(a) : a.slice(0, 2);            // "-f137+140" and "-tmp3": the value is attached
    if (n !== '-t' && n !== '--preset-alias') return ['-f', '--format', '-S', '--format-sort', '-x', '--extract-audio'].includes(n);
    return ['mp3', 'aac', 'mp4'].includes(a.length > n.length ? a.slice(n.length + (long ? 1 : 0)) : ex[i + 1]);       // presets that choose the streams
});

/// Parameters that make the file legitimately shorter than the video.
export const changesLength = (o) => (o.extra || []).some((a) => ['--sponsorblock-remove', '--download-sections', '--remove-chapters',
    '--postprocessor-args', '--ppa', '--exec', '--use-postprocessor'].some((p) => a.startsWith(p)));

/// The value given to one of these flags in Advanced ("--flag value" or "--flag=value"), or null.
function extraValue(o, flag) {
    const ex = o.extra || [], i = ex.findLastIndex((a) => a === flag || a.startsWith(flag + '='));
    return i < 0 ? null : (ex[i] === flag ? ex[i + 1] ?? '' : ex[i].slice(flag.length + 1)).split('/')[0].toLowerCase() || null;
}
/// The parameters that join yt-dlp's command. A conversion has already taken the file type chosen in Advanced into account;
/// given to yt-dlp as well, it would make the file look converted before it is.
export function extraArgs(o, isLive = false) {
    const ex = o.extra ?? [], flags = ['--merge-output-format', '--remux-video', '--recode-video'];
    if (!needsConversion(o) || o.exactCut || isLive) return [...ex];
    return ex.filter((a, i) => !flags.includes(a) && !flags.includes(ex[i - 1]) && !flags.some((f) => a.startsWith(f + '=')));
}
/// The file type a conversion to H.264 ends in: MP4, or the MKV/MOV asked for in Advanced.
export function convertedTo(o) {
    const t = extraValue(o, '--remux-video') ?? extraValue(o, '--recode-video') ?? extraValue(o, '--merge-output-format');
    return ['mkv', 'mov'].includes(t) ? t : 'mp4';
}

/// Output container overridden in Advanced, if any.
export function overriddenExtension(o) {
    const ex = o.extra || [], forced = extraValue(o, '--remux-video') ?? extraValue(o, '--recode-video'), merged = extraValue(o, '--merge-output-format');
    if ((forced || merged) && needsConversion(o) && !o.exactCut) return convertedTo(o);
    if (forced || merged) return forced ?? merged;
    // "-t mp3" and "-x --audio-format mp3" also decide the file's type
    const after = (...f) => { const i = ex.findIndex((a) => f.includes(flagName(a))); return i < 0 ? null : ex[i].includes('=') ? ex[i].split('=')[1] : ex[i + 1] ?? null; };
    const preset = { mp3: 'mp3', aac: 'm4a', mp4: 'mp4', mkv: 'mkv' }[after('-t', '--preset-alias') ?? ex.find((a) => /^-t\w/.test(a))?.slice(2)];
    const audio = ex.some((a) => ['-x', '--extract-audio'].includes(a)) ? after('--audio-format') : null;
    return preset ?? (audio && audio !== 'best' ? { aac: 'm4a', alac: 'm4a', vorbis: 'ogg' }[audio] ?? audio : null);
}

/// "Plain ASCII file names" applies to everything YTD adds to a name too.
export const plainNames = (o) => (o.extra || []).includes('--restrict-filenames');

export const hasExtras = (o) => o.subs || o.thumb || o.infoFile;
export const wantsUploadDate = (o) => (o.extra || []).includes(MTIME_FLAG);

/// The height we'll actually get.
export function targetHeight(o) {
    if (o.videoMax != null) return Math.min(o.maxHeight === 0 ? Infinity : o.maxHeight, o.videoMax);
    return o.maxHeight === 0 ? null : o.maxHeight;
}
/// (Streams picked in Advanced are kept as they are.)
export const needsConversion = (o) => o.kind === 'video' && o.codec === 'h264' && !overridesFormat(o) && (targetHeight(o) ?? Infinity) > o.maxH264;

export function optionsSummary(o, isLive = false) {
    const p = [];
    if (o.kind === 'subs') return [textTitle(o.textFormat), ...(o.subTracks?.length === 1 ? [languageName(o.subTracks[0])] : [])].join(' · ');
    if (o.kind === 'audio') p.push(o.audioFormat.toUpperCase());
    else {
        const t = targetHeight(o);
        p.push(t != null ? qualityLabel(t) : L('הטובה ביותר', 'Best'));
        if (o.exactCut && o.codec !== 'h264') p.push(L('H.264 (חיתוך מדויק)', 'H.264 (exact cut)'));
        else if (!needsConversion(o)) p.push(codecTitle[o.codec]);
        else if (!isLive) p.push(L('H.264 (המרה)', 'H.264 (converted)'));
    }
    if (o.audioLang) p.push(languageName(o.audioLang));
    if (o.subs) p.push(L('כתוביות', 'Subtitles'));
    if (o.thumb) p.push(L('תמונה', 'Thumbnail'));
    if (o.infoFile) p.push(L('תיאור', 'Description'));
    if (o.extra?.length) p.push('yt-dlp+');
    if (o.ffmpeg) p.push(`ffmpeg: ${o.ffmpeg.tag}`);
    return p.join(' · ');
}

/// yt-dlp arguments for the choices. `hw`: this computer's fast encoder (see core/advanced.js).
/// `mpegts`: how a live stream is written while it is recorded (see `recordsInMpegts` in info.js).
export function optionArgs(o, { softwareEncode = false, isLive = false, hw = 'cpu', mpegts = true } = {}) {
    let a;
    if (o.kind === 'subs') {
        // only the text. An error counts here (no --ignore-errors): there is nothing else to save
        return ['--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', (o.subTracks?.length ? o.subTracks.join(',') : 'he,iw,en,en-(?!orig).*') + ',-live_chat', '--convert-subs', 'srt', '--sleep-subtitles', '1'];
    }
    // "lang" in the sorting: the language the video was made in comes before the file type, or a dubbed AAC would win
    // over the original Opus. A language that was picked is asked for by name.
    const lang = o.audioLang && `[language=${o.audioLang}]`;
    const video = lang ? `bv+ba${lang}/b${lang}/bv*+ba/b` : 'bv*+ba/b', audio = lang ? `ba${lang}/b${lang}/ba/b` : 'ba/b';
    if (o.kind === 'audio') {
        a = o.audioFormat === 'mp3' ? ['-f', audio, '-x', '--audio-format', 'mp3', '--audio-quality', '0']
            // --audio-quality 0: ignored when remuxing existing M4A, prevents low-bitrate AAC when transcoding from Opus
            : ['-f', audio, '-S', 'lang,acodec:m4a', '-x', '--audio-format', 'm4a', '--audio-quality', '0'];
    } else {
        // "hdr:SDR" first: an HDR stream converted or opened without tone mapping looks washed out
        const res = o.maxHeight === 0 ? 'res' : `res:${o.maxHeight}`;
        const convRes = o.maxHeight === 0 || o.maxHeight > 2160 ? 'res:2160' : res;      // H.264 encoding tops out at 4K
        // Live: MKV + MPEG-TS, so stopping or crashing never loses the recording over a missing MP4 moov atom
        const box = isLive ? 'mkv' : 'mp4';
        if (isLive && needsConversion(o)) {
            // a recording is never converted: that would start when it is stopped and could take as long as the stream
            a = ['-f', video, '-S', `hdr:SDR,${res},vcodec:h264,lang,acodec:m4a`, '--merge-output-format', box];
        } else if (o.codec === 'h264' && !needsConversion(o)) {
            a = ['-f', video, '-S', `hdr:SDR,vcodec:h264,${res},lang,acodec:m4a`, '--merge-output-format', box];
        } else if (o.codec === 'h264' && o.exactCut) {
            // exact clips are already re-encoded to H.264 at the cut: no --recode-video, or it would be encoded twice
            a = ['-f', video, '-S', `hdr:SDR,${convRes},lang`, '--merge-output-format', 'mp4'];
        } else if (o.codec === 'h264') {
            // yt-dlp converts only when the file type changes, so the picture and sound are first joined in another type
            const to = convertedTo(o), first = to === 'mkv' ? 'mp4' : 'mkv', e = softwareEncode ? '-c:v libx264 -crf 17 -preset medium' : enc('h264', hw).join(' ');
            a = ['-f', video, '-S', `hdr:SDR,${convRes},lang`, '--merge-output-format', first, '--recode-video', to,
                 // a site's single ready-made file isn't joined, so it is moved to that type first
                 '--use-postprocessor', `FFmpegVideoRemuxer:preferedformat=${first}`,
                 '--postprocessor-args', `VideoConvertor:${e} -pix_fmt yuv420p -c:a aac -b:a 320k`];
        } else {
            // Resolution first, then the chosen codec (falls back to the next best if the video lacks it)
            a = ['-f', video, '-S', `hdr:SDR,${res},vcodec:${sortName[o.codec]},lang,acodec:m4a`, '--merge-output-format', box];
        }
        // one stream with picture and sound isn't merged, so the container is also set by remuxing
        // Both ways of writing survive being cut off in the middle; MPEG-TS can't hold VP9 or AV1 (the picture would be lost)
        if (isLive) a.push(...(mpegts ? ['--hls-use-mpegts'] : ['--no-hls-use-mpegts', '--downloader-args', 'ffmpeg_o:-movflags +frag_keyframe+empty_moov']), '--remux-video', 'mkv');
    }
    if (o.subs) {
        // --ignore-errors: a subtitle that fails (YouTube often refuses translated ones) must not cancel the video
        // the tracks this video has; when not known: Hebrew also by its old code, and regional English
        const tracks = o.subTracks?.length ? o.subTracks.join(',') : o.autoSubs === false ? 'he.*,iw.*,en.*' : 'he,iw,en,en-(?!orig).*';
        a.push('--write-subs', ...(o.autoSubs === false ? [] : ['--write-auto-subs']), '--sub-langs', tracks + ',-live_chat', '--convert-subs', 'srt', '--ignore-errors', '--sleep-subtitles', '1');
    }
    if (o.thumb) a.push('--write-thumbnail', '--convert-thumbnails', 'jpg');
    if (o.embed) a.push('--embed-metadata', '--embed-thumbnail', '--convert-thumbnails', 'jpg');
    return a;
}

/// From the advanced parameters, only those about the connection: the rest is about a picture and a sound that a download
/// of the text alone doesn't have.
export function networkArgs(extra) {
    const alone = ['-4', '-6', '--force-ipv4', '--force-ipv6', '--no-check-certificates', '--legacy-server-connect'];
    const valued = ['-r', '--limit-rate', '--proxy', '--geo-verification-proxy', '--xff', '--extractor-args', '--socket-timeout', '--retries', '--referer', '--add-headers', '--add-header',
                    '--user-agent', '--impersonate', '--source-address', '--sleep-requests', '-u', '--username', '-p', '--password', '--video-password'];
    const ex = extra ?? [];
    return ex.filter((a, i) => alone.includes(a) || valued.includes(a) || valued.includes(ex[i - 1]) || valued.some((f) => f.startsWith('--') && a.startsWith(f + '=')));
}
