import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    indexSearch: vi.fn(),
    getIndex: vi.fn(),
    embedding: vi.fn(),
    getNearestArticleCandidates: vi.fn(),
    articleFind: vi.fn(),
    warn: vi.fn()
}));

vi.mock('@/config', () => ({
    config: {
        meilisearch: {
            enable: true,
            host: 'http://127.0.0.1:7700',
            apiKey: '',
            articleIndexName: 'lgs_articles'
        },
        chroma: {
            enable: true,
            candidateArticleLimit: 20,
            rawVectorResultLimit: 500
        },
        llm: {
            scenarios: {
                embedding: {
                    use: 'aliyun:text-embedding-v4'
                }
            }
        },
        network: { timeout: 5000 }
    }
}));

vi.mock('@/entities/article', () => ({
    Article: {
        find: mocks.articleFind
    }
}));

vi.mock('@/services/article.service', () => ({ ArticleService: {} }));

vi.mock('@/services/embedding.service', () => ({
    EmbeddingService: {
        getNearestArticleCandidates: mocks.getNearestArticleCandidates
    }
}));

vi.mock('@/lib/llm', () => ({
    llm: {
        embedding: mocks.embedding
    }
}));

vi.mock('@/lib/logger', () => ({
    logger: { debug: vi.fn(), warn: mocks.warn, error: vi.fn(), info: vi.fn() }
}));

import { SearchService } from '../src/services/search.service';

describe('SearchService default hybrid semantic search', () => {
    afterEach(() => {
        vi.useRealTimers();
    });
    beforeEach(() => {
        vi.clearAllMocks();
        SearchService.clearQueryEmbeddingCache();
        (SearchService as any).meilisearchConstructor = class {
            async getIndex() {
                return {};
            }
            index() {
                return {
                    search: mocks.indexSearch,
                    updateSearchableAttributes: () => ({ waitTask: async () => {} }),
                    updateFilterableAttributes: () => ({ waitTask: async () => {} }),
                    updateSortableAttributes: () => ({ waitTask: async () => {} }),
                    updateSynonyms: () => ({ waitTask: async () => {} })
                };
            }
        };
        (SearchService as any).client = null;
        (SearchService as any).articleIndexReady = null;
    });

    it('fuses lexical and filtered semantic results with RRF by default', async () => {
        mocks.indexSearch.mockResolvedValue({
            hits: [
                {
                    id: 'lex-only',
                    title: 'Lex Only',
                    summary: 'Exact keyword match',
                    content: 'should be stripped',
                    authorId: 1,
                    authorName: 'A',
                    category: 2,
                    tags: ['DP'],
                    updatedAt: 1700000000000,
                    viewCount: 10,
                    priority: 0,
                    _formatted: { title: '<mark>Lex</mark> Only' }
                },
                {
                    id: 'both-hit',
                    title: 'Both Hit',
                    summary: 'Matched in both',
                    authorId: 2,
                    authorName: 'B',
                    category: 2,
                    tags: ['DP'],
                    updatedAt: 1700000000000,
                    viewCount: 50,
                    priority: 0
                }
            ],
            totalHits: 2,
            processingTimeMs: 4
        });

        mocks.embedding.mockResolvedValue({ embedding: [0.1, 0.2, 0.3] });
        mocks.getNearestArticleCandidates.mockResolvedValue([
            {
                id: 'both-hit',
                score: 0.88,
                distance: 0.12,
                vectorId: 'both-hit',
                vectorKind: 'summary'
            },
            {
                id: 'sem-match',
                score: 0.72,
                distance: 0.28,
                vectorId: 'sem-match',
                vectorKind: 'summary'
            },
            {
                id: 'sem-wrong-cat',
                score: 0.85,
                distance: 0.15,
                vectorId: 'sem-wrong-cat',
                vectorKind: 'summary'
            },
            {
                id: 'sem-low-score',
                score: 0.2,
                distance: 0.8,
                vectorId: 'sem-low-score',
                vectorKind: 'summary'
            }
        ]);

        mocks.articleFind.mockResolvedValue([
            {
                id: 'sem-match',
                title: 'Semantic Insight',
                summary: 'S'.repeat(230),
                content: 'full raw content',
                authorId: 3,
                author: { name: 'C' },
                category: 2,
                tags: ['DP'],
                updatedAt: new Date(1700000001000),
                viewCount: 25,
                priority: 1,
                deleted: false
            },
            {
                id: 'sem-wrong-cat',
                title: 'Wrong Category',
                summary: 'Filtered out',
                authorId: 4,
                author: { name: 'D' },
                category: 5,
                tags: ['DP'],
                updatedAt: new Date(1700000001000),
                viewCount: 25,
                priority: 0,
                deleted: false
            }
        ]);

        const res = await SearchService.searchArticles({
            q: '怎么区间合并优化dp',
            category: 2,
            limit: 10,
            page: 1
        });

        expect(res.total).toBe(3);
        expect(res.hits.map(h => h.id)).toEqual(['both-hit', 'lex-only', 'sem-match']);
        expect(res.hits[1].formatted?.title).toBe('<mark>Lex</mark> Only');
        expect((res.hits[2] as any).content).toBeUndefined();
        expect(res.hits[2].summary).toBe(`${'S'.repeat(220)}...`);
        expect(res.hits[2].authorName).toBe('C');
    });

    it('caches query embedding for identical queries across pagination', async () => {
        mocks.indexSearch.mockResolvedValue({ hits: [], totalHits: 0, processingTimeMs: 1 });
        mocks.embedding.mockResolvedValue({ embedding: [0.5, 0.5] });
        mocks.getNearestArticleCandidates.mockResolvedValue([]);

        await SearchService.searchArticles({ q: '线段树合并', page: 1, limit: 10 });
        await SearchService.searchArticles({ q: '线段树合并', page: 2, limit: 10 });

        expect(mocks.embedding).toHaveBeenCalledTimes(1);
    });

    it('skips semantic recall when mode=keyword or sort is non-relevance', async () => {
        mocks.indexSearch.mockResolvedValue({ hits: [], totalHits: 0, processingTimeMs: 1 });

        await SearchService.searchArticles({ q: 'dp', mode: 'keyword' });
        await SearchService.searchArticles({ q: 'dp', sort: 'views_desc' });

        expect(mocks.embedding).not.toHaveBeenCalled();
        expect(mocks.getNearestArticleCandidates).not.toHaveBeenCalled();
    });

    it('falls back cleanly to lexical results when embedding provider fails', async () => {
        mocks.indexSearch.mockResolvedValue({
            hits: [
                {
                    id: 'fallback-1',
                    title: 'Fallback Hit',
                    summary: 'Still works',
                    authorId: 1,
                    authorName: 'A',
                    category: 1,
                    tags: [],
                    updatedAt: 1700000000000,
                    viewCount: 1,
                    priority: 0
                }
            ],
            totalHits: 1,
            processingTimeMs: 3
        });
        mocks.embedding.mockRejectedValue(new Error('Embedding timeout'));

        const res = await SearchService.searchArticles({ q: '图论建模' });

        expect(res.total).toBe(1);
        expect(res.hits.map(h => h.id)).toEqual(['fallback-1']);
        expect(mocks.warn).toHaveBeenCalled();
    });

    it('aborts the embedding at 2500ms and returns lexical results without a lingering timer', async () => {
        vi.useFakeTimers();
        mocks.indexSearch.mockResolvedValue({ hits: [], totalHits: 0, processingTimeMs: 1 });
        const started = Promise.withResolvers<AbortSignal>();
        mocks.embedding.mockImplementation((_query: string, options: { signal: AbortSignal }) => {
            started.resolve(options.signal);
            return new Promise((_resolve, reject) => {
                options.signal.addEventListener('abort', () => reject(new Error('Aborted')), {
                    once: true
                });
            });
        });
        const searching = SearchService.searchArticles({ q: 'timeout query' });
        const signal = await started.promise;
        expect(signal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(2500);
        expect((await searching).hits).toEqual([]);
        expect(signal.aborted).toBe(true);
        expect(mocks.getNearestArticleCandidates).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('requests no vector documents and formats only returned Unicode highlights', async () => {
        mocks.indexSearch.mockResolvedValue({
            hits: Array.from({ length: 60 }, (_, index) => ({
                id: `hit-${index}`,
                summary: '😀'.repeat(300),
                _formatted: { summary: `<mark>${'😀'.repeat(300)}</mark>` }
            })),
            totalHits: 60,
            processingTimeMs: 1
        });
        mocks.embedding.mockResolvedValue({ embedding: [1, 0] });
        mocks.getNearestArticleCandidates.mockResolvedValue([]);
        const format = vi.spyOn(SearchService as any, 'truncateMarkedText');
        try {
            const result = await SearchService.searchArticles({ q: 'unicode', page: 2, limit: 5 });
            expect(result.hits.map(hit => hit.id)).toEqual([
                'hit-5',
                'hit-6',
                'hit-7',
                'hit-8',
                'hit-9'
            ]);
            expect(result.hits[0].summary).toBe(`${'😀'.repeat(220)}...`);
            expect(result.hits[0].formatted?.summary).toBe(`<mark>${'😀'.repeat(260)}</mark>...`);
            expect(format).toHaveBeenCalledTimes(5);
            expect(mocks.getNearestArticleCandidates).toHaveBeenCalledWith(
                [1, 0],
                40,
                undefined,
                false
            );
        } finally {
            format.mockRestore();
        }
    });
});
