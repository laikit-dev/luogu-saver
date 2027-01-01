import { createHash } from 'node:crypto';
import { config } from '@/config';
import type { Article } from '@/entities/article';
import { ArticleService } from '@/services/article.service';
import { logger } from '@/lib/logger';
import { TtlLruCache } from '@/utils/lru-cache';
import { clampInt } from '@/utils/number';
import { buildTagSynonymsFromLocales, resolveDefaultLocalesDir } from '@/utils/tag-synonyms';
import { withTimeout } from '@/utils/timeout';

type DynamicImport = (specifier: string) => Promise<any>;
type MeilisearchConstructor = new (options: {
    host: string;
    apiKey?: string;
    timeout?: number;
}) => any;

// Keep the ESM-only Meilisearch client outside TypeScript's CommonJS import transform.
const importEsm = new Function('specifier', 'return import(specifier)') as DynamicImport;

type SearchParams = {
    page?: number;
    hitsPerPage?: number;
    limit?: number;
    filter?: string[];
    attributesToSearchOn?: string[];
    attributesToRetrieve?: string[];
    attributesToHighlight?: string[];
    highlightPreTag?: string;
    highlightPostTag?: string;
    matchingStrategy?: 'last' | 'all' | 'frequency';
    sort?: string[];
};

export type ArticleTitleSearchCandidate = {
    id: string;
    title: string;
    authorId?: number;
};

const TITLE_SEARCH_TIMEOUT_MS = 1500;

export type ArticleSearchDocument = {
    id: string;
    title: string;
    content: string;
    summary: string;
    authorId: number;
    authorName: string;
    category: number;
    tags: string[];
    updatedAt: number;
    viewCount: number;
    priority: number;
    deleted: boolean;
};

export type DeletionMarkerBackfillResult = {
    skipped: boolean;
    processed: number;
    updated: number;
};

export type ArticleSearchSort =
    | 'relevance'
    | 'updated_desc'
    | 'updated_asc'
    | 'views_desc'
    | 'priority_desc';

export type ArticleSearchMode = 'hybrid' | 'keyword';

export type SearchArticlesParams = {
    q?: string;
    page?: number;
    limit?: number;
    category?: number | number[];
    authorId?: number;
    tags?: string[];
    updatedAfter?: number;
    updatedBefore?: number;
    minViews?: number;
    sort?: ArticleSearchSort;
    mode?: ArticleSearchMode;
};

type ArticleSearchHit = Omit<ArticleSearchDocument, 'content' | 'deleted'> & {
    formatted?: Partial<ArticleSearchDocument>;
};

type SearchArticlesResult = {
    hits: ArticleSearchHit[];
    page: number;
    limit: number;
    total: number;
    processingTimeMs: number;
};

const UPSERT_BATCH_TEXT_BYTES = 16 * 1024 * 1024;
const SUMMARY_LIMIT = 220;
const FORMATTED_SUMMARY_LIMIT = 260;
const HYBRID_SEMANTIC_TIMEOUT_MS = 2500;
const HYBRID_MIN_SEMANTIC_SCORE = 0.35;
const HYBRID_RRF_K = 60;
const HYBRID_MAX_OFFSET = 200;
const QUERY_EMBEDDING_CACHE_MAX = 200;
const QUERY_EMBEDDING_CACHE_TTL_MS = 5 * 60 * 1000;
const FIRST_PAGE_CACHE_MAX = 256;
const FIRST_PAGE_L1_TTL_MS = 10_000;
const FIRST_PAGE_REDIS_TTL_SECONDS = 45;
export const SEARCH_FIRST_PAGE_VERSION_KEY = 'search:articles:p1:version';

const queryEmbeddingCache = new Map<string, { embedding: number[]; expiresAt: number }>();
const firstPageSearchCache = new TtlLruCache<SearchArticlesResult>(
    FIRST_PAGE_CACHE_MAX,
    FIRST_PAGE_L1_TTL_MS
);
const inFlightFirstPageSearches = new Map<string, Promise<SearchArticlesResult>>();
let searchCacheInvalidationEpoch = 0;

async function getRedisClientIfAvailable() {
    if (!config?.redis?.host) return null;
    try {
        const { redisClient } = await import('@/lib/redis');
        return redisClient;
    } catch {
        return null;
    }
}

export class SearchService {
    private static client: any = null;
    private static meilisearchConstructor: MeilisearchConstructor | null = null;
    private static articleIndexReady: Promise<void> | null = null;

    private static get enabled() {
        return config.meilisearch.enable;
    }

    private static async getMeilisearchConstructor(): Promise<MeilisearchConstructor> {
        if (!this.meilisearchConstructor) {
            const module = await importEsm('meilisearch');
            this.meilisearchConstructor = module.Meilisearch;
        }
        return this.meilisearchConstructor!;
    }

    private static async getClient() {
        if (!this.client) {
            const Meilisearch = await this.getMeilisearchConstructor();
            this.client = new Meilisearch({
                host: config.meilisearch.host,
                apiKey: config.meilisearch.apiKey || undefined,
                timeout: config.network.timeout
            });
        }
        return this.client;
    }

    private static async getArticleIndex() {
        const client = await this.getClient();
        return client.index(config.meilisearch.articleIndexName);
    }

    static async ensureArticleIndex(): Promise<void> {
        if (!this.enabled) return;
        if (this.articleIndexReady) return this.articleIndexReady;

        this.articleIndexReady = this.ensureArticleIndexInternal().catch(error => {
            this.articleIndexReady = null;
            throw error;
        });
        return this.articleIndexReady;
    }

    private static async ensureArticleIndexInternal(): Promise<void> {
        const client = await this.getClient();
        const indexName = config.meilisearch.articleIndexName;

        try {
            await client.getIndex(indexName);
        } catch {
            await client.createIndex(indexName, { primaryKey: 'id' });
        }

        const index = await this.getArticleIndex();
        const waitOptions = { timeout: config.network.timeout, interval: 100 };
        const settingsTasks = [
            index
                .updateSearchableAttributes(['title', 'summary', 'content', 'authorName', 'tags'])
                .waitTask(waitOptions),
            index
                .updateFilterableAttributes([
                    'category',
                    'authorId',
                    'tags',
                    'updatedAt',
                    'viewCount',
                    'deleted'
                ])
                .waitTask(waitOptions),
            index
                .updateSortableAttributes(['updatedAt', 'viewCount', 'priority'])
                .waitTask(waitOptions)
        ];

        const localesDir = resolveDefaultLocalesDir();
        if (!localesDir) {
            logger.warn(
                'Frontend locales directory not found; skipping Meilisearch tag synonyms sync'
            );
        } else {
            const synonyms = buildTagSynonymsFromLocales(localesDir);
            if (Object.keys(synonyms).length > 0) {
                settingsTasks.push(index.updateSynonyms(synonyms).waitTask(waitOptions));
            }
        }

        await Promise.all(settingsTasks);
    }

    private static toDocument(article: Article): ArticleSearchDocument {
        return {
            id: article.id,
            title: article.title,
            content: article.content,
            summary: article.summary || '',
            authorId: article.authorId,
            authorName: article.author?.name || '',
            category: article.category,
            tags: article.tags || [],
            updatedAt: article.updatedAt.getTime(),
            viewCount: article.viewCount,
            priority: article.priority,
            deleted: Boolean(article.deleted)
        };
    }

    private static truncateText(text: string, maxCodePoints: number): string {
        if (!text) return '';
        if (text.length <= maxCodePoints) return text;
        const codePoints = Array.from(text);
        if (codePoints.length <= maxCodePoints) return text;
        return `${codePoints.slice(0, maxCodePoints).join('')}...`;
    }

    private static truncateMarkedText(text: string, maxCodePoints: number): string {
        let visible = 0;
        let output = '';
        const stack: string[] = [];

        for (let index = 0; index < text.length; ) {
            if (text.startsWith('<mark>', index)) {
                output += '<mark>';
                stack.push('mark');
                index += '<mark>'.length;
                continue;
            }
            if (text.startsWith('</mark>', index)) {
                output += '</mark>';
                stack.pop();
                index += '</mark>'.length;
                continue;
            }

            const codePoint = text.codePointAt(index);
            if (codePoint === undefined) break;
            const char = String.fromCodePoint(codePoint);
            if (visible >= maxCodePoints) {
                while (stack.pop()) output += '</mark>';
                return `${output}...`;
            }

            output += char;
            visible += 1;
            index += char.length;
        }

        return output;
    }

    static async upsertArticleById(
        articleId: string
    ): Promise<{ exists: boolean; indexed: boolean }> {
        const currentArticle = await ArticleService.getArticleByIdWithoutCache(articleId);
        if (!currentArticle) return { exists: false, indexed: false };
        if (!this.enabled) return { exists: true, indexed: false };
        await this.ensureArticleIndex();

        const index = await this.getArticleIndex();
        await index
            .addDocuments([this.toDocument(currentArticle)], { primaryKey: 'id' })
            .waitTask({ timeout: config.network.timeout, interval: 100 });

        // A deletion can commit while the Meilisearch task is queued. Check the flag cheaply and
        // only reload the full article document if `deleted` actually changed.
        const deletionStates = await ArticleService.getArticleDeletionStates([articleId]);
        if (
            deletionStates.has(articleId) &&
            deletionStates.get(articleId) !== Boolean(currentArticle.deleted)
        ) {
            const latestArticle = await ArticleService.getArticleByIdWithoutCache(articleId);
            if (latestArticle) {
                await index
                    .addDocuments([this.toDocument(latestArticle)], { primaryKey: 'id' })
                    .waitTask({ timeout: config.network.timeout, interval: 100 });
            }
        }
        await this.invalidateFirstPageCache();
        return { exists: true, indexed: true };
    }

    /**
     * Upserts the documents of the given articles, including soft-deleted ones, in as few
     * `addDocuments` calls as a 16 MiB text budget per call allows, then repairs documents whose
     * deletion state changed meanwhile. IDs without an article row are ignored.
     */
    static async upsertArticlesByIds(ids: string[]): Promise<void> {
        const uniqueIds = [...new Set(ids)];
        if (uniqueIds.length === 0 || !this.enabled) return;
        await this.ensureArticleIndex();

        const batches: string[][] = [];
        let batchBytes = 0;
        for (const { id, length } of await ArticleService.getArticleTextLengths(uniqueIds)) {
            if (batches.length === 0 || batchBytes + length > UPSERT_BATCH_TEXT_BYTES) {
                batches.push([]);
                batchBytes = 0;
            }
            batches[batches.length - 1].push(id);
            batchBytes += length;
        }

        const index = await this.getArticleIndex();
        const waitOptions = { timeout: config.network.timeout, interval: 100 };
        const writtenDeleted = new Map<string, boolean>();
        for (const batch of batches) {
            const articles = await ArticleService.getArticlesForSearchIndex(batch);
            await index
                .addDocuments(
                    articles.map(article => this.toDocument(article)),
                    { primaryKey: 'id' }
                )
                .waitTask(waitOptions);
            for (const article of articles)
                writtenDeleted.set(article.id, Boolean(article.deleted));
        }

        const latest = await ArticleService.getArticleDeletionStates([...writtenDeleted.keys()]);
        const changedIds = [...writtenDeleted].filter(
            ([id, deleted]) => latest.has(id) && latest.get(id) !== deleted
        );
        if (changedIds.length > 0) {
            const repaired = await ArticleService.getArticlesForSearchIndex(
                changedIds.map(([id]) => id)
            );
            await index
                .addDocuments(
                    repaired.map(article => this.toDocument(article)),
                    { primaryKey: 'id' }
                )
                .waitTask(waitOptions);
        }
        await this.invalidateFirstPageCache();
    }

    static async reindexArticles(batchSize: number = 100): Promise<number> {
        if (!this.enabled) return 0;
        await this.ensureArticleIndex();

        const index = await this.getArticleIndex();
        let indexed = 0;
        let afterUpdatedAt: Date | null = null;
        let afterId: string | null = null;

        while (true) {
            const articles = await ArticleService.getArticlesForSearchReindex(
                afterUpdatedAt,
                afterId,
                batchSize
            );
            if (articles.length === 0) break;

            await index
                .addDocuments(
                    articles.map(article => this.toDocument(article)),
                    {
                        primaryKey: 'id'
                    }
                )
                .waitTask({ timeout: config.network.timeout, interval: 100 });
            indexed += articles.length;
            const lastArticle = articles[articles.length - 1];
            afterUpdatedAt = lastArticle.updatedAt;
            afterId = lastArticle.id;
        }

        await this.invalidateFirstPageCache();
        logger.info({ indexed }, 'Reindexed articles into Meilisearch');
        return indexed;
    }

    static async updateArticleTagsBatch(
        updates: ReadonlyArray<{ id: string; tags: string[] }>
    ): Promise<number> {
        if (!this.enabled || updates.length === 0) return 0;
        await this.ensureArticleIndex();
        const index = await this.getArticleIndex();
        await index
            .updateDocuments([...updates], { primaryKey: 'id' })
            .waitTask({ timeout: config.network.timeout, interval: 100 });
        await this.invalidateFirstPageCache();
        return updates.length;
    }

    static async backfillArticleDeletionMarkers(
        batchSize: number = 100
    ): Promise<DeletionMarkerBackfillResult> {
        if (!this.enabled) return { skipped: true, processed: 0, updated: 0 };

        const normalizedBatchSize = clampInt(batchSize, 100, 1, 1000);
        await this.ensureArticleIndex();
        const index = await this.getArticleIndex();
        const waitOptions = { timeout: config.network.timeout, interval: 100 };
        let offset = 0;
        let processed = 0;
        let updated = 0;

        while (true) {
            const result = await index.getDocuments({
                offset,
                limit: normalizedBatchSize,
                fields: ['id']
            });
            const documents = (result.results || [])
                .map((document: { id?: unknown }) => ({ id: String(document.id || '').trim() }))
                .filter((document: { id: string }) => Boolean(document.id));
            if (documents.length === 0) break;

            const deletionStates = await ArticleService.getArticleDeletionStates(
                documents.map((document: { id: string }) => document.id)
            );
            const updates = documents.map((document: { id: string }) => ({
                id: document.id,
                deleted: deletionStates.get(document.id) ?? true
            }));
            await index.updateDocuments(updates, { primaryKey: 'id' }).waitTask(waitOptions);

            processed += documents.length;
            updated += updates.length;
            offset += documents.length;
            if (offset >= Number(result.total || 0)) break;
        }

        if (updated > 0) {
            await this.invalidateFirstPageCache();
        }
        logger.info({ processed, updated }, 'Backfilled Meilisearch article deletion markers');
        return { skipped: false, processed, updated };
    }

    static clearQueryEmbeddingCache(): void {
        queryEmbeddingCache.clear();
        firstPageSearchCache.clear();
    }

    static clearSearchCache(): void {
        firstPageSearchCache.clear();
    }

    static async invalidateFirstPageCache(): Promise<void> {
        searchCacheInvalidationEpoch += 1;
        firstPageSearchCache.clear();
        const redis = await getRedisClientIfAvailable();
        if (!redis) return;
        try {
            await redis.incr(SEARCH_FIRST_PAGE_VERSION_KEY);
        } catch (error) {
            logger.warn({ error }, 'Failed to invalidate first-page search cache version');
        }
    }

    private static async getFirstPageCacheVersion(redis: any): Promise<string> {
        if (!redis) return '0';
        try {
            return (await redis.get(SEARCH_FIRST_PAGE_VERSION_KEY)) || '0';
        } catch (error) {
            logger.warn({ error }, 'Failed to read first-page search cache version');
            return '0';
        }
    }

    private static buildFirstPageCacheKey(
        version: string,
        q: string,
        limit: number,
        filter: string[],
        resolvedSort: string[] | undefined,
        useHybrid: boolean
    ): string {
        const digest = createHash('sha256')
            .update(JSON.stringify([q, limit, filter, resolvedSort ?? null, useHybrid]))
            .digest('hex');
        return `search:articles:p1:v${version}:${digest}`;
    }

    private static shouldUseHybridSearch(
        q: string,
        params: SearchArticlesParams,
        offset: number
    ): boolean {
        if (params.mode === 'keyword') return false;
        if (!q || offset >= HYBRID_MAX_OFFSET) return false;
        if (params.sort && params.sort !== 'relevance') return false;
        return Boolean(config.chroma?.enable && config.llm?.scenarios?.embedding?.use);
    }

    private static async getQueryEmbedding(q: string, signal?: AbortSignal): Promise<number[]> {
        const now = Date.now();
        const cached = queryEmbeddingCache.get(q);
        if (cached) {
            queryEmbeddingCache.delete(q);
            if (cached.expiresAt > now) {
                queryEmbeddingCache.set(q, cached);
                return cached.embedding;
            }
        }

        const { llm } = await import('@/lib/llm');
        const { embedding } = await llm.embedding(q, signal ? { signal } : undefined);
        if (Array.isArray(embedding) && embedding.length > 0) {
            if (queryEmbeddingCache.size >= QUERY_EMBEDDING_CACHE_MAX) {
                const oldestKey = queryEmbeddingCache.keys().next().value;
                if (oldestKey !== undefined) queryEmbeddingCache.delete(oldestKey);
            }
            queryEmbeddingCache.set(q, {
                embedding,
                expiresAt: now + QUERY_EMBEDDING_CACHE_TTL_MS
            });
            return embedding;
        }
        return [];
    }

    private static async recallSemanticCandidates(
        q: string,
        limit: number
    ): Promise<Array<{ id: string; score: number }>> {
        try {
            const candidates = await withTimeout(
                async signal => {
                    const embedding = await this.getQueryEmbedding(q, signal);
                    if (embedding.length === 0) return [];
                    const { EmbeddingService } = await import('@/services/embedding.service');
                    return EmbeddingService.getNearestArticleCandidates(
                        embedding,
                        limit,
                        undefined,
                        false
                    );
                },
                HYBRID_SEMANTIC_TIMEOUT_MS,
                'Semantic search recall timed out'
            );

            return candidates
                .filter(candidate => candidate.score >= HYBRID_MIN_SEMANTIC_SCORE)
                .map(candidate => ({ id: candidate.id, score: candidate.score }));
        } catch (error) {
            logger.warn({ error }, 'Semantic search recall failed; falling back to lexical');
            return [];
        }
    }

    private static matchesArticleSearchFilters(
        article: Article,
        params: SearchArticlesParams
    ): boolean {
        if (article.deleted) return false;

        if (params.category !== undefined) {
            const rawCategories = Array.isArray(params.category)
                ? params.category
                : [params.category];
            const categories = [
                ...new Set(rawCategories.filter(value => Number.isInteger(value)))
            ].slice(0, 20);
            if (categories.length > 0 && !categories.includes(article.category)) {
                return false;
            }
        }

        if (params.authorId !== undefined && Number.isInteger(params.authorId)) {
            if (article.authorId !== params.authorId) return false;
        }

        if (params.tags?.length) {
            const requiredTags = [
                ...new Set(
                    params.tags
                        .filter((tag): tag is string => typeof tag === 'string')
                        .map(tag => tag.trim())
                        .filter(Boolean)
                )
            ].slice(0, 10);
            const articleTags = new Set(article.tags || []);
            for (const tag of requiredTags) {
                if (!articleTags.has(tag)) return false;
            }
        }

        const updatedMs = article.updatedAt instanceof Date ? article.updatedAt.getTime() : 0;
        if (
            params.updatedAfter !== undefined &&
            Number.isFinite(params.updatedAfter) &&
            params.updatedAfter >= 0 &&
            updatedMs < Math.trunc(params.updatedAfter)
        ) {
            return false;
        }
        if (
            params.updatedBefore !== undefined &&
            Number.isFinite(params.updatedBefore) &&
            params.updatedBefore >= 0 &&
            updatedMs > Math.trunc(params.updatedBefore)
        ) {
            return false;
        }
        if (
            params.minViews !== undefined &&
            Number.isInteger(params.minViews) &&
            params.minViews >= 0 &&
            article.viewCount < params.minViews
        ) {
            return false;
        }

        return true;
    }

    private static mapLexicalHit(
        hit: ArticleSearchDocument & { _formatted?: Partial<ArticleSearchDocument> }
    ): ArticleSearchHit {
        const { _formatted, ...rest } = hit as ArticleSearchDocument & {
            _formatted?: Partial<ArticleSearchDocument>;
        };
        delete (rest as Partial<ArticleSearchDocument>).content;
        return {
            ...rest,
            summary: this.truncateText(rest.summary, SUMMARY_LIMIT),
            formatted: _formatted
                ? {
                      ..._formatted,
                      summary: _formatted.summary
                          ? this.truncateMarkedText(_formatted.summary, FORMATTED_SUMMARY_LIMIT)
                          : undefined
                  }
                : undefined
        };
    }

    private static mapArticleToHit(article: Article): ArticleSearchHit {
        return {
            id: article.id,
            title: article.title,
            summary: this.truncateText(article.summary || '', SUMMARY_LIMIT),
            authorId: article.authorId,
            authorName: article.author?.name || '',
            category: article.category,
            tags: article.tags || [],
            updatedAt: article.updatedAt.getTime(),
            viewCount: article.viewCount,
            priority: article.priority
        };
    }

    private static async loadFilteredSemanticArticles(
        ids: string[],
        params: SearchArticlesParams
    ): Promise<Map<string, Article>> {
        if (ids.length === 0) return new Map();
        try {
            const [{ In }, { Article }] = await Promise.all([
                import('typeorm'),
                import('@/entities/article')
            ]);
            const articles = await Article.find({
                select: {
                    id: true,
                    title: true,
                    summary: true,
                    authorId: true,
                    category: true,
                    tags: true,
                    updatedAt: true,
                    viewCount: true,
                    priority: true,
                    deleted: true,
                    author: {
                        id: true,
                        name: true
                    }
                },
                where: { id: In(ids), deleted: false },
                relations: ['author']
            });
            const valid = new Map<string, Article>();
            for (const article of articles) {
                if (this.matchesArticleSearchFilters(article, params)) {
                    valid.set(article.id, article);
                }
            }
            return valid;
        } catch (error) {
            logger.warn({ error }, 'Failed to load semantic search articles; falling back');
            return new Map();
        }
    }

    static async searchArticles(params: SearchArticlesParams): Promise<SearchArticlesResult> {
        const page = clampInt(params.page, 1, 1, Number.MAX_SAFE_INTEGER);
        const limit = clampInt(params.limit, 10, 1, 50);

        if (!this.enabled) {
            return { hits: [], page, limit, total: 0, processingTimeMs: 0 };
        }

        await this.ensureArticleIndex();

        const filter = this.buildArticleSearchFilters(params);
        const q = (params.q || '').trim();
        const resolvedSort = this.resolveArticleSearchSort(q, params.sort);
        const offset = (page - 1) * limit;
        const useHybrid = this.shouldUseHybridSearch(q, params, offset);
        const canCacheFirstPage =
            page === 1 && params.updatedAfter === undefined && params.updatedBefore === undefined;

        if (canCacheFirstPage) {
            const localKey = this.buildFirstPageCacheKey(
                'local',
                q,
                limit,
                filter,
                resolvedSort,
                useHybrid
            );
            const l1Hit = firstPageSearchCache.get(localKey);
            if (l1Hit) return l1Hit;

            const existing = inFlightFirstPageSearches.get(localKey);
            if (existing) return existing;

            const epochBefore = searchCacheInvalidationEpoch;
            const loadPromise = (async () => {
                const redis = await getRedisClientIfAvailable();
                const version = await this.getFirstPageCacheVersion(redis);
                const redisKey = this.buildFirstPageCacheKey(
                    version,
                    q,
                    limit,
                    filter,
                    resolvedSort,
                    useHybrid
                );
                if (redis) {
                    try {
                        const raw = await redis.get(redisKey);
                        if (raw) {
                            const parsed = JSON.parse(raw) as SearchArticlesResult;
                            if (searchCacheInvalidationEpoch === epochBefore) {
                                firstPageSearchCache.set(localKey, parsed, FIRST_PAGE_L1_TTL_MS);
                            }
                            return parsed;
                        }
                    } catch (error) {
                        logger.warn({ error }, 'Failed to read search result cache');
                    }
                }

                const fresh = await this.executeArticleSearch(
                    params,
                    q,
                    page,
                    limit,
                    offset,
                    filter,
                    resolvedSort,
                    useHybrid
                );
                if (searchCacheInvalidationEpoch === epochBefore) {
                    firstPageSearchCache.set(localKey, fresh, FIRST_PAGE_L1_TTL_MS);
                    if (redis) {
                        redis
                            .set(
                                redisKey,
                                JSON.stringify(fresh),
                                'EX',
                                FIRST_PAGE_REDIS_TTL_SECONDS
                            )
                            .catch(error =>
                                logger.warn({ error }, 'Failed to write search result cache')
                            );
                    }
                }
                return fresh;
            })();

            inFlightFirstPageSearches.set(localKey, loadPromise);
            try {
                return await loadPromise;
            } finally {
                inFlightFirstPageSearches.delete(localKey);
            }
        }

        return this.executeArticleSearch(
            params,
            q,
            page,
            limit,
            offset,
            filter,
            resolvedSort,
            useHybrid
        );
    }

    private static async executeArticleSearch(
        params: SearchArticlesParams,
        q: string,
        page: number,
        limit: number,
        offset: number,
        filter: string[],
        resolvedSort: string[] | undefined,
        useHybrid: boolean
    ): Promise<SearchArticlesResult> {
        const baseSearchParams: SearchParams = {
            page,
            hitsPerPage: limit,
            filter: filter.length ? filter : undefined,
            attributesToRetrieve: [
                'id',
                'title',
                'summary',
                'authorId',
                'authorName',
                'category',
                'tags',
                'updatedAt',
                'viewCount',
                'priority'
            ],
            ...(q
                ? {
                      attributesToHighlight: ['title', 'summary', 'authorName'],
                      highlightPreTag: '<mark>',
                      highlightPostTag: '</mark>'
                  }
                : {}),
            ...(resolvedSort ? { sort: resolvedSort } : {})
        };

        const index = await this.getArticleIndex();

        if (!useHybrid) {
            const result = await index.search(q, baseSearchParams);
            return {
                hits: result.hits.map((hit: any) => this.mapLexicalHit(hit)),
                page,
                limit,
                total: result.totalHits || 0,
                processingTimeMs: result.processingTimeMs
            };
        }

        const startedAt = Date.now();
        const poolSize = Math.min(200, Math.max(60, page * limit * 2));
        const semanticLimit = Math.min(100, Math.max(40, page * limit));

        const [lexicalResult, semanticCandidates] = await Promise.all([
            index.search(q, {
                ...baseSearchParams,
                page: 1,
                hitsPerPage: poolSize
            }),
            this.recallSemanticCandidates(q, semanticLimit)
        ]);

        const rawLexicalHits = (lexicalResult.hits || []) as Array<
            ArticleSearchDocument & { _formatted?: Partial<ArticleSearchDocument> }
        >;
        const lexicalTotal = Number(lexicalResult.totalHits || rawLexicalHits.length);

        if (semanticCandidates.length === 0) {
            return {
                hits: rawLexicalHits
                    .slice(offset, offset + limit)
                    .map(hit => this.mapLexicalHit(hit)),
                page,
                limit,
                total: lexicalTotal,
                processingTimeMs: Math.max(
                    Number(lexicalResult.processingTimeMs || 0),
                    Date.now() - startedAt
                )
            };
        }

        const rawLexicalMap = new Map<
            string,
            ArticleSearchDocument & { _formatted?: Partial<ArticleSearchDocument> }
        >();
        const lexicalRankMap = new Map<string, number>();
        rawLexicalHits.forEach((hit, idx) => {
            rawLexicalMap.set(hit.id, hit);
            lexicalRankMap.set(hit.id, idx + 1);
        });

        const semanticOnlyIds = semanticCandidates
            .filter(candidate => !rawLexicalMap.has(candidate.id))
            .map(candidate => candidate.id);
        const semanticArticles = await this.loadFilteredSemanticArticles(semanticOnlyIds, params);

        const validSemanticIds = semanticCandidates
            .map(candidate => candidate.id)
            .filter(id => rawLexicalMap.has(id) || semanticArticles.has(id));

        if (validSemanticIds.length === 0) {
            return {
                hits: rawLexicalHits
                    .slice(offset, offset + limit)
                    .map(hit => this.mapLexicalHit(hit)),
                page,
                limit,
                total: lexicalTotal,
                processingTimeMs: Math.max(
                    Number(lexicalResult.processingTimeMs || 0),
                    Date.now() - startedAt
                )
            };
        }

        const rrfScores = new Map<string, number>();
        rawLexicalHits.forEach((hit, idx) => {
            rrfScores.set(hit.id, (rrfScores.get(hit.id) ?? 0) + 1 / (HYBRID_RRF_K + idx + 1));
        });
        validSemanticIds.forEach((id, idx) => {
            rrfScores.set(id, (rrfScores.get(id) ?? 0) + 1 / (HYBRID_RRF_K + idx + 1));
        });

        const fusedIds = [...rrfScores.keys()].sort((a, b) => {
            const diff = (rrfScores.get(b) ?? 0) - (rrfScores.get(a) ?? 0);
            if (Math.abs(diff) > 1e-12) return diff;
            const lexA = lexicalRankMap.get(a) ?? Number.MAX_SAFE_INTEGER;
            const lexB = lexicalRankMap.get(b) ?? Number.MAX_SAFE_INTEGER;
            return lexA - lexB;
        });

        const pageHits = fusedIds.slice(offset, offset + limit).map(id => {
            const lexicalHit = rawLexicalMap.get(id);
            return lexicalHit
                ? this.mapLexicalHit(lexicalHit)
                : this.mapArticleToHit(semanticArticles.get(id)!);
        });

        return {
            hits: pageHits,
            page,
            limit,
            total: Math.max(lexicalTotal, fusedIds.length),
            processingTimeMs: Math.max(
                Number(lexicalResult.processingTimeMs || 0),
                Date.now() - startedAt
            )
        };
    }

    /**
     * Recalls non-deleted article title candidates site-wide from Meilisearch using frequency
     * matching on `title` only, bounded by a short timeout so slowness degrades gracefully.
     */
    static async searchArticleTitleCandidates(
        title: string,
        limit: number = 30
    ): Promise<ArticleTitleSearchCandidate[]> {
        const q = (title || '').trim();
        if (!this.enabled || !q || limit <= 0) return [];

        const clampedLimit = clampInt(limit, 30, 1, 50);
        const { promise: timeoutPromise, reject: rejectTimeout } = Promise.withResolvers<never>();
        const timer = setTimeout(() => {
            rejectTimeout(new Error('Meilisearch title candidate search timed out'));
        }, TITLE_SEARCH_TIMEOUT_MS);
        timer.unref?.();

        try {
            const result = await Promise.race([
                (async () => {
                    await this.ensureArticleIndex();
                    const index = await this.getArticleIndex();
                    return index.search(q, {
                        limit: clampedLimit,
                        filter: ['deleted = false'],
                        attributesToSearchOn: ['title'],
                        attributesToRetrieve: ['id', 'title', 'authorId'],
                        matchingStrategy: 'frequency'
                    } satisfies SearchParams);
                })(),
                timeoutPromise
            ]);

            const hits: unknown[] = Array.isArray(result?.hits) ? result.hits : [];
            const candidates: ArticleTitleSearchCandidate[] = [];
            for (const rawHit of hits) {
                if (!rawHit || typeof rawHit !== 'object') continue;
                const id = 'id' in rawHit && typeof rawHit.id === 'string' ? rawHit.id.trim() : '';
                const hitTitle =
                    'title' in rawHit && typeof rawHit.title === 'string' ? rawHit.title : '';
                if (!id || !hitTitle) continue;
                const authorId =
                    'authorId' in rawHit && typeof rawHit.authorId === 'number'
                        ? rawHit.authorId
                        : undefined;
                candidates.push({ id, title: hitTitle, authorId });
            }
            return candidates;
        } catch (error) {
            logger.error({ error }, 'Failed to search site-wide similar article titles');
            return [];
        } finally {
            clearTimeout(timer);
        }
    }

    static escapeFilterString(value: string): string {
        return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    }

    static buildArticleSearchFilters(params: SearchArticlesParams): string[] {
        const filter: string[] = ['deleted = false'];

        if (params.category !== undefined) {
            const rawCategories = Array.isArray(params.category)
                ? params.category
                : [params.category];
            const categories = [
                ...new Set(rawCategories.filter(value => Number.isInteger(value)))
            ].slice(0, 20);
            if (categories.length === 1) {
                filter.push(`category = ${categories[0]}`);
            } else if (categories.length > 1) {
                filter.push(`category IN [${categories.join(', ')}]`);
            }
        }

        if (params.authorId !== undefined && Number.isInteger(params.authorId)) {
            filter.push(`authorId = ${params.authorId}`);
        }

        if (params.tags?.length) {
            const uniqueTags = [
                ...new Set(
                    params.tags
                        .filter((tag): tag is string => typeof tag === 'string')
                        .map(tag => tag.trim())
                        .filter(Boolean)
                )
            ].slice(0, 10);
            for (const tag of uniqueTags) {
                filter.push(`tags = "${this.escapeFilterString(tag)}"`);
            }
        }

        if (
            params.updatedAfter !== undefined &&
            Number.isFinite(params.updatedAfter) &&
            params.updatedAfter >= 0
        ) {
            filter.push(`updatedAt >= ${Math.trunc(params.updatedAfter)}`);
        }

        if (
            params.updatedBefore !== undefined &&
            Number.isFinite(params.updatedBefore) &&
            params.updatedBefore >= 0
        ) {
            filter.push(`updatedAt <= ${Math.trunc(params.updatedBefore)}`);
        }

        if (
            params.minViews !== undefined &&
            Number.isInteger(params.minViews) &&
            params.minViews >= 0
        ) {
            filter.push(`viewCount >= ${params.minViews}`);
        }

        return filter;
    }

    static resolveArticleSearchSort(q: string, sort?: ArticleSearchSort): string[] | undefined {
        switch (sort) {
            case 'updated_desc':
                return ['updatedAt:desc'];
            case 'updated_asc':
                return ['updatedAt:asc'];
            case 'views_desc':
                return ['viewCount:desc', 'updatedAt:desc'];
            case 'priority_desc':
                return ['priority:desc', 'updatedAt:desc'];
            case 'relevance':
            default:
                return q ? undefined : ['updatedAt:desc'];
        }
    }
}
