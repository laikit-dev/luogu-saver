import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context } from 'koa';

const mocks = vi.hoisted(() => ({
    redisStore: new Map<string, string>(),
    redisGet: vi.fn(),
    redisMget: vi.fn(),
    redisSet: vi.fn(),
    redisDel: vi.fn(),
    redisIncr: vi.fn(),
    redisPipeline: vi.fn(),
    userFind: vi.fn(),
    indexSearch: vi.fn(),
    judgementQuery: vi.fn(),
    judgementGetRawMany: vi.fn(),
    judgementGetMany: vi.fn(),
    judgementCount: vi.fn(),
    fetchLogCount: vi.fn(),
    fetchLogFindOne: vi.fn(),
    loggerWarn: vi.fn(),
    loggerError: vi.fn(),
    loggerDebug: vi.fn(),
    loggerInfo: vi.fn()
}));

vi.mock('@/config', () => ({
    config: {
        redis: { host: '127.0.0.1', port: 6379, password: '', keyPrefix: 'test' },
        meilisearch: {
            enable: true,
            host: 'http://127.0.0.1:7700',
            apiKey: '',
            articleIndexName: 'lgs_articles'
        },
        chroma: { enable: false },
        llm: { scenarios: { embedding: { use: '' } } },
        network: { timeout: 5000 }
    }
}));

vi.mock('@/lib/redis', () => ({
    redisClient: {
        get: mocks.redisGet,
        mget: mocks.redisMget,
        set: mocks.redisSet,
        del: mocks.redisDel,
        incr: mocks.redisIncr,
        pipeline: mocks.redisPipeline
    }
}));

vi.mock('@/lib/logger', () => ({
    logger: {
        warn: mocks.loggerWarn,
        error: mocks.loggerError,
        debug: mocks.loggerDebug,
        info: mocks.loggerInfo
    }
}));

vi.mock('@/entities/user', () => ({
    User: {
        find: mocks.userFind
    }
}));

vi.mock('@/entities/article', () => ({ Article: {} }));
vi.mock('@/services/article.service', () => ({ ArticleService: {} }));
vi.mock('@/data-source', () => ({
    AppDataSource: {
        transaction: vi.fn()
    }
}));

vi.mock('@/entities/judgement-fetch-log', () => ({
    JudgementFetchLog: {
        getRepository: () => ({
            count: mocks.fetchLogCount,
            findOne: mocks.fetchLogFindOne
        })
    }
}));

vi.mock('@/entities/judgement-record', async importOriginal => {
    const actual = await importOriginal<typeof import('../src/entities/judgement-record')>();
    const makeQb = () => {
        const qb: Record<string, any> = {
            select: vi.fn().mockReturnThis(),
            addSelect: vi.fn().mockReturnThis(),
            andWhere: vi.fn().mockReturnThis(),
            groupBy: vi.fn().mockReturnThis(),
            orderBy: vi.fn().mockReturnThis(),
            addOrderBy: vi.fn().mockReturnThis(),
            leftJoin: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            offset: vi.fn().mockReturnThis(),
            getRawMany: mocks.judgementGetRawMany,
            getMany: mocks.judgementGetMany,
            clone: () => makeQb()
        };
        return qb;
    };
    return {
        ...actual,
        JudgementRecord: {
            getRepository: () => ({
                createQueryBuilder: () => makeQb(),
                query: mocks.judgementQuery,
                count: mocks.judgementCount
            })
        }
    };
});

import { createJudgementCardGroupHash } from '../src/entities/judgement-record';
import { evictCache, JUDGEMENT_CACHE_VERSION_KEY } from '../src/decorators/cache-evict';
import { JudgementService } from '../src/services/judgement.service';
import { SearchService } from '../src/services/search.service';
import searchRouter, { clearSearchAuthorCache } from '../src/routers/search.router';
import {
    hotResponseJsonCache,
    MAX_HOT_JSON_BYTES,
    publicAuthorCache,
    setHotResponseJson,
    TtlLruCache
} from '../src/utils/lru-cache';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.redisStore.clear();
    hotResponseJsonCache.clear();
    publicAuthorCache.clear();
    clearSearchAuthorCache();
    SearchService.clearSearchCache();

    mocks.redisGet.mockImplementation(async (key: string) => mocks.redisStore.get(key) ?? null);
    mocks.redisMget.mockImplementation(async (...keys: string[]) =>
        keys.map(key => mocks.redisStore.get(key) ?? null)
    );
    mocks.redisSet.mockImplementation(async (key: string, value: string) => {
        mocks.redisStore.set(key, value);
        return 'OK';
    });
    mocks.redisDel.mockImplementation(async (...keys: string[]) => {
        let removed = 0;
        for (const key of keys) {
            if (mocks.redisStore.delete(key)) removed += 1;
        }
        return removed;
    });
    mocks.redisIncr.mockImplementation(async (key: string) => {
        const next = Number(mocks.redisStore.get(key) ?? '0') + 1;
        mocks.redisStore.set(key, String(next));
        return next;
    });
    mocks.redisPipeline.mockImplementation(() => {
        const ops: Array<[string, string]> = [];
        return {
            set(key: string, value: string) {
                ops.push([key, value]);
                return this;
            },
            async exec() {
                for (const [k, v] of ops) mocks.redisStore.set(k, v);
                return ops.map(() => [null, 'OK']);
            }
        };
    });

    (SearchService as any).meilisearchConstructor = class {
        async getIndex() {
            return {};
        }
        index() {
            return {
                search: mocks.indexSearch,
                updateSearchableAttributes: () => ({ waitTask: async () => {} }),
                updateFilterableAttributes: () => ({ waitTask: async () => {} }),
                updateSortableAttributes: () => ({ waitTask: async () => {} })
            };
        }
    };
    (SearchService as any).client = null;
    (SearchService as any).articleIndexReady = null;
});

describe('TtlLruCache and hot cache eviction', () => {
    it('enforces LRU capacity and TTL expiration', () => {
        const cache = new TtlLruCache<string>(2, 1000);
        cache.set('a', '1', 1000, 100);
        cache.set('b', '2', 1000, 100);
        expect(cache.get('a', 200)).toBe('1');
        cache.set('c', '3', 1000, 200);
        expect(cache.get('b', 200)).toBeUndefined();
        expect(cache.get('a', 200)).toBe('1');
        expect(cache.get('a', 1101)).toBeUndefined();
    });

    it('synchronously evicts L1 hot JSON, article:recent prefix, public author cache, and bumps judgement version', async () => {
        hotResponseJsonCache.set('advertisement:current', '{"code":200}');
        hotResponseJsonCache.set('article:recent:20:200', '{"code":200}');
        hotResponseJsonCache.set('judgement:list:card:1:50', '{"code":200}');
        publicAuthorCache.set('42', {
            id: 42,
            name: 'Alice',
            color: 'Red',
            ccfLevel: 8,
            xcpcLevel: 0,
            badge: 'NOI'
        });

        await evictCache([
            'advertisement:current',
            'article:abc12345',
            'user:42',
            JUDGEMENT_CACHE_VERSION_KEY
        ]);

        expect(hotResponseJsonCache.get('advertisement:current')).toBeUndefined();
        expect(hotResponseJsonCache.get('article:recent:20:200')).toBeUndefined();
        expect(hotResponseJsonCache.get('judgement:list:card:1:50')).toBeUndefined();
        expect(publicAuthorCache.get('42')).toBeUndefined();
        expect(mocks.redisDel).toHaveBeenCalledWith(
            'advertisement:current',
            'article:abc12345',
            'user:42',
            'user:public:42'
        );
        expect(mocks.redisIncr).toHaveBeenCalledWith(JUDGEMENT_CACHE_VERSION_KEY);
    });

    it('refuses to cache oversized payloads in hotResponseJsonCache', () => {
        setHotResponseJson('huge:key', 'x'.repeat(MAX_HOT_JSON_BYTES + 1));
        expect(hotResponseJsonCache.get('huge:key')).toBeUndefined();
    });

    it('skips hotResponseJsonCache write when invalidation epoch advances mid-flight', () => {
        const epochBefore = hotResponseJsonCache.epoch;
        hotResponseJsonCache.delete('advertisement:current');
        setHotResponseJson('advertisement:current', '{"code":200}', 10_000, epochBefore);
        expect(hotResponseJsonCache.get('advertisement:current')).toBeUndefined();
    });
});

describe('Judgement card_group_hash and caching', () => {
    it('distinguishes case, trailing whitespace, null vs empty, long prefixes, and Unicode NFC/NFD', () => {
        const inputs = [
            { revokedPermission: 1, addedPermission: 0, reason: null },
            { revokedPermission: 1, addedPermission: 0, reason: '' },
            { revokedPermission: 1, addedPermission: 0, reason: 'Case' },
            { revokedPermission: 1, addedPermission: 0, reason: 'case' },
            { revokedPermission: 1, addedPermission: 0, reason: 'case ' },
            { revokedPermission: 1, addedPermission: 0, reason: `${'x'.repeat(2048)}A` },
            { revokedPermission: 1, addedPermission: 0, reason: `${'x'.repeat(2048)}B` },
            { revokedPermission: 1, addedPermission: 0, reason: 'é' },
            { revokedPermission: 1, addedPermission: 0, reason: 'e\u0301' },
            { revokedPermission: 2, addedPermission: 0, reason: 'Case' }
        ];
        const hashes = inputs.map(createJudgementCardGroupHash);
        expect(new Set(hashes).size).toBe(inputs.length);
        for (const hash of hashes) {
            expect(hash).toMatch(/^[0-9a-f]{64}$/);
        }
    });

    it('caches unfiltered default card pagination and invalidates when version advances', async () => {
        const hash = createJudgementCardGroupHash({
            revokedPermission: 1,
            addedPermission: 0,
            reason: 'Spam'
        });
        const now = new Date('2026-11-01T00:00:00.000Z');
        mocks.judgementGetRawMany.mockResolvedValue([{ cardGroupHash: hash, total: '1' }]);
        mocks.judgementGetMany.mockResolvedValue([
            {
                id: 1,
                uid: 42,
                name: 'Alice',
                reason: 'Spam',
                revokedPermission: 1,
                addedPermission: 0,
                time: 1700000000,
                userSnapshot: { uid: 42, name: 'Alice' },
                fetchLogId: 7,
                fetchLog: { fetchedAt: now },
                createdAt: now
            }
        ]);

        const baseQuery = {
            page: 1,
            limit: 50,
            uids: [],
            revokedPermissions: [],
            addedPermissions: [],
            noPermission: false,
            group: 'card' as const
        };

        const firstJson = await JudgementService.listResponseJson(baseQuery);
        expect(firstJson).toContain('"Spam"');
        expect(mocks.judgementGetRawMany).toHaveBeenCalledTimes(1);
        // Should read version once and list key once (no duplicate Redis get across listResponseJson -> list).
        expect(mocks.redisGet).toHaveBeenCalledTimes(2);

        // Second call hits in-process hot JSON cache with zero Redis/DB work.
        const secondJson = await JudgementService.listResponseJson(baseQuery);
        expect(secondJson).toBe(firstJson);
        expect(mocks.judgementGetRawMany).toHaveBeenCalledTimes(1);
        expect(mocks.redisGet).toHaveBeenCalledTimes(2);

        // Clearing L1 still hits Redis versioned cache and rehydrates Dates.
        hotResponseJsonCache.clear();
        const fromRedis = await JudgementService.list(baseQuery);
        expect(fromRedis.items[0].log_fetched_at).toBeInstanceOf(Date);
        expect(fromRedis.items[0].created_at).toBeInstanceOf(Date);
        expect(mocks.judgementGetRawMany).toHaveBeenCalledTimes(1);
        expect(mocks.redisGet).toHaveBeenCalledTimes(4);

        // Clearing L1 and calling listResponseJson hits Redis once without parsing or querying DB.
        hotResponseJsonCache.clear();
        const redisHotJson = await JudgementService.listResponseJson(baseQuery);
        expect(redisHotJson).toBe(firstJson);
        expect(mocks.judgementGetRawMany).toHaveBeenCalledTimes(1);
        expect(mocks.redisGet).toHaveBeenCalledTimes(6);

        // Invalidating advances cache version and forces fresh SQL read.
        await JudgementService.invalidateCache(true);
        await JudgementService.list(baseQuery);
        expect(mocks.judgementGetRawMany).toHaveBeenCalledTimes(2);
    });

    it('skips caching non-standard judgement limits and self-heals NULL card_group_hash rows', async () => {
        const hash = createJudgementCardGroupHash({
            revokedPermission: 1,
            addedPermission: 0,
            reason: 'Recovered'
        });
        const now = new Date('2026-11-01T00:00:00.000Z');
        mocks.judgementQuery.mockResolvedValue({ affectedRows: 1 });
        mocks.judgementGetRawMany
            .mockResolvedValueOnce([{ cardGroupHash: null, total: '1' }])
            .mockResolvedValueOnce([{ cardGroupHash: hash, total: '1' }]);
        mocks.judgementGetMany.mockResolvedValue([
            {
                id: 9,
                uid: 7,
                name: 'Bob',
                reason: 'Recovered',
                revokedPermission: 1,
                addedPermission: 0,
                time: 1700000000,
                userSnapshot: { uid: 7, name: 'Bob' },
                fetchLogId: 1,
                fetchLog: { fetchedAt: now },
                createdAt: now
            }
        ]);

        const nonStandardQuery = {
            page: 1,
            limit: 37,
            uids: [],
            revokedPermissions: [],
            addedPermissions: [],
            noPermission: false,
            group: 'card' as const
        };
        expect(await JudgementService.listResponseJson(nonStandardQuery)).toBeNull();
        const result = await JudgementService.list(nonStandardQuery);
        expect(mocks.judgementQuery).toHaveBeenCalledTimes(1);
        expect(result.items).toHaveLength(1);
        expect(result.items[0].reason).toBe('Recovered');
    });
});

describe('Search first-page cache, empty-query trim, and author caching', () => {
    it('omits attributesToHighlight on empty query and caches first-page results', async () => {
        mocks.indexSearch.mockResolvedValue({
            hits: [
                {
                    id: 'a1',
                    title: 'Demo',
                    summary: 'Short summary',
                    authorId: 42,
                    authorName: 'Alice',
                    category: 2,
                    tags: [],
                    updatedAt: 1700000000000,
                    viewCount: 10,
                    priority: 0
                }
            ],
            totalHits: 1,
            processingTimeMs: 2
        });

        const first = await SearchService.searchArticles({ q: '', page: 1, limit: 10 });
        const second = await SearchService.searchArticles({ q: '', page: 1, limit: 10 });

        expect(first).toEqual(second);
        expect(mocks.indexSearch).toHaveBeenCalledTimes(1);
        const [, searchParams] = mocks.indexSearch.mock.calls[0];
        expect(searchParams.attributesToHighlight).toBeUndefined();

        // Clearing L1 falls through to Redis first-page cache without calling Meilisearch again.
        SearchService.clearSearchCache();
        const fromRedis = await SearchService.searchArticles({ q: '', page: 1, limit: 10 });
        expect(fromRedis).toEqual(first);
        expect(mocks.indexSearch).toHaveBeenCalledTimes(1);

        // Invalidating first-page cache bumps Redis version and forces fresh Meilisearch lookup.
        await SearchService.invalidateFirstPageCache();
        await SearchService.searchArticles({ q: '', page: 1, limit: 10 });
        expect(mocks.indexSearch).toHaveBeenCalledTimes(2);
    });

    it('falls back only for corrupted Redis author entries without re-querying valid cached ones', async () => {
        mocks.redisStore.set(
            'user:public:42',
            JSON.stringify({
                id: 42,
                name: 'CachedAlice',
                color: 'Red',
                ccfLevel: 8,
                xcpcLevel: 0,
                badge: null
            })
        );
        mocks.redisStore.set('user:public:99', '{broken-json');
        mocks.indexSearch.mockResolvedValue({
            hits: [
                {
                    id: 'a1',
                    title: 'A',
                    summary: '',
                    authorId: 42,
                    authorName: 'A',
                    category: 2,
                    tags: [],
                    updatedAt: 1700000000000,
                    viewCount: 1,
                    priority: 0
                },
                {
                    id: 'a2',
                    title: 'B',
                    summary: '',
                    authorId: 99,
                    authorName: 'B',
                    category: 2,
                    tags: [],
                    updatedAt: 1700000000000,
                    viewCount: 1,
                    priority: 0
                }
            ],
            totalHits: 2,
            processingTimeMs: 1
        });
        mocks.userFind.mockResolvedValue([
            { id: 99, name: 'DbBob', color: 'Blue', ccfLevel: 4, xcpcLevel: 0, badge: null }
        ]);

        const success = vi.fn();
        const fail = vi.fn();
        await searchRouter.routes()(
            {
                method: 'GET',
                path: '/search/articles',
                query: { q: 'corrupt-test', page: '1' },
                request: {},
                success,
                fail
            } as unknown as Context,
            async () => {}
        );

        expect(fail).not.toHaveBeenCalled();
        expect(mocks.userFind).toHaveBeenCalledTimes(1);
        expect(success.mock.calls[0][0].hits[0].author.name).toBe('CachedAlice');
        expect(success.mock.calls[0][0].hits[1].author.name).toBe('DbBob');
    });

    it('caches search authors across requests and invalidates on user cache eviction', async () => {
        mocks.indexSearch.mockResolvedValue({
            hits: [
                {
                    id: 'a1',
                    title: 'Demo',
                    summary: 'Summary',
                    authorId: 42,
                    authorName: 'Alice',
                    category: 2,
                    tags: [],
                    updatedAt: 1700000000000,
                    viewCount: 10,
                    priority: 0
                }
            ],
            totalHits: 1,
            processingTimeMs: 2
        });
        mocks.userFind.mockResolvedValue([
            {
                id: 42,
                name: 'Alice',
                color: 'Red',
                ccfLevel: 8,
                xcpcLevel: 0,
                badge: 'NOI'
            }
        ]);

        const runRoute = async () => {
            const success = vi.fn();
            const fail = vi.fn();
            await searchRouter.routes()(
                {
                    method: 'GET',
                    path: '/search/articles',
                    query: { q: 'demo', page: '1' },
                    request: {},
                    success,
                    fail
                } as unknown as Context,
                async () => {}
            );
            expect(fail).not.toHaveBeenCalled();
            return success.mock.calls[0][0];
        };

        const r1 = await runRoute();
        const r2 = await runRoute();
        expect(r1.hits[0].author).toEqual({
            id: 42,
            name: 'Alice',
            color: 'Red',
            ccfLevel: 8,
            xcpcLevel: 0,
            badge: 'NOI'
        });
        expect(r2.hits[0].author).toEqual(r1.hits[0].author);
        expect(mocks.userFind).toHaveBeenCalledTimes(1);

        // Clearing L1 hits Redis user:public:42 with zero DB query.
        clearSearchAuthorCache();
        await runRoute();
        expect(mocks.userFind).toHaveBeenCalledTimes(1);

        // Evicting user:42 invalidates both L1 and Redis user:public:42, forcing DB refresh.
        await evictCache('user:42');
        await runRoute();
        expect(mocks.userFind).toHaveBeenCalledTimes(2);
    });
});
