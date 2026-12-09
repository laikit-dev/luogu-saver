import { Context, Next } from 'koa';

const PUBLIC_EDGE_CACHE_EXACT_PATHS = new Set([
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

const PUBLIC_EDGE_CACHE_PREFIXES = [
    '/article/query/',
    '/article/relevant/',
    '/article/history/',
    '/article/comments/',
    '/paste/query/',
    '/user/query/',
    '/user/archive/',
    '/theme-presets'
];

function isPublicEdgeCachePath(path: string): boolean {
    if (PUBLIC_EDGE_CACHE_EXACT_PATHS.has(path)) {
        return true;
    }
    return PUBLIC_EDGE_CACHE_PREFIXES.some(prefix => path.startsWith(prefix));
}

function hasSuccessEnvelopeCode(body: unknown): boolean {
    if (typeof body === 'string') {
        return body.startsWith('{"code":200,');
    }
    if (body && typeof body === 'object' && !Array.isArray(body)) {
        return (body as { code?: unknown }).code === 200;
    }
    return false;
}

export function isPublicEdgeCacheable(ctx: Context): boolean {
    if (ctx.method !== 'GET') return false;
    if (ctx.get('authorization')) return false;
    if (!isPublicEdgeCachePath(ctx.path)) return false;
    if (ctx.status !== 200) return false;
    return hasSuccessEnvelopeCode(ctx.body);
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
        ctx.set(
            'Vercel-CDN-Cache-Control',
            isPublicEdgeCacheable(ctx)
                ? 'public, s-maxage=60, stale-while-revalidate=30'
                : 'private, no-store'
        );
    }
};
