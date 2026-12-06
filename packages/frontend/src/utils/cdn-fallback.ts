import type { Router } from 'vue-router';
import { detectActiveCdnNode, type CdnNodeId } from '@/composables/useCdnRegion.ts';
import { CDN_REGION_COOKIE_NAME } from '@/utils/constants.ts';

export const CDN_FALLBACK_STORAGE_KEY = 'lgs_cdn_fallback_state';
export const CDN_FALLBACK_WINDOW_MS = 2 * 60 * 1000;
export const CDN_FALLBACK_PRIORITY: readonly CdnNodeId[] = ['vercel', 'cn', 'r2'];

const VALID_NODES = new Set<CdnNodeId>(CDN_FALLBACK_PRIORITY);
const CHUNK_ERROR_RE =
    /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Loading (?:CSS )?chunk/i;

export interface CdnFallbackState {
    tried: CdnNodeId[];
    ts: number;
    switchedFrom?: CdnNodeId;
    switchedTo?: CdnNodeId;
    notified?: boolean;
}

export interface CdnFallbackNotice {
    from: CdnNodeId;
    to: CdnNodeId;
}

declare global {
    interface Window {
        __lgsRemoveEarlyCdnFallback?: () => void;
    }
}

let switching = false;

export function resetCdnFallbackLockForTesting(): void {
    switching = false;
}

export function detectAssetUrlCdnNode(url: string, pageOrigin?: string): CdnNodeId | null {
    if (!url) return null;
    if (url.includes('lgs-cdn.cn-nb1.rains3.com/luogu-saver/assets/')) {
        return 'cn';
    }
    if (url.includes('assets-global.luogu.me/luogu-saver/assets/')) {
        return 'r2';
    }
    if (url.includes('assets-vercel.luogu.me/assets/') || url.startsWith('/assets/')) {
        return 'vercel';
    }
    if (pageOrigin && url.startsWith(`${pageOrigin}/assets/`)) {
        return 'vercel';
    }
    return null;
}

export function isChunkLoadError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const candidate = error as { name?: unknown; message?: unknown };
    if (candidate.name === 'ChunkLoadError') return true;
    return typeof candidate.message === 'string' && CHUNK_ERROR_RE.test(candidate.message);
}

export function selectNextFallbackNode(
    current: CdnNodeId,
    tried: readonly CdnNodeId[]
): CdnNodeId | null {
    const attempted = new Set<CdnNodeId>([...tried, current]);
    for (const candidate of CDN_FALLBACK_PRIORITY) {
        if (!attempted.has(candidate)) {
            return candidate;
        }
    }
    return null;
}

function normalizeNode(value: unknown): CdnNodeId | undefined {
    return typeof value === 'string' && VALID_NODES.has(value as CdnNodeId)
        ? (value as CdnNodeId)
        : undefined;
}

export function readCdnFallbackState(now: number = Date.now()): CdnFallbackState {
    if (typeof sessionStorage === 'undefined') {
        return { tried: [], ts: now };
    }
    try {
        const raw = sessionStorage.getItem(CDN_FALLBACK_STORAGE_KEY);
        if (!raw) return { tried: [], ts: now };
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') {
            return { tried: [], ts: now };
        }
        const candidate = parsed as Record<string, unknown>;
        const ts =
            typeof candidate.ts === 'number' && Number.isFinite(candidate.ts) ? candidate.ts : 0;
        if (!ts || now - ts > CDN_FALLBACK_WINDOW_MS) {
            return { tried: [], ts: now };
        }
        const tried = Array.isArray(candidate.tried)
            ? candidate.tried.filter(
                  (item): item is CdnNodeId =>
                      typeof item === 'string' && VALID_NODES.has(item as CdnNodeId)
              )
            : [];
        return {
            tried,
            ts,
            switchedFrom: normalizeNode(candidate.switchedFrom),
            switchedTo: normalizeNode(candidate.switchedTo),
            notified: candidate.notified === true
        };
    } catch {
        return { tried: [], ts: now };
    }
}

function writeCdnFallbackState(state: CdnFallbackState): void {
    if (typeof sessionStorage === 'undefined') return;
    try {
        sessionStorage.setItem(CDN_FALLBACK_STORAGE_KEY, JSON.stringify(state));
    } catch {
        // Ignore sessionStorage errors (e.g. private browsing restrictions).
    }
}

export function writeSessionCdnCookie(node: CdnNodeId): void {
    if (typeof document === 'undefined') return;
    const secureFlag =
        typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${CDN_REGION_COOKIE_NAME}=${node}; Path=/; SameSite=Lax${secureFlag}`;
}

export function triggerCdnFallback(
    failedNode: CdnNodeId,
    now: number = Date.now()
): CdnNodeId | null {
    if (switching) return null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return null;
    }

    const state = readCdnFallbackState(now);
    const next = selectNextFallbackNode(failedNode, state.tried);
    if (!next) return null;

    switching = true;
    writeCdnFallbackState({
        tried: [...new Set<CdnNodeId>([...state.tried, failedNode])],
        ts: now,
        switchedFrom: failedNode,
        switchedTo: next,
        notified: false
    });
    writeSessionCdnCookie(next);
    if (typeof window !== 'undefined') {
        window.location.reload();
    }
    return next;
}

export function consumeCdnFallbackNotice(now: number = Date.now()): CdnFallbackNotice | null {
    const state = readCdnFallbackState(now);
    if (!state.switchedFrom || !state.switchedTo || state.notified) {
        return null;
    }
    writeCdnFallbackState({
        ...state,
        notified: true
    });
    return {
        from: state.switchedFrom,
        to: state.switchedTo
    };
}

function detectCurrentActiveCdnNode(): CdnNodeId {
    if (typeof document === 'undefined') return 'vercel';
    const urls: string[] = [];
    for (const el of document.querySelectorAll<HTMLScriptElement>('script[src]')) {
        if (el.src) urls.push(el.src);
    }
    for (const el of document.querySelectorAll<HTMLLinkElement>('link[href]')) {
        if (el.href) urls.push(el.href);
    }
    return detectActiveCdnNode(urls) ?? 'vercel';
}

export function installCdnFallbackHandlers(router: Router): void {
    if (typeof window === 'undefined') return;

    // Hand off from the pre-boot inline listener so asset errors are never processed twice.
    window.__lgsRemoveEarlyCdnFallback?.();

    window.addEventListener('vite:preloadError', event => {
        const switchedTo = triggerCdnFallback(detectCurrentActiveCdnNode());
        if (switchedTo) {
            event.preventDefault();
        }
    });

    router.onError(error => {
        if (!isChunkLoadError(error)) return;
        triggerCdnFallback(detectCurrentActiveCdnNode());
    });

    window.addEventListener(
        'error',
        event => {
            const target = event.target;
            let url = '';
            if (target instanceof HTMLScriptElement) {
                url = target.src;
            } else if (
                target instanceof HTMLLinkElement &&
                (target.rel === 'stylesheet' || target.rel === 'modulepreload')
            ) {
                url = target.href;
            }
            if (!url) return;
            const node = detectAssetUrlCdnNode(url, window.location.origin);
            if (!node) return;
            triggerCdnFallback(node);
        },
        true
    );
}
