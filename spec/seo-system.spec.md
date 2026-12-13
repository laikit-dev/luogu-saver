# SEO System Specification

## 1. Scope

This specification defines the backend SEO endpoints mounted under `/seo` (`packages/backend/src/routers/seo.router.ts`) and implemented by `SeoService` (`packages/backend/src/services/seo.service.ts`), covering XML sitemaps and lightweight crawler-facing HTML rendering.

All canonical URLs, OpenGraph URLs, sitemap `<loc>` entries, and JSON-LD `@id`/`url` references SHALL use the canonical origin `https://www.luogu.me`. OpenGraph/Twitter preview images SHALL use the edge card origin `https://og.luogu.me`.

## 2. XML Sitemaps

### 2.1 `GET /seo/sitemap.xml`

1. Response headers: `Content-Type: application/xml; charset=utf-8` and `Vercel-CDN-Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`.
2. Returns a UTF-8 `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` containing:
    - `<loc>https://www.luogu.me/sitemap-static.xml</loc>`
    - `<loc>https://www.luogu.me/sitemap-articles-{page}.xml</loc>` for `page = 1..N`, where `SITEMAP_PAGE_SIZE = 20000`, `activeCount = await ArticleService.getArticleCount()`, and `N = Math.max(1, Math.min(500, Math.ceil(activeCount / 20000)))`.
3. Result XML SHALL be cached in Redis at key `seo:sitemap:index` with TTL `86400` seconds; Redis errors SHALL fall back transparently to SQL/service computation.

### 2.2 `GET /seo/sitemap-static.xml`

1. Response headers: `Content-Type: application/xml; charset=utf-8` and `Vercel-CDN-Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`.
2. Returns a UTF-8 `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` listing the static public indexable routes on `https://www.luogu.me`: `/`, `/plaza`, `/judgement`, `/statistic`, `/about`, `/privacy`, `/disclaimer`, `/deletion`.

### 2.3 `GET /seo/sitemap-articles-:page.xml`

1. Parses `:page` as an integer. If `:page` is not an integer in `[1, 500]`, returns HTTP `404`.
2. Queries active articles via parameterized SQL:
   `SELECT id, updated_at FROM article WHERE deleted = 0 ORDER BY id ASC LIMIT ? OFFSET ?`
   with `limit = 20000` and `offset = (page - 1) * 20000`.
3. If `rows.length === 0` and `page > 1`, returns HTTP `404`.
4. Otherwise returns HTTP `200` with `Content-Type: application/xml; charset=utf-8`, `Vercel-CDN-Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`, and a `<urlset>` containing `<url><loc>https://www.luogu.me/article/{escapedId}</loc><lastmod>{YYYY-MM-DD}</lastmod></url>` for each row (where `<lastmod>` is the UTC `YYYY-MM-DD` date prefix of `updated_at`, omitted when `updated_at` is null/invalid).
5. Article sitemap shards SHALL NOT be stored in Redis; instead, concurrent cache-miss requests for the same `page` SHALL share an in-process single-flight promise keyed by `page` and rely on 24-hour Vercel Edge caching (`s-maxage=86400, stale-while-revalidate=604800`).

## 3. Bot-Facing Semantic HTML Rendering

All `/seo/render/*` endpoints return UTF-8 HTML (`Content-Type: text/html; charset=utf-8`). All untrusted text interpolated into HTML, attributes, or XML MUST be escaped; JSON-LD payloads embedded in `<script type="application/ld+json">` MUST escape `<`, `>`, `&`, `\u2028`, and `\u2029` so embedded `</script>` sequences cannot break out of the script element.

For HTTP `200` responses, the HTML `<head>` SHALL include social preview card meta tags (`<meta property="og:image">`, `<meta property="og:image:width" content="1200" />`, `<meta property="og:image:height" content="630" />`, `<meta name="twitter:card" content="summary_large_image" />`, and `<meta name="twitter:image">`). Non-200 error responses (`404`, `410`) SHALL NOT emit `og:image` or `twitter:card` tags.

### 3.1 `GET /seo/render/home`

1. Returns HTTP `200` with `Vercel-CDN-Cache-Control: public, s-maxage=600, stale-while-revalidate=3600`.
2. Includes `<title>洛谷保存站 - 洛谷文章、剪贴板与陶片放逐归档</title>`, `<meta name="description">`, `<link rel="canonical" href="https://www.luogu.me/">`, OpenGraph metadata (`og:image` / `twitter:image` set to `https://og.luogu.me/default`), and `WebSite` + `SearchAction` JSON-LD targeting `https://www.luogu.me/search?q={search_term_string}`.
3. Renders current archived article/paste counts and anchor links (`https://www.luogu.me/article/{id}`) to up to 20 recent articles (`ArticleService.getRecentArticles(20)`).

### 3.2 `GET /seo/render/article/:id`

1. Fetches the article via `ArticleService.getArticleById(id)`.
2. If not found: returns HTTP `404` with `X-Robots-Tag: noindex, nofollow` and `Vercel-CDN-Cache-Control: public, s-maxage=300, stale-while-revalidate=600`.
3. If `article.deleted === true`: returns HTTP `410` with `X-Robots-Tag: noindex, nofollow` and `Vercel-CDN-Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400`.
4. Otherwise returns HTTP `200` with `Vercel-CDN-Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400`:
    - Title enrichment: when `article.solutionForPid` is non-empty and its trimmed value does not already appear case-insensitively in `article.title`, the page heading / `<title>` appends ` - ${pid} 题解` before ` - 洛谷保存站`; otherwise `${article.title} - 洛谷保存站`.
    - Includes `<meta name="description">` (summary or plain-text Markdown excerpt up to 160 chars), `<link rel="canonical" href="https://www.luogu.me/article/${id}">`, OpenGraph tags (`og:type="article"`, `og:image` / `twitter:image` set to `https://og.luogu.me/article/${encodeURIComponent(id)}`), and `TechArticle` + `BreadcrumbList` JSON-LD.
    - Renders semantic XSS-safe HTML from `article.content` (ATX headings, paragraphs, blockquotes, ordered/unordered lists, fenced `<pre><code>` blocks, inline code/links, zero external dependencies, source capped at `120000` characters).
    - Includes author link (`/user/${article.authorId}` when available) and best-effort up to 5 related article links from `RecommendationService.getRelevantArticle` (failures logged/ignored without failing the response).

### 3.3 `GET /seo/render/paste/:id`

1. Fetches the paste via `PasteService.getPasteById(id)`.
2. Missing → HTTP `404` (`X-Robots-Tag: noindex, nofollow`, `s-maxage=300`).
3. Deleted → HTTP `410` (`X-Robots-Tag: noindex, nofollow`, `s-maxage=3600`).
4. Active → HTTP `200` with `Vercel-CDN-Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400`, canonical `https://www.luogu.me/paste/${id}`, OpenGraph tags (`og:image` / `twitter:image` set to `https://og.luogu.me/default`), `<meta name="description">`, author link, and sanitized semantic HTML body.

### 3.4 `GET /seo/render/user/:id`

1. Parses `:id` as an integer in `[1, 4294967295]`. Invalid or missing user (`UserService.getUserById(uid)`) → HTTP `404` (`X-Robots-Tag: noindex, nofollow`, `s-maxage=300`).
2. Otherwise returns HTTP `200` with `Vercel-CDN-Cache-Control: public, s-maxage=1800, stale-while-revalidate=86400`, canonical `https://www.luogu.me/user/${uid}`, OpenGraph tags (`og:image` / `twitter:image` set to `https://og.luogu.me/user/${uid}`), `ProfilePage` JSON-LD, user metadata (name, UID, introduction/slogan excerpt), and up to 30 archived article links via `UserTimelineService.articlesForUser(uid, { limit: 30, sort: 'archived' })` (best-effort).

## 4. File Locations

- Router: `packages/backend/src/routers/seo.router.ts`
- Service: `packages/backend/src/services/seo.service.ts`
- Unit tests: `packages/backend/test/seo-system.test.ts`
