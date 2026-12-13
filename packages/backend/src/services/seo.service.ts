import { Article } from '@/entities/article';
import { logger } from '@/lib/logger';
import { redisClient } from '@/lib/redis';
import { ArticleService } from '@/services/article.service';
import { PasteService } from '@/services/paste.service';
import { RecommendationService } from '@/services/recommendation.service';
import { UserTimelineService } from '@/services/user-timeline.service';
import { UserService } from '@/services/user.service';
import { getServiceRepository } from '@/services/helpers/repository.helper';

export const SEO_CANONICAL_ORIGIN = 'https://www.luogu.me';
export const SEO_OG_ORIGIN = 'https://og.luogu.me';
export const SEO_SITE_NAME = '洛谷保存站';
export const SITEMAP_PAGE_SIZE = 20_000;
export const SITEMAP_MAX_PAGES = 500;
const SITEMAP_CACHE_TTL_SECONDS = 86_400;
const MAX_MARKDOWN_RENDER_CHARS = 120_000;

const STATIC_SITEMAP_ROUTES = [
    { path: '/', changefreq: 'hourly', priority: '1.0' },
    { path: '/plaza', changefreq: 'hourly', priority: '0.8' },
    { path: '/judgement', changefreq: 'hourly', priority: '0.7' },
    { path: '/statistic', changefreq: 'daily', priority: '0.6' },
    { path: '/about', changefreq: 'monthly', priority: '0.4' },
    { path: '/privacy', changefreq: 'yearly', priority: '0.2' },
    { path: '/disclaimer', changefreq: 'yearly', priority: '0.2' },
    { path: '/deletion', changefreq: 'monthly', priority: '0.3' }
] as const;

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function escapeXml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

export function serializeJsonLd(data: unknown): string {
    return JSON.stringify(data)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

function toIsoDate(value: Date | string | number | null | undefined): string | undefined {
    if (value == null) return undefined;
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
    }
    const parsed = typeof value === 'number' ? new Date(value * 1000) : new Date(value);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

export function extractPlainExcerpt(markdown: string, maxChars: number = 160): string {
    const cleaned = (markdown || '')
        .slice(0, 8000)
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/\$\$[\s\S]*?\$\$/g, ' ')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`#>*_~|$-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!cleaned) return '';
    const chars = Array.from(cleaned);
    if (chars.length <= maxChars) return cleaned;
    return `${chars.slice(0, maxChars).join('')}...`;
}

function renderInlineMarkdown(line: string): string {
    const parts: string[] = [];
    const tokenPattern = /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = tokenPattern.exec(line)) !== null) {
        if (match.index > lastIndex) {
            parts.push(escapeHtml(line.slice(lastIndex, match.index)));
        }
        if (match[1] !== undefined) {
            parts.push(`<code>${escapeHtml(match[1])}</code>`);
        } else {
            const label = escapeHtml(match[2]);
            const href = escapeHtml(match[3]);
            parts.push(`<a href="${href}" rel="nofollow noopener noreferrer">${label}</a>`);
        }
        lastIndex = tokenPattern.lastIndex;
    }
    if (lastIndex < line.length) {
        parts.push(escapeHtml(line.slice(lastIndex)));
    }
    return parts.join('');
}

export function renderMarkdownToSemanticHtml(markdown: string): string {
    const source = (markdown || '').replace(/\r\n?/g, '\n');
    const truncated = source.length > MAX_MARKDOWN_RENDER_CHARS;
    const bounded = truncated ? source.slice(0, MAX_MARKDOWN_RENDER_CHARS) : source;
    const lines = bounded.split('\n');

    const blocks: string[] = [];
    let paragraphLines: string[] = [];
    let quoteLines: string[] = [];
    let listItems: string[] = [];
    let listTag: 'ul' | 'ol' | null = null;
    let codeLang = '';
    let codeLines: string[] = [];
    let inCodeBlock = false;

    const flushParagraph = () => {
        if (paragraphLines.length === 0) return;
        blocks.push(`<p>${renderInlineMarkdown(paragraphLines.join(' '))}</p>`);
        paragraphLines = [];
    };

    const flushQuote = () => {
        if (quoteLines.length === 0) return;
        blocks.push(
            `<blockquote><p>${renderInlineMarkdown(quoteLines.join(' '))}</p></blockquote>`
        );
        quoteLines = [];
    };

    const flushList = () => {
        if (!listTag || listItems.length === 0) {
            listTag = null;
            listItems = [];
            return;
        }
        const itemsHtml = listItems.map(item => `<li>${renderInlineMarkdown(item)}</li>`).join('');
        blocks.push(`<${listTag}>${itemsHtml}</${listTag}>`);
        listTag = null;
        listItems = [];
    };

    const flushAllText = () => {
        flushParagraph();
        flushQuote();
        flushList();
    };

    for (const line of lines) {
        const fenceMatch = /^```([A-Za-z0-9_+.-]*)/.exec(line.trim());
        if (inCodeBlock) {
            if (line.trim().startsWith('```')) {
                const langAttr = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : '';
                blocks.push(
                    `<pre><code${langAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`
                );
                inCodeBlock = false;
                codeLang = '';
                codeLines = [];
            } else {
                codeLines.push(line);
            }
            continue;
        }

        if (fenceMatch) {
            flushAllText();
            inCodeBlock = true;
            codeLang = fenceMatch[1] || '';
            continue;
        }

        if (line.trim() === '') {
            flushAllText();
            continue;
        }

        const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line);
        if (headingMatch) {
            flushAllText();
            const level = headingMatch[1].length;
            blocks.push(`<h${level}>${renderInlineMarkdown(headingMatch[2].trim())}</h${level}>`);
            continue;
        }

        const quoteMatch = /^>\s?(.*)$/.exec(line);
        if (quoteMatch) {
            flushParagraph();
            flushList();
            quoteLines.push(quoteMatch[1].trim());
            continue;
        }

        const ulMatch = /^\s*[-*+]\s+(.+)$/.exec(line);
        if (ulMatch) {
            flushParagraph();
            flushQuote();
            if (listTag && listTag !== 'ul') flushList();
            listTag = 'ul';
            listItems.push(ulMatch[1].trim());
            continue;
        }

        const olMatch = /^\s*\d+[.)]\s+(.+)$/.exec(line);
        if (olMatch) {
            flushParagraph();
            flushQuote();
            if (listTag && listTag !== 'ol') flushList();
            listTag = 'ol';
            listItems.push(olMatch[1].trim());
            continue;
        }

        flushQuote();
        flushList();
        paragraphLines.push(line.trim());
    }

    if (inCodeBlock) {
        const langAttr = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : '';
        blocks.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
    }
    flushAllText();

    if (truncated) {
        blocks.push('<p>...</p>');
    }
    return blocks.join('\n');
}

function buildArticleDocumentTitle(title: string, solutionForPid?: string | null): string {
    const cleanTitle = (title || '无标题文章').trim();
    const pid = (solutionForPid || '').trim();
    if (pid && !cleanTitle.toLowerCase().includes(pid.toLowerCase())) {
        return `${cleanTitle} - ${pid} 题解`;
    }
    return cleanTitle;
}

interface HtmlShellOptions {
    title: string;
    description: string;
    canonicalUrl: string;
    ogType?: 'website' | 'article' | 'profile';
    ogImage?: string;
    noindex?: boolean;
    jsonLd?: unknown[];
    bodyHtml: string;
}

function buildHtmlDocument(options: HtmlShellOptions): string {
    const escapedTitle = escapeHtml(options.title);
    const escapedDesc = escapeHtml(options.description);
    const escapedCanonical = escapeHtml(options.canonicalUrl);
    const ogType = options.ogType ?? 'website';
    const robotsMeta = options.noindex ? '<meta name="robots" content="noindex, nofollow" />' : '';
    const ogImageMeta = options.ogImage
        ? (() => {
              const escapedOgImage = escapeHtml(options.ogImage);
              return `<meta property="og:image" content="${escapedOgImage}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:image" content="${escapedOgImage}" />`;
          })()
        : '';
    const jsonLdScripts = (options.jsonLd ?? [])
        .map(item => `<script type="application/ld+json">${serializeJsonLd(item)}</script>`)
        .join('\n');

    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapedTitle}</title>
<meta name="description" content="${escapedDesc}" />
${robotsMeta}
<link rel="canonical" href="${escapedCanonical}" />
<meta property="og:site_name" content="${escapeHtml(SEO_SITE_NAME)}" />
<meta property="og:type" content="${ogType}" />
<meta property="og:title" content="${escapedTitle}" />
<meta property="og:description" content="${escapedDesc}" />
<meta property="og:url" content="${escapedCanonical}" />
${ogImageMeta}
${jsonLdScripts}
</head>
<body>
<header><nav aria-label="主导航"><a href="${SEO_CANONICAL_ORIGIN}/">首页</a> | <a href="${SEO_CANONICAL_ORIGIN}/plaza">文章广场</a> | <a href="${SEO_CANONICAL_ORIGIN}/judgement">陶片放逐</a> | <a href="${SEO_CANONICAL_ORIGIN}/statistic">统计数据</a> | <a href="${SEO_CANONICAL_ORIGIN}/about">关于</a></nav></header>
<main>
${options.bodyHtml}
</main>
</body>
</html>`;
}

export class SeoService {
    // Deduplicate concurrent shard queries per page so cold edge misses do not stampede SQL or bloat Redis.
    private static readonly inFlightArticleSitemaps = new Map<number, Promise<string | null>>();

    static async getSitemapIndexXml(): Promise<string> {
        const cacheKey = 'seo:sitemap:index';
        try {
            const cached = await redisClient.get(cacheKey);
            if (cached) return cached;
        } catch (error) {
            logger.warn({ error }, 'Failed to read sitemap index from Redis');
        }

        const articleCount = await ArticleService.getArticleCount();
        const pageCount = Math.max(
            1,
            Math.min(SITEMAP_MAX_PAGES, Math.ceil(articleCount / SITEMAP_PAGE_SIZE))
        );

        const entries = [`${SEO_CANONICAL_ORIGIN}/sitemap-static.xml`];
        for (let page = 1; page <= pageCount; page++) {
            entries.push(`${SEO_CANONICAL_ORIGIN}/sitemap-articles-${page}.xml`);
        }

        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries
            .map(loc => `  <sitemap><loc>${escapeXml(loc)}</loc></sitemap>`)
            .join('\n')}\n</sitemapindex>`;

        redisClient
            .set(cacheKey, xml, 'EX', SITEMAP_CACHE_TTL_SECONDS)
            .catch(error => logger.warn({ error }, 'Failed to write sitemap index to Redis'));

        return xml;
    }

    static getStaticSitemapXml(): string {
        const urls = STATIC_SITEMAP_ROUTES.map(
            route =>
                `  <url><loc>${escapeXml(`${SEO_CANONICAL_ORIGIN}${route.path}`)}</loc><changefreq>${route.changefreq}</changefreq><priority>${route.priority}</priority></url>`
        ).join('\n');
        return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;
    }

    static async getArticlesSitemapXml(page: number): Promise<string | null> {
        if (!Number.isInteger(page) || page < 1 || page > SITEMAP_MAX_PAGES) {
            return null;
        }

        const existing = this.inFlightArticleSitemaps.get(page);
        if (existing) {
            return existing;
        }

        const task = this.buildArticleSitemapXml(page).finally(() => {
            if (this.inFlightArticleSitemaps.get(page) === task) {
                this.inFlightArticleSitemaps.delete(page);
            }
        });
        this.inFlightArticleSitemaps.set(page, task);
        return task;
    }

    private static async buildArticleSitemapXml(page: number): Promise<string | null> {
        const offset = (page - 1) * SITEMAP_PAGE_SIZE;
        const rows: Array<{ id: string; updated_at: Date | string }> =
            await getServiceRepository<Article>(Article).query(
                `SELECT id, updated_at
             FROM article
             WHERE deleted = 0
             ORDER BY id ASC
             LIMIT ? OFFSET ?`,
                [SITEMAP_PAGE_SIZE, offset]
            );

        if (rows.length === 0 && page > 1) {
            return null;
        }

        const urlEntries = rows
            .map(row => {
                const loc = escapeXml(`${SEO_CANONICAL_ORIGIN}/article/${row.id}`);
                const lastmod = toIsoDate(row.updated_at)?.slice(0, 10);
                return lastmod
                    ? `  <url><loc>${loc}</loc><lastmod>${escapeXml(lastmod)}</lastmod></url>`
                    : `  <url><loc>${loc}</loc></url>`;
            })
            .join('\n');

        return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlEntries}\n</urlset>`;
    }

    static async renderHomeHtml(): Promise<string> {
        const [articleCount, pasteCount, recentArticles] = await Promise.all([
            ArticleService.getArticleCount().catch(() => 0),
            PasteService.getPasteCount().catch(() => 0),
            ArticleService.getRecentArticles(20).catch(() => [])
        ]);

        const title = `${SEO_SITE_NAME} - 洛谷文章、剪贴板与陶片放逐归档`;
        const description = `洛谷保存站已归档 ${articleCount} 篇专栏文章与 ${pasteCount} 份剪贴板，支持全文检索与版本回溯。`;

        const recentHtml = recentArticles
            .map(article => {
                const displayTitle = escapeHtml(
                    buildArticleDocumentTitle(article.title, article.solutionForPid)
                );
                const href = `${SEO_CANONICAL_ORIGIN}/article/${escapeHtml(article.id)}`;
                return `<li><a href="${href}">${displayTitle}</a></li>`;
            })
            .join('');

        return buildHtmlDocument({
            title,
            description,
            canonicalUrl: `${SEO_CANONICAL_ORIGIN}/`,
            ogType: 'website',
            ogImage: `${SEO_OG_ORIGIN}/default`,
            jsonLd: [
                {
                    '@context': 'https://schema.org',
                    '@type': 'WebSite',
                    name: SEO_SITE_NAME,
                    url: `${SEO_CANONICAL_ORIGIN}/`,
                    potentialAction: {
                        '@type': 'SearchAction',
                        target: `${SEO_CANONICAL_ORIGIN}/search?q={search_term_string}`,
                        'query-input': 'required name=search_term_string'
                    }
                }
            ],
            bodyHtml: `<h1>${escapeHtml(SEO_SITE_NAME)}</h1>
<p>${escapeHtml(description)}</p>
<section><h2>近期归档文章</h2><ul>${recentHtml}</ul></section>`
        });
    }

    static async renderArticleHtml(id: string): Promise<{ status: 200 | 404 | 410; html: string }> {
        const article = await ArticleService.getArticleById(id);
        const canonicalUrl = `${SEO_CANONICAL_ORIGIN}/article/${encodeURIComponent(id)}`;

        if (!article) {
            return {
                status: 404,
                html: buildHtmlDocument({
                    title: `文章不存在 - ${SEO_SITE_NAME}`,
                    description: '未找到请求的洛谷保存站文章。',
                    canonicalUrl,
                    noindex: true,
                    bodyHtml: '<h1>文章不存在</h1><p>未找到请求的洛谷保存站文章。</p>'
                })
            };
        }

        if (article.deleted) {
            const reason = article.deleteReason || '文章已被删除';
            return {
                status: 410,
                html: buildHtmlDocument({
                    title: `文章已删除 - ${SEO_SITE_NAME}`,
                    description: reason,
                    canonicalUrl,
                    noindex: true,
                    bodyHtml: `<h1>文章已删除</h1><p>${escapeHtml(reason)}</p>`
                })
            };
        }

        const displayTitle = buildArticleDocumentTitle(article.title, article.solutionForPid);
        const pageTitle = `${displayTitle} - ${SEO_SITE_NAME}`;
        const description =
            (article.summary && article.summary.trim()) ||
            extractPlainExcerpt(article.content, 160) ||
            displayTitle;
        const authorName = article.author?.name || `UID ${article.authorId}`;
        const authorUrl = `${SEO_CANONICAL_ORIGIN}/user/${article.authorId}`;
        const publishedIso = toIsoDate(article.publishTime) || toIsoDate(article.createdAt);
        const modifiedIso = toIsoDate(article.updatedAt);

        const related = await RecommendationService.getRelevantArticle(id, 5, article).catch(
            error => {
                logger.warn({ error, articleId: id }, 'SEO related article lookup failed');
                return [];
            }
        );

        const relatedHtml = related.length
            ? `<section><h2>相关文章</h2><ul>${related
                  .slice(0, 5)
                  .map(
                      item =>
                          `<li><a href="${SEO_CANONICAL_ORIGIN}/article/${escapeHtml(item.id)}">${escapeHtml(item.title)}</a></li>`
                  )
                  .join('')}</ul></section>`
            : '';

        const keywords = Array.isArray(article.tags) ? article.tags.filter(Boolean) : [];
        if (article.solutionForPid && !keywords.includes(article.solutionForPid)) {
            keywords.unshift(article.solutionForPid);
        }

        const articleJsonLd: Record<string, unknown> = {
            '@context': 'https://schema.org',
            '@type': 'TechArticle',
            headline: displayTitle,
            description,
            mainEntityOfPage: canonicalUrl,
            author: {
                '@type': 'Person',
                name: authorName,
                url: authorUrl
            },
            publisher: {
                '@type': 'Organization',
                name: SEO_SITE_NAME,
                url: `${SEO_CANONICAL_ORIGIN}/`
            }
        };
        if (publishedIso) articleJsonLd.datePublished = publishedIso;
        if (modifiedIso) articleJsonLd.dateModified = modifiedIso;
        if (keywords.length > 0) articleJsonLd.keywords = keywords.join(', ');

        const breadcrumbJsonLd = {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
                {
                    '@type': 'ListItem',
                    position: 1,
                    name: '首页',
                    item: `${SEO_CANONICAL_ORIGIN}/`
                },
                { '@type': 'ListItem', position: 2, name: displayTitle, item: canonicalUrl }
            ]
        };

        const bodyHtml = `<article>
<h1>${escapeHtml(displayTitle)}</h1>
<p>作者：<a href="${escapeHtml(authorUrl)}">${escapeHtml(authorName)}</a>${
            publishedIso
                ? ` · 发布时间：<time datetime="${escapeHtml(publishedIso)}">${escapeHtml(publishedIso)}</time>`
                : ''
        }</p>
${renderMarkdownToSemanticHtml(article.content)}
</article>
${relatedHtml}`;

        return {
            status: 200,
            html: buildHtmlDocument({
                title: pageTitle,
                description,
                canonicalUrl,
                ogType: 'article',
                ogImage: `${SEO_OG_ORIGIN}/article/${encodeURIComponent(id)}`,
                jsonLd: [articleJsonLd, breadcrumbJsonLd],
                bodyHtml
            })
        };
    }

    static async renderPasteHtml(id: string): Promise<{ status: 200 | 404 | 410; html: string }> {
        const paste = await PasteService.getPasteById(id);
        const canonicalUrl = `${SEO_CANONICAL_ORIGIN}/paste/${encodeURIComponent(id)}`;

        if (!paste) {
            return {
                status: 404,
                html: buildHtmlDocument({
                    title: `剪贴板不存在 - ${SEO_SITE_NAME}`,
                    description: '未找到请求的洛谷剪贴板记录。',
                    canonicalUrl,
                    noindex: true,
                    bodyHtml: '<h1>剪贴板不存在</h1><p>未找到请求的洛谷剪贴板记录。</p>'
                })
            };
        }

        if (paste.deleted) {
            const reason = paste.deleteReason || '剪贴板已被删除';
            return {
                status: 410,
                html: buildHtmlDocument({
                    title: `剪贴板已删除 - ${SEO_SITE_NAME}`,
                    description: reason,
                    canonicalUrl,
                    noindex: true,
                    bodyHtml: `<h1>剪贴板已删除</h1><p>${escapeHtml(reason)}</p>`
                })
            };
        }

        const authorName = paste.author?.name || `UID ${paste.authorId}`;
        const authorUrl = `${SEO_CANONICAL_ORIGIN}/user/${paste.authorId}`;
        const title = `剪贴板 ${paste.id} - ${authorName} - ${SEO_SITE_NAME}`;
        const description =
            extractPlainExcerpt(paste.content, 160) || `${authorName} 的洛谷剪贴板归档 ${paste.id}`;

        return {
            status: 200,
            html: buildHtmlDocument({
                title,
                description,
                canonicalUrl,
                ogType: 'article',
                ogImage: `${SEO_OG_ORIGIN}/default`,
                bodyHtml: `<article>
<h1>剪贴板 ${escapeHtml(paste.id)}</h1>
<p>作者：<a href="${escapeHtml(authorUrl)}">${escapeHtml(authorName)}</a></p>
${renderMarkdownToSemanticHtml(paste.content)}
</article>`
            })
        };
    }

    static async renderUserHtml(uid: number): Promise<{ status: 200 | 404; html: string }> {
        if (!Number.isInteger(uid) || uid < 1 || uid > 4_294_967_295) {
            return {
                status: 404,
                html: buildHtmlDocument({
                    title: `用户不存在 - ${SEO_SITE_NAME}`,
                    description: '无效或不存在的用户主页。',
                    canonicalUrl: `${SEO_CANONICAL_ORIGIN}/user/${uid}`,
                    noindex: true,
                    bodyHtml: '<h1>用户不存在</h1><p>无效或不存在的用户主页。</p>'
                })
            };
        }

        const user = await UserService.getUserById(uid);
        const canonicalUrl = `${SEO_CANONICAL_ORIGIN}/user/${uid}`;
        if (!user) {
            return {
                status: 404,
                html: buildHtmlDocument({
                    title: `用户不存在 - ${SEO_SITE_NAME}`,
                    description: `未找到 UID 为 ${uid} 的用户归档。`,
                    canonicalUrl,
                    noindex: true,
                    bodyHtml: `<h1>用户不存在</h1><p>未找到 UID 为 ${uid} 的用户归档。</p>`
                })
            };
        }

        const articlesPage = await UserTimelineService.articlesForUser(uid, {
            limit: 30,
            sort: 'archived'
        }).catch(error => {
            logger.warn({ error, uid }, 'SEO user articles lookup failed');
            return { items: [], nextCursor: null };
        });

        const title = `${user.name} (UID ${user.id}) - ${SEO_SITE_NAME}`;
        const introExcerpt = extractPlainExcerpt(user.introduction || user.slogan || '', 160);
        const description = introExcerpt || `${user.name} (UID ${user.id}) 在洛谷保存站的归档主页`;

        const articlesHtml = articlesPage.items.length
            ? `<section><h2>归档文章</h2><ul>${articlesPage.items
                  .map(
                      item =>
                          `<li><a href="${SEO_CANONICAL_ORIGIN}/article/${escapeHtml(item.id)}">${escapeHtml(item.title)}</a></li>`
                  )
                  .join('')}</ul></section>`
            : '';

        const profileJsonLd = {
            '@context': 'https://schema.org',
            '@type': 'ProfilePage',
            mainEntity: {
                '@type': 'Person',
                name: user.name,
                identifier: String(user.id),
                url: canonicalUrl
            }
        };

        const bodyHtml = `<section>
<h1>${escapeHtml(user.name)}</h1>
<p>UID: ${user.id}</p>
${user.slogan ? `<p>${escapeHtml(user.slogan)}</p>` : ''}
${user.introduction ? renderMarkdownToSemanticHtml(user.introduction) : ''}
</section>
${articlesHtml}`;

        return {
            status: 200,
            html: buildHtmlDocument({
                title,
                description,
                canonicalUrl,
                ogType: 'profile',
                ogImage: `${SEO_OG_ORIGIN}/user/${uid}`,
                jsonLd: [profileJsonLd],
                bodyHtml
            })
        };
    }
}
