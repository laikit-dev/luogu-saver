import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context } from 'koa';

const mocks = vi.hoisted(() => ({
    redisGet: vi.fn(),
    redisSet: vi.fn(),
    articleQuery: vi.fn(),
    getArticleCount: vi.fn(),
    getRecentArticles: vi.fn(),
    getArticleById: vi.fn(),
    getPasteCount: vi.fn(),
    getPasteById: vi.fn(),
    getRelevantArticle: vi.fn(),
    getUserById: vi.fn(),
    articlesForUser: vi.fn(),
    loggerWarn: vi.fn(),
    loggerError: vi.fn()
}));

vi.mock('@/lib/redis', () => ({
    redisClient: {
        get: mocks.redisGet,
        set: mocks.redisSet
    }
}));

vi.mock('@/lib/logger', () => ({
    logger: {
        warn: mocks.loggerWarn,
        error: mocks.loggerError,
        debug: vi.fn(),
        info: vi.fn()
    }
}));

vi.mock('@/entities/article', () => ({ Article: {} }));

vi.mock('@/services/helpers/repository.helper', () => ({
    getServiceRepository: () => ({
        query: mocks.articleQuery
    })
}));

vi.mock('@/services/article.service', () => ({
    ArticleService: {
        getArticleCount: mocks.getArticleCount,
        getRecentArticles: mocks.getRecentArticles,
        getArticleById: mocks.getArticleById
    }
}));

vi.mock('@/services/paste.service', () => ({
    PasteService: {
        getPasteCount: mocks.getPasteCount,
        getPasteById: mocks.getPasteById
    }
}));

vi.mock('@/services/recommendation.service', () => ({
    RecommendationService: {
        getRelevantArticle: mocks.getRelevantArticle
    }
}));

vi.mock('@/services/user.service', () => ({
    UserService: {
        getUserById: mocks.getUserById
    }
}));

vi.mock('@/services/user-timeline.service', () => ({
    UserTimelineService: {
        articlesForUser: mocks.articlesForUser
    }
}));

import {
    SeoService,
    renderMarkdownToSemanticHtml,
    serializeJsonLd
} from '../src/services/seo.service';
import { responseHelper } from '../src/middlewares/response';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.redisGet.mockResolvedValue(null);
    mocks.redisSet.mockResolvedValue('OK');
});

describe('SeoService sitemaps', () => {
    it('builds sharded sitemap index and static sitemap cleanly', async () => {
        mocks.getArticleCount.mockResolvedValue(45_001);
        const indexXml = await SeoService.getSitemapIndexXml();
        expect(indexXml).toContain('https://www.luogu.me/sitemap-static.xml');
        expect(indexXml).toContain('https://www.luogu.me/sitemap-articles-1.xml');
        expect(indexXml).toContain('https://www.luogu.me/sitemap-articles-2.xml');
        expect(indexXml).toContain('https://www.luogu.me/sitemap-articles-3.xml');
        expect(indexXml).not.toContain('sitemap-articles-4.xml');

        const staticXml = SeoService.getStaticSitemapXml();
        expect(staticXml).toContain('https://www.luogu.me/</loc>');
        expect(staticXml).toContain('https://www.luogu.me/plaza</loc>');
        expect(staticXml).toContain('https://www.luogu.me/judgement</loc>');
    });

    it('renders article shard XML with YYYY-MM-DD lastmod, skips Redis storage, and deduplicates in-flight queries', async () => {
        mocks.articleQuery.mockResolvedValue([
            { id: 'abc123&', updated_at: new Date('2026-12-10T00:00:00Z') }
        ]);
        const shardXml = await SeoService.getArticlesSitemapXml(1);
        expect(shardXml).toContain('<loc>https://www.luogu.me/article/abc123&amp;</loc>');
        expect(shardXml).toContain('<lastmod>2026-12-10</lastmod>');
        expect(mocks.redisGet).not.toHaveBeenCalled();
        expect(mocks.redisSet).not.toHaveBeenCalled();

        let resolveQuery!: (rows: Array<{ id: string; updated_at: Date | string }>) => void;
        mocks.articleQuery.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    resolveQuery = resolve;
                })
        );
        const firstCall = SeoService.getArticlesSitemapXml(3);
        const secondCall = SeoService.getArticlesSitemapXml(3);
        expect(mocks.articleQuery).toHaveBeenCalledTimes(2);
        resolveQuery([{ id: 'concurrent1', updated_at: '2026-12-11T12:34:56Z' }]);
        const [firstXml, secondXml] = await Promise.all([firstCall, secondCall]);
        expect(firstXml).toBe(secondXml);
        expect(firstXml).toContain('<lastmod>2026-12-11</lastmod>');

        expect(await SeoService.getArticlesSitemapXml(0)).toBeNull();
        expect(await SeoService.getArticlesSitemapXml(501)).toBeNull();

        mocks.articleQuery.mockResolvedValue([]);
        expect(await SeoService.getArticlesSitemapXml(2)).toBeNull();
    });
});

describe('SeoService semantic SSR and XSS safety', () => {
    it('enriches solution titles, embeds JSON-LD safely, and returns real 404/410 status codes', async () => {
        expect(serializeJsonLd({ text: '</script><img onerror=alert(1)>' })).not.toContain(
            '</script>'
        );
        const renderedMd = renderMarkdownToSemanticHtml('# Title\n\n<script>alert(1)</script>');
        expect(renderedMd).toContain('<h1>Title</h1>');
        expect(renderedMd).not.toContain('<script>');
        expect(renderedMd).toContain('&lt;script&gt;');

        mocks.getArticleById.mockResolvedValueOnce(null);
        const missing = await SeoService.renderArticleHtml('missing1');
        expect(missing.status).toBe(404);
        expect(missing.html).toContain('noindex, nofollow');
        expect(missing.html).not.toContain('og:image');
        expect(missing.html).not.toContain('twitter:card');

        mocks.getArticleById.mockResolvedValueOnce({
            id: 'del12345',
            deleted: true,
            deleteReason: '作者要求删除'
        });
        const deleted = await SeoService.renderArticleHtml('del12345');
        expect(deleted.status).toBe(410);
        expect(deleted.html).toContain('作者要求删除');
        expect(deleted.html).not.toContain('og:image');
        expect(deleted.html).not.toContain('twitter:card');

        mocks.getArticleById.mockResolvedValueOnce({
            id: 'sol12345',
            title: '线段树模板笔记',
            solutionForPid: 'P3372',
            content: '## 思路\n\n```cpp\nint main() { return 0; }\n```',
            summary: '懒标记维护区间和',
            authorId: 42,
            author: { id: 42, name: 'Alice' },
            tags: ['数据结构'],
            deleted: false,
            publishTime: 1700000000,
            createdAt: new Date('2026-12-01T00:00:00Z'),
            updatedAt: new Date('2026-12-02T00:00:00Z')
        });
        mocks.getRelevantArticle.mockResolvedValueOnce([{ id: 'rel11111', title: '树状数组入门' }]);

        const ok = await SeoService.renderArticleHtml('sol12345');
        expect(ok.status).toBe(200);
        expect(ok.html).toContain('<title>线段树模板笔记 - P3372 题解 - 洛谷保存站</title>');
        expect(ok.html).toContain(
            '<link rel="canonical" href="https://www.luogu.me/article/sol12345" />'
        );
        expect(ok.html).toContain(
            '<meta property="og:image" content="https://og.luogu.me/article/sol12345" />'
        );
        expect(ok.html).toContain('<meta property="og:image:width" content="1200" />');
        expect(ok.html).toContain('<meta property="og:image:height" content="630" />');
        expect(ok.html).toContain('<meta name="twitter:card" content="summary_large_image" />');
        expect(ok.html).toContain(
            '<meta name="twitter:image" content="https://og.luogu.me/article/sol12345" />'
        );
        expect(ok.html).toContain('"@type":"TechArticle"');
        expect(ok.html).toContain('"@type":"BreadcrumbList"');
        expect(ok.html).toContain('https://www.luogu.me/article/rel11111');
    });

    it('renders home, paste, and user SSR pages with accurate status codes and OG cards', async () => {
        mocks.getArticleCount.mockResolvedValueOnce(100);
        mocks.getPasteCount.mockResolvedValueOnce(50);
        mocks.getRecentArticles.mockResolvedValueOnce([]);
        const homeHtml = await SeoService.renderHomeHtml();
        expect(homeHtml).toContain(
            '<meta property="og:image" content="https://og.luogu.me/default" />'
        );
        expect(homeHtml).toContain('<meta name="twitter:card" content="summary_large_image" />');

        mocks.getPasteById.mockResolvedValueOnce(null);
        const pasteMissing = await SeoService.renderPasteHtml('none1234');
        expect(pasteMissing.status).toBe(404);
        expect(pasteMissing.html).not.toContain('og:image');

        mocks.getPasteById.mockResolvedValueOnce({
            id: 'pst12345',
            deleted: true,
            deleteReason: '已清理'
        });
        const pasteDeleted = await SeoService.renderPasteHtml('pst12345');
        expect(pasteDeleted.status).toBe(410);
        expect(pasteDeleted.html).not.toContain('og:image');

        mocks.getPasteById.mockResolvedValueOnce({
            id: 'pst99999',
            deleted: false,
            authorId: 7,
            author: { id: 7, name: 'Bob' },
            content: 'Hello `paste`'
        });
        const pasteOk = await SeoService.renderPasteHtml('pst99999');
        expect(pasteOk.status).toBe(200);
        expect(pasteOk.html).toContain('<code>paste</code>');
        expect(pasteOk.html).toContain(
            '<meta property="og:image" content="https://og.luogu.me/default" />'
        );
        expect(pasteOk.html).toContain(
            '<meta name="twitter:card" content="summary_large_image" />'
        );

        const userMissing = await SeoService.renderUserHtml(0);
        expect(userMissing.status).toBe(404);
        expect(userMissing.html).not.toContain('og:image');

        mocks.getUserById.mockResolvedValueOnce({
            id: 549357,
            name: 'TopUser',
            slogan: 'Keep coding',
            introduction: 'OIer profile'
        });
        mocks.articlesForUser.mockResolvedValueOnce({
            items: [{ id: 'art1', title: 'Archived Note' }],
            nextCursor: null
        });
        const userOk = await SeoService.renderUserHtml(549357);
        expect(userOk.status).toBe(200);
        expect(userOk.html).toContain('"@type":"ProfilePage"');
        expect(userOk.html).toContain('https://www.luogu.me/article/art1');
        expect(userOk.html).toContain(
            '<meta property="og:image" content="https://og.luogu.me/user/549357" />'
        );
        expect(userOk.html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    });
});

describe('responseHelper preserves explicit Vercel-CDN-Cache-Control header', () => {
    it('does not overwrite Vercel-CDN-Cache-Control already set by route handlers', async () => {
        const resHeaders: Record<string, string> = {};
        const ctx = {
            method: 'GET',
            path: '/seo/render/article/sol12345',
            status: 200,
            body: '<html></html>',
            get: () => '',
            set(name: string, val: string) {
                resHeaders[name.toLowerCase()] = val;
            },
            response: {
                get(name: string) {
                    return resHeaders[name.toLowerCase()] ?? '';
                }
            },
            app: { emit: vi.fn() }
        } as unknown as Context;

        await responseHelper(ctx, async () => {
            ctx.set(
                'Vercel-CDN-Cache-Control',
                'public, s-maxage=3600, stale-while-revalidate=86400'
            );
        });

        expect(resHeaders['vercel-cdn-cache-control']).toBe(
            'public, s-maxage=3600, stale-while-revalidate=86400'
        );
    });
});
