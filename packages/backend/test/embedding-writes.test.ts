import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    embedding: vi.fn(),
    states: vi.fn(),
    collection: { upsert: vi.fn(), delete: vi.fn(), query: vi.fn(), get: vi.fn(), update: vi.fn() }
}));
vi.mock('@/config', () => ({
    config: {
        chroma: {
            enable: true,
            collectionName: 'test',
            chunkSize: 4,
            chunkOverlap: 1,
            candidateArticleLimit: 10,
            rawVectorResultLimit: 20
        }
    }
}));
vi.mock('@/data-source', () => ({
    ChromaDataSource: { getOrCreateCollection: async () => mocks.collection }
}));
vi.mock('@/lib/llm', () => ({ llm: { embedding: mocks.embedding } }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/services/article.service', () => ({
    ArticleService: { getArticleDeletionStates: mocks.states }
}));

import { EmbeddingService } from '../src/services/embedding.service';

const article = {
    id: 'art00001',
    title: 'Title',
    authorId: 7,
    category: 2,
    tags: ['dp', 'graph'],
    summary: 'Summary',
    content: 'abcdefghijklmnopqrstuvwxyz0123456789',
    deleted: false
} as any;

beforeEach(() => {
    vi.resetAllMocks();
    (EmbeddingService as any)._collection = null;
    (EmbeddingService as any)._collectionPromise = null;
    mocks.states.mockResolvedValue(new Map([[article.id, false]]));
    mocks.embedding.mockResolvedValue({ embedding: [0.1, 0.2] });
    mocks.collection.upsert.mockResolvedValue(undefined);
    mocks.collection.delete.mockResolvedValue(undefined);
});

describe('article embedding write contracts', () => {
    it('bounds chunk embedding concurrency and batches summary/chunks in stable order', async () => {
        let active = 0;
        let peak = 0;
        mocks.embedding.mockImplementation(async () => {
            active++;
            peak = Math.max(peak, active);
            await new Promise(resolve => setImmediate(resolve));
            active--;
            return { embedding: [0.1, 0.2] };
        });
        const chunks = EmbeddingService.splitArticleContent(article.content);
        expect(await EmbeddingService.upsertArticleEmbeddings(article)).toBe(chunks.length + 1);
        expect(peak).toBe(4);
        expect(mocks.collection.upsert).toHaveBeenCalledTimes(1);
        const batch = mocks.collection.upsert.mock.calls[0][0];
        expect(batch.ids).toEqual([
            article.id,
            ...chunks.map(chunk => `${article.id}:chunk:${chunk.index}`)
        ]);
        expect(batch.documents).toEqual(['Summary', ...chunks.map(chunk => chunk.text)]);
        expect(batch.metadatas[1]).toMatchObject({
            kind: 'chunk',
            articleId: article.id,
            start: 0,
            end: 4,
            deleted: false
        });
        expect(mocks.collection.delete).toHaveBeenCalledTimes(1);
        expect(mocks.states).toHaveBeenCalledTimes(2);
    });

    it('repairs summary and chunk deletion metadata when deletion commits during a write', async () => {
        mocks.states
            .mockResolvedValueOnce(new Map([[article.id, false]]))
            .mockResolvedValueOnce(new Map([[article.id, true]]));
        mocks.collection.get.mockResolvedValue({
            ids: [article.id, `${article.id}:chunk:0`],
            metadatas: [{ kind: 'summary' }, { kind: 'chunk' }]
        });
        await EmbeddingService.upsertArticleEmbeddings(article);
        expect(mocks.collection.update).toHaveBeenCalledWith({
            ids: [article.id, `${article.id}:chunk:0`],
            metadatas: [
                { kind: 'summary', deleted: true },
                { kind: 'chunk', deleted: true }
            ]
        });
    });

    it('persists upstream vectors without LLM calls and filters empty records', async () => {
        const count = await EmbeddingService.upsertArticleEmbeddingRecords(article, [
            { kind: 'summary', document: 'summary document', embedding: [1, 0] },
            {
                kind: 'chunk',
                document: 'chunk document',
                embedding: [0, 1],
                chunkIndex: 5,
                start: 20,
                end: 24
            },
            { kind: 'chunk', document: '', embedding: [0, 1] },
            { kind: 'chunk', document: 'invalid', embedding: [] }
        ]);
        expect(count).toBe(2);
        expect(mocks.embedding).not.toHaveBeenCalled();
        const batch = mocks.collection.upsert.mock.calls[0][0];
        expect(batch.ids).toEqual([article.id, `${article.id}:chunk:5`]);
        expect(batch.embeddings).toEqual([
            [1, 0],
            [0, 1]
        ]);
        expect(batch.metadatas[1]).toMatchObject({ chunkIndex: 5, start: 20, end: 24 });
    });

    it('rejects missing summary records before deleting existing vectors', async () => {
        await expect(
            EmbeddingService.upsertArticleEmbeddingRecords(article, [
                { kind: 'chunk', document: 'chunk', embedding: [1, 0] }
            ])
        ).rejects.toThrow('Missing summary');
        expect(mocks.collection.delete).not.toHaveBeenCalled();
        expect(mocks.collection.upsert).not.toHaveBeenCalled();
    });

    it('propagates provider and Chroma failures for task retries', async () => {
        mocks.embedding.mockRejectedValueOnce(new Error('Provider down'));
        await expect(EmbeddingService.upsertArticleEmbeddings(article)).rejects.toThrow(
            'Provider down'
        );
        expect(mocks.collection.delete).not.toHaveBeenCalled();
        mocks.collection.upsert.mockRejectedValueOnce(new Error('Chroma down'));
        await expect(EmbeddingService.upsertArticleEmbeddings(article)).rejects.toThrow(
            'Chroma down'
        );
    });

    it('omits documents on semantic recall while preserving deduplication and nearest scores', async () => {
        mocks.collection.query.mockResolvedValue({
            ids: [[article.id, `${article.id}:chunk:0`, 'other']],
            distances: [[0.4, 0.1, 0.2]],
            metadatas: [
                [
                    { articleId: article.id, kind: 'summary' },
                    { articleId: article.id, kind: 'chunk', chunkIndex: 0 },
                    { articleId: 'other', kind: 'summary' }
                ]
            ]
        });
        const hits = await EmbeddingService.getNearestArticleCandidates([1, 0], 10, 20, false);
        expect(mocks.collection.query.mock.calls[0][0].include).toEqual(['distances', 'metadatas']);
        expect(hits.map(hit => hit.id)).toEqual([article.id, 'other']);
        expect(hits[0]).toMatchObject({ score: 0.9, vectorKind: 'chunk', chunkIndex: 0 });
        expect(hits[0].chunkText).toBeUndefined();
    });
});
