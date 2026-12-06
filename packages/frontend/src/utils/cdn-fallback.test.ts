import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CDN_REGION_COOKIE_NAME } from '@/utils/constants.ts';
import {
    CDN_FALLBACK_WINDOW_MS,
    consumeCdnFallbackNotice,
    detectAssetUrlCdnNode,
    isChunkLoadError,
    readCdnFallbackState,
    resetCdnFallbackLockForTesting,
    selectNextFallbackNode,
    triggerCdnFallback
} from './cdn-fallback.ts';

function createMemoryStorage(): Storage {
    const store = new Map<string, string>();
    return {
        get length() {
            return store.size;
        },
        clear() {
            store.clear();
        },
        getItem(key: string) {
            return store.get(key) ?? null;
        },
        key(index: number) {
            return [...store.keys()][index] ?? null;
        },
        removeItem(key: string) {
            store.delete(key);
        },
        setItem(key: string, value: string) {
            store.set(key, value);
        }
    };
}

describe('cdn-fallback', () => {
    let cookieWrites: string[] = [];
    let reloadMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        resetCdnFallbackLockForTesting();
        cookieWrites = [];
        reloadMock = vi.fn();

        vi.stubGlobal('sessionStorage', createMemoryStorage());
        vi.stubGlobal('navigator', { onLine: true });
        vi.stubGlobal('document', {
            get cookie() {
                return cookieWrites[cookieWrites.length - 1] ?? '';
            },
            set cookie(val: string) {
                cookieWrites.push(val);
            }
        });
        vi.stubGlobal('window', {
            location: {
                protocol: 'https:',
                origin: 'https://www.luogu.me',
                reload: reloadMock
            }
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        resetCdnFallbackLockForTesting();
    });

    it('falls back between vercel and cn first, then r2 last', () => {
        expect(selectNextFallbackNode('cn', [])).toBe('vercel');
        expect(selectNextFallbackNode('vercel', ['cn'])).toBe('r2');
        expect(selectNextFallbackNode('r2', ['cn', 'vercel'])).toBeNull();

        expect(selectNextFallbackNode('vercel', [])).toBe('cn');
        expect(selectNextFallbackNode('cn', ['vercel'])).toBe('r2');
        expect(selectNextFallbackNode('r2', ['vercel', 'cn'])).toBeNull();

        expect(selectNextFallbackNode('r2', [])).toBe('vercel');
        expect(selectNextFallbackNode('vercel', ['r2'])).toBe('cn');
        expect(selectNextFallbackNode('cn', ['r2', 'vercel'])).toBeNull();
    });

    it('matches only first-party static asset URLs and ignores third-party scripts', () => {
        expect(
            detectAssetUrlCdnNode('https://lgs-cdn.cn-nb1.rains3.com/luogu-saver/assets/index.js')
        ).toBe('cn');
        expect(
            detectAssetUrlCdnNode('https://assets-global.luogu.me/luogu-saver/assets/index.js')
        ).toBe('r2');
        expect(
            detectAssetUrlCdnNode('https://www.luogu.me/assets/index.js', 'https://www.luogu.me')
        ).toBe('vercel');
        expect(detectAssetUrlCdnNode('/assets/HomeView-abc.js')).toBe('vercel');

        expect(
            detectAssetUrlCdnNode('https://analytics.lailai.one/script.js', 'https://www.luogu.me')
        ).toBeNull();
        expect(
            detectAssetUrlCdnNode(
                'https://static.cloudflareinsights.com/beacon.min.js',
                'https://www.luogu.me'
            )
        ).toBeNull();
        expect(
            detectAssetUrlCdnNode('https://www.luogu.me/favicon.svg', 'https://www.luogu.me')
        ).toBeNull();
    });

    it('detects dynamic import and chunk load errors only', () => {
        expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module'))).toBe(
            true
        );
        expect(
            isChunkLoadError(
                new TypeError('error loading dynamically imported module: /assets/a.js')
            )
        ).toBe(true);
        expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true);
        expect(isChunkLoadError({ name: 'ChunkLoadError', message: 'timeout' })).toBe(true);

        expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
        expect(isChunkLoadError(null)).toBe(false);
    });

    it('writes a session cookie, reloads, enforces loop limits, and consumes notice once', () => {
        const now = 1_700_000_000_000;

        // Offline skips fallback.
        vi.stubGlobal('navigator', { onLine: false });
        expect(triggerCdnFallback('cn', now)).toBeNull();
        expect(reloadMock).not.toHaveBeenCalled();

        // Online switches cn -> vercel.
        vi.stubGlobal('navigator', { onLine: true });
        expect(triggerCdnFallback('cn', now)).toBe('vercel');
        expect(reloadMock).toHaveBeenCalledTimes(1);
        expect(cookieWrites[0]).toBe(
            `${CDN_REGION_COOKIE_NAME}=vercel; Path=/; SameSite=Lax; Secure`
        );
        expect(cookieWrites[0]).not.toContain('Max-Age');

        // Same-tick duplicate trigger is blocked by lock.
        expect(triggerCdnFallback('cn', now + 10)).toBeNull();

        // Next page load consumes notice once.
        expect(consumeCdnFallbackNotice(now + 100)).toEqual({ from: 'cn', to: 'vercel' });
        expect(consumeCdnFallbackNotice(now + 100)).toBeNull();

        // Second failure in new page switches vercel -> r2, then third failure stops.
        resetCdnFallbackLockForTesting();
        expect(triggerCdnFallback('vercel', now + 200)).toBe('r2');
        expect(cookieWrites[1]).toBe(`${CDN_REGION_COOKIE_NAME}=r2; Path=/; SameSite=Lax; Secure`);

        resetCdnFallbackLockForTesting();
        expect(triggerCdnFallback('r2', now + 300)).toBeNull();

        // After 2-minute window expires, state resets cleanly.
        expect(readCdnFallbackState(now + 300 + CDN_FALLBACK_WINDOW_MS + 1).tried).toEqual([]);
    });
});
