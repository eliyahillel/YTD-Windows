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
