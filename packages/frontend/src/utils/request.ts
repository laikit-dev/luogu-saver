import axios, { isAxiosError } from 'axios';
import { getDeviceId } from '@/utils/device-id.ts';
import { API_BASE_URL } from '@/utils/api-base-url.ts';
import { authToken, currentAuthState, currentRole, type CurrentAuthState } from '@/utils/auth.ts';
import { hasRole, UserRole } from '@/utils/permissions.ts';
import { trackingAllowed } from '@/utils/tracking-consent.ts';
import { i18n, translateBackendKey } from '@/i18n';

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

export interface BackendMessagePayload {
    message?: unknown;
    messageKey?: unknown;
    messageParams?: unknown;
    info?: unknown;
    infoKey?: unknown;
    infoParams?: unknown;
}

function normalizeParams(raw: unknown): Record<string, string | number> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const result: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(raw)) {
        if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) {
            result[key] = value;
        }
    }
    return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Resolves a backend API response or workflow task message into the active UI locale.
 * Prefers `messageKey` / `infoKey` via `vue-i18n`, falling back to raw `message` / `info`.
 */
export function resolveBackendMessage(
    payload: BackendMessagePayload | null | undefined,
    fallback: string
): string {
    if (payload) {
        const key =
            typeof payload.messageKey === 'string'
                ? payload.messageKey
                : typeof payload.infoKey === 'string'
                  ? payload.infoKey
                  : undefined;
        const params = normalizeParams(payload.messageParams ?? payload.infoParams);
        const translated = translateBackendKey(key, params);
        if (translated) return translated;

        const rawMessage =
            typeof payload.message === 'string' && payload.message.trim()
                ? payload.message.trim()
                : typeof payload.info === 'string' && payload.info.trim()
                  ? payload.info.trim()
                  : undefined;
        if (rawMessage) return rawMessage;
    }
    return fallback;
}

/**
 * User-facing message for a rejected `apiFetch` call.
 *
 * Returns specific timeout/network wording for transport errors, prefers localized backend
 * `messageKey` or explicit backend/thrown messages when available, and falls back to `fallback`.
 */
export function requestErrorMessage(error: unknown, fallback: string): string {
    if (isAxiosError(error)) {
        if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
            return i18n.global.t('common.status.timeout');
        }
        if (!error.response) return i18n.global.t('common.status.networkError');
        return resolveBackendMessage(
            error.response.data as BackendMessagePayload | undefined,
            fallback
        );
    }
    if (error instanceof Error && error.message.trim()) {
        return error.message.trim();
    }
    return fallback;
}
