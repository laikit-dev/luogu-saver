import { Context, Next } from 'koa';

const EDGE_CACHE_PRIVATE = 'private, no-store';
const EDGE_CACHE_LONG = 'public, s-maxage=300, stale-while-revalidate=300';
const EDGE_CACHE_MEDIUM = 'public, s-maxage=120, stale-while-revalidate=120';
const EDGE_CACHE_SHORT = 'public, s-maxage=60, stale-while-revalidate=60';

const LONG_EXACT_PATHS = new Set([
    '/announcement/current',
    '/advertisement/current',
    '/notification/current',
    '/article/count',
    '/paste/count',
    '/stats/overview'
]);

const LONG_PREFIXES = ['/theme-presets'];

const MEDIUM_PREFIXES = [
    '/article/query/',
    '/article/relevant/',
    '/article/history/',
    '/paste/query/',
    '/archive/user/'
];

const PUBLIC_USER_HISTORY_PATTERN = /^\/user\/history\/\d+(?:\/\d+)?$/;

const SHORT_EXACT_PATHS = new Set([
    '/article/recent',
    '/search/articles',
    '/judgement',
    '/judgement/stats',
    '/judgement/logs',
    '/stats/queues'
]);

const SHORT_PREFIXES = ['/article/comments/'];

function hasSuccessEnvelopeCode(body: unknown): boolean {
    if (typeof body === 'string') {
        return body.startsWith('{"code":200,');
    }
    if (body && typeof body === 'object' && !Array.isArray(body)) {
        return (body as { code?: unknown }).code === 200;
    }
    return false;
}

export function getVercelEdgeCacheControl(ctx: Context): string {
    if (ctx.method !== 'GET') return EDGE_CACHE_PRIVATE;
    if (ctx.get('authorization')) return EDGE_CACHE_PRIVATE;
    if (ctx.query?._t !== undefined) return EDGE_CACHE_PRIVATE;
    if (ctx.status !== 200 || !hasSuccessEnvelopeCode(ctx.body)) return EDGE_CACHE_PRIVATE;

    const path = ctx.path;
    if (LONG_EXACT_PATHS.has(path) || LONG_PREFIXES.some(prefix => path.startsWith(prefix))) {
        return EDGE_CACHE_LONG;
    }
    if (
        MEDIUM_PREFIXES.some(prefix => path.startsWith(prefix)) ||
        PUBLIC_USER_HISTORY_PATTERN.test(path)
    ) {
        return EDGE_CACHE_MEDIUM;
    }
    if (SHORT_EXACT_PATHS.has(path) || SHORT_PREFIXES.some(prefix => path.startsWith(prefix))) {
        return EDGE_CACHE_SHORT;
    }
    return EDGE_CACHE_PRIVATE;
}

export function isPublicEdgeCacheable(ctx: Context): boolean {
    return getVercelEdgeCacheControl(ctx) !== EDGE_CACHE_PRIVATE;
}

export const responseHelper = async (ctx: Context, next: Next) => {
    ctx.success = (data: unknown = null, msg: string = 'Success') => {
        ctx.status = 200;
        ctx.body = {
            code: 200,
            message: msg,
            data
        };
    };
    ctx.successJson = (rawJson: string) => {
        ctx.status = 200;
        ctx.type = 'application/json; charset=utf-8';
        ctx.body = rawJson;
    };
    ctx.fail = (code: number, msg: string, data: unknown = null) => {
        ctx.status = 200;
        const normalized = String(msg ?? '')
            .replace(/\s+/g, ' ')
            .trim();
        ctx.body = {
            code,
            message: normalized || 'Unknown error',
            data
        };
    };
    try {
        await next();
        if (ctx.status === 404 && !ctx.body) {
            ctx.fail(404, 'Not Found');
        }
    } catch (err) {
        const error: Error & { status?: number } =
            err instanceof Error ? err : new Error(String(err));
        const status = error.status || 500;
        ctx.fail(status, error.message || 'Internal Server Error');
        if (status >= 500) ctx.app.emit('error', err, ctx);
    } finally {
        if (!ctx.response?.get?.('Vercel-CDN-Cache-Control')) {
            ctx.set('Vercel-CDN-Cache-Control', getVercelEdgeCacheControl(ctx));
        }
    }
};
