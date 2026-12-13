import { ImageResponse, loadGoogleFont } from 'workers-og';
import type { EdgeEnv } from '../cloudflare.config';

const OG_WIDTH = 1200;
const OG_HEIGHT = 630;
const OG_CACHE_CONTROL = 'public, max-age=86400, stale-while-revalidate=604800';
const FALLBACK_CACHE_CONTROL = 'public, max-age=300';

const ARTICLE_PATH_RE = /^\/article\/([A-Za-z0-9]{1,8})$/;
const USER_PATH_RE = /^\/user\/([1-9]\d{0,9})$/;

const CATEGORY_LABELS: Record<number, string> = {
    1: '个人记录',
    2: '题解',
    3: '科技 · 工程',
    4: '算法 · 理论',
    5: '生活 · 游记',
    6: '学习 · 文化课',
    7: '休闲 · 娱乐',
    8: '闲话'
};

const USER_COLOR_HEX: Record<string, string> = {
    Purple: '#a855f7',
    Red: '#ef4444',
    Orange: '#f97316',
    Green: '#22c55e',
    Blue: '#3b82f6',
    Gray: '#94a3b8',
    Cheater: '#a16207'
};

interface CardPayload {
    eyebrow: string;
    title: string;
    subtitle: string;
    authorName?: string;
    authorColor?: string;
    badges: string[];
    footerLeft: string;
    cacheKeyPath: string;
    r2Key: string | null;
    cacheControl: string;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function decodeHtmlEntities(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

function clampChars(text: string, maxChars: number): string {
    const cleaned = text.replace(/\s+/g, ' ').trim();
    const chars = Array.from(cleaned);
    if (chars.length <= maxChars) return cleaned;
    return `${chars.slice(0, maxChars).join('')}…`;
}

function extractPlainExcerpt(markdown: string, maxChars: number): string {
    const cleaned = (markdown || '')
        .slice(0, 4000)
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/\$\$[\s\S]*?\$\$/g, ' ')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`#>*_~|$-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return clampChars(cleaned, maxChars);
}

function defaultCardPayload(cacheControl = OG_CACHE_CONTROL, persist = true): CardPayload {
    return {
        eyebrow: 'LUOGU SAVER · 洛谷保存站',
        title: '洛谷保存站',
        subtitle: '洛谷专栏文章、剪贴板与陶片放逐公开归档与检索平台',
        badges: ['文章归档', '版本历史', '全文检索', '陶片记录'],
        footerLeft: 'www.luogu.me',
        cacheKeyPath: '/default',
        r2Key: persist ? 'og/v1/default.png' : null,
        cacheControl
    };
}

async function resolveArticleCard(id: string, env: EdgeEnv): Promise<CardPayload> {
    try {
        const res = await fetch(`${env.API_ORIGIN}/article/query/${encodeURIComponent(id)}`, {
            signal: AbortSignal.timeout(4000)
        });
        if (!res.ok) {
            return defaultCardPayload(FALLBACK_CACHE_CONTROL, false);
        }
        const json = (await res.json()) as {
            code?: number;
            data?: {
                title?: string;
                summary?: string | null;
                content?: string;
                category?: number;
                solutionForPid?: string | null;
                tags?: string[];
                deleted?: boolean;
                author?: { name?: string; color?: string };
                authorId?: number;
            };
        };
        if (json.code !== 200 || !json.data || json.data.deleted) {
            return defaultCardPayload(FALLBACK_CACHE_CONTROL, false);
        }

        const article = json.data;
        const pid = (article.solutionForPid || '').trim();
        const rawTitle = (article.title || '无标题文章').trim();
        const displayTitle =
            pid && !rawTitle.toLowerCase().includes(pid.toLowerCase())
                ? `${rawTitle} · ${pid} 题解`
                : rawTitle;
        const excerptSource = (article.summary && article.summary.trim()) || article.content || '';
        const subtitle =
            extractPlainExcerpt(excerptSource, 88) || '洛谷保存站收录的专栏文章归档记录';
        const categoryLabel = CATEGORY_LABELS[Number(article.category)] || '专栏文章';
        const badges = [
            categoryLabel,
            ...(Array.isArray(article.tags) ? article.tags.filter(Boolean).slice(0, 3) : [])
        ].slice(0, 4);

        return {
            eyebrow: pid ? `SOLUTION · ${pid}` : `ARTICLE · ${id}`,
            title: clampChars(displayTitle, 44),
            subtitle,
            authorName: article.author?.name || `UID ${article.authorId ?? ''}`,
            authorColor: USER_COLOR_HEX[article.author?.color || 'Gray'] || '#94a3b8',
            badges,
            footerLeft: `www.luogu.me/article/${id}`,
            cacheKeyPath: `/article/${id}`,
            r2Key: `og/v1/article/${id}.png`,
            cacheControl: OG_CACHE_CONTROL
        };
    } catch (error) {
        console.warn(JSON.stringify({ event: 'og_article_fetch_error', id, error: String(error) }));
        return defaultCardPayload(FALLBACK_CACHE_CONTROL, false);
    }
}

async function resolveUserCard(uid: string, env: EdgeEnv): Promise<CardPayload> {
    try {
        // Read SEO HTML + archive stats (read-only endpoints) instead of /user/query/:id so card
        // previews never dispatch background profile refresh tasks.
        const [seoRes, statsRes] = await Promise.all([
            fetch(`${env.API_ORIGIN}/seo/render/user/${uid}`, {
                signal: AbortSignal.timeout(4000)
            }),
            fetch(`${env.API_ORIGIN}/archive/user/${uid}/stats`, {
                signal: AbortSignal.timeout(4000)
            }).catch(() => null)
        ]);

        if (!seoRes.ok) {
            return defaultCardPayload(FALLBACK_CACHE_CONTROL, false);
        }

        const html = await seoRes.text();
        const h1Match = /<h1>([^<]+)<\/h1>/i.exec(html);
        const userName = h1Match ? decodeHtmlEntities(h1Match[1]).trim() : `UID ${uid}`;

        let badges = [`UID ${uid}`, '用户归档'];
        let subtitle = '浏览该用户在洛谷保存站归档的专栏文章、版本历史与主页快照。';
        if (statsRes && statsRes.ok) {
            const statsJson = (await statsRes.json()) as {
                code?: number;
                data?: { articles?: number; versions?: number; profiles?: number };
            };
            if (statsJson.code === 200 && statsJson.data) {
                const { articles = 0, versions = 0, profiles = 0 } = statsJson.data;
                subtitle = `已归档 ${articles} 篇文章、${versions} 条版本历史与 ${profiles} 份主页快照。`;
                badges = [`UID ${uid}`, `文章 ${articles}`, `版本 ${versions}`, `快照 ${profiles}`];
            }
        }

        return {
            eyebrow: `USER ARCHIVE · UID ${uid}`,
            title: clampChars(userName, 36),
            subtitle,
            badges,
            footerLeft: `www.luogu.me/user/${uid}`,
            cacheKeyPath: `/user/${uid}`,
            r2Key: `og/v1/user/${uid}.png`,
            cacheControl: OG_CACHE_CONTROL
        };
    } catch (error) {
        console.warn(JSON.stringify({ event: 'og_user_fetch_error', uid, error: String(error) }));
        return defaultCardPayload(FALLBACK_CACHE_CONTROL, false);
    }
}

function buildCardHtml(card: CardPayload): string {
    const badgesHtml = card.badges
        .map(
            badge =>
                `<div style="display:flex;align-items:center;padding:8px 18px;border-radius:9999px;background:rgba(56,189,248,0.14);border:1px solid rgba(56,189,248,0.35);color:#bae6fd;font-size:22px;font-weight:700;">${escapeHtml(badge)}</div>`
        )
        .join('');

    const authorHtml = card.authorName
        ? `<div style="display:flex;align-items:center;gap:12px;">
             <div style="display:flex;width:14px;height:14px;border-radius:9999px;background:${escapeHtml(card.authorColor || '#94a3b8')};"></div>
             <div style="display:flex;font-size:26px;font-weight:700;color:#f8fafc;">${escapeHtml(card.authorName)}</div>
           </div>`
        : `<div style="display:flex;font-size:26px;font-weight:700;color:#e2e8f0;">洛谷保存站</div>`;

    return `<div style="display:flex;flex-direction:column;justify-content:space-between;width:1200px;height:630px;padding:56px 64px;background:linear-gradient(135deg,#0b1120 0%,#111827 58%,#0f172a 100%);color:#f8fafc;font-family:'Noto Sans SC',sans-serif;">
      <div style="display:flex;justify-content:space-between;align-items:center;width:100%;">
        <div style="display:flex;align-items:center;gap:14px;">
          <div style="display:flex;width:12px;height:36px;border-radius:6px;background:#38bdf8;"></div>
          <div style="display:flex;font-size:24px;font-weight:700;color:#38bdf8;letter-spacing:1.2px;">${escapeHtml(card.eyebrow)}</div>
        </div>
        <div style="display:flex;font-size:22px;color:#94a3b8;">LUOGU SAVER</div>
      </div>

      <div style="display:flex;flex-direction:column;gap:22px;margin-top:12px;margin-bottom:12px;">
        <div style="display:flex;font-size:54px;font-weight:700;line-height:1.22;color:#ffffff;">${escapeHtml(card.title)}</div>
        <div style="display:flex;font-size:28px;line-height:1.48;color:#cbd5e1;">${escapeHtml(card.subtitle)}</div>
      </div>

      <div style="display:flex;flex-direction:column;gap:24px;">
        <div style="display:flex;flex-wrap:wrap;gap:12px;">${badgesHtml}</div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding-top:20px;border-top:1px solid rgba(148,163,184,0.22);">
          ${authorHtml}
          <div style="display:flex;font-size:24px;color:#94a3b8;">${escapeHtml(card.footerLeft)}</div>
        </div>
      </div>
    </div>`;
}

async function renderOgPng(card: CardPayload): Promise<Uint8Array> {
    const visibleText = Array.from(
        new Set(
            [
                card.eyebrow,
                card.title,
                card.subtitle,
                card.authorName || '',
                card.footerLeft,
                '洛谷保存站 LUOGU SAVER …',
                ...card.badges
            ].join('')
        )
    ).join('');

    const fonts: Array<{ name: string; data: ArrayBuffer; weight: 400 | 700; style: 'normal' }> =
        [];
    try {
        const [regularFont, boldFont] = await Promise.allSettled([
            loadGoogleFont({ family: 'Noto Sans SC', weight: 400, text: visibleText }),
            loadGoogleFont({ family: 'Noto Sans SC', weight: 700, text: visibleText })
        ]);
        if (regularFont.status === 'fulfilled') {
            fonts.push({
                name: 'Noto Sans SC',
                data: regularFont.value,
                weight: 400,
                style: 'normal'
            });
        }
        if (boldFont.status === 'fulfilled') {
            fonts.push({
                name: 'Noto Sans SC',
                data: boldFont.value,
                weight: 700,
                style: 'normal'
            });
        }
    } catch (error) {
        console.warn(JSON.stringify({ event: 'og_font_load_error', error: String(error) }));
    }

    const html = buildCardHtml(card);
    const response = new ImageResponse(html, {
        width: OG_WIDTH,
        height: OG_HEIGHT,
        ...(fonts.length > 0 ? { fonts } : {})
    });
    return new Uint8Array(await response.arrayBuffer());
}

export async function handleOgRequest(
    request: Request,
    env: EdgeEnv,
    ctx: ExecutionContext
): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405 });
    }

    const url = new URL(request.url);
    if (url.pathname === '/robots.txt') {
        return new Response('User-agent: *\nAllow: /\n', {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
    }

    const articleMatch = ARTICLE_PATH_RE.exec(url.pathname);
    const userMatch = USER_PATH_RE.exec(url.pathname);
    const isDefault = url.pathname === '/' || url.pathname === '/default';
    if (!isDefault && !articleMatch && !userMatch) {
        return new Response('Not Found', { status: 404 });
    }

    const cacheKeyPath = isDefault
        ? '/default'
        : articleMatch
          ? `/article/${articleMatch[1]}`
          : `/user/${userMatch![1]}`;
    const r2Key = isDefault
        ? 'og/v1/default.png'
        : articleMatch
          ? `og/v1/article/${articleMatch[1]}.png`
          : `og/v1/user/${userMatch![1]}.png`;

    const cache = caches.default;
    const cacheKey = new Request(`https://og.luogu.me${cacheKeyPath}`, { method: 'GET' });
    const cached = await cache.match(cacheKey);
    if (cached) {
        if (request.method === 'HEAD') {
            return new Response(null, { status: cached.status, headers: cached.headers });
        }
        return cached;
    }

    const r2Obj = await env.MEDIA_BUCKET.get(r2Key);
    const maxAgeMs = isDefault ? 7 * 86400 * 1000 : 86400 * 1000;
    if (r2Obj && Date.now() - r2Obj.uploaded.getTime() <= maxAgeMs) {
        const headers = new Headers({
            'Content-Type': 'image/png',
            'Cache-Control': OG_CACHE_CONTROL,
            'X-Edge-Cache': 'HIT-R2'
        });
        if (request.method === 'HEAD') {
            await r2Obj.body?.cancel().catch(() => {});
            return new Response(null, { status: 200, headers });
        }
        const [clientBody, cacheBody] = r2Obj.body.tee();
        const cacheHeaders = new Headers(headers);
        cacheHeaders.set('X-Edge-Cache', 'HIT-EDGE');
        ctx.waitUntil(
            cache.put(cacheKey, new Response(cacheBody, { status: 200, headers: cacheHeaders }))
        );
        return new Response(clientBody, { status: 200, headers });
    }
    if (r2Obj) {
        await r2Obj.body?.cancel().catch(() => {});
    }

    let card: CardPayload;
    if (isDefault) {
        card = defaultCardPayload();
    } else if (articleMatch) {
        card = await resolveArticleCard(articleMatch[1], env);
    } else {
        card = await resolveUserCard(userMatch![1], env);
    }

    const pngBytes = await renderOgPng(card);
    const responseHeaders = new Headers({
        'Content-Type': 'image/png',
        'Cache-Control': card.cacheControl,
        'X-Content-Type-Options': 'nosniff',
        'X-Edge-Cache': 'MISS'
    });

    if (card.r2Key) {
        const cacheHeaders = new Headers(responseHeaders);
        cacheHeaders.set('X-Edge-Cache', 'HIT-EDGE');
        ctx.waitUntil(
            Promise.all([
                env.MEDIA_BUCKET.put(card.r2Key, pngBytes, {
                    httpMetadata: { contentType: 'image/png', cacheControl: card.cacheControl }
                }),
                cache.put(cacheKey, new Response(pngBytes, { status: 200, headers: cacheHeaders }))
            ])
        );
    }

    return new Response(request.method === 'HEAD' ? null : pngBytes, {
        status: 200,
        headers: responseHeaders
    });
}
