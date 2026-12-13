const EDGE_IMAGE_ORIGIN = 'https://img.luogu.me';
const LUOGU_CDN_ORIGIN = 'https://cdn.luogu.com.cn';
const DEFAULT_AVATAR_UID = 3;
const SAFE_LUOGU_UPLOAD_PATH_RE = /^\/upload\/[A-Za-z0-9._/%-]+$/;

function normalizeAvatarUid(uid?: number | string | null): number {
    const parsed = typeof uid === 'string' ? Number.parseInt(uid, 10) : uid;
    if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed <= 0) {
        return DEFAULT_AVATAR_UID;
    }
    return parsed;
}

export function getLuoguAvatarUrl(uid?: number | string | null): string {
    return `${EDGE_IMAGE_ORIGIN}/avatar/${normalizeAvatarUid(uid)}.png`;
}

export function getLuoguAvatarFallbackUrl(uid?: number | string | null): string {
    return `${LUOGU_CDN_ORIGIN}/upload/usericon/${normalizeAvatarUid(uid)}.png`;
}

export function handleLuoguAvatarError(
    uid: number | string | null | undefined,
    event: Event
): void {
    const img = event.target as HTMLImageElement | null;
    if (!img) return;
    if (img.dataset.lgsFallbackApplied !== '1') {
        img.dataset.lgsFallbackApplied = '1';
        img.src = getLuoguAvatarFallbackUrl(uid);
        return;
    }
    img.style.display = 'none';
}

export function rewriteLuoguImageUrl(rawUrl: string): string {
    if (!rawUrl) return rawUrl;
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return rawUrl;
    }
    if (
        (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
        parsed.hostname.toLowerCase() !== 'cdn.luogu.com.cn'
    ) {
        return rawUrl;
    }
    const pathname = parsed.pathname;
    if (
        !SAFE_LUOGU_UPLOAD_PATH_RE.test(pathname) ||
        pathname.includes('..') ||
        pathname.includes('\\') ||
        pathname.includes('//')
    ) {
        return rawUrl;
    }
    return `${EDGE_IMAGE_ORIGIN}/luogu${pathname}`;
}
