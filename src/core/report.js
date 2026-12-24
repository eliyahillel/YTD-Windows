// A problem report: what YTD writes in it, without what is nobody's business. The user sees and edits it before it is sent.

/// Takes out of a log what identifies a person or opens an account: the home folder, email addresses, passwords in a link,
/// signed addresses of media files.
export function redact(text, home = null) {
    let t = home ? text.replaceAll(home, '~') : text;
    t = t.replace(/\/(?:Users|home)\/[^\/\s"']+/g, '~').replace(/[A-Za-z]:\\Users\\[^\\\s"']+/g, '~');
    t = t.replace(/(https?:\/\/[^\/\s"'<>]*googlevideo\.com)\/[^\s"'<>]*/g, '$1/…');
    t = t.replace(/:\/\/[^\/\s:@]+:[^\/\s@]+@/g, '://…@').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, '…@…');
    return t.replace(/([?&](?:sig|signature|lsig|token|access_token|key|auth|pot|password|pwd|policy|hdnts)=)[^&\s"'<>]+/gi, '$1…');
}

/// Text as it stands in a link's query.
export const encoded = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/// The report cut to what a link can carry (`max`, counted as it stands in the link): the first lines stay, and as many of
/// the last ones as fit; "…" marks where lines are missing.
export function fitReport(text, max) {
    if (encoded(text).length <= max) return text;
    const lines = text.split('\n'), head = lines.slice(0, 8), tail = [];
    let room = max - encoded(head.join('\n') + '\n…\n').length;
    for (const l of lines.slice(8).reverse()) { room -= encoded(l + '\n').length; if (room < 0) break; tail.unshift(l); }
    const out = [...head, '…', ...tail].join('\n');
    if (encoded(out).length <= max) return out;
    // the first lines alone are too long: only their beginning
    let cut = '';
    room = max - encoded('…').length;
    for (const c of out) { room -= encoded(c).length; if (room < 0) break; cut += c; }
    return cut + '…';
}
