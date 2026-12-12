import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    updateSummaryAndTags: vi.fn(),
    embeddingMeta: vi.fn(),
    exists: vi.fn(),
    pasteExists: vi.fn(),
    embeddings: vi.fn(),
    censorship: vi.fn(),
    saveCensorship: vi.fn(),
    rebuildRows: vi.fn(),
    generateWithTags: vi.fn(),
    search: vi.fn()
}));
vi.mock('@/services/article.service', () => ({
    ArticleService: {
        updateArticleSummaryAndTags: mocks.updateSummaryAndTags,
        getArticleEmbeddingMeta: mocks.embeddingMeta,
        articleExists: mocks.exists,
        getArticlesForContentRebuild: mocks.rebuildRows
    }
}));
vi.mock('@/services/paste.service', () => ({ PasteService: { pasteExists: mocks.pasteExists } }));
vi.mock('@/services/embedding.service', () => ({
    EmbeddingService: { upsertArticleEmbeddingRecords: mocks.embeddings }
}));
vi.mock('@/services/censorship.service', () => ({
    CensorshipService: { createCensorship: mocks.censorship, saveCensorship: mocks.saveCensorship }
}));
vi.mock('@/services/article-summary.service', () => ({
    ArticleSummaryService: { generateWithTags: mocks.generateWithTags }
}));
vi.mock('@/services/search.service', () => ({
    SearchService: { upsertArticleById: mocks.search }
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }));

import { UpdateArticleSummaryHandler } from '../src/workers/handlers/task/update/update-article-summary.handler';
import { UpdateArticleSummaryRebuildHandler } from '../src/workers/handlers/task/update/update-article-summary-rebuild.handler';
import { UpdateArticleEmbeddingHandler } from '../src/workers/handlers/task/update/update-article-embedding.handler';
import { UpdateCensorResultHandler } from '../src/workers/handlers/task/update/update-censor-result';

const task = { payload: { targetId: 'art00001', metadata: {} } } as any;
const job = (data: any, skipNextStep = false) =>
    ({ id: 'job', getChildrenValues: async () => ({ upstream: { data, skipNextStep } }) }) as any;

beforeEach(() => {
    vi.resetAllMocks();
    mocks.updateSummaryAndTags.mockResolvedValue(['动态规划']);
    mocks.exists.mockResolvedValue(true);
    mocks.pasteExists.mockResolvedValue(true);
});

describe('update task metadata projections', () => {
    it('updates upstream summary and tags directly, skips upstream no-ops, and rejects missing articles', async () => {
        const handler = new UpdateArticleSummaryHandler();
        expect(
            (await handler.handle(task, job({ text: 'New summary', tags: ['动态规划'] })))
                .skipNextStep
        ).toBe(false);
        expect(mocks.updateSummaryAndTags).toHaveBeenCalledWith('art00001', 'New summary', [
            '动态规划'
        ]);
        mocks.updateSummaryAndTags.mockClear();
        expect((await handler.handle(task, job({}, true))).skipNextStep).toBe(true);
        expect(mocks.updateSummaryAndTags).not.toHaveBeenCalled();
        mocks.updateSummaryAndTags.mockResolvedValue(null);
        await expect(handler.handle(task, job({ text: 'Summary' }))).rejects.toThrow('not found');
    });

    it('rebuilds summaries without saving stale full entities and continues after per-article errors', async () => {
        mocks.rebuildRows
            .mockResolvedValueOnce([
                { id: 'a1', content: 'A' },
                { id: 'a2', content: 'B' }
            ])
            .mockResolvedValueOnce([]);
        mocks.generateWithTags.mockImplementation(async content => ({
            summary: `Summary ${content}`,
            tags: ['题解']
        }));
        mocks.updateSummaryAndTags.mockImplementation(async id => {
            if (id === 'a1') {
                throw new Error('DB failure');
            }
            return ['题解'];
        });
        const response = await new UpdateArticleSummaryRebuildHandler().handle(task);
        expect(response.data).toEqual({
            processed: 2,
            updated: 1,
            failed: 1,
            failedArticleIds: ['a1']
        });
        expect(mocks.search).toHaveBeenCalledExactlyOnceWith('a2');
    });

    it('writes upstream embeddings using metadata only and rejects missing metadata', async () => {
        const metadata = { id: 'art00001', title: 'Title', deleted: false };
        const records = [{ kind: 'summary', document: 'Summary', embedding: [1, 0] }];
        mocks.embeddingMeta.mockResolvedValue(metadata);
        mocks.embeddings.mockResolvedValue(1);
        const handler = new UpdateArticleEmbeddingHandler();
        expect((await handler.handle(task, job({ embeddingRecords: records }))).data).toEqual({
            articleId: 'art00001',
            vectorCount: 1
        });
        expect(mocks.embeddings).toHaveBeenCalledWith(metadata, records);
        mocks.embeddingMeta.mockResolvedValue(null);
        await expect(handler.handle(task, job({ embeddingRecords: records }))).rejects.toThrow(
            'not found'
        );
    });

    it.each(['article', 'paste'])(
        'uses an existence projection when saving %s censorship',
        async type => {
            const result = {
                rating: 1,
                category: 'safe',
                reason: 'internal',
                userDisplayMessage: 'Allowed'
            };
            mocks.censorship.mockImplementation(async data => data);
            await new UpdateCensorResultHandler().handle(
                { payload: { targetId: 'art00001', metadata: { censorTarget: type } } } as any,
                job(result)
            );
            expect(type === 'article' ? mocks.exists : mocks.pasteExists).toHaveBeenCalledWith(
                'art00001'
            );
            expect(mocks.saveCensorship).toHaveBeenCalledWith({
                ...result,
                type,
                targetId: 'art00001'
            });
        }
    );
});
