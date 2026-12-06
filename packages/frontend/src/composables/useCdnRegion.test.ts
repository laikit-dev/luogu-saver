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
    it('parses valid cn, vercel, r2, and legacy global cookie values', () => {
        expect(parseCdnRegionCookie('')).toBe('auto');
        expect(parseCdnRegionCookie(`foo=bar; ${CDN_REGION_COOKIE_NAME}=cn; baz=1`)).toBe('cn');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=vercel`)).toBe('vercel');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=r2`)).toBe('r2');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=global`)).toBe('r2');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=other`)).toBe('auto');
        expect(parseCdnRegionCookie(`other_${CDN_REGION_COOKIE_NAME}=cn`)).toBe('auto');
    });

    it('detects active CDN node and label from loaded asset URLs', () => {
        expect(detectActiveCdnNode(['https://assets-vercel.luogu.me/assets/index-abc.js'])).toBe(
            'vercel'
        );
        expect(
            detectActiveCdnNode(['https://assets-global.luogu.me/luogu-saver/assets/index-abc.js'])
        ).toBe('r2');
        expect(
            detectActiveCdnNode(['https://lgs-cdn.cn-nb1.rains3.com/luogu-saver/assets/index.js'])
        ).toBe('cn');
        expect(detectActiveCdnNode(['https://www.luogu.me/assets/index.js'])).toBeNull();

        expect(detectActiveCdnLabel(['https://assets-vercel.luogu.me/assets/index-abc.js'])).toBe(
            '海外（Vercel Edge）'
        );
        expect(
            detectActiveCdnLabel(['https://assets-global.luogu.me/luogu-saver/assets/index-abc.js'])
        ).toBe('海外（Cloudflare R2）');
        expect(
            detectActiveCdnLabel(['https://lgs-cdn.cn-nb1.rains3.com/luogu-saver/assets/index.js'])
        ).toBe('国内（雨云 ROS）');
        expect(detectActiveCdnLabel(['https://www.luogu.me/assets/index.js'])).toBe('当前源站');

        expect(getCdnNodeShortLabel('cn')).toBe('国内');
        expect(getCdnNodeShortLabel('vercel')).toBe('Vercel');
        expect(getCdnNodeShortLabel('r2')).toBe('Cloudflare R2');
    });

    it('evaluates switch recommendations conservatively across 3 nodes without flapping', () => {
        // Fast current node never suggests switching even if alternates are slightly faster.
        expect(
            evaluateCdnSwitchRecommendation('cn', { cnMs: 45, vercelMs: 18, r2Ms: 22 })
        ).toBeNull();

        // Small improvement below 120ms / 35% threshold does not trigger prompt.
        expect(
            evaluateCdnSwitchRecommendation('cn', { cnMs: 210, vercelMs: 145, r2Ms: 160 })
        ).toBeNull();

        // Picks the fastest alternate node when improvement meets threshold.
        expect(
            evaluateCdnSwitchRecommendation('cn', { cnMs: 290, vercelMs: 45, r2Ms: 80 })
        ).toEqual({
            current: 'cn',
            recommended: 'vercel',
            currentMs: 290,
            recommendedMs: 45
        });

        // Prefers Vercel over R2 on equal overseas latencies.
        expect(
            evaluateCdnSwitchRecommendation('cn', { cnMs: 320, vercelMs: 60, r2Ms: 60 })
        ).toEqual({
            current: 'cn',
            recommended: 'vercel',
            currentMs: 320,
            recommendedMs: 60
        });

        // Recommends R2 when R2 is faster than both current node and Vercel.
        expect(
            evaluateCdnSwitchRecommendation('cn', { cnMs: 300, vercelMs: 180, r2Ms: 55 })
        ).toEqual({
            current: 'cn',
            recommended: 'r2',
            currentMs: 300,
            recommendedMs: 55
        });

        // Timeout on current node recommends fast alternate.
        expect(
            evaluateCdnSwitchRecommendation('vercel', { cnMs: 65, vercelMs: null, r2Ms: 120 })
        ).toEqual({
            current: 'vercel',
            recommended: 'cn',
            currentMs: null,
            recommendedMs: 65
        });

        // All failed or alternates too slow does not recommend switching.
        expect(
            evaluateCdnSwitchRecommendation('cn', { cnMs: null, vercelMs: null, r2Ms: null })
        ).toBeNull();
        expect(
            evaluateCdnSwitchRecommendation('cn', { cnMs: null, vercelMs: 2100, r2Ms: 1800 })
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
