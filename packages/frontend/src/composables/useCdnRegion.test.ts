import { describe, expect, it } from 'vitest';
import { detectActiveCdnLabel, parseCdnRegionCookie } from './useCdnRegion.ts';
import { CDN_REGION_COOKIE_NAME } from '@/utils/constants.ts';

describe('useCdnRegion helpers', () => {
    it('parses valid cn and global cookie values and defaults invalid/absent to auto', () => {
        expect(parseCdnRegionCookie('')).toBe('auto');
        expect(parseCdnRegionCookie(`foo=bar; ${CDN_REGION_COOKIE_NAME}=cn; baz=1`)).toBe('cn');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=global`)).toBe('global');
        expect(parseCdnRegionCookie(`${CDN_REGION_COOKIE_NAME}=other`)).toBe('auto');
        expect(parseCdnRegionCookie(`other_${CDN_REGION_COOKIE_NAME}=cn`)).toBe('auto');
    });

    it('detects active CDN source label from loaded asset URLs', () => {
        expect(
            detectActiveCdnLabel(['https://assets-global.luogu.me/luogu-saver/assets/index-abc.js'])
        ).toBe('海外（Cloudflare R2）');
        expect(
            detectActiveCdnLabel(['https://lgs-cdn.cn-nb1.rains3.com/luogu-saver/assets/index.js'])
        ).toBe('国内（雨云 ROS）');
        expect(detectActiveCdnLabel(['https://www.luogu.me/assets/index.js'])).toBe('当前源站');
    });
});
