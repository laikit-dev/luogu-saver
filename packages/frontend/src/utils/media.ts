const EDGE_IMAGE_ORIGIN = 'https://img.luogu.me';
const EDGE_ARCHIVE_ENDPOINT = `${EDGE_IMAGE_ORIGIN}/archive`;
const LUOGU_CDN_ORIGIN = 'https://cdn.luogu.com.cn';
const DEFAULT_AVATAR_UID = 3;
const SAFE_LUOGU_UPLOAD_PATH_RE = /^\/upload\/[A-Za-z0-9._/%-]+$/;
const ARCHIVE_SESSION_KEY = 'lgs_archived_img_paths';
const ARCHIVE_SESSION_MAX = 500;
const ARCHIVE_BATCH_MAX = 20;

const inMemoryArchivedPaths = new Set<string>();

function normalizeAvatarUid(uid?: number | string | null): number {
    const parsed = typeof uid === 'string' ? Number.parseInt(uid, 10) : uid;
    if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed <= 0) {
        return DEFAULT_AVATAR_UID;
    }
    return parsed;
}

export function getLuoguAvatarUrl(uid?: number | string | null): string {
    return `${LUOGU_CDN_ORIGIN}/upload/usericon/${normalizeAvatarUid(uid)}.png`;
}

export function getLuoguAvatarFallbackUrl(uid?: number | string | null): string {
    return `${EDGE_IMAGE_ORIGIN}/avatar/${normalizeAvatarUid(uid)}.png`;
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

function parseSafeLuoguUploadPathname(rawUrl: string): string | null {
    if (!rawUrl) return null;
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return null;
    }
    if (
        (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
        parsed.hostname.toLowerCase() !== 'cdn.luogu.com.cn'
    ) {
        return null;
    }
    const pathname = parsed.pathname;
    if (
        !SAFE_LUOGU_UPLOAD_PATH_RE.test(pathname) ||
        pathname.includes('..') ||
        pathname.includes('\\') ||
        pathname.includes('//')
    ) {
        return null;
    }
    return pathname;
}

export function rewriteLuoguImageUrl(rawUrl: string): string {
    const pathname = parseSafeLuoguUploadPathname(rawUrl);
    if (!pathname) return rawUrl;
    return `${EDGE_IMAGE_ORIGIN}/luogu${pathname}`;
}

export function extractLuoguArchivePath(rawUrl: string): string | null {
    const pathname = parseSafeLuoguUploadPathname(rawUrl);
    if (!pathname) return null;
    const relativePath = pathname.slice(1);
    if (relativePath.startsWith('upload/usericon/')) {
        return null;
    }
    return relativePath;
}

function loadArchivedPathSet(): string[] {
    try {
        const raw = sessionStorage.getItem(ARCHIVE_SESSION_KEY);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item): item is string => typeof item === 'string');
    } catch {
        return [];
    }
}

function saveArchivedPathList(paths: string[]): void {
    const trimmed =
        paths.length > ARCHIVE_SESSION_MAX
            ? paths.slice(paths.length - ARCHIVE_SESSION_MAX)
            : paths;
    try {
        sessionStorage.setItem(ARCHIVE_SESSION_KEY, JSON.stringify(trimmed));
    } catch {
        // Ignore storage quota or private-mode failures; in-memory set still deduplicates this tab.
    }
}

export function scheduleLuoguImageArchive(paths: string[]): void {
    if (paths.length === 0 || typeof window === 'undefined') return;

    const stored = loadArchivedPathSet();
    const seen = new Set<string>([...inMemoryArchivedPaths, ...stored]);
    const batch: string[] = [];

    for (const path of paths) {
        if (!path || seen.has(path)) continue;
        seen.add(path);
        inMemoryArchivedPaths.add(path);
        stored.push(path);
        batch.push(path);
        if (batch.length >= ARCHIVE_BATCH_MAX) break;
    }

    if (batch.length === 0) return;
    saveArchivedPathList(stored);

    const dispatchArchive = () => {
        const body = JSON.stringify({ paths: batch });
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
            if (navigator.sendBeacon(EDGE_ARCHIVE_ENDPOINT, body)) {
                return;
            }
        }
        if (typeof fetch === 'function') {
            void fetch(EDGE_ARCHIVE_ENDPOINT, {
                method: 'POST',
                mode: 'no-cors',
                keepalive: true,
                headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
                body
            }).catch(() => {});
        }
    };

    if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => dispatchArchive(), { timeout: 4000 });
    } else {
        window.setTimeout(dispatchArchive, 1500);
    }
}
