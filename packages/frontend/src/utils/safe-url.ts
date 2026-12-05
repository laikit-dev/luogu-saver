export function isSafeHttpUrl(
    value: string | null | undefined,
    options: { allowRelative?: boolean; allowMailto?: boolean } = {}
): boolean {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (options.allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
        return true;
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return true;
        if (options.allowMailto && parsed.protocol === 'mailto:') return true;
        return false;
    } catch {
        return false;
    }
}
