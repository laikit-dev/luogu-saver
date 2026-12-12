import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context } from 'koa';
import { getClientIp } from '../src/middlewares/client-ip';
import { responseHelper } from '../src/middlewares/response';

function createMockContext(options: {
    method?: string;
    path?: string;
    ip?: string;
    headers?: Record<string, string>;
    query?: Record<string, string>;
}): Context {
    const normalizedHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(options.headers ?? {})) {
        normalizedHeaders[key.toLowerCase()] = value;
    }
    const responseHeaders: Record<string, string> = {};
    const ctx = {
        method: options.method ?? 'GET',
        path: options.path ?? '/article/count',
        ip: options.ip ?? '10.0.0.1',
        query: options.query ?? {},
        status: 404,
        body: undefined as unknown,
        type: '',
        get(name: string) {
            return normalizedHeaders[name.toLowerCase()] ?? '';
        },
        set(name: string, value: string) {
            responseHeaders[name.toLowerCase()] = value;
        },
        app: {
            emit: vi.fn()
        },
        _responseHeaders: responseHeaders
    };
    return ctx as unknown as Context;
}

describe('getClientIp with VERCEL_PROXY_SECRET verification', () => {
    const originalSecret = process.env.VERCEL_PROXY_SECRET;

    beforeEach(() => {
        delete process.env.VERCEL_PROXY_SECRET;
    });

    afterEach(() => {
        if (originalSecret === undefined) {
            delete process.env.VERCEL_PROXY_SECRET;
        } else {
            process.env.VERCEL_PROXY_SECRET = originalSecret;
        }
    });

    it('returns ctx.ip and ignores forwarded headers when secret is unset, missing, or mismatched', () => {
        const spoofedCtx = createMockContext({
            ip: '172.68.1.1',
            headers: {
                'x-vercel-proxy-secret': 'secret-value',
                'x-vercel-forwarded-for': '203.0.113.9',
                'x-forwarded-for': '203.0.113.10'
            }
        });
        expect(getClientIp(spoofedCtx)).toBe('172.68.1.1');

        process.env.VERCEL_PROXY_SECRET = 'secret-value';
        const missingHeaderCtx = createMockContext({
            ip: '172.68.1.2',
            headers: {
                'x-vercel-forwarded-for': '203.0.113.9'
            }
        });
        expect(getClientIp(missingHeaderCtx)).toBe('172.68.1.2');

        const wrongSecretCtx = createMockContext({
            ip: '172.68.1.3',
            headers: {
                'x-vercel-proxy-secret': 'wrong-secret',
                'x-vercel-forwarded-for': '203.0.113.9'
            }
        });
        expect(getClientIp(wrongSecretCtx)).toBe('172.68.1.3');
    });

    it('extracts first valid IP from x-vercel-forwarded-for or x-forwarded-for when secret matches', () => {
        process.env.VERCEL_PROXY_SECRET = 'shared-proxy-secret';

        const vercelIpCtx = createMockContext({
            ip: '172.68.1.1',
            headers: {
                'x-vercel-proxy-secret': 'shared-proxy-secret',
                'x-vercel-forwarded-for': 'invalid, ::ffff:198.51.100.42, 10.0.0.2',
                'x-forwarded-for': '203.0.113.8'
            }
        });
        expect(getClientIp(vercelIpCtx)).toBe('198.51.100.42');

        const fallbackXffCtx = createMockContext({
            ip: '172.68.1.1',
            headers: {
                'x-vercel-proxy-secret': 'shared-proxy-secret',
                'x-vercel-forwarded-for': 'not-an-ip',
                'x-forwarded-for': '2001:db8::1, 172.68.1.1'
            }
        });
        expect(getClientIp(fallbackXffCtx)).toBe('2001:db8::1');

        const noValidForwardedCtx = createMockContext({
            ip: '172.68.1.1',
            headers: {
                'x-vercel-proxy-secret': 'shared-proxy-secret',
                'x-vercel-forwarded-for': 'bad-value'
            }
        });
        expect(getClientIp(noValidForwardedCtx)).toBe('172.68.1.1');
    });
});

describe('responseHelper Vercel-CDN-Cache-Control header', () => {
    it('sets tiered edge cache headers on unauthenticated allowlisted GET responses with code 200', async () => {
        for (const path of ['/notification/current', '/article/count', '/theme-presets']) {
            const ctx = createMockContext({ method: 'GET', path });
            await responseHelper(ctx, async () => {
                ctx.success({ ok: true });
            });
            expect((ctx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
                'public, s-maxage=300, stale-while-revalidate=300'
            );
        }

        for (const path of [
            '/article/query/abc12345',
            '/archive/user/549357/stats',
            '/user/history/549357',
            '/user/history/549357/2'
        ]) {
            const ctx = createMockContext({ method: 'GET', path });
            await responseHelper(ctx, async () => {
                ctx.success({ ok: true });
            });
            expect((ctx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
                'public, s-maxage=120, stale-while-revalidate=120'
            );
        }

        const ctxRawJson = createMockContext({ method: 'GET', path: '/article/recent' });
        await responseHelper(ctxRawJson, async () => {
            ctxRawJson.successJson('{"code":200,"message":"Success","data":[]}');
        });
        expect((ctxRawJson as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
            'public, s-maxage=60, stale-while-revalidate=60'
        );
    });

    it('sets private, no-store on authenticated, failed, non-GET, or non-allowlisted responses', async () => {
        const authCtx = createMockContext({
            method: 'GET',
            path: '/notification/current',
            headers: { authorization: 'Bearer tok' }
        });
        await responseHelper(authCtx, async () => {
            authCtx.success([]);
        });
        expect((authCtx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
            'private, no-store'
        );

        const settingsCtx = createMockContext({
            method: 'GET',
            path: '/user/history/549357/settings'
        });
        await responseHelper(settingsCtx, async () => {
            settingsCtx.success({ enabled: true });
        });
        expect((settingsCtx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
            'private, no-store'
        );

        const userQueryCtx = createMockContext({
            method: 'GET',
            path: '/user/query/549357'
        });
        await responseHelper(userQueryCtx, async () => {
            userQueryCtx.success({ id: 549357, profileStale: true, profileRefreshTaskId: 't1' });
        });
        expect((userQueryCtx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
            'private, no-store'
        );

        const cacheBustCtx = createMockContext({
            method: 'GET',
            path: '/article/query/abc12345',
            query: { _t: '1700000000000' }
        });
        await responseHelper(cacheBustCtx, async () => {
            cacheBustCtx.success({ id: 'abc12345' });
        });
        expect((cacheBustCtx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
            'private, no-store'
        );

        const failCtx = createMockContext({ method: 'GET', path: '/article/query/abc12345' });
        await responseHelper(failCtx, async () => {
            failCtx.fail(403, 'Deleted');
        });
        expect((failCtx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
            'private, no-store'
        );

        const rateLimitedCtx = createMockContext({ method: 'GET', path: '/judgement' });
        await responseHelper(rateLimitedCtx, async () => {
            rateLimitedCtx.fail(429, 'Too Many Requests');
        });
        expect((rateLimitedCtx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
            'private, no-store'
        );

        const privateRouteCtx = createMockContext({ method: 'GET', path: '/auth/me' });
        await responseHelper(privateRouteCtx, async () => {
            privateRouteCtx.success({ id: 1 });
        });
        expect((privateRouteCtx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
            'private, no-store'
        );

        const postCtx = createMockContext({ method: 'POST', path: '/article/save' });
        await responseHelper(postCtx, async () => {
            postCtx.success({ ok: true });
        });
        expect((postCtx as any)._responseHeaders['vercel-cdn-cache-control']).toBe(
            'private, no-store'
        );
    });
});
