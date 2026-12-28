// Keep the plain text contract separate from the original LRC cues.
const timeCode = /\[(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g;
const wordCode = /<\d{1,4}:[0-5]\d(?:[.:]\d{1,3})?>/g;
const header = /^\[(?:ar|al|ti|by|length|au|re|ve|offset|id|tool|language):.*\]$/i;

export function recordingInfo(doc) {
    const seconds = Number(doc?.duration);
    const durationMs = seconds > 0 && seconds <= 86400 ? Math.round(seconds * 1000) : undefined;
    const result = { durationMs, hasSyncedLyrics: false };
    const raw = doc?.syncedLyrics;
    if (typeof raw !== 'string' || !raw || raw.length > 100_000 || raw.includes('\0')) return result;
    const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    // Multiple tags per line and repeated choruses are legal LRC. Empty timed lines
    // mark instrumental breaks and must be kept, but don't count as sung verses.
    let cues = 0;
    for (const line of text.split('\n')) {
        if (line.length > 4096) return result;
        const matches = line.matchAll(timeCode);
        const content = line.replace(timeCode, '').replace(wordCode, '').trim();
        if (!content) continue;
        for (const [, minutes, seconds, fraction = ''] of matches) {
            const ms = (+minutes * 60 + +seconds) * 1000 + Number(fraction.padEnd(3, '0'));
            if (durationMs && ms > durationMs + 2500) return result;
            if (++cues > 4096) return result;
        }
    }
    if (!cues) return result;
    return { durationMs, hasSyncedLyrics: true, syncedLyrics: text };
}

export function stripCues(raw) {
    return String(raw || '').split(/\r?\n/).filter(line => !header.test(line.trim()))
        .map(line => line.replace(timeCode, '').replace(wordCode, '').trim()).join('\n');
}
