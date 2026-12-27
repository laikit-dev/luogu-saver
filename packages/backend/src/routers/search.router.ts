import Router from 'koa-router';
import { Context, DefaultState } from 'koa';
import { In } from 'typeorm';
import { User } from '@/entities/user';
import {
    type ArticleSearchMode,
    type ArticleSearchSort,
    SearchService
} from '@/services/search.service';
import { logger } from '@/lib/logger';
import { clampInt } from '@/utils/number';
import { publicAuthorCache, type PublicAuthorSummary } from '@/utils/lru-cache';
import { backendMsg } from '@/shared/message-keys';

const PUBLIC_AUTHOR_L1_TTL_MS = 30_000;
const PUBLIC_AUTHOR_REDIS_TTL_SECONDS = 300;
const PUBLIC_AUTHOR_NEGATIVE_REDIS_TTL_SECONDS = 30;

async function getRedisClientIfAvailable() {
    try {
        const { config } = await import('@/config');
        if (!config?.redis?.host) return null;
        const { redisClient } = await import('@/lib/redis');
        return redisClient;
    } catch {
        return null;
    }
}

export function clearSearchAuthorCache(): void {
    publicAuthorCache.clear();
}

const router = new Router<DefaultState, Context>({ prefix: '/search' });
const ALLOWED_SORTS = new Set<ArticleSearchSort>([
    'relevance',
    'updated_desc',
    'updated_asc',
    'views_desc',
    'priority_desc'
]);

function toStringList(value: unknown): string[] {
    if (value === undefined || value === null) return [];
    const rawItems = Array.isArray(value) ? value : [value];
    return rawItems
        .filter((item): item is string => typeof item === 'string')
        .flatMap(item => item.split(','))
        .map(item => item.trim())
        .filter(Boolean);
}

function parseOptionalInteger(value: unknown): number | undefined {
    const raw = Array.isArray(value) ? value[0] : value;
    if (raw === undefined || raw === null || raw === '') return undefined;
    const parsed = Number(raw);
    return Number.isInteger(parsed) ? parsed : undefined;
}

function parseOptionalNonNegativeNumber(value: unknown): number | undefined {
    const raw = Array.isArray(value) ? value[0] : value;
    if (raw === undefined || raw === null || raw === '') return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseCategoryParam(value: unknown): number | number[] | undefined {
    const categories = [
        ...new Set(
            toStringList(value)
                .map(item => Number(item))
                .filter(num => Number.isInteger(num))
        )
    ].slice(0, 20);
    if (categories.length === 0) return undefined;
    return categories.length === 1 ? categories[0] : categories;
}

function parseTagsParam(value: unknown): string[] | undefined {
    const tags = [...new Set(toStringList(value))].slice(0, 10);
    return tags.length > 0 ? tags : undefined;
}

const ALLOWED_MODES = new Set<ArticleSearchMode>(['hybrid', 'keyword']);

function parseSortParam(value: unknown): ArticleSearchSort | undefined {
    const raw = Array.isArray(value) ? value[0] : value;
    if (typeof raw !== 'string') return undefined;
    return ALLOWED_SORTS.has(raw as ArticleSearchSort) ? (raw as ArticleSearchSort) : undefined;
}

function parseModeParam(value: unknown): ArticleSearchMode | undefined {
    const raw = Array.isArray(value) ? value[0] : value;
    if (typeof raw !== 'string') return undefined;
    return ALLOWED_MODES.has(raw as ArticleSearchMode) ? (raw as ArticleSearchMode) : undefined;
}

function isValidPublicAuthorSummary(value: unknown): value is PublicAuthorSummary {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const candidate = value as Record<string, unknown>;
    return (
        typeof candidate.id === 'number' &&
        Number.isInteger(candidate.id) &&
        typeof candidate.name === 'string' &&
        typeof candidate.color === 'string' &&
        typeof candidate.ccfLevel === 'number' &&
        typeof candidate.xcpcLevel === 'number' &&
        (candidate.badge === null || typeof candidate.badge === 'string')
    );
}

async function getSearchAuthors(authorIds: number[]) {
    const resolved = new Map<number, PublicAuthorSummary>();
    if (!authorIds.length) return resolved;

    const l1Missing: number[] = [];
    for (const id of authorIds) {
        const cached = publicAuthorCache.get(String(id));
        if (cached !== undefined) {
            if (cached !== null) resolved.set(id, cached);
        } else {
            l1Missing.push(id);
        }
    }
    if (l1Missing.length === 0) return resolved;

    const dbMissing: number[] = [];
    const redis = await getRedisClientIfAvailable();
    if (redis) {
        try {
            const rawEntries = await redis.mget(...l1Missing.map(id => `user:public:${id}`));
            l1Missing.forEach((id, index) => {
                const raw = rawEntries[index];
                if (raw === null || raw === undefined) {
                    dbMissing.push(id);
                    return;
                }
                if (raw === 'null') {
                    publicAuthorCache.set(String(id), null, PUBLIC_AUTHOR_L1_TTL_MS);
                    return;
                }
                try {
                    const parsed: unknown = JSON.parse(raw);
                    if (!isValidPublicAuthorSummary(parsed)) {
                        dbMissing.push(id);
                        return;
                    }
                    publicAuthorCache.set(String(id), parsed, PUBLIC_AUTHOR_L1_TTL_MS);
                    resolved.set(id, parsed);
                } catch {
                    dbMissing.push(id);
                }
            });
        } catch (error) {
            logger.warn({ error }, 'Failed to read search authors from Redis');
            dbMissing.length = 0;
            dbMissing.push(...l1Missing);
        }
    } else {
        dbMissing.push(...l1Missing);
    }

    if (dbMissing.length === 0) return resolved;

    try {
        const authors = await User.find({
            where: { id: In(dbMissing) },
            select: {
                id: true,
                name: true,
                color: true,
                ccfLevel: true,
                xcpcLevel: true,
                badge: true
            }
        });
        const foundById = new Map<number, PublicAuthorSummary>();
        for (const author of authors) {
            const summary: PublicAuthorSummary = {
                id: author.id,
                name: author.name,
                color: author.color,
                ccfLevel: author.ccfLevel,
                xcpcLevel: author.xcpcLevel,
                badge: author.badge ?? null
            };
            foundById.set(author.id, summary);
            resolved.set(author.id, summary);
            publicAuthorCache.set(String(author.id), summary, PUBLIC_AUTHOR_L1_TTL_MS);
        }

        const missingInDb: number[] = [];
        for (const id of dbMissing) {
            if (!foundById.has(id)) {
                publicAuthorCache.set(String(id), null, PUBLIC_AUTHOR_L1_TTL_MS);
                missingInDb.push(id);
            }
        }

        if (redis) {
            const pipe = redis.pipeline();
            for (const [id, summary] of foundById) {
                pipe.set(
                    `user:public:${id}`,
                    JSON.stringify(summary),
                    'EX',
                    PUBLIC_AUTHOR_REDIS_TTL_SECONDS
                );
            }
            for (const id of missingInDb) {
                pipe.set(
                    `user:public:${id}`,
                    'null',
                    'EX',
                    PUBLIC_AUTHOR_NEGATIVE_REDIS_TTL_SECONDS
                );
            }
            pipe.exec().catch(error =>
                logger.warn({ error }, 'Failed to write search authors to Redis')
            );
        }
    } catch (error) {
        logger.warn({ error }, 'Failed to load article search authors');
    }

    return resolved;
}

router.get('/articles', async (ctx: Context) => {
    try {
        const minViews = parseOptionalInteger(ctx.query.minViews);
        const mode = parseModeParam(ctx.query.mode);
        const result = await SearchService.searchArticles({
            q: typeof ctx.query.q === 'string' ? ctx.query.q : '',
            page: clampInt(ctx.query.page, 1, 1, Number.MAX_SAFE_INTEGER),
            limit: clampInt(ctx.query.limit, 10, 1, 50),
            category: parseCategoryParam(ctx.query.category),
            authorId: parseOptionalInteger(ctx.query.authorId),
            tags: parseTagsParam(ctx.query.tags),
            updatedAfter: parseOptionalNonNegativeNumber(ctx.query.updatedAfter),
            updatedBefore: parseOptionalNonNegativeNumber(ctx.query.updatedBefore),
            minViews: minViews !== undefined && minViews >= 0 ? minViews : undefined,
            sort: parseSortParam(ctx.query.sort),
            ...(mode ? { mode } : {})
        });

        const authorIds = new Set(
            result.hits
                .map(hit => hit.authorId)
                .filter(id => Number.isInteger(id) && id >= 1 && id <= 4294967295)
        );
        const authors = await getSearchAuthors([...authorIds]);
        ctx.success({
            ...result,
            hits: result.hits.map(hit => ({ ...hit, author: authors.get(hit.authorId) ?? null }))
        });
    } catch (error) {
        logger.error({ error }, 'Failed to search articles');
        ctx.fail(500, error instanceof Error ? error.message : backendMsg('search.articlesFailed'));
    }
});

export default router;
