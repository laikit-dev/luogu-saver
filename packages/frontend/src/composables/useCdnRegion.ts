import { computed, ref } from 'vue';
import { CDN_REGION_COOKIE_NAME } from '@/utils/constants.ts';

export type CdnRegionPreference = 'auto' | 'cn' | 'global';

export type CdnRegionOption = {
    label: string;
    value: CdnRegionPreference;
};

export const CDN_REGION_OPTIONS: readonly CdnRegionOption[] = [
    { label: '自动匹配', value: 'auto' },
    { label: '国内（雨云 ROS）', value: 'cn' },
    { label: '海外（Cloudflare R2）', value: 'global' }
];

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseCdnRegionCookie(cookieString: string): CdnRegionPreference {
    if (!cookieString) return 'auto';
    const match = cookieString.match(
        new RegExp(`(?:^|;\\s*)${escapeRegExp(CDN_REGION_COOKIE_NAME)}=(cn|global)(?:;|$)`)
    );
    if (!match?.[1]) return 'auto';
    return match[1] as 'cn' | 'global';
}

export function detectActiveCdnLabel(urls: readonly string[]): string {
    if (urls.some(url => url.includes('assets-global.luogu.me'))) {
        return '海外（Cloudflare R2）';
    }
    if (urls.some(url => url.includes('rains3.com'))) {
        return '国内（雨云 ROS）';
    }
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

export function useCdnRegion() {
    const cdnRegion = ref<CdnRegionPreference>(
        typeof document !== 'undefined' ? parseCdnRegionCookie(document.cookie) : 'auto'
    );

    const activeCdnLabel = computed(() => detectActiveCdnLabel(collectLoadedDocumentUrls()));

    const setCdnRegion = (next: CdnRegionPreference) => {
        cdnRegion.value = next;
        writeCdnRegionCookie(next);
    };

    return {
        cdnRegion,
        cdnRegionOptions: [...CDN_REGION_OPTIONS],
        activeCdnLabel,
        setCdnRegion
    };
}
