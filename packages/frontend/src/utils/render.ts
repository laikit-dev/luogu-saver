export const formatDate = (timestamp: string | number | Date) => {
    return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
};

export interface MarkedSegment {
    text: string;
    marked: boolean;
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
