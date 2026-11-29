import { describe, expect, it } from 'vitest';
import {
    CDN_DISMISS_COOLDOWN_MS,
    CDN_PROBE_COOLDOWN_MS,
    detectActiveCdnLabel,
    detectActiveCdnNode,
    evaluateCdnSwitchRecommendation,
    parseCdnRegionCookie,
    shouldRunSilentCdnProbe
} from './useCdnRegion.ts';
import { CDN_REGION_COOKIE_NAME } from '@/utils/constants.ts';

describe('useCdnRegion helpers', () => {
    it('parses valid cn and global cookie values and defaults invalid/absent to auto', () => {
        expect(parseCdnRegionCookie('')).toBe('auto');
        expect(parseCdnRegionCookie(`foo=bar; ${CDN_REGION_COOKIE_NAME}=cn; baz=1`)).toBe('cn');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=global`)).toBe('global');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=other`)).toBe('auto');
        expect(parseCdnRegionCookie(`other_${CDN_REGION_COOKIE_NAME}=cn`)).toBe('auto');
    });

    it('detects active CDN node and label from loaded asset URLs', () => {
        expect(
            detectActiveCdnNode(['https://assets-global.luogu.me/luogu-saver/assets/index-abc.js'])
        ).toBe('global');
        expect(
            detectActiveCdnNode(['https://lgs-cdn.cn-nb1.rains3.com/luogu-saver/assets/index.js'])
        ).toBe('cn');
        expect(detectActiveCdnNode(['https://www.luogu.me/assets/index.js'])).toBeNull();

        expect(
            detectActiveCdnLabel(['https://assets-global.luogu.me/luogu-saver/assets/index-abc.js'])
        ).toBe('海外（Cloudflare R2）');
        expect(
            detectActiveCdnLabel(['https://lgs-cdn.cn-nb1.rains3.com/luogu-saver/assets/index.js'])
        ).toBe('国内（雨云 ROS）');
        expect(detectActiveCdnLabel(['https://www.luogu.me/assets/index.js'])).toBe('当前源站');
    });

    it('evaluates switch recommendations conservatively without flapping on fast connections', () => {
        // Fast current node never suggests switching even if alternate is slightly faster.
        expect(evaluateCdnSwitchRecommendation('cn', { cnMs: 45, globalMs: 18 })).toBeNull();

        // Small improvement below 120ms / 35% threshold does not trigger prompt.
        expect(evaluateCdnSwitchRecommendation('cn', { cnMs: 210, globalMs: 145 })).toBeNull();

        // Significant improvement triggers switch suggestion.
        expect(evaluateCdnSwitchRecommendation('cn', { cnMs: 290, globalMs: 52 })).toEqual({
            current: 'cn',
            recommended: 'global',
            currentMs: 290,
            recommendedMs: 52
        });

        // Timeout on current node recommends fast alternate.
        expect(evaluateCdnSwitchRecommendation('global', { cnMs: 65, globalMs: null })).toEqual({
            current: 'global',
            recommended: 'cn',
            currentMs: null,
            recommendedMs: 65
        });

        // Both failed or alternate too slow does not recommend switching.
        expect(evaluateCdnSwitchRecommendation('cn', { cnMs: null, globalMs: null })).toBeNull();
        expect(evaluateCdnSwitchRecommendation('cn', { cnMs: null, globalMs: 2100 })).toBeNull();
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
