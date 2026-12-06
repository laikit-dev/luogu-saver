import { computed, ref } from 'vue';
import { CDN_PROBE_STORAGE_KEY, CDN_REGION_COOKIE_NAME } from '@/utils/constants.ts';

export type CdnNodeId = 'vercel' | 'r2';
export type CdnRegionPreference = 'auto' | CdnNodeId;

export type CdnRegionOption = {
    label: string;
    value: CdnRegionPreference;
};

export interface CdnProbeLatencyResult {
    vercelMs: number | null;
    r2Ms: number | null;
    probedAt: number;
}

export interface CdnProbeStoredState {
    lastProbedAt: number | null;
    dismissedUntil: number | null;
}

export interface CdnSwitchRecommendation {
    current: CdnNodeId;
    recommended: CdnNodeId;
    currentMs: number | null;
    recommendedMs: number;
}

export const CDN_PROBE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const CDN_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_PROBE_TIMEOUT_MS = 4000;

export const CDN_PROBE_ENDPOINTS: Record<CdnNodeId, string> = {
    vercel: '/favicon.svg',
    r2: 'https://assets-global.luogu.me/luogu-saver/favicon.svg'
};

export const CDN_REGION_OPTIONS: readonly CdnRegionOption[] = [
    { label: '默认（Vercel Edge）', value: 'auto' },
    { label: '备用（Cloudflare R2）', value: 'r2' }
];

const CDN_NODE_SHORT_LABELS: Record<CdnNodeId, string> = {
    vercel: 'Vercel Edge',
    r2: 'Cloudflare R2'
};

export function getCdnNodeShortLabel(node: CdnNodeId): string {
    return CDN_NODE_SHORT_LABELS[node];
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseCdnRegionCookie(cookieString: string): CdnRegionPreference {
    if (!cookieString) return 'auto';
    const match = cookieString.match(
        new RegExp(`(?:^|;\\s*)${escapeRegExp(CDN_REGION_COOKIE_NAME)}=(r2|global)(?:;|$)`)
    );
    if (!match?.[1]) return 'auto';
    return 'r2';
}

export function detectActiveCdnNode(urls: readonly string[]): CdnNodeId | null {
    if (urls.some(url => url.includes('assets-global.luogu.me'))) {
        return 'r2';
    }
    if (urls.length > 0) {
        return 'vercel';
    }
    return null;
}

export function detectActiveCdnLabel(urls: readonly string[]): string {
    const node = detectActiveCdnNode(urls);
    if (node === 'r2') return '备用（Cloudflare R2）';
    if (node === 'vercel') return '默认（Vercel Edge）';
    return '当前源站';
}

function collectLoadedDocumentUrls(): string[] {
    if (typeof document === 'undefined') return [];
    const urls: string[] = [];
    for (const el of document.querySelectorAll<HTMLScriptElement>('script[src]')) {
        if (el.src) urls.push(el.src);
    }
    for (const el of document.querySelectorAll<HTMLLinkElement>('link[href]')) {
        if (el.href) urls.push(el.href);
    }
    return urls;
}

export function writeCdnRegionCookie(value: CdnRegionPreference) {
    if (typeof document === 'undefined') return;
    const secureFlag =
        typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
    if (value === 'auto') {
        document.cookie = `${CDN_REGION_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${secureFlag}`;
        return;
    }
    document.cookie = `${CDN_REGION_COOKIE_NAME}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secureFlag}`;
}

export function readCdnProbeState(): CdnProbeStoredState {
    if (typeof localStorage === 'undefined') {
        return { lastProbedAt: null, dismissedUntil: null };
    }
    try {
        const raw = localStorage.getItem(CDN_PROBE_STORAGE_KEY);
        if (!raw) return { lastProbedAt: null, dismissedUntil: null };
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') {
            return { lastProbedAt: null, dismissedUntil: null };
        }
        const candidate = parsed as Record<string, unknown>;
        return {
            lastProbedAt:
                typeof candidate.lastProbedAt === 'number' &&
                Number.isFinite(candidate.lastProbedAt)
                    ? candidate.lastProbedAt
                    : null,
            dismissedUntil:
                typeof candidate.dismissedUntil === 'number' &&
                Number.isFinite(candidate.dismissedUntil)
                    ? candidate.dismissedUntil
                    : null
        };
    } catch {
        return { lastProbedAt: null, dismissedUntil: null };
    }
}

function writeCdnProbeState(state: CdnProbeStoredState) {
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem(CDN_PROBE_STORAGE_KEY, JSON.stringify(state));
    } catch {
        // Ignore storage write errors (e.g. private browsing quota).
    }
}

export function recordCdnProbeRun(now: number = Date.now()): CdnProbeStoredState {
    const next: CdnProbeStoredState = {
        ...readCdnProbeState(),
        lastProbedAt: now
    };
    writeCdnProbeState(next);
    return next;
}

export function dismissCdnSuggestion(now: number = Date.now()): CdnProbeStoredState {
    const next: CdnProbeStoredState = {
        lastProbedAt: readCdnProbeState().lastProbedAt ?? now,
        dismissedUntil: now + CDN_DISMISS_COOLDOWN_MS
    };
    writeCdnProbeState(next);
    return next;
}

export function shouldRunSilentCdnProbe(
    state: CdnProbeStoredState,
    now: number = Date.now()
): boolean {
    if (state.dismissedUntil !== null && now < state.dismissedUntil) {
        return false;
    }
    if (state.lastProbedAt !== null && now - state.lastProbedAt < CDN_PROBE_COOLDOWN_MS) {
        return false;
    }
    return true;
}

export function evaluateCdnSwitchRecommendation(
    current: CdnNodeId,
    result: { vercelMs: number | null; r2Ms: number | null }
): CdnSwitchRecommendation | null {
    const recommended: CdnNodeId = current === 'vercel' ? 'r2' : 'vercel';
    const currentMs = current === 'vercel' ? result.vercelMs : result.r2Ms;
    const alternateMs = recommended === 'vercel' ? result.vercelMs : result.r2Ms;

    if (alternateMs === null) return null;

    if (currentMs === null) {
        return alternateMs < 1500
            ? { current, recommended, currentMs: null, recommendedMs: alternateMs }
            : null;
    }

    if (currentMs >= 180 && currentMs - alternateMs >= 120 && alternateMs <= currentMs * 0.65) {
        return { current, recommended, currentMs, recommendedMs: alternateMs };
    }

    return null;
}

async function measureEndpointRtt(url: string, timeoutMs: number): Promise<number | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    const sep = url.includes('?') ? '&' : '?';
    const probeUrl = `${url}${sep}probe=${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const start = performance.now();
    try {
        await fetch(probeUrl, {
            method: 'GET',
            mode: 'no-cors',
            cache: 'no-store',
            credentials: 'omit',
            signal: controller.signal
        });
        return Math.max(1, Math.round(performance.now() - start));
    } catch {
        return null;
    } finally {
        window.clearTimeout(timer);
    }
}

/**
 * Runs a two-pass latency check (warm-up TCP/TLS connection first, then parallel RTT measurement)
 * against both CDN endpoints using tiny 608-byte `favicon.svg` payloads.
 */
export async function probeCdnLatencies(options?: {
    timeoutMs?: number;
}): Promise<CdnProbeLatencyResult> {
    const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    await Promise.all([
        measureEndpointRtt(CDN_PROBE_ENDPOINTS.vercel, timeoutMs),
        measureEndpointRtt(CDN_PROBE_ENDPOINTS.r2, timeoutMs)
    ]);

    const [vercelMs, r2Ms] = await Promise.all([
        measureEndpointRtt(CDN_PROBE_ENDPOINTS.vercel, timeoutMs),
        measureEndpointRtt(CDN_PROBE_ENDPOINTS.r2, timeoutMs)
    ]);

    return {
        vercelMs,
        r2Ms,
        probedAt: Date.now()
    };
}

export function useCdnRegion() {
    const cdnRegion = ref<CdnRegionPreference>(
        typeof document !== 'undefined' ? parseCdnRegionCookie(document.cookie) : 'auto'
    );

    const activeCdnNode = computed(() => detectActiveCdnNode(collectLoadedDocumentUrls()));
    const activeCdnLabel = computed(() => detectActiveCdnLabel(collectLoadedDocumentUrls()));

    const setCdnRegion = (next: CdnRegionPreference) => {
        cdnRegion.value = next;
        writeCdnRegionCookie(next);
    };

    return {
        cdnRegion,
        cdnRegionOptions: [...CDN_REGION_OPTIONS],
        activeCdnNode,
        activeCdnLabel,
        setCdnRegion
    };
}
