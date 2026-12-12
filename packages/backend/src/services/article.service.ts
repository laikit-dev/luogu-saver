import { Cacheable } from '@/decorators/cacheable';
import { CacheEvict, evictCache } from '@/decorators/cache-evict';
import { Article } from '@/entities/article';
import { EntityManager, In } from 'typeorm';
import { ArticleHistoryService } from './article-history.service';
import { ArticleCategory } from '@/shared/article';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { markContentChecked, saveHashedContent } from '@/services/helpers/hashed-content.helper';
import { backfillPublishTime, normalizePublishTime } from '@/services/helpers/publish-time.helper';
import {
    mapPublicAuthorFromRawRow,
    parseJsonStringArray,
    PUBLIC_AUTHOR_RAW_SELECT,
    toDateOrNull,
    toRequiredDate,
    type PublicAuthorRawRow
} from '@/services/helpers/public-author.helper';
import type { Article as LuoguArticle } from '@/types/luogu-api';
import { clampInt } from '@/utils/number';
import { retryOnTransactionConflict } from '@/utils/db-errors';
import { logger } from '@/lib/logger';
import { redisClient } from '@/lib/redis';
import {
    BODY_TAG_SCAN_CHARS,
    extractArticleTagsByRules,
    mergeArticleTags,
    scoreArticleTagsByRules
} from '@/services/article-tagging.service';
import type { User } from '@/entities/user';
import { sampleWithoutReplacement } from '@/utils/array';

export type ArticleAccessMeta = Pick<
    Article,
    'id' | 'deleted' | 'deleteReason' | 'title' | 'authorId' | 'commentsFetchedAt'
>;

export type RecommendationArticleRow = {
    id: string;
    title: string;
    category: ArticleCategory;
    updatedAt: Date;
    tags: string[];
    summary?: string | null;
    viewCount?: number;
    author?: User;
};

const RECENT_ID_POOL_SIZE = 3000;
const RECENT_CONTENT_PREVIEW_CHARS = 600;
const VIEW_COUNT_BUFFER_KEY = 'article:view_count_buffer';
const VIEW_COUNT_FLUSH_INTERVAL_MS = 30_000;
const VIEW_COUNT_FLUSH_CHUNK_SIZE = 200;
const POP_VIEW_COUNTS_LUA = `
local entries = redis.call('HGETALL', KEYS[1])
if #entries > 0 then
    redis.call('DEL', KEYS[1])
end
return entries
`;

interface RawArticleRow extends PublicAuthorRawRow {
    id: string;
    title: string;
    content: string;
    author_id: number | string;
    category: number | string;
    upvote: number | string;
    favor_count: number | string;
    solution_for_pid: string | null;
    priority: number | string;
    deleted: number | boolean;
    tags: unknown;
    publish_time: number | string | null;
    created_at: Date | string;
    updated_at: Date | string;
    delete_reason: string | null;
    content_hash: string | null;
    view_count: number | string;
    summary: string | null;
    comments_fetched_at: Date | string | null;
    checked_at: Date | string | null;
}

interface RawArticleAccessMetaRow {
    id: string;
    deleted: number | boolean;
    delete_reason: string | null;
    title: string;
    author_id: number | string;
    comments_fetched_at: Date | string | null;
}

interface RawRecommendationArticleRow extends PublicAuthorRawRow {
    id: string;
    title: string;
    category: number | string;
    updated_at: Date | string;
    tags: unknown;
    summary: string | null;
    view_count: number | string | null;
}

const ARTICLE_BASE_RAW_COLUMNS = `a.id,
    a.title,
    a.author_id,
    a.category,
    a.upvote,
    a.favor_count,
    a.solution_for_pid,
    a.priority,
    a.deleted,
    a.tags,
    a.publish_time,
    a.created_at,
    a.updated_at,
    a.delete_reason,
    a.content_hash,
    a.view_count,
    a.summary,
    a.comments_fetched_at,
    a.checked_at`;

function mapRawArticleRow(row: RawArticleRow): Article {
    return {
        id: row.id,
        title: row.title,
        content: row.content ?? '',
        authorId: Number(row.author_id),
        category: Number(row.category),
        upvote: Number(row.upvote ?? 0),
        favorCount: Number(row.favor_count ?? 0),
        solutionForPid: row.solution_for_pid ?? null,
        priority: Number(row.priority ?? 0),
        deleted: Boolean(Number(row.deleted)),
        tags: parseJsonStringArray(row.tags),
        publishTime: row.publish_time == null ? null : Number(row.publish_time),
        createdAt: toRequiredDate(row.created_at),
        updatedAt: toRequiredDate(row.updated_at),
        deleteReason: row.delete_reason ?? null,
        contentHash: row.content_hash ?? null,
        viewCount: Number(row.view_count ?? 0),
        summary: row.summary ?? null,
        commentsFetchedAt: toDateOrNull(row.comments_fetched_at),
        checkedAt: toDateOrNull(row.checked_at),
        author: mapPublicAuthorFromRawRow(row) ?? null
    } as unknown as Article;
}

export class ArticleService {
    private static viewCountFlushTimer: NodeJS.Timeout | null = null;
    private static viewCountFlushPromise: Promise<number> | null = null;
    /**
     * Get article by ID (cached for 10 minutes without class-transformer hydration).
     * Note: Redis cache hits return plain JSON objects, so Date fields are serialized ISO strings.
     * Callers needing typed Date methods must pass a manager or call getArticleByIdWithoutCache.
     *
     * @param id Article ID
     * @return Article or null if not found
     */
    @Cacheable(600, id => `article:${id}`)
    static async getArticleById(id: string, manager?: EntityManager): Promise<Article | null> {
        return await this.getArticleByIdWithoutCache(id, manager);
    }

    static async getArticleByIdWithoutCache(
        id: string,
        manager?: EntityManager
    ): Promise<Article | null> {
        const rows: RawArticleRow[] = await getServiceRepository<Article>(Article, manager).query(
            `SELECT ${ARTICLE_BASE_RAW_COLUMNS}, a.content, ${PUBLIC_AUTHOR_RAW_SELECT}
             FROM article a
             LEFT JOIN \`user\` u ON u.id = a.author_id
             WHERE a.id = ?
             LIMIT 1`,
            [id]
        );
        return rows.length > 0 ? mapRawArticleRow(rows[0]) : null;
    }

    /**
     * Lightweight article metadata projection for access checks and auxiliary endpoints
     * without transferring `mediumtext` `content` or joining `user`.
     */
    static async getArticleAccessMeta(
        id: string,
        manager?: EntityManager
    ): Promise<ArticleAccessMeta | null> {
        const rows: RawArticleAccessMetaRow[] = await getServiceRepository<Article>(
            Article,
            manager
        ).query(
            `SELECT id, deleted, delete_reason, title, author_id, comments_fetched_at
             FROM article
             WHERE id = ?
             LIMIT 1`,
            [id]
        );
        if (rows.length === 0) return null;
        const row = rows[0];
        return {
            id: row.id,
            deleted: Boolean(Number(row.deleted)),
            deleteReason: row.delete_reason ?? null,
            title: row.title,
            authorId: Number(row.author_id),
            commentsFetchedAt: toDateOrNull(row.comments_fetched_at)
        };
    }

    static async articleExists(id: string, manager?: EntityManager): Promise<boolean> {
        const row = await getServiceRepository<Article>(Article, manager).findOne({
            where: { id },
            select: ['id']
        });
        return Boolean(row);
    }

    /**
     * Loads only the fields required to construct Chroma vector metadata without `content` or `author`.
     */
    static async getArticleEmbeddingMeta(
        id: string,
        manager?: EntityManager
    ): Promise<Article | null> {
        return await getServiceRepository<Article>(Article, manager).findOne({
            where: { id },
            select: ['id', 'title', 'authorId', 'category', 'tags', 'deleted']
        });
    }

    /**
     * Updates only `article.summary` without loading `mediumtext` `content` or evicting `article:count`.
     */
    static async updateArticleSummary(
        id: string,
        summary: string,
        manager?: EntityManager
    ): Promise<boolean> {
        const repo = getServiceRepository<Article>(Article, manager);
        const exists = await this.articleExists(id, manager);
        if (!exists) return false;
        await repo.update({ id }, { summary });
        if (!manager) {
            await evictCache(`article:${id}`);
        }
        return true;
    }

    /**
     * Updates both `article.summary` and `article.tags` (merging deterministic rule scores
     * over metadata + summary with curated LLM tags) without loading full `mediumtext` bodies.
     */
    static async updateArticleSummaryAndTags(
        id: string,
        summary: string,
        llmTags: readonly string[] = [],
        manager?: EntityManager
    ): Promise<string[] | null> {
        const repo = getServiceRepository<Article>(Article, manager);
        const rows: Array<{
            id: string;
            title: string;
            category: number | string;
            solution_for_pid: string | null;
            content_prefix: string | null;
        }> = await repo.query(
            `SELECT id, title, category, solution_for_pid, LEFT(content, ?) AS content_prefix
             FROM article
             WHERE id = ?
             LIMIT 1`,
            [BODY_TAG_SCAN_CHARS, id]
        );
        if (rows.length === 0) return null;

        const meta = rows[0];
        const ruleScores = scoreArticleTagsByRules({
            title: meta.title,
            summary,
            content: meta.content_prefix ?? '',
            category: Number(meta.category),
            solutionForPid: meta.solution_for_pid
        });
        const tags = mergeArticleTags(ruleScores, llmTags);

        await repo.update({ id }, { summary, tags });
        if (!manager) {
            await evictCache(`article:${id}`);
        }
        return tags;
    }

    /**
     * Populates empty `article.tags` for existing articles once at startup without
     * overwriting existing tags or blocking live request handling.
     */
    static async backfillEmptyArticleTags(batchSize: number = 500): Promise<{
        skipped: boolean;
        processed: number;
        updated: number;
        searchSynced: number;
    }> {
        const BACKFILL_DONE_KEY = 'article:tags:backfill:v1:done';
        const BACKFILL_LOCK_KEY = 'article:tags:backfill:v1:lock';
        const BACKFILL_LOCK_TTL_SEC = 600;

        if (await redisClient.get(BACKFILL_DONE_KEY)) {
            return { skipped: true, processed: 0, updated: 0, searchSynced: 0 };
        }
        const lockAcquired = await redisClient.set(
            BACKFILL_LOCK_KEY,
            '1',
            'EX',
            BACKFILL_LOCK_TTL_SEC,
            'NX'
        );
        if (lockAcquired !== 'OK') {
            return { skipped: true, processed: 0, updated: 0, searchSynced: 0 };
        }

        const normalizedBatchSize = clampInt(batchSize, 500, 1, 2000);
        const repo = getServiceRepository<Article>(Article);
        const { SearchService } = await import('@/services/search.service');

        let processed = 0;
        let updated = 0;
        let searchSynced = 0;
        let afterId = '';
        let nextProgressLogAt = 10_000;

        try {
            while (true) {
                const rows: Array<{
                    id: string;
                    title: string;
                    summary: string | null;
                    category: number | string;
                    solution_for_pid: string | null;
                    tags: unknown;
                    content_prefix: string | null;
                }> = await repo.query(
                    `SELECT id, title, summary, category, solution_for_pid, tags,
                            LEFT(content, ?) AS content_prefix
                     FROM article
                     WHERE deleted = 0 AND id > ?
                     ORDER BY id ASC
                     LIMIT ?`,
                    [BODY_TAG_SCAN_CHARS, afterId, normalizedBatchSize]
                );
                if (rows.length === 0) break;
                afterId = rows[rows.length - 1].id;

                const updates: Array<{ id: string; tags: string[] }> = [];
                for (const row of rows) {
                    processed += 1;
                    if (parseJsonStringArray(row.tags).length > 0) continue;

                    const nextTags = extractArticleTagsByRules({
                        title: row.title,
                        summary: row.summary,
                        content: row.content_prefix,
                        category: Number(row.category),
                        solutionForPid: row.solution_for_pid
                    });
                    if (nextTags.length > 0) {
                        updates.push({ id: row.id, tags: nextTags });
                    }
                }

                if (updates.length > 0) {
                    await retryOnTransactionConflict(() =>
                        Article.transaction(async manager => {
                            for (const item of updates) {
                                await manager.query('UPDATE article SET tags = ? WHERE id = ?', [
                                    JSON.stringify(item.tags),
                                    item.id
                                ]);
                            }
                        })
                    );
                    updated += updates.length;
                    try {
                        searchSynced += await SearchService.updateArticleTagsBatch(updates);
                    } catch (error) {
                        logger.warn(
                            { error, batchCount: updates.length },
                            'Failed to sync backfilled article tags to Meilisearch'
                        );
                    }
                }

                if (processed >= nextProgressLogAt) {
                    logger.info(
                        { processed, updated, searchSynced },
                        'Article tag backfill progress'
                    );
                    nextProgressLogAt += 10_000;
                }

                await redisClient.expire(BACKFILL_LOCK_KEY, BACKFILL_LOCK_TTL_SEC).catch(() => {});
                await new Promise(resolve => setTimeout(resolve, 50));
            }

            await redisClient.set(BACKFILL_DONE_KEY, '1');
            logger.info({ processed, updated, searchSynced }, 'Completed article tag backfill');
            return { skipped: false, processed, updated, searchSynced };
        } finally {
            await redisClient.del(BACKFILL_LOCK_KEY).catch(error => {
                logger.warn({ error }, 'Failed to release article tag backfill lock');
            });
        }
    }

    /*
     * Get recent articles ordered by priority and updatedAt.
     *
     * Projects `LEFT(content, 600)` in SQL so full `mediumtext` bodies are not transferred or cached.
     * Caches only requests without `updatedAfter` to prevent unbounded cache-key cardinality.
     *
     * @param count Number of articles to retrieve
     * @param updatedAfter Optional date to filter articles updated after this date
     * @return List of recent articles
     */
    static async getRecentArticles(
        count: number = 20,
        updatedAfter?: Date,
        manager?: EntityManager
    ): Promise<Article[]> {
        if (!updatedAfter && !manager) {
            return await this.getRecentArticlesCached(count);
        }
        return await this.queryRecentArticles(count, updatedAfter, manager);
    }

    @Cacheable(600, (count: number) => `article:recent:${count}:all`)
    private static async getRecentArticlesCached(count: number): Promise<Article[]> {
        return await this.queryRecentArticles(count);
    }

    private static async queryRecentArticles(
        count: number,
        updatedAfter?: Date,
        manager?: EntityManager
    ): Promise<Article[]> {
        const params: unknown[] = [];
        let whereClause = 'WHERE a.deleted = 0';
        if (updatedAfter) {
            whereClause += ' AND a.updated_at > ?';
            params.push(updatedAfter);
        }
        params.push(count);
        const rows: RawArticleRow[] = await getServiceRepository<Article>(Article, manager).query(
            `SELECT ${ARTICLE_BASE_RAW_COLUMNS},
                    LEFT(a.content, ${RECENT_CONTENT_PREVIEW_CHARS}) AS content,
                    ${PUBLIC_AUTHOR_RAW_SELECT}
             FROM article a
             LEFT JOIN \`user\` u ON u.id = a.author_id
             ${whereClause}
             ORDER BY a.priority DESC, a.updated_at DESC
             LIMIT ?`,
            params
        );
        return rows.map(mapRawArticleRow);
    }

    /*
     * Get total count of non-deleted articles.
     *
     * Result will be cached for 10 minutes.
     *
     * @return Total article count
     */
    @Cacheable(600, () => 'article:count')
    static async getArticleCount(manager?: EntityManager): Promise<number> {
        return await getServiceRepository<Article>(Article, manager).count({
            where: { deleted: false }
        });
    }

    private static async getTopArticleIdsByMetric(
        metricColumn: 'viewCount' | 'upvote' | 'favorCount',
        limit: number,
        manager?: EntityManager
    ): Promise<string[]> {
        const rows = await getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .select('article.id', 'id')
            .where('article.deleted = :deleted', { deleted: false })
            .orderBy(`article.${metricColumn}`, 'DESC')
            .addOrderBy('article.id', 'DESC')
            .limit(limit)
            .getRawMany<{ id: string }>();
        return rows.map(row => row.id);
    }

    /**
     * Computes hot article IDs via indexed top-K scans over view_count, upvote, and favor_count
     * rather than a full-table filesort on an unindexed arithmetic expression.
     */
    @Cacheable(300, (count = 200) => `article:recommendation:hot:${count}`)
    static async getHotArticleIds(count: number = 200, manager?: EntityManager): Promise<string[]> {
        if (count <= 0) return [];
        const perMetricLimit = Math.max(count * 2, 200);
        const [byView, byUpvote, byFavor, recentTieBreak] = await Promise.all([
            this.getTopArticleIdsByMetric('viewCount', perMetricLimit, manager),
            this.getTopArticleIdsByMetric('upvote', perMetricLimit, manager),
            this.getTopArticleIdsByMetric('favorCount', perMetricLimit, manager),
            manager
                ? this.getRecentArticleIdsWithoutCache(count, manager)
                : this.getRecentArticleIdPool().then(pool => pool.slice(0, count))
        ]);

        const candidateIds = [...new Set([...byView, ...byUpvote, ...byFavor, ...recentTieBreak])];
        if (candidateIds.length === 0) return [];

        const candidates = await getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .select([
                'article.id',
                'article.viewCount',
                'article.upvote',
                'article.favorCount',
                'article.updatedAt'
            ])
            .where('article.id IN (:...candidateIds)', { candidateIds })
            .andWhere('article.deleted = :deleted', { deleted: false })
            .getMany();

        candidates.sort((a, b) => {
            const scoreDiff =
                b.viewCount +
                b.upvote * 3 +
                b.favorCount * 5 -
                (a.viewCount + a.upvote * 3 + a.favorCount * 5);
            if (scoreDiff !== 0) return scoreDiff;
            const timeDiff = b.updatedAt.getTime() - a.updatedAt.getTime();
            if (timeDiff !== 0) return timeDiff;
            return b.id.localeCompare(a.id);
        });

        return candidates.slice(0, count).map(article => article.id);
    }

    /** Increments `view_count` for a non-deleted article without advancing `updated_at`. */
    static async incrementViewCount(id: string, manager?: EntityManager): Promise<void> {
        if (!manager) {
            try {
                await redisClient.hincrby(VIEW_COUNT_BUFFER_KEY, id, 1);
                return;
            } catch (error) {
                logger.warn(
                    { error, articleId: id },
                    'Failed to buffer article view count in Redis; falling back to direct DB update'
                );
            }
        }
        await this.incrementViewCountDirect(id, manager);
    }

    private static async incrementViewCountDirect(
        id: string,
        manager?: EntityManager
    ): Promise<void> {
        try {
            const repo = getServiceRepository<Article>(Article, manager);
            const values: Record<string, () => string> = {
                viewCount: () => 'view_count + 1'
            };
            const updateDateColumn = repo.metadata.updateDateColumn;
            if (updateDateColumn) {
                // Assigning the update date column to itself prevents MariaDB from advancing
                // `updated_at` on a view-count increment.
                const column = repo.manager.connection.driver.escape(updateDateColumn.databaseName);
                values[updateDateColumn.propertyName] = () => column;
            }
            await repo
                .createQueryBuilder()
                .update(Article)
                .set(values)
                .where('id = :id', { id })
                .andWhere('deleted = :deleted', { deleted: false })
                .execute();
        } catch (error) {
            logger.error({ error, articleId: id }, 'Failed to increment article view count');
        }
    }

    static startViewCountFlusher(): void {
        if (this.viewCountFlushTimer) return;
        this.viewCountFlushTimer = setInterval(() => {
            void this.flushViewCounts();
        }, VIEW_COUNT_FLUSH_INTERVAL_MS);
        this.viewCountFlushTimer.unref?.();
    }

    static async stopViewCountFlusher(): Promise<void> {
        if (this.viewCountFlushTimer) {
            clearInterval(this.viewCountFlushTimer);
            this.viewCountFlushTimer = null;
        }
        if (this.viewCountFlushPromise) {
            await this.viewCountFlushPromise;
        }
        await this.flushViewCounts();
    }

    /** Atomically pops buffered view-count increments from Redis and applies chunked SQL updates. */
    static async flushViewCounts(): Promise<number> {
        if (this.viewCountFlushPromise) return 0;
        const run = this.executeViewCountFlush().finally(() => {
            if (this.viewCountFlushPromise === run) {
                this.viewCountFlushPromise = null;
            }
        });
        this.viewCountFlushPromise = run;
        return run;
    }

    private static async executeViewCountFlush(): Promise<number> {
        try {
            const rawEntries = (await redisClient.eval(
                POP_VIEW_COUNTS_LUA,
                1,
                VIEW_COUNT_BUFFER_KEY
            )) as string[];
            if (!Array.isArray(rawEntries) || rawEntries.length === 0) return 0;

            const updates: Array<[string, number]> = [];
            for (let i = 0; i + 1 < rawEntries.length; i += 2) {
                const articleId = rawEntries[i];
                const delta = Number(rawEntries[i + 1]);
                if (articleId && Number.isInteger(delta) && delta > 0) {
                    updates.push([articleId, delta]);
                }
            }
            if (updates.length === 0) return 0;

            const repo = getServiceRepository<Article>(Article);
            let flushedCount = 0;
            for (let i = 0; i < updates.length; i += VIEW_COUNT_FLUSH_CHUNK_SIZE) {
                const chunk = updates.slice(i, i + VIEW_COUNT_FLUSH_CHUNK_SIZE);
                const caseParts: string[] = [];
                const params: unknown[] = [];
                const idPlaceholders: string[] = [];
                for (const [id, delta] of chunk) {
                    caseParts.push('WHEN ? THEN ?');
                    params.push(id, delta);
                    idPlaceholders.push('?');
                }
                for (const [id] of chunk) {
                    params.push(id);
                }
                try {
                    await repo.query(
                        `UPDATE article SET view_count = view_count + CASE id ${caseParts.join(' ')} ELSE 0 END, updated_at = updated_at WHERE id IN (${idPlaceholders.join(', ')}) AND deleted = 0`,
                        params
                    );
                    flushedCount += chunk.length;
                } catch (error) {
                    logger.error(
                        { error, chunkSize: chunk.length },
                        'Failed to flush article view count chunk; restoring increments to Redis'
                    );
                    try {
                        const pipeline = redisClient.pipeline();
                        for (const [id, delta] of chunk) {
                            pipeline.hincrby(VIEW_COUNT_BUFFER_KEY, id, delta);
                        }
                        await pipeline.exec();
                    } catch (restoreError) {
                        logger.error(
                            { error: restoreError, chunkSize: chunk.length },
                            'Failed to restore unflushed article view counts to Redis'
                        );
                    }
                }
            }
            return flushedCount;
        } catch (error) {
            logger.error({ error }, 'Failed to flush buffered article view counts');
            return 0;
        }
    }

    /*
     * Get recent articles without caching
     *
     * Result will not be cached
     *
     * @param count Number of articles to retrieve
     * @return List of recent articles
     */
    static async getRecentArticlesWithoutCache(
        count: number = 10,
        manager?: EntityManager
    ): Promise<Article[]> {
        return await getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .where('article.deleted = :deleted', { deleted: false })
            .orderBy('article.updatedAt', 'DESC')
            .limit(count)
            .getMany();
    }

    static async getRecentArticleIdsWithoutCache(
        count: number = 10,
        manager?: EntityManager
    ): Promise<string[]> {
        const rows = await getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .select('article.id', 'id')
            .where('article.deleted = :deleted', { deleted: false })
            .orderBy('article.updatedAt', 'DESC')
            .addOrderBy('article.id', 'DESC')
            .limit(count)
            .getRawMany<{ id: string }>();
        return rows.map(row => row.id);
    }

    @Cacheable(60, () => `article:recommendation:recent_pool:${RECENT_ID_POOL_SIZE}`)
    static async getRecentArticleIdPool(): Promise<string[]> {
        return this.getRecentArticleIdsWithoutCache(RECENT_ID_POOL_SIZE);
    }

    static async getRecentArticleIds(count: number = 10): Promise<string[]> {
        if (count <= RECENT_ID_POOL_SIZE) {
            return (await this.getRecentArticleIdPool()).slice(0, count);
        }
        return this.getRecentArticleIdsWithoutCache(count);
    }

    /** Unbiased partial Fisher-Yates sampling without replacement. */
    static sampleArticleIds(
        pool: readonly string[],
        count: number,
        exclude?: ReadonlySet<string>
    ): string[] {
        return sampleWithoutReplacement(pool, count, exclude);
    }
    static async getArticlesForSearchReindex(
        afterUpdatedAt: Date | null,
        afterId: string | null,
        take: number,
        manager?: EntityManager
    ): Promise<Article[]> {
        const query = getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .leftJoin('article.author', 'author')
            .addSelect(['author.id', 'author.name'])
            .orderBy('article.updatedAt', 'ASC')
            .addOrderBy('article.id', 'ASC')
            .take(take);

        if (afterUpdatedAt && afterId) {
            query.andWhere(
                '(article.updatedAt > :afterUpdatedAt OR (article.updatedAt = :afterUpdatedAt AND article.id > :afterId))',
                { afterUpdatedAt, afterId }
            );
        }
        return await query.getMany();
    }

    /** `LENGTH(title) + LENGTH(content)` in bytes of the existing articles among `ids`, by ID. */
    static async getArticleTextLengths(
        ids: string[],
        manager?: EntityManager
    ): Promise<Array<{ id: string; length: number }>> {
        if (ids.length === 0) return [];
        const rows = await getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .select('article.id', 'id')
            .addSelect('LENGTH(article.title) + LENGTH(article.content)', 'length')
            .where('article.id IN (:...ids)', { ids })
            .orderBy('article.id', 'ASC')
            .getRawMany<{ id: string; length: number | string }>();
        return rows.map(row => ({ id: row.id, length: Number(row.length) }));
    }

    /** Articles among `ids`, including soft-deleted ones, with `author(id, name)` projected. */
    static async getArticlesForSearchIndex(
        ids: string[],
        manager?: EntityManager
    ): Promise<Article[]> {
        if (ids.length === 0) return [];
        return await getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .leftJoin('article.author', 'author')
            .addSelect(['author.id', 'author.name'])
            .where('article.id IN (:...ids)', { ids })
            .getMany();
    }

    static async getArticleDeletionStates(
        ids: string[],
        manager?: EntityManager
    ): Promise<Map<string, boolean>> {
        const uniqueIds = [...new Set(ids.filter(Boolean))];
        if (uniqueIds.length === 0) return new Map();

        const articles = await getServiceRepository<Article>(Article, manager).find({
            select: ['id', 'deleted'],
            where: { id: In(uniqueIds) }
        });
        return new Map(articles.map(article => [article.id, Boolean(article.deleted)]));
    }

    static async getArticlesForContentRebuild(
        afterId: string | null,
        take: number,
        manager?: EntityManager
    ): Promise<Article[]> {
        const query = getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .leftJoinAndSelect('article.author', 'author')
            .where('article.deleted = :deleted', { deleted: false })
            .orderBy('article.id', 'ASC')
            .take(take);

        if (afterId) {
            query.andWhere('article.id > :afterId', { afterId });
        }

        return await query.getMany();
    }

    static async getRandomArticleIds(
        count: number = 10,
        exclude?: ReadonlySet<string>
    ): Promise<string[]> {
        const recentIds = await this.getRecentArticleIdPool();
        return this.sampleArticleIds(recentIds, count, exclude);
    }

    /*
     * Get articles by a list of IDs
     *
     * Result will not be cached
     *
     * @param ids List of article IDs
     * @return List of articles matching the IDs
     */
    static async getArticlesByIds(ids: string[], manager?: EntityManager) {
        if (!ids || ids.length === 0) return [];

        const articles = await getServiceRepository<Article>(Article, manager).find({
            where: { id: In(ids), deleted: false },
            relations: ['author']
        });
        const articleMap = new Map(articles.map(a => [a.id, a]));
        return ids.map(id => articleMap.get(id)).filter(article => !!article);
    }

    /**
     * Loads recommendation card fields without transferring full `mediumtext` `content`.
     * Preserves input ID order and omits deleted rows.
     */
    static async getRecommendationArticlesByIds(
        ids: string[],
        manager?: EntityManager
    ): Promise<RecommendationArticleRow[]> {
        if (!ids || ids.length === 0) return [];

        const placeholders = ids.map(() => '?').join(', ');
        const rows: RawRecommendationArticleRow[] = await getServiceRepository<Article>(
            Article,
            manager
        ).query(
            `SELECT a.id, a.title, a.category, a.updated_at, a.tags, a.summary, a.view_count,
                    ${PUBLIC_AUTHOR_RAW_SELECT}
             FROM article a
             LEFT JOIN \`user\` u ON u.id = a.author_id
             WHERE a.id IN (${placeholders}) AND a.deleted = 0`,
            ids
        );

        const articleMap = new Map<string, RecommendationArticleRow>();
        for (const row of rows) {
            articleMap.set(row.id, {
                id: row.id,
                title: row.title,
                category: Number(row.category),
                updatedAt: toRequiredDate(row.updated_at),
                tags: parseJsonStringArray(row.tags),
                summary: (row.summary ?? null) as unknown as string | undefined,
                viewCount: Number(row.view_count ?? 0),
                author: (mapPublicAuthorFromRawRow(row) ?? null) as unknown as User | undefined
            });
        }

        return ids
            .map(id => articleMap.get(id))
            .filter((row): row is RecommendationArticleRow => row !== undefined);
    }
    /*
     * Get articles by author ID
     *
     * Result will not be cached
     *
     * @param authorId Author ID
     * @return List of articles by the author
     */
    static async getArticlesByAuthor(authorId: number, manager?: EntityManager) {
        return await getServiceRepository<Article>(Article, manager).find({
            where: { authorId: authorId, deleted: false },
            relations: ['author']
        });
    }

    @Cacheable(300, (authorId: number) => `article:author_titles:${authorId}`)
    static async getArticleTitlesByAuthor(
        authorId: number,
        manager?: EntityManager
    ): Promise<Array<{ id: string; title: string }>> {
        return await getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .select(['article.id', 'article.title'])
            .where('article.authorId = :authorId', { authorId })
            .andWhere('article.deleted = :deleted', { deleted: false })
            .getMany();
    }

    static async getArticleTitlesByIds(
        ids: string[],
        manager?: EntityManager
    ): Promise<Map<string, string>> {
        const uniqueIds = [...new Set(ids.filter(Boolean))];
        if (uniqueIds.length === 0) return new Map();
        const rows = await getServiceRepository<Article>(Article, manager)
            .createQueryBuilder('article')
            .select(['article.id', 'article.title'])
            .where('article.id IN (:...ids)', { ids: uniqueIds })
            .andWhere('article.deleted = :deleted', { deleted: false })
            .getMany();
        const titleById = new Map<string, string>();
        for (const row of rows) {
            titleById.set(row.id, row.title);
        }
        return titleById;
    }

    /*
     * Save an article
     *
     * Will evict cache for the specific article ID
     *
     * @param article Article to save
     */
    @CacheEvict((article: Article) => [
        `article:${article.id}`,
        `article:count`,
        ...(article.authorId ? [`article:author_titles:${article.authorId}`] : [])
    ])
    static async saveArticle(article: Article, manager?: EntityManager) {
        await getServiceRepository<Article>(Article, manager).save(article);
    }

    @CacheEvict((article: LuoguArticle) => [
        `article:${article.lid}`,
        `article:count`,
        ...(article.author?.uid ? [`article:author_titles:${article.author.uid}`] : [])
    ])
    static async saveLuoguArticle(
        data: LuoguArticle,
        forceUpdate: boolean = false
    ): Promise<{ skipped: boolean; content: string }> {
        const publishTime = normalizePublishTime(data.time);
        const ruleTags = extractArticleTagsByRules({
            title: data.title,
            content: data.content,
            category: data.category as ArticleCategory,
            solutionForPid: data.solutionFor?.pid
        });
        const result = await retryOnTransactionConflict(() =>
            Article.transaction(async manager => {
                const checkedAt = new Date();
                const saveResult = await saveHashedContent<Article>({
                    manager,
                    entity: Article,
                    id: data.lid,
                    content: data.content,
                    forceUpdate,
                    incomingData: {
                        title: data.title,
                        authorId: data.author.uid,
                        category: data.category as ArticleCategory,
                        solutionForPid: data.solutionFor?.pid,
                        upvote: data.upvote,
                        favorCount: data.favorCount,
                        tags: ruleTags,
                        checkedAt,
                        // Omitted rather than written as null: an unusable `time` must not
                        // erase a publish time an earlier payload already delivered.
                        ...(publishTime === null ? {} : { publishTime })
                    },
                    defaults: {
                        deleted: false,
                        viewCount: 0,
                        tags: [],
                        priority: 0
                    },
                    comparisonFields: ['title'],
                    isUnchanged: (article, hash) =>
                        article.title === data.title && article.contentHash === hash
                });

                if (saveResult.skipped) {
                    await backfillPublishTime(manager, Article, data.lid, data.time);
                    await markContentChecked(manager, Article, data.lid, checkedAt);
                    return { skipped: true, content: '' };
                }

                const article = saveResult.entity;
                await ArticleHistoryService.pushNewVersion(
                    article.id,
                    article.title,
                    article.content,
                    manager,
                    checkedAt
                );

                return { skipped: false, content: article.content };
            })
        );

        if (!result.skipped) {
            await evictCache(`article_history:${data.lid}`);
        }
        return result;
    }
}
