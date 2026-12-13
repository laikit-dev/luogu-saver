import type { EdgeEnv } from '../cloudflare.config';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_ARCHIVE_BODY_BYTES = 16 * 1024;
const MAX_ARCHIVE_BATCH = 20;
const AVATAR_REVALIDATE_SECONDS = 7 * 24 * 3600;
const ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const AVATAR_CACHE_CONTROL = 'public, max-age=604800, stale-while-revalidate=86400';
const ARCHIVE_MARKER_CACHE_CONTROL = 'public, max-age=2592000';

const AVATAR_PATH_RE = /^\/avatar\/(\d{1,10})\.png$/;
const LUOGU_PATH_RE = /^\/luogu\/(upload\/[A-Za-z0-9._/%-]+)$/;

const ALLOWED_REFERER_SUFFIXES = [
    'luogu.me',
    'luogu.men',
    'luogu.me.uk',
    'luogu.com.im',
    'luogu.date',
    'luogu.us'
];

const UPSTREAM_HEADERS: Record<string, string> = {
    Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.8',
    Referer: 'https://www.luogu.com.cn/',
    'User-Agent': 'Mozilla/5.0 (compatible; LuoguSaverEdge/1.0; +https://www.luogu.me)'
};

function isAllowedReferer(refererHeader: string | null): boolean {
    if (!refererHeader) return true;
    let hostname: string;
    try {
        hostname = new URL(refererHeader).hostname.toLowerCase();
    } catch {
        return false;
    }
    if (
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === '[::1]' ||
        hostname === 'luogu-saver-cdn.vercel.app' ||
        (hostname.endsWith('.vercel.app') && hostname.startsWith('luogu-saver-'))
    ) {
        return true;
    }
    return ALLOWED_REFERER_SUFFIXES.some(
        domain => hostname === domain || hostname.endsWith(`.${domain}`)
    );
}

function isSafeImageType(contentType: string | null): contentType is string {
    if (!contentType) return false;
    const normalized = contentType.split(';', 1)[0].trim().toLowerCase();
    return normalized.startsWith('image/') && normalized !== 'image/svg+xml';
}

function buildImageHeaders(
    contentType: string,
    cacheControl: string,
    edgeCacheStatus: string
): Headers {
    const headers = new Headers();
    headers.set('Content-Type', contentType);
    headers.set('Cache-Control', cacheControl);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    headers.set('X-Edge-Cache', edgeCacheStatus);
    return headers;
}

async function readBoundedBytes(
    body: ReadableStream<Uint8Array> | null,
    maxBytes: number
): Promise<Uint8Array | null> {
    if (!body) return null;
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxBytes) {
            await reader.cancel('Payload exceeds limit').catch(() => {});
            return null;
        }
        chunks.push(value);
    }

    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return result;
}

interface ResolvedImageTarget {
    r2Key: string;
    upstreamUrl: string;
    cacheControl: string;
    isAvatar: boolean;
}

function resolveTarget(pathname: string): ResolvedImageTarget | null {
    const avatarMatch = AVATAR_PATH_RE.exec(pathname);
    if (avatarMatch) {
        const uid = avatarMatch[1];
        return {
            r2Key: `avatar/${uid}.png`,
            upstreamUrl: `https://cdn.luogu.com.cn/upload/usericon/${uid}.png`,
            cacheControl: AVATAR_CACHE_CONTROL,
            isAvatar: true
        };
    }

    const luoguMatch = LUOGU_PATH_RE.exec(pathname);
    if (luoguMatch) {
        const path = luoguMatch[1];
        if (path.includes('..') || path.includes('\\') || path.includes('//')) {
            return null;
        }
        return {
            r2Key: `luogu/${path}`,
            upstreamUrl: `https://cdn.luogu.com.cn/${path}`,
            cacheControl: ASSET_CACHE_CONTROL,
            isAvatar: false
        };
    }

    return null;
}

async function fetchUpstreamImage(
    target: ResolvedImageTarget
): Promise<{ bytes: Uint8Array; contentType: string } | { status: number; message: string }> {
    let upstream: Response;
    try {
        upstream = await fetch(target.upstreamUrl, {
            headers: UPSTREAM_HEADERS,
            signal: AbortSignal.timeout(8000)
        });
    } catch (error) {
        console.error(
            JSON.stringify({
                event: 'image_upstream_fetch_error',
                r2Key: target.r2Key,
                error: String(error)
            })
        );
        return { status: 502, message: 'Upstream image fetch failed' };
    }

    if (!upstream.ok) {
        return {
            status: upstream.status === 404 ? 404 : 502,
            message: upstream.status === 404 ? 'Image not found' : 'Upstream error'
        };
    }

    const contentType = upstream.headers.get('content-type');
    if (!isSafeImageType(contentType)) {
        return { status: 415, message: 'Unsupported media type' };
    }

    const declaredLength = Number(upstream.headers.get('content-length') ?? '0');
    if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
        return { status: 413, message: 'Image exceeds size limit' };
    }

    const bytes = await readBoundedBytes(upstream.body, MAX_IMAGE_BYTES);
    if (!bytes) {
        return { status: 413, message: 'Image exceeds size limit' };
    }

    return { bytes, contentType };
}

async function persistTarget(
    target: ResolvedImageTarget,
    env: EdgeEnv,
    cache: Cache,
    cacheKey: Request,
    bytes: Uint8Array,
    contentType: string
): Promise<void> {
    const cacheHeaders = buildImageHeaders(contentType, target.cacheControl, 'HIT-EDGE');
    await Promise.allSettled([
        env.MEDIA_BUCKET.put(target.r2Key, bytes, {
            httpMetadata: {
                contentType,
                cacheControl: target.cacheControl
            }
        }),
        cache.put(cacheKey, new Response(bytes, { status: 200, headers: cacheHeaders }))
    ]);
}

async function revalidateAvatar(
    target: ResolvedImageTarget,
    env: EdgeEnv,
    cache: Cache,
    cacheKey: Request
): Promise<void> {
    const fetched = await fetchUpstreamImage(target);
    if ('status' in fetched) return;
    await persistTarget(target, env, cache, cacheKey, fetched.bytes, fetched.contentType);
}

function resolveArchiveTargets(paths: unknown): ResolvedImageTarget[] {
    if (!Array.isArray(paths)) return [];
    const seen = new Set<string>();
    const targets: ResolvedImageTarget[] = [];

    for (const raw of paths) {
        if (typeof raw !== 'string') continue;
        const normalized = raw.replace(/^\/+/, '');
        if (!normalized.startsWith('upload/') || normalized.startsWith('upload/usericon/')) {
            continue;
        }
        const target = resolveTarget(`/luogu/${normalized}`);
        if (!target || seen.has(target.r2Key)) continue;
        seen.add(target.r2Key);
        targets.push(target);
        if (targets.length >= MAX_ARCHIVE_BATCH) break;
    }

    return targets;
}

async function archiveTargetsInBackground(
    targets: ResolvedImageTarget[],
    env: EdgeEnv,
    cache: Cache
): Promise<void> {
    for (const target of targets) {
        const markerKey = new Request(`https://img.luogu.me/_archived/${target.r2Key}`, {
            method: 'GET'
        });
        try {
            if (await cache.match(markerKey)) {
                continue;
            }
            const existing = await env.MEDIA_BUCKET.head(target.r2Key);
            if (!existing) {
                const fetched = await fetchUpstreamImage(target);
                if ('status' in fetched) {
                    continue;
                }
                await env.MEDIA_BUCKET.put(target.r2Key, fetched.bytes, {
                    httpMetadata: {
                        contentType: fetched.contentType,
                        cacheControl: target.cacheControl
                    }
                });
            }
            await cache.put(
                markerKey,
                new Response('1', {
                    status: 200,
                    headers: { 'Cache-Control': ARCHIVE_MARKER_CACHE_CONTROL }
                })
            );
        } catch (error) {
            console.warn(
                JSON.stringify({
                    event: 'image_archive_error',
                    r2Key: target.r2Key,
                    error: String(error)
                })
            );
        }
    }
}

async function handleArchivePost(
    request: Request,
    env: EdgeEnv,
    ctx: ExecutionContext
): Promise<Response> {
    const callerOrigin = request.headers.get('origin') || request.headers.get('referer');
    if (!callerOrigin || !isAllowedReferer(callerOrigin)) {
        return new Response('Forbidden', { status: 403 });
    }

    const bodyBytes = await readBoundedBytes(request.body, MAX_ARCHIVE_BODY_BYTES);
    if (!bodyBytes) {
        return new Response('Payload Too Large', { status: 413 });
    }

    let payload: { paths?: unknown };
    try {
        payload = JSON.parse(new TextDecoder().decode(bodyBytes)) as { paths?: unknown };
    } catch {
        return new Response('Bad Request', { status: 400 });
    }

    const targets = resolveArchiveTargets(payload?.paths);
    if (targets.length > 0) {
        ctx.waitUntil(archiveTargetsInBackground(targets, env, caches.default));
    }

    return new Response(null, { status: 202 });
}

export async function handleImageRequest(
    request: Request,
    env: EdgeEnv,
    ctx: ExecutionContext
): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/archive' && request.method === 'POST') {
        return handleArchivePost(request, env, ctx);
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405 });
    }

    if (url.pathname === '/robots.txt') {
        return new Response('User-agent: *\nDisallow: /\n', {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
    }

    if (!isAllowedReferer(request.headers.get('referer'))) {
        return new Response('Hotlink Forbidden', { status: 403 });
    }

    const target = resolveTarget(url.pathname);
    if (!target) {
        return new Response('Not Found', { status: 404 });
    }

    const cache = caches.default;
    const cacheKey = new Request(`https://img.luogu.me${url.pathname}`, { method: 'GET' });
    const cached = await cache.match(cacheKey);
    if (cached) {
        if (request.method === 'HEAD') {
            return new Response(null, { status: cached.status, headers: cached.headers });
        }
        return cached;
    }

    const r2Object = await env.MEDIA_BUCKET.get(target.r2Key);
    if (r2Object) {
        const contentType = r2Object.httpMetadata?.contentType || 'application/octet-stream';
        const edgeHeaders = buildImageHeaders(contentType, target.cacheControl, 'HIT-R2');

        if (request.method === 'GET') {
            const cacheHeaders = buildImageHeaders(contentType, target.cacheControl, 'HIT-EDGE');
            const [clientBody, cacheBody] = r2Object.body.tee();
            ctx.waitUntil(
                cache.put(cacheKey, new Response(cacheBody, { status: 200, headers: cacheHeaders }))
            );

            if (
                target.isAvatar &&
                Date.now() - r2Object.uploaded.getTime() > AVATAR_REVALIDATE_SECONDS * 1000
            ) {
                ctx.waitUntil(
                    revalidateAvatar(target, env, cache, cacheKey).catch(error => {
                        console.warn(
                            JSON.stringify({
                                event: 'avatar_revalidate_error',
                                r2Key: target.r2Key,
                                error: String(error)
                            })
                        );
                    })
                );
            }

            return new Response(clientBody, { status: 200, headers: edgeHeaders });
        }

        await r2Object.body?.cancel().catch(() => {});
        return new Response(null, { status: 200, headers: edgeHeaders });
    }

    const fetched = await fetchUpstreamImage(target);
    if ('status' in fetched) {
        return new Response(fetched.message, {
            status: fetched.status,
            headers: { 'Cache-Control': 'public, max-age=60' }
        });
    }

    // Persist to R2 and edge cache in the background so cold MISS responses stream immediately.
    ctx.waitUntil(
        persistTarget(target, env, cache, cacheKey, fetched.bytes, fetched.contentType).catch(
            error => {
                console.warn(
                    JSON.stringify({
                        event: 'image_persist_error',
                        r2Key: target.r2Key,
                        error: String(error)
                    })
                );
            }
        )
    );

    const missHeaders = buildImageHeaders(fetched.contentType, target.cacheControl, 'MISS');
    return new Response(request.method === 'HEAD' ? null : fetched.bytes, {
        status: 200,
        headers: missHeaders
    });
}
