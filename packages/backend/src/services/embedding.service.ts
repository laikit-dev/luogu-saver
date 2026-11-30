import { ChromaDataSource } from '@/data-source';
import type { Collection, Metadata } from 'chromadb';
import { config } from '@/config';
import { logger } from '@/lib/logger';
import { ArticleService } from '@/services/article.service';
import { runWithConcurrency } from '@/utils/concurrency';
import { llm } from '@/lib/llm';
import type { Article } from '@/entities/article';
import type { TaskEmbeddingRecord } from '@/workers/types';
import { clampInt } from '@/utils/number';

type ChromaWhere = Record<string, any>;
const RECOMMENDATION_READ_TIMEOUT_MS = 3000;

function withReadTimeout<T>(
    promise: Promise<T>,
    label: string,
    timeoutMs: number = RECOMMENDATION_READ_TIMEOUT_MS
): Promise<T> {
    const { promise: raced, resolve, reject } = Promise.withResolvers<T>();
    const timer = setTimeout(() => {
        reject(new Error(`Chroma ${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
    promise.then(
        value => {
            clearTimeout(timer);
            resolve(value);
        },
        error => {
            clearTimeout(timer);
            reject(error);
        }
    );
    return raced;
}

export type ArticleChunk = {
    index: number;
    start: number;
    end: number;
    text: string;
};

export type ArticleVectorCandidate = {
    id: string;
    score: number;
    distance: number;
    vectorId: string;
    vectorKind: 'summary' | 'chunk' | 'unknown';
    chunkIndex?: number;
    chunkStart?: number;
    chunkEnd?: number;
    chunkText?: string;
};

export type ArticleEmbeddingRebuildResult = {
    processed: number;
    updated: number;
    failed: number;
    failedArticleIds: string[];
};

export type EmbeddingDeletionMarkerBackfillResult = {
    skipped: boolean;
    processed: number;
    updated: number;
};

export class EmbeddingService {
    private static _collection: Collection | null = null;
    private static _collectionPromise: Promise<Collection> | null = null;

    private static async getCollection(): Promise<Collection> {
        if (this._collection) return this._collection;

        if (!this._collectionPromise) {
            this._collectionPromise = ChromaDataSource.getOrCreateCollection({
                name: config.chroma.collectionName,
                embeddingFunction: null,
                configuration: {
                    hnsw: {
                        space: 'cosine'
                    }
                }
            })
                .then(collection => {
                    this._collection = collection;
                    logger.info(
                        { collection: config.chroma.collectionName },
                        'Chroma collection loaded successfully'
                    );
                    return collection;
                })
                .catch(error => {
                    this._collectionPromise = null;
                    logger.error(
                        { error, collection: config.chroma.collectionName },
                        'Failed to get Chroma collection'
                    );
                    throw error;
                });
        }

        return this._collectionPromise;
    }

    static async getVector(articleId: string): Promise<number[] | null> {
        if (!config.chroma.enable) return null;
        try {
            const targetData = await withReadTimeout(
                this.getCollection().then(collection =>
                    collection.get({
                        ids: [articleId],
                        include: ['embeddings']
                    })
                ),
                'getVector'
            );
            if (!targetData || targetData.ids.length === 0) {
                return null;
            }
            const embedding = targetData.embeddings?.[0];
            return Array.isArray(embedding) && embedding.length > 0 ? embedding : null;
        } catch (error) {
            logger.error({ error, articleId }, `Failed to get vector`);
            return null;
        }
    }

    static async getVectors(articleIds: string[]): Promise<Map<string, number[]>> {
        if (!config.chroma.enable || articleIds.length === 0) return new Map();
        try {
            const result = await withReadTimeout(
                this.getCollection().then(collection =>
                    collection.get({ ids: articleIds, include: ['embeddings'] })
                ),
                'getVectors'
            );
            const vectors = new Map<string, number[]>();
            for (let index = 0; index < result.ids.length; index++) {
                const embedding = result.embeddings?.[index];
                if (Array.isArray(embedding) && embedding.length > 0) {
                    vectors.set(result.ids[index], embedding);
                }
            }
            return vectors;
        } catch (error) {
            logger.error({ error, count: articleIds.length }, `Failed to get vectors`);
            return new Map();
        }
    }

    static async getNearestVectors(
        embedding: number[],
        n: number,
        where?: ChromaWhere,
        includeDocuments: boolean = true
    ) {
        if (!config.chroma.enable) return { ids: [[]], distances: [[]] };
        try {
            if (!embedding || embedding.length === 0) {
                return { ids: [[]], distances: [[]] };
            }
            const collection = await this.getCollection();
            return await collection.query({
                queryEmbeddings: [embedding],
                nResults: n,
                where: where ? { $and: [{ deleted: false }, where] } : { deleted: false },
                include: includeDocuments
                    ? ['distances', 'documents', 'metadatas']
                    : ['distances', 'metadatas']
            });
        } catch (error) {
            logger.error({ error }, 'Failed to get nearest vectors');
            return { ids: [[]], distances: [[]] };
        }
    }

    /**
     * Batches nearest-article queries into a single Chroma request against non-deleted summary
     * vectors, bounded by a read timeout so Chroma slowness degrades gracefully.
     */
    static async getNearestArticleIdsBatch(
        embeddings: readonly (readonly number[])[],
        distinctArticleLimit: number
    ): Promise<string[][]> {
        const outputs: string[][] = embeddings.map(() => []);
        if (!config.chroma.enable || embeddings.length === 0 || distinctArticleLimit <= 0) {
            return outputs;
        }

        const validIndices: number[] = [];
        const queryEmbeddings: number[][] = [];
        for (let i = 0; i < embeddings.length; i++) {
            const embedding = embeddings[i];
            if (embedding.length > 0) {
                validIndices.push(i);
                queryEmbeddings.push([...embedding]);
            }
        }
        if (queryEmbeddings.length === 0) return outputs;

        try {
            const result = await withReadTimeout(
                this.getCollection().then(collection =>
                    collection.query({
                        queryEmbeddings,
                        nResults: distinctArticleLimit,
                        where: { $and: [{ deleted: false }, { kind: 'summary' }] },
                        include: ['metadatas']
                    })
                ),
                'getNearestArticleIdsBatch'
            );

            for (let row = 0; row < validIndices.length; row++) {
                const vectorIds = result.ids[row] ?? [];
                const metadatas = result.metadatas[row] ?? [];
                const articleIds = new Set<string>();
                for (let index = 0; index < vectorIds.length; index++) {
                    articleIds.add(this.extractArticleId(vectorIds[index], metadatas[index] ?? {}));
                    if (articleIds.size >= distinctArticleLimit) break;
                }
                outputs[validIndices[row]] = [...articleIds];
            }
            return outputs;
        } catch (error) {
            logger.error({ error }, 'Failed to get nearest articles');
            return outputs;
        }
    }

    /** Distinct nearest article IDs, nearest first, queried against non-deleted summary vectors only. */
    static async getNearestArticleIds(
        embedding: number[],
        distinctArticleLimit: number
    ): Promise<string[]> {
        const [ids] = await this.getNearestArticleIdsBatch([embedding], distinctArticleLimit);
        return ids ?? [];
    }

    static async upsertVector(
        id: string,
        metadata: Metadata,
        document: string,
        embedding: number[]
    ) {
        if (!config.chroma.enable) return;
        try {
            const collection = await this.getCollection();
            await collection.upsert({
                ids: [id],
                metadatas: [metadata],
                documents: [document],
                embeddings: [embedding]
            });
            logger.info({ id }, 'Upserted vector to Chroma');
        } catch (error) {
            logger.error({ error, id }, 'Failed to upsert vector');
            throw error;
        }
    }

    static splitArticleContent(content: string): ArticleChunk[] {
        const chars = Array.from(content || '');
        if (chars.length === 0) return [];

        const chunkSize = Math.max(1, config.chroma.chunkSize);
        const overlap = Math.min(Math.max(0, config.chroma.chunkOverlap), chunkSize - 1);
        const step = chunkSize - overlap;
        const chunks: ArticleChunk[] = [];

        for (let start = 0; start < chars.length; start += step) {
            const end = Math.min(chars.length, start + chunkSize);
            chunks.push({
                index: chunks.length,
                start,
                end,
                text: chars.slice(start, end).join('')
            });
            if (end >= chars.length) break;
        }

        return chunks;
    }

    static async upsertArticleEmbeddings(article: Article, summary?: string): Promise<number> {
        const preStates = await ArticleService.getArticleDeletionStates([article.id]);
        const currentDeleted = preStates.has(article.id)
            ? Boolean(preStates.get(article.id))
            : Boolean(article.deleted);
        const currentArticle = { ...article, deleted: currentDeleted } as Article;

        const summaryDocument =
            summary?.trim() || currentArticle.summary?.trim() || currentArticle.content;
        const chunks = this.splitArticleContent(currentArticle.content || '');
        const summaryEmbedding = (await llm.embedding(summaryDocument)).embedding;
        const chunkEmbeddings: Array<{ chunk: ArticleChunk; embedding: number[] }> = new Array(
            chunks.length
        );
        // Bound per-article chunk concurrency so multi-article rebuilds do not flood the provider.
        await runWithConcurrency(chunks, 4, async (chunk, index) => {
            chunkEmbeddings[index] = {
                chunk,
                embedding: (await llm.embedding(chunk.text)).embedding
            };
        });

        await this.deleteArticleChunkVectors(currentArticle.id);
        const vectorRecords = [
            {
                id: currentArticle.id,
                metadata: this.buildArticleMetadata(currentArticle, {
                    articleId: currentArticle.id,
                    kind: 'summary'
                }),
                document: summaryDocument,
                embedding: summaryEmbedding
            },
            ...chunkEmbeddings.map(({ chunk, embedding }) => ({
                id: this.getChunkVectorId(currentArticle.id, chunk.index),
                metadata: this.buildArticleMetadata(currentArticle, {
                    articleId: currentArticle.id,
                    kind: 'chunk',
                    chunkIndex: chunk.index,
                    start: chunk.start,
                    end: chunk.end
                }),
                document: chunk.text,
                embedding
            }))
        ];
        await this.upsertVectors(vectorRecords);

        const postStates = await ArticleService.getArticleDeletionStates([currentArticle.id]);
        if (postStates.has(currentArticle.id)) {
            const latestDeleted = Boolean(postStates.get(currentArticle.id));
            if (latestDeleted !== currentDeleted) {
                await this.updateArticleDeletionState(currentArticle.id, latestDeleted);
            }
        }

        const vectorCount = vectorRecords.length;
        logger.info(
            { articleId: currentArticle.id, vectorCount, chunkCount: chunkEmbeddings.length },
            'Rebuilt article embeddings'
        );

        return vectorCount;
    }

    static async upsertArticleEmbeddingRecords(
        article: Article,
        records: TaskEmbeddingRecord[]
    ): Promise<number> {
        const preStates = await ArticleService.getArticleDeletionStates([article.id]);
        const currentDeleted = preStates.has(article.id)
            ? Boolean(preStates.get(article.id))
            : Boolean(article.deleted);
        const currentArticle = { ...article, deleted: currentDeleted } as Article;

        const validRecords = records.filter(
            record =>
                record.document && Array.isArray(record.embedding) && record.embedding.length > 0
        );
        const summaryRecord = validRecords.find(record => record.kind === 'summary');
        const chunkRecords = validRecords.filter(record => record.kind === 'chunk');

        if (!summaryRecord) {
            throw new Error(`Missing summary embedding record for article ${currentArticle.id}`);
        }

        await this.deleteArticleChunkVectors(currentArticle.id);

        const vectorRecords = [
            {
                id: currentArticle.id,
                metadata: this.buildArticleMetadata(currentArticle, {
                    articleId: currentArticle.id,
                    kind: 'summary'
                }),
                document: summaryRecord.document,
                embedding: summaryRecord.embedding
            },
            ...chunkRecords.map((record, index) => {
                const chunkIndex = record.chunkIndex ?? index;
                const chunkMetadata: Metadata = {
                    articleId: currentArticle.id,
                    kind: 'chunk',
                    chunkIndex
                };
                if (record.start !== undefined) chunkMetadata.start = record.start;
                if (record.end !== undefined) chunkMetadata.end = record.end;
                return {
                    id: this.getChunkVectorId(currentArticle.id, chunkIndex),
                    metadata: this.buildArticleMetadata(currentArticle, chunkMetadata),
                    document: record.document,
                    embedding: record.embedding
                };
            })
        ];

        await this.upsertVectors(vectorRecords);
        const postStates = await ArticleService.getArticleDeletionStates([currentArticle.id]);
        if (postStates.has(currentArticle.id)) {
            const latestDeleted = Boolean(postStates.get(currentArticle.id));
            if (latestDeleted !== currentDeleted) {
                await this.updateArticleDeletionState(currentArticle.id, latestDeleted);
            }
        }
        logger.info(
            {
                articleId: currentArticle.id,
                vectorCount: vectorRecords.length,
                chunkCount: chunkRecords.length
            },
            'Updated article embeddings from upstream records'
        );
        return vectorRecords.length;
    }

    static async upsertVectors(
        records: { id: string; metadata: Metadata; document: string; embedding: number[] }[]
    ) {
        if (!config.chroma.enable || records.length === 0) return;
        try {
            const collection = await this.getCollection();
            await collection.upsert({
                ids: records.map(record => record.id),
                metadatas: records.map(record => record.metadata),
                documents: records.map(record => record.document),
                embeddings: records.map(record => record.embedding)
            });
            logger.info({ count: records.length }, 'Upserted vectors to Chroma');
        } catch (error) {
            logger.error({ error }, 'Failed to upsert vectors');
            throw error;
        }
    }

    static async updateArticleDeletionState(articleId: string, deleted: boolean): Promise<number> {
        if (!config.chroma.enable) return 0;

        const collection = await this.getCollection();
        const batchSize = 500;
        let offset = 0;
        let vectorCount = 0;
        const records = new Map<string, Metadata>();

        while (true) {
            const result = await collection.get({
                where: { articleId },
                offset,
                limit: batchSize,
                include: ['metadatas']
            });
            if (!result.ids.length) break;

            result.ids.forEach((id, index) => {
                records.set(id, {
                    ...(result.metadatas?.[index] || {}),
                    deleted
                });
            });
            offset += result.ids.length;
            if (result.ids.length < batchSize) break;
        }

        if (records.size > 0) {
            await collection.update({
                ids: [...records.keys()],
                metadatas: [...records.values()]
            });
            vectorCount = records.size;
        }

        logger.info({ articleId, deleted, vectorCount }, 'Updated article vector deletion markers');
        return vectorCount;
    }

    static async backfillArticleDeletionMarkers(
        batchSize: number = 100
    ): Promise<EmbeddingDeletionMarkerBackfillResult> {
        if (!config.chroma.enable) return { skipped: true, processed: 0, updated: 0 };

        const normalizedBatchSize = clampInt(batchSize, 100, 1, 1000);
        const collection = await this.getCollection();
        const total = await collection.count();
        let offset = 0;
        let processed = 0;
        let updated = 0;

        while (offset < total) {
            const result = await collection.get({
                offset,
                limit: normalizedBatchSize,
                include: ['metadatas']
            });
            if (!result.ids.length) break;

            const articleIds = result.ids.map((vectorId, index) =>
                this.extractArticleId(vectorId, result.metadatas?.[index] || {})
            );
            const deletionStates = await ArticleService.getArticleDeletionStates(articleIds);
            await collection.update({
                ids: result.ids,
                metadatas: result.ids.map((_, index) => ({
                    ...(result.metadatas?.[index] || {}),
                    articleId: articleIds[index],
                    deleted: deletionStates.get(articleIds[index]) ?? true
                }))
            });

            processed += result.ids.length;
            updated += result.ids.length;
            offset += result.ids.length;
        }

        logger.info({ processed, updated }, 'Backfilled Chroma article deletion markers');
        return { skipped: false, processed, updated };
    }

    static async deleteArticleChunkVectors(articleId: string) {
        if (!config.chroma.enable) return;
        try {
            const collection = await this.getCollection();
            await collection.delete({
                where: {
                    $and: [{ articleId }, { kind: 'chunk' }]
                }
            });
        } catch (error) {
            logger.warn({ error, articleId }, 'Failed to delete article chunk vectors');
        }
    }

    static async getNearestArticleCandidates(
        embedding: number[],
        distinctArticleLimit: number = config.chroma.candidateArticleLimit,
        rawVectorLimit: number = config.chroma.rawVectorResultLimit,
        includeDocuments: boolean = true
    ): Promise<ArticleVectorCandidate[]> {
        const result = await this.getNearestVectors(
            embedding,
            rawVectorLimit,
            undefined,
            includeDocuments
        );
        const ids = result.ids?.[0] || [];
        const distances = result.distances?.[0] || [];
        const metadatas = 'metadatas' in result ? result.metadatas?.[0] || [] : [];
        const documents = 'documents' in result ? result.documents?.[0] || [] : [];
        const candidates = new Map<string, ArticleVectorCandidate>();

        ids.forEach((vectorId, index) => {
            const metadata = metadatas[index] || {};
            const distance = Number(distances[index] ?? 1);
            const score = Math.max(0, 1 - distance);
            const articleId = this.extractArticleId(vectorId, metadata);
            if (!articleId) return;

            const candidate: ArticleVectorCandidate = {
                id: articleId,
                score,
                distance,
                vectorId,
                vectorKind: this.normalizeVectorKind(metadata.kind),
                chunkIndex: this.toOptionalNumber(metadata.chunkIndex),
                chunkStart: this.toOptionalNumber(metadata.start),
                chunkEnd: this.toOptionalNumber(metadata.end),
                chunkText: documents[index] || undefined
            };

            const current = candidates.get(articleId);
            if (!current || candidate.score > current.score) {
                candidates.set(articleId, candidate);
            }
        });

        return [...candidates.values()]
            .sort((a, b) => b.score - a.score)
            .slice(0, distinctArticleLimit);
    }

    static async rebuildArticleEmbeddings(
        batchSize: number = 20,
        concurrency: number = 5
    ): Promise<ArticleEmbeddingRebuildResult> {
        const failedArticleIds: string[] = [];
        let processed = 0;
        let updated = 0;
        let afterId: string | null = null;

        while (true) {
            const articles = await ArticleService.getArticlesForContentRebuild(afterId, batchSize);
            if (articles.length === 0) break;
            afterId = articles[articles.length - 1].id;

            await runWithConcurrency(articles, concurrency, async article => {
                processed += 1;
                try {
                    await this.upsertArticleEmbeddings(article);
                    updated += 1;
                } catch (error) {
                    failedArticleIds.push(article.id);
                    logger.error(
                        { error, articleId: article.id },
                        'Failed to rebuild article embedding'
                    );
                }
            });
        }

        return {
            processed,
            updated,
            failed: failedArticleIds.length,
            failedArticleIds
        };
    }

    private static getChunkVectorId(articleId: string, index: number) {
        return `${articleId}:chunk:${index}`;
    }

    private static buildArticleMetadata(article: Article, metadata: Metadata): Metadata {
        return {
            title: article.title,
            authorId: article.authorId,
            category: article.category,
            tags: article.tags.join(','),
            ...metadata,
            deleted: Boolean(article.deleted)
        };
    }

    private static extractArticleId(vectorId: string, metadata: Metadata) {
        const metadataArticleId = metadata.articleId;
        if (typeof metadataArticleId === 'string' && metadataArticleId) return metadataArticleId;
        const chunkIndex = vectorId.indexOf(':chunk:');
        if (chunkIndex >= 0) return vectorId.slice(0, chunkIndex);
        return vectorId;
    }

    private static normalizeVectorKind(value: Metadata[string]): 'summary' | 'chunk' | 'unknown' {
        if (value === 'summary' || value === 'chunk') return value;
        return 'unknown';
    }

    private static toOptionalNumber(value: Metadata[string]) {
        const numberValue = Number(value);
        return Number.isFinite(numberValue) ? numberValue : undefined;
    }
}
