export const formatDate = (timestamp: string | number | Date) => {
    return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
};

export interface MarkedSegment {
    text: string;
    marked: boolean;
}

export function markMatchingText(text: string, keyword: string): MarkedSegment[] {
    const term = keyword.trim();
    if (!term) return text ? [{ text, marked: false }] : [];

    const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
    const segments: MarkedSegment[] = [];
    let end = 0;
    for (const match of text.matchAll(pattern)) {
        if (match.index > end) {
            segments.push({ text: text.slice(end, match.index), marked: false });
        }
        segments.push({ text: match[0], marked: true });
        end = match.index + match[0].length;
    }
    if (end < text.length) segments.push({ text: text.slice(end), marked: false });
    return segments;
}

export function parseMarkedText(value: string | undefined, fallback: string = ''): MarkedSegment[] {
    const raw = value || fallback;
    if (!raw) return [];

    const segments: MarkedSegment[] = [];
    const pattern = /<mark>([\s\S]*?)<\/mark>/g;
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(raw)) !== null) {
        if (match.index > cursor) {
            segments.push({ text: raw.slice(cursor, match.index), marked: false });
        }
        segments.push({ text: match[1] ?? '', marked: true });
        cursor = pattern.lastIndex;
    }

    if (cursor < raw.length) {
        segments.push({ text: raw.slice(cursor), marked: false });
    }

    return segments;
}
