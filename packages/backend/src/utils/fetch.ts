import { C3vkMode } from '@/shared/c3vk';
import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import { config } from '@/config';
import { logger } from '@/lib/logger';
import { UnrecoverableError } from 'bullmq';
import {
    getTorAxiosConfig,
    isNative429TorOnly,
    markNative429TorOnly,
    rotateTorExitIp
} from '@/utils/tor';

export interface LuoguHttpErrorMeta {
    errorCode?: number;
    errorMessage?: string;
    errorType?: string;
}

export class LuoguHttpError extends UnrecoverableError {
    public readonly status: number;
    public readonly errorCode?: number;
    public readonly errorMessage?: string;
    public readonly errorType?: string;

    constructor(status: number, message: string, meta: LuoguHttpErrorMeta = {}) {
        super(message);
        this.name = 'LuoguHttpError';
        this.status = status;
        this.errorCode = meta.errorCode;
        this.errorMessage = meta.errorMessage;
        this.errorType = meta.errorType;
    }
}

function extractLuoguErrorMeta(raw: unknown): LuoguHttpErrorMeta {
    let parsed: unknown = raw;
    if (typeof parsed === 'string') {
        try {
            parsed = JSON.parse(parsed);
        } catch {
            return {};
        }
    }
    if (!parsed || typeof parsed !== 'object') return {};

    const payload = (parsed as { data?: unknown }).data;
    if (!payload || typeof payload !== 'object') return {};

    const record = payload as Record<string, unknown>;
    const meta: LuoguHttpErrorMeta = {};
    if (typeof record.errorCode === 'number' && Number.isFinite(record.errorCode)) {
        meta.errorCode = record.errorCode;
    }
    if (typeof record.errorMessage === 'string' && record.errorMessage.trim()) {
        meta.errorMessage = record.errorMessage.trim();
    }
    if (typeof record.errorType === 'string' && record.errorType.trim()) {
        meta.errorType = record.errorType.trim();
    }
    return meta;
}

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/98.0.4758.102 Safari/537.36 LGS-Crawler/1.0.0';

const axiosConfig: AxiosRequestConfig = {
    maxRedirects: 0,
    validateStatus: () => true
};

const RETRIABLE_ERROR_CODES = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET']);

function isRetriableRequestError(err: any): boolean {
    return RETRIABLE_ERROR_CODES.has(err?.code) || String(err?.message || '').includes('timeout');
}

function handleRequestError(err: any): never {
    if (isRetriableRequestError(err))
        throw new Error('Network timeout or connection error: ' + err.code);
    throw new UnrecoverableError(err.message || 'Unknown network error');
}

function serializeCookieJar(jar: Record<string, string>): string | undefined {
    const entries = Object.entries(jar);
    return entries.length > 0 ? entries.map(([k, v]) => `${k}=${v}`).join('; ') : undefined;
}

function mergeSetCookie(response: AxiosResponse, jar: Record<string, string>) {
    const setCookie: string[] | undefined = response.headers['set-cookie'];
    if (!setCookie) return;
    for (const cookieStr of setCookie) {
        const [cookiePair] = cookieStr.split(';');
        const eqIdx = cookiePair.indexOf('=');
        if (eqIdx > 0) {
            jar[cookiePair.slice(0, eqIdx)] = cookiePair.slice(eqIdx + 1);
        }
    }
}

async function httpGet(
    url: string,
    baseHeaders: Record<string, string>,
    cookieJar: Record<string, string>,
    timeout: number,
    transportConfig: AxiosRequestConfig = {}
): Promise<AxiosResponse> {
    const cookieHeader = serializeCookieJar(cookieJar);
    const headers = cookieHeader ? { ...baseHeaders, Cookie: cookieHeader } : baseHeaders;
    try {
        return await axios.get(url, {
            ...axiosConfig,
            ...transportConfig,
            headers,
            timeout
        });
    } catch (err: any) {
        handleRequestError(err);
    }
}

async function requestLuoguOnce(
    url: string,
    mode: C3vkMode,
    baseHeaders: Record<string, string>,
    cookieJar: Record<string, string>,
    timeout: number,
    transportConfig: AxiosRequestConfig = {}
): Promise<AxiosResponse> {
    let resp = await httpGet(url, baseHeaders, cookieJar, timeout, transportConfig);

    if (mode === C3vkMode.LEGACY && typeof resp.data === 'string') {
        const match = resp.data.match(/C3VK=([a-zA-Z0-9]+);/);
        if (match) {
            const nextJar = { ...cookieJar, C3VK: match[1] };
            logger.debug({ url, c3vk: match[1] }, 'Detected Legacy C3VK token, retrying request');
            resp = await httpGet(url, baseHeaders, nextJar, timeout, transportConfig);
        }
    } else if (mode === C3vkMode.MODERN && resp.status === 302 && resp.headers.location) {
        mergeSetCookie(resp, cookieJar);
        logger.debug(
            { url, location: resp.headers.location, status: resp.status },
            'Detected New C3VK redirect, merging cookies and retrying'
        );
        resp = await httpGet(url, baseHeaders, cookieJar, timeout, transportConfig);
    }

    return resp;
}

async function requestViaTorWithRotation(
    url: string,
    mode: C3vkMode,
    baseHeaders: Record<string, string>,
    cookieJar: Record<string, string>,
    timeout: number
): Promise<AxiosResponse> {
    const torTransportConfig = getTorAxiosConfig();
    try {
        const resp = await requestLuoguOnce(
            url,
            mode,
            baseHeaders,
            cookieJar,
            timeout,
            torTransportConfig
        );
        if (resp.status !== 429) return resp;

        logger.warn({ url, status: resp.status }, 'Tor request was rate limited, rotating exit IP');
    } catch (error) {
        if (error instanceof UnrecoverableError) throw error;
        logger.warn({ error, url }, 'Tor request failed, rotating exit IP');
    }

    try {
        await rotateTorExitIp();
    } catch (error) {
        logger.warn({ error }, 'Failed to rotate Tor exit IP before retry');
    }

    return await requestLuoguOnce(url, mode, baseHeaders, cookieJar, timeout, torTransportConfig);
}

/**
 * Fetch a page with C3VK handling.
 * @param url URL to fetch
 * @param mode C3VK mode
 * @param cookie Cookie object
 * @returns Page content as parsed JSON
 */
export async function fetch(
    url: string,
    mode: C3vkMode,
    cookie?: Record<string, string>
): Promise<any> {
    const timeout = config.network.timeout;
    const baseHeaders: Record<string, string> = {
        'User-Agent': USER_AGENT,
        Accept: 'application/json; charset=UTF-8',
        'x-luogu-type': 'content-only',
        'x-lentille-request': 'content-only'
    };
    const cookieJar: Record<string, string> = cookie ? { ...cookie } : {};

    logger.debug({ url, mode }, 'Fetching the page');
    let resp: AxiosResponse;
    if (await isNative429TorOnly()) {
        logger.debug({ url }, 'Fetching the page through Tor due to native 429 marker');
        resp = await requestViaTorWithRotation(url, mode, baseHeaders, cookieJar, timeout);
    } else {
        let fallbackToTor = false;
        try {
            resp = await requestLuoguOnce(url, mode, baseHeaders, cookieJar, timeout);
            if (resp.status === 429 && config.network.tor.enabled) {
                await markNative429TorOnly();
                logger.warn(
                    { url, status: resp.status },
                    'Native request was rate limited, falling back to Tor'
                );
                fallbackToTor = true;
            }
        } catch (error) {
            if (!config.network.tor.enabled || error instanceof UnrecoverableError) throw error;
            logger.warn({ error, url }, 'Native request failed, falling back to Tor');
            fallbackToTor = true;
            resp = undefined as unknown as AxiosResponse;
        }
        if (fallbackToTor) {
            resp = await requestViaTorWithRotation(url, mode, baseHeaders, cookieJar, timeout);
        }
    }

    logger.debug({ url, status: resp.status }, 'Page fetch completed');
    if (resp.status === 401 || resp.status === 403 || resp.status === 429) {
        const meta = extractLuoguErrorMeta(resp.data);
        if (resp.status === 401) {
            logger.warn(
                { url, cookie: serializeCookieJar(cookieJar), ...meta },
                "Can't fetch the page. Is the cookie expired? Received 401 Unauthorized."
            );
            throw new LuoguHttpError(401, 'Unauthorized fetch', meta);
        }
        logger.warn(
            { url, status: resp.status, ...meta },
            `Access to the page is blocked. Received ${resp.status} status.`
        );
        throw new LuoguHttpError(resp.status, `Access blocked with code ${resp.status}`, meta);
    }
    const data = resp.data;
    try {
        return typeof data === 'string' ? JSON.parse(data) : data;
    } catch {
        throw new UnrecoverableError('Failed to parse response JSON');
    }
}
