import { describe, expect, it } from 'vitest';
import {
    CDN_DISMISS_COOLDOWN_MS,
    CDN_PROBE_COOLDOWN_MS,
    detectActiveCdnLabel,
    detectActiveCdnNode,
    evaluateCdnSwitchRecommendation,
    getCdnNodeShortLabel,
    parseCdnRegionCookie,
    shouldRunSilentCdnProbe
} from './useCdnRegion.ts';
import { CDN_REGION_COOKIE_NAME } from '@/utils/constants.ts';

describe('useCdnRegion helpers', () => {
    it('parses valid r2/global cookie values and maps legacy or invalid values to auto', () => {
        expect(parseCdnRegionCookie('')).toBe('auto');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=r2`)).toBe('r2');
        expect(parseCdnRegionCookie(`foo=bar; ${CDN_REGION_COOKIE_NAME}=global; baz=1`)).toBe('r2');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=cn`)).toBe('auto');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=vercel`)).toBe('auto');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=other`)).toBe('auto');
        expect(parseCdnRegionCookie(`other_${CDN_REGION_COOKIE_NAME}=r2`)).toBe('auto');
    });

    it('detects active CDN node and label from loaded asset URLs', () => {
        expect(
            detectActiveCdnNode(['https://assets-global.luogu.me/luogu-saver/assets/index-abc.js'])
        ).toBe('r2');
        expect(detectActiveCdnNode(['https://www.luogu.me/assets/index-abc.js'])).toBe('vercel');
        expect(detectActiveCdnNode(['https://assets-vercel.luogu.me/assets/index.js'])).toBe(
            'vercel'
        );
        expect(detectActiveCdnNode([])).toBeNull();

        expect(
            detectActiveCdnLabel(['https://assets-global.luogu.me/luogu-saver/assets/index-abc.js'])
        ).toBe('备用（Cloudflare R2）');
        expect(detectActiveCdnLabel(['https://www.luogu.me/assets/index-abc.js'])).toBe(
            '默认（Vercel Edge）'
        );
        expect(detectActiveCdnLabel([])).toBe('当前源站');

        expect(getCdnNodeShortLabel('vercel')).toBe('Vercel Edge');
        expect(getCdnNodeShortLabel('r2')).toBe('Cloudflare R2');
    });

    it('evaluates switch recommendations conservatively between Vercel Edge and R2', () => {
        // Fast current node never suggests switching even if alternate is slightly faster.
        expect(evaluateCdnSwitchRecommendation('vercel', { vercelMs: 45, r2Ms: 18 })).toBeNull();

        // Small improvement below 120ms / 35% threshold does not trigger prompt.
        expect(evaluateCdnSwitchRecommendation('vercel', { vercelMs: 210, r2Ms: 145 })).toBeNull();

        // Significant improvement triggers switch suggestion to R2.
        expect(evaluateCdnSwitchRecommendation('vercel', { vercelMs: 290, r2Ms: 52 })).toEqual({
            current: 'vercel',
            recommended: 'r2',
            currentMs: 290,
            recommendedMs: 52
        });

        // Timeout on R2 recommends fast Vercel Edge.
        expect(evaluateCdnSwitchRecommendation('r2', { vercelMs: 65, r2Ms: null })).toEqual({
            current: 'r2',
            recommended: 'vercel',
            currentMs: null,
            recommendedMs: 65
        });

        // Both failed or alternate too slow does not recommend switching.
        expect(
            evaluateCdnSwitchRecommendation('vercel', { vercelMs: null, r2Ms: null })
        ).toBeNull();
        expect(
            evaluateCdnSwitchRecommendation('vercel', { vercelMs: null, r2Ms: 2100 })
        ).toBeNull();
    });

    it('enforces 24h probe cooldown and 7d dismiss cooldown', () => {
        const now = 1_700_000_000_000;
        expect(shouldRunSilentCdnProbe({ lastProbedAt: null, dismissedUntil: null }, now)).toBe(
            true
        );
        expect(
            shouldRunSilentCdnProbe(
                { lastProbedAt: now - CDN_PROBE_COOLDOWN_MS + 1000, dismissedUntil: null },
                now
            )
        ).toBe(false);
        expect(
            shouldRunSilentCdnProbe(
                { lastProbedAt: now - CDN_PROBE_COOLDOWN_MS - 1000, dismissedUntil: null },
                now
            )
        ).toBe(true);
        expect(
            shouldRunSilentCdnProbe(
                {
                    lastProbedAt: now - CDN_DISMISS_COOLDOWN_MS,
                    dismissedUntil: now + 60_000
                },
                now
            )
        ).toBe(false);
    });
});
