// What went wrong and what to say about it. `classify` groups every failure by what can be done about it.
import { L } from './lang.js';

/// offline · network · rateLimited · botCheck · auth · cookies · extraction · embed · convert · postprocess
/// blocked (Windows or the antivirus won't let yt-dlp start) · nameTooLong · folder · locked (another program holds the file) · diskFull · unavailable
/// Windows writes its own messages in the system's language, so its errors are matched by number.
export function classify(rawErr, lastPP) {
    // yt-dlp's warnings (such as "some formats are DRM protected") aren't the reason it failed. Only when the errors say
    // nothing specific may a warning name something worth waiting for or signing in for.
    const lines = String(rawErr || '').split('\n'), warning = (l) => /^\s*WARNING:/i.test(l);
    const f = classifyText(lines.filter((l) => !warning(l)).join('\n'), lastPP);
    if (f !== 'extraction') return f;
    return lines.filter(warning).map((l) => classifyText(l, null)).find((g) => ['botCheck', 'rateLimited', 'offline'].includes(g)) ?? f;
}
function classifyText(text, lastPP) {
    const e = text.toLowerCase();
    const has = (...n) => n.some((x) => e.includes(x));
    const win = (...codes) => codes.some((c) => e.includes(`[winerror ${c}]`) || e.includes(`[errno ${c}]`) || e.includes(`error ${c}:`));

    if (/^spawn .*(enoent|eacces|eperm|unknown)/m.test(e)) return 'blocked';
    if (has('no space left', 'errno 28', 'disk quota') || win(112, 39)) return 'diskFull';
    if (has('file name too long', 'errno 63', 'errno 36]') || win(206)) return 'nameTooLong';
    if (has('cookie') && has('could not find', 'failed to decrypt', 'cookies database', 'binarycookies', 'keyring',
                             'unsupported browser', 'could not copy', 'dpapi')) return 'cookies';
    if (has('not a bot', 'page needs to be reloaded')) return 'botCheck';
    if (has('http error 429', 'too many requests', 'try again later', 'rate-limit', 'rate limit')) return 'rateLimited';
    if (has('confirm your age', 'age-restricted', 'age restricted', 'inappropriate for some users', 'members-only',
            'members only', 'join this channel', 'private video', 'sign in to', 'login required', 'log in to',
            'requires authentication')) return 'auth';
    if (has('video unavailable', 'video is unavailable', 'has been removed', 'unsupported url', 'is not a valid url', 'has been terminated',
            'in your country', 'copyright', 'drm', 'live event will begin', 'premieres in',
            'this video is not available', 'no longer available', 'does not exist', 'live stream recording is not available',
            'live event has ended', 'not currently live')) return 'unavailable';
    // (a 404 on the video's own data is a link that went stale: another way of asking may work)
    if (has('http error 404', 'http error 410') && !has('fragment', 'video data')) return 'unavailable';
    if (win(32, 33)) return 'locked';
    if (has('permission denied', 'operation not permitted', 'read-only file system', 'errno 13', 'errno 30',
            'unable to create directory', 'unable to open for writing') || win(5, 19, 3)) return 'folder';
    if (has('getaddrinfo', 'nodename nor servname', 'name or service not known', 'network is unreachable',
            'temporary failure in name resolution', 'no route to host', 'failed to resolve', 'appears to be offline')
        || win(11001, 11002, 11004, 10050, 10051, 10065)) return 'offline';
    if (has('http error 403') && !has('fragment')) return 'extraction';
    if (has('timed out', 'timeout', 'connection reset', 'connection refused', 'connection aborted', 'remote end closed',
            'incompleteread', 'incomplete read', 'http error 5', 'broken pipe', 'connection broken', 'unable to connect',
            'transporterror', 'unable to download webpage', 'eof occurred', 'fragment', 'giving up after')
        || win(10053, 10054, 10060, 10061)) return 'network';
    const pp = (lastPP || '').toLowerCase();
    if (has('thumbnail') || pp.includes('thumbnail') || pp.includes('metadata') || pp.includes('embedsub')) {
        if (has('postprocessing', 'ffmpeg', 'error', 'supported filetypes')) return 'embed';
    }
    if (pp.includes('videoconvertor') || pp.includes('remux') || has('error while opening encoder', 'unknown encoder')) return 'convert';
    // ffmpeg refused its own command (e.g. a codec the container can't hold): retrying won't help
    if (has('conversion failed', 'nothing was written', 'could not write header', 'invalid argument',
            'error initializing output stream', 'error opening output')) return 'postprocess';
    if (has('ffmpeg exited') && !lastPP) return 'network';        // the download itself broke off
    if (has('postprocessing', 'ffmpeg exited')) return 'postprocess';
    return 'extraction';
}

export function friendlyError(err, f = null) {
    const e = String(err || '').split('\n').filter((l) => !/^\s*WARNING:/i.test(l)).join('\n').toLowerCase();
    const members = () => L('הסרטון לחברי ערוץ בלבד. התחבר דרך הדפדפן עם חשבון שחבר בערוץ.', 'This video is for channel members only. Sign in through your browser with a member account.');
    const gone = () => L('הסרטון לא זמין (נמחק, חסום או פרטי)', 'Video unavailable (removed, blocked or private)');
    const checks = [
        ['private video', () => L('זה סרטון פרטי. אם שיתפו אותו איתך, התחבר דרך הדפדפן ונסה שוב.', 'This video is private. If it was shared with you, sign in through your browser and try again.')],
        ['members-only', members], ['join this channel', members],
        ['confirm your age', () => L('לסרטון יש הגבלת גיל. התחבר דרך הדפדפן ונסה שוב.', 'This video is age-restricted. Sign in through your browser and try again.')],
        ['in your country', () => L('הסרטון חסום במדינה שלך. אפשר לנסות דרך VPN או פרוקסי (במסך מתקדם).', 'This video is blocked in your country. You can try a VPN or a proxy (in Advanced).')],
        ['copyright', () => L('הסרטון הוסר בגלל זכויות יוצרים', 'The video was removed over a copyright claim')],
        ['has been terminated', () => L('הערוץ שהעלה את הסרטון נסגר', 'The channel that uploaded this video was closed')],
        ['drm', () => L('הסרטון מוגן מפני העתקה (DRM) ואי אפשר להוריד אותו', "This video is copy-protected (DRM) and can't be downloaded")],
        ['live event will begin', () => L('השידור החי עוד לא התחיל', "The live stream hasn't started yet")],
        ['live stream recording is not available', () => L('השידור הסתיים, וההקלטה שלו לא זמינה באתר', 'The stream is over, and the site has no recording of it')],
        ['live event has ended', () => L('השידור הסתיים', 'The live stream has ended')],
        ['not currently live', () => L('הערוץ לא משדר כרגע', "The channel isn't live right now")],
        ['premieres in', () => L('הסרטון עוד לא שודר (בכורה מתוזמנת)', "This video hasn't premiered yet")],
        ['video unavailable', gone], ['video is unavailable', gone],
        ['has been removed', () => L('הסרטון הוסר', 'The video was removed')],
        ['unsupported url', () => L('האתר או הקישור לא נתמכים', 'This site or link is not supported')],
        ['http error 404', () => L('הדף לא נמצא (שגיאה 404). בדוק שהקישור נכון ושלא נמחק.', "Page not found (error 404). Check that the link is right and wasn't removed.")],
        ['http error 410', () => L('הדף הוסר מהאתר (שגיאה 410).', 'The page was removed from the site (error 410).')],
        ['is not a valid url', () => L('הקישור לא תקין', 'The link is not valid')],
        ['certificate_verify_failed', () => L('בעיית אבטחה בחיבור. VPN, אנטי-וירוס או רשת ארגונית מפריעים לחיבור המאובטח.', 'Secure connection problem. A VPN, antivirus or office network is interfering.')],
        ['requested format is not available', () => L('האיכות שביקשת לא זמינה לסרטון הזה כרגע. נסה רזולוציה או קודק אחרים.', "The requested quality isn't available for this video right now. Try another resolution or codec.")],
        ['nothing was written into output file', () => L('ffmpeg סירב לפקודת ההמרה (לא נכתב כלום לקובץ). זו בעיה ב-YTD ולא ברשת: העתק את יומן ההורדה (כפתור הלוח) ושלח למפתח.', 'ffmpeg refused the conversion (nothing was written to the file). This is a YTD problem, not your network: copy the download log (the clipboard button) and send it to the developer.')],
        ['http error 403', () => L('יוטיוב חסם את ההורדה (שגיאה 403). בדרך כלל עדכון של yt-dlp פותר את זה: הגדרות ← בדוק עדכונים.', 'YouTube blocked the download (error 403). A yt-dlp update usually fixes this: Settings → Check for updates.')],
        ['no space left', () => L('אין מספיק מקום בדיסק. פנה מקום ולחץ על נסה שוב.', 'Not enough disk space. Free some space and press Try again.')],
    ];
    for (const [needle, text] of checks) if (e.includes(needle)) return text();
    const kind = f ?? classify(err, null);
    const byKind = {
        offline: () => L('אין חיבור לאינטרנט. כשהחיבור יחזור, לחץ על נסה שוב.', "No internet connection. Press Try again once you're back online."),
        network: () => L('החיבור נפל שוב ושוב. בדוק את הרשת ונסה שוב.', 'The connection kept dropping. Check your network and try again.'),
        rateLimited: () => L('יוטיוב מגביל כרגע הורדות מהרשת שלך. נסה שוב בעוד כמה דקות.', 'YouTube is limiting downloads from your network right now. Try again in a few minutes.'),
        botCheck: () => L('יוטיוב חושד שזו הורדה אוטומטית וחוסם אותה. התחבר דרך הדפדפן, או נסה שוב מאוחר יותר.', 'YouTube suspects an automated download and is blocking it. Sign in through your browser, or try again later.'),
        auth: () => L('הסרטון דורש התחברות ליוטיוב. בחר דפדפן שמחובר ליוטיוב ונסה שוב.', "This video requires signing in to YouTube. Pick a browser that's signed in to YouTube and try again."),
        cookies: () => L('לא הצלחתי לקרוא את החשבון מהדפדפן. נסה דפדפן אחר, או התחבר מחדש בהגדרות.', "Couldn't read the account from the browser. Try another browser, or sign in again in Settings."),
        blocked: () => L('Windows או האנטי-וירוס לא נתנו ל-yt-dlp לפעול. אשר את YTD באנטי-וירוס ונסה שוב.', "Windows or your antivirus didn't let yt-dlp run. Allow YTD in the antivirus and try again."),
        diskFull: () => L('אין מספיק מקום בדיסק. פנה מקום ולחץ על נסה שוב.', 'Not enough disk space. Free some space and press Try again.'),
        nameTooLong: () => L('שם הקובץ ארוך מדי', 'The file name is too long'),
        folder: () => L('אי אפשר לכתוב לתיקיית ההורדות. בחר תיקייה אחרת.', "Can't write to the downloads folder. Choose another folder."),
        locked: () => L('הקובץ תפוס על ידי תוכנה אחרת (נגן, אנטי-וירוס, סנכרון ענן). סגור אותה ונסה שוב.', 'Another program is holding the file (a player, antivirus, cloud sync). Close it and try again.'),
        convert: () => L('ההמרה ל-H.264 נכשלה. נסה VP9 או AV1, או 1080p ומטה (בלי המרה).', 'Converting to H.264 failed. Try VP9 or AV1, or 1080p and below (no conversion).'),
    };
    byKind.embed = byKind.postprocess = () => L('העיבוד הסופי של הקובץ נכשל. נסה לכבות "הטמע פרטים ותמונת עטיפה" בהגדרות.', 'Finishing the file failed. Try turning off "Embed details and cover art" in Settings.');
    if (byKind[kind]) return byKind[kind]();
    const lines = String(err || '').split('\n').filter(Boolean);
    let line = lines.findLast((l) => l.startsWith('ERROR:')) ?? lines.at(-1) ?? '';
    line = line.replaceAll('ERROR: ', '').replace(/^\[[^\]]+\] [^:]+: /, '');
    if ((f ?? 'extraction') === 'extraction') {
        // nothing in the ladder helped: say so in plain words, keep the technical line for whoever looks into it
        const plain = L('ההורדה נכשלה גם אחרי כמה ניסיונות בדרכים שונות. לרוב זה שינוי בצד של האתר שנפתר בעדכון הבא.',
                        'The download failed even after trying several routes. Usually the site changed something and the next update fixes it.');
        return line ? `${plain} (${line.slice(0, 90)})` : plain;
    }
    return line || L('שגיאה לא ידועה', 'Unknown error');
}
