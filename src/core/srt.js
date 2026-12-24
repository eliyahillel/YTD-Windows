// Subtitles of a clip: YouTube gives them for the whole video, so they are cut to the clip and moved to its start.
const at = (t) => { const m = /(?:(\d+):)?(\d+):(\d+)[,.](\d+)/.exec(t); return m ? (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0').slice(0, 3) / 1000 : null; };
const stamp = (t) => {
    const ms = Math.max(0, Math.round(t * 1000)), p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(Math.floor(ms / 3600e3))}:${p(Math.floor(ms / 60e3) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

/// An SRT file's cues: { a, b, lines }. They are found by their timing line, since YouTube's automatic subtitles have
/// blank-looking lines inside a cue.
function readCues(text) {
    const cues = [];
    let cur = null;
    for (const line of text.replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n')) {
        if (line.includes('-->')) {
            const [a, b] = line.split('-->').map(at);
            // the number on the line before belongs to this cue, not to the previous one's text
            if (cur && /^\s*\d+\s*$/.test(cur.lines.at(-1) ?? '')) cur.lines.pop();
            cur = a == null || b == null ? null : { a, b, lines: [] };
            if (cur) cues.push(cur);
        } else if (line.trim()) cur?.lines.push(line);           // an empty line inside a cue would end it early in some players
    }
    return cues;
}

/// `text`: an SRT file; `from`, `to` (null = the end): the clip, in seconds.
export function cutSrt(text, from, to) {
    const end = to ?? Infinity;
    return readCues(text).filter((c) => c.b > from + 0.001 && c.a < end).map((c, i) => {
        return `${i + 1}\n${stamp(c.a - from)} --> ${stamp(Math.min(c.b, end) - from)}\n${c.lines.join('\n')}\n`;
    }).join('\n');
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ', lrm: '', rlm: '' };
/// One line as people read it: no formatting tags, "[music]" or notes of a song.
const spoken = (l) => l.replace(/<[^>]*>|\{\\[^}]*\}/g, '').replace(/&(amp|lt|gt|quot|#39|nbsp|lrm|rlm);/g, (_, e) => entities[e])
    .replace(/\[[^\]]*\]|[♪♫]/g, ' ').replace(/^\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();

/// Subtitles as running text: no times, no line that YouTube's rolling captions show twice, a paragraph where the speaker
/// pauses or a long one ends a sentence, a new line where the speaker changes. null = nobody speaks.
export function transcript(srt) {
    const paragraphs = [];
    let cur = '', prev = null;
    const close = () => { const p = cur.split('\n').map((x) => x.trim()).filter(Boolean).join('\n'); if (p) paragraphs.push(p); cur = ''; };
    for (const c of readCues(srt)) {
        const lines = c.lines.map(spoken).filter(Boolean);
        if (!lines.length) continue;
        const fresh = prev && c.a <= prev.b + 0.1 ? lines.filter((l) => !prev.lines.includes(l)) : lines;
        if (prev && c.a - prev.b >= 3) close();
        for (const l of fresh) {
            if (cur.length >= 900 || (cur.length >= 400 && /[.!?…׃]["'”״)]*$/.test(cur))) close();
            cur += (/^[-–—]\s/.test(l) ? '\n' : ' ') + l.replace(/\s*>{2,}\s*/g, '\n');
        }
        prev = { b: Math.max(prev?.b ?? 0, c.b), lines };
    }
    close();
    return paragraphs.length ? paragraphs.join('\n\n') + '\n' : null;
}
