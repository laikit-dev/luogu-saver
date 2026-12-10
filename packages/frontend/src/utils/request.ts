import axios, { isAxiosError } from 'axios';
import { getDeviceId } from '@/utils/device-id.ts';
import { API_BASE_URL } from '@/utils/api-base-url.ts';
import { authToken, currentAuthState, currentRole, type CurrentAuthState } from '@/utils/auth.ts';
import { hasRole, UserRole } from '@/utils/permissions.ts';
import { trackingAllowed } from '@/utils/tracking-consent.ts';

const PUBLIC_UNAUTH_EXACT_PATHS = new Set([
    '/announcement/current',
    '/advertisement/current',
    '/article/count',
    '/paste/count',
    '/stats/overview',
    '/stats/queues',
    '/article/recent',
    '/search/articles',
    '/judgement',
    '/judgement/stats',
    '/judgement/logs'
]);

const PUBLIC_UNAUTH_PREFIXES = [
    '/article/comments/',
    '/archive/user/',
    '/user/query/',
    '/theme-presets'
];

const PUBLIC_USER_HISTORY_PATTERN = /^\/user\/history\/\d+(?:\/\d+)?$/;

const MODERATOR_DIFF_READ_PREFIXES = [
    '/article/query/',
    '/article/relevant/',
    '/article/history/',
    '/paste/query/'
];

function extractRequestPathname(url: string | undefined): string {
    if (!url) return '/';
    const withoutOrigin = url.replace(/^https?:\/\/[^/?#]+/i, '');
    const pathname = withoutOrigin.split(/[?#]/, 1)[0] || '/';
    return pathname.startsWith('/') ? pathname : `/${pathname}`;
}

/**
 * Determines whether the `Authorization` header should be attached to an outgoing API request.
 *
 * Strictly public GET endpoints omit `Authorization` for all users so shared edge caches apply,
 * while endpoints where moderators/admins can view deleted items only omit `Authorization` once
 * auth state is hydrated and confirmed below `UserRole.MODERATOR`.
 */
export function shouldAttachAuthHeader(
    method: string | undefined,
    url: string | undefined,
    authState: CurrentAuthState,
    role: number | null | undefined
): boolean {
    if ((method || 'get').toUpperCase() !== 'GET') {
        return true;
    }

    const pathname = extractRequestPathname(url);
    if (
        PUBLIC_UNAUTH_EXACT_PATHS.has(pathname) ||
        PUBLIC_UNAUTH_PREFIXES.some(prefix => pathname.startsWith(prefix)) ||
        PUBLIC_USER_HISTORY_PATTERN.test(pathname)
    ) {
        return false;
    }

    if (MODERATOR_DIFF_READ_PREFIXES.some(prefix => pathname.startsWith(prefix))) {
        return !(authState === 'ready' && !hasRole(role, UserRole.MODERATOR));
    }

    return true;
}

export const apiFetch = axios.create({
    baseURL: API_BASE_URL,
    timeout: 30000
});

apiFetch.interceptors.request.use(config => {
    if (
        authToken.value &&
        shouldAttachAuthHeader(config.method, config.url, currentAuthState.value, currentRole.value)
    ) {
        config.headers['Authorization'] = `Bearer ${authToken.value}`;
    }

    if (trackingAllowed.value) {
        config.headers['X-Consent-Tracking'] = 'true';
        config.headers['X-Device-ID'] = getDeviceId();
    } else {
        config.headers['X-Consent-Tracking'] = 'false';
    }
    return config;
});

apiFetch.interceptors.response.use(response => response.data);

/**
 * User-facing message for a rejected `apiFetch` call.
 *
 * Returns specific timeout/network wording for transport errors, prefers explicit backend or thrown
 * error messages when available, and falls back to `fallback` for raw Axios HTTP errors.
 */
export function requestErrorMessage(error: unknown, fallback: string): string {
    if (isAxiosError(error)) {
        if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
            return '请求超时，请稍后重试';
        }
        if (!error.response) return '网络连接失败，请检查网络';
        const responseMessage = (error.response.data as { message?: unknown } | undefined)?.message;
        if (typeof responseMessage === 'string' && responseMessage.trim()) {
            return responseMessage.trim();
        }
        return fallback;
    }
    if (error instanceof Error && error.message.trim()) {
        return error.message.trim();
    }
    return fallback;
}
