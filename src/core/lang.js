// Interface language: Hebrew or English. One flag per process (main and each window keep their own copy in step).
export const Lang = { hebrew: true };

/// `setting`: "system", "he" or "en"; `system`: the system's preferred language tag.
export function resolveLang(setting, system) {
    if (setting === 'he') return true;
    if (setting === 'en') return false;
    return (system || 'en').toLowerCase().startsWith('he');
}

export function L(he, en) { return Lang.hebrew ? he : en; }

/// Keeps a left-to-right fragment (a path, a time range) in order inside Hebrew text.
export const ltr = (s) => `\u2066${s}\u2069`;
