import Router from 'koa-router';
import { Context, DefaultState } from 'koa';
import { SeoService } from '@/services/seo.service';
import { logger } from '@/lib/logger';

const router = new Router<DefaultState, Context>({ prefix: '/seo' });

function setXmlResponse(ctx: Context, xml: string, cacheControl: string): void {
    ctx.status = 200;
    ctx.type = 'application/xml; charset=utf-8';
    ctx.set('Vercel-CDN-Cache-Control', cacheControl);
    ctx.body = xml;
}

function setHtmlResponse(ctx: Context, status: number, html: string, cacheControl: string): void {
    ctx.status = status;
    ctx.type = 'text/html; charset=utf-8';
    ctx.set('Vercel-CDN-Cache-Control', cacheControl);
    if (status === 404 || status === 410) {
        ctx.set('X-Robots-Tag', 'noindex, nofollow');
    }
    ctx.body = html;
}

router.get('/sitemap.xml', async (ctx: Context) => {
    try {
        const xml = await SeoService.getSitemapIndexXml();
        setXmlResponse(ctx, xml, 'public, s-maxage=3600, stale-while-revalidate=86400');
    } catch (error) {
        logger.error({ error }, 'Failed to generate sitemap index');
        ctx.status = 500;
        ctx.set('Vercel-CDN-Cache-Control', 'private, no-store');
        ctx.body = 'Internal Server Error';
    }
});

router.get('/sitemap-static.xml', (ctx: Context) => {
    setXmlResponse(
        ctx,
        SeoService.getStaticSitemapXml(),
        'public, s-maxage=3600, stale-while-revalidate=86400'
    );
});

router.get('/sitemap-articles-:page.xml', async (ctx: Context) => {
    const rawPage = String(ctx.params.page ?? '');
    if (!/^\d+$/.test(rawPage)) {
        ctx.status = 404;
        ctx.set('Vercel-CDN-Cache-Control', 'private, no-store');
        ctx.body = 'Not Found';
        return;
    }

    const page = Number(rawPage);
    try {
        const xml = await SeoService.getArticlesSitemapXml(page);
        if (!xml) {
            ctx.status = 404;
            ctx.set('Vercel-CDN-Cache-Control', 'private, no-store');
            ctx.body = 'Not Found';
            return;
        }
        setXmlResponse(ctx, xml, 'public, s-maxage=3600, stale-while-revalidate=86400');
    } catch (error) {
        logger.error({ error, page }, 'Failed to generate article sitemap shard');
        ctx.status = 500;
        ctx.set('Vercel-CDN-Cache-Control', 'private, no-store');
        ctx.body = 'Internal Server Error';
    }
});

router.get('/render/home', async (ctx: Context) => {
    try {
        const html = await SeoService.renderHomeHtml();
        setHtmlResponse(ctx, 200, html, 'public, s-maxage=600, stale-while-revalidate=3600');
    } catch (error) {
        logger.error({ error }, 'Failed to render SEO home page');
        ctx.status = 500;
        ctx.set('Vercel-CDN-Cache-Control', 'private, no-store');
        ctx.body = 'Internal Server Error';
    }
});

router.get('/render/article/:id', async (ctx: Context) => {
    try {
        const { status, html } = await SeoService.renderArticleHtml(ctx.params.id);
        const cacheControl =
            status === 404
                ? 'public, s-maxage=300, stale-while-revalidate=600'
                : 'public, s-maxage=3600, stale-while-revalidate=86400';
        setHtmlResponse(ctx, status, html, cacheControl);
    } catch (error) {
        logger.error({ error, articleId: ctx.params.id }, 'Failed to render SEO article page');
        ctx.status = 500;
        ctx.set('Vercel-CDN-Cache-Control', 'private, no-store');
        ctx.body = 'Internal Server Error';
    }
});

router.get('/render/paste/:id', async (ctx: Context) => {
    try {
        const { status, html } = await SeoService.renderPasteHtml(ctx.params.id);
        const cacheControl =
            status === 404
                ? 'public, s-maxage=300, stale-while-revalidate=600'
                : 'public, s-maxage=3600, stale-while-revalidate=86400';
        setHtmlResponse(ctx, status, html, cacheControl);
    } catch (error) {
        logger.error({ error, pasteId: ctx.params.id }, 'Failed to render SEO paste page');
        ctx.status = 500;
        ctx.set('Vercel-CDN-Cache-Control', 'private, no-store');
        ctx.body = 'Internal Server Error';
    }
});

router.get('/render/user/:id', async (ctx: Context) => {
    const rawId = String(ctx.params.id ?? '');
    const uid = /^\d+$/.test(rawId) ? Number(rawId) : -1;
    try {
        const { status, html } = await SeoService.renderUserHtml(uid);
        const cacheControl =
            status === 404
                ? 'public, s-maxage=300, stale-while-revalidate=600'
                : 'public, s-maxage=1800, stale-while-revalidate=86400';
        setHtmlResponse(ctx, status, html, cacheControl);
    } catch (error) {
        logger.error({ error, userId: rawId }, 'Failed to render SEO user page');
        ctx.status = 500;
        ctx.set('Vercel-CDN-Cache-Control', 'private, no-store');
        ctx.body = 'Internal Server Error';
    }
});

export default router;
