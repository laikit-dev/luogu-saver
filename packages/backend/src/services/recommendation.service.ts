import { EmbeddingService } from '@/services/embedding.service';
import { ArticleService, type RecommendationArticleRow } from '@/services/article.service';
import { SearchService } from '@/services/search.service';
import { redisClient } from '@/lib/redis';
import { config } from '@/config';
import { logger } from '@/lib/logger';
import type { Article } from '@/entities/article';
import type { ArticleCategory } from '@/shared/article';
import type { User } from '@/entities/user';
import { sampleWithoutReplacement } from '@/utils/array';
import { sliceCodePoints } from '@/utils/string';
import {
    buildInterestProfileSummary,
    type InterestProfileSummary,
    type WeightedClusterInput
} from '@/services/recommendation-profile';

import stringSimilarity from 'string-similarity';
import Levenshtein from 'fast-levenshtein';

export type RecommendationReasonSource = {
    id: string;
    title: string;
};

export type RecommendationCard = {
    id: string;
    title: string;
    summary: string;
    author?: User;
    updatedAt: Date;
    category: ArticleCategory;
    tags: string[];
    reason: string;
    reasonSource?: RecommendationReasonSource;
    viewCount: number;
};

export type InterestProfile = {
    vector: number[];
    weight: number;
};

type RedisSortedSetEntry = [score: number, member: string];
type TimedArticle = { articleId: string; timestamp: number };
type MixPool = { reason: string; ids: readonly string[]; quota: number };
type SelectedCandidate = { id: string; reason: string };

/** Owner of recommendation behavior; `userId` is `registered_user.id`, never a Luogu UID. */
export type RecommendationSubject =
    | { kind: 'user'; userId: number }
    | { kind: 'device'; deviceId: string };

type SubjectStorage = {
    behaviorKey: string;
    recommendedKey: string;
    maxCount: number;
    behaviorExpireSeconds: number;
};

const RECOMMENDED_EXPIRE_SECONDS = 3 * 60 * 60;
const HOT_POOL_SIZE = 200;
const MAX_VECTOR_BUDGET = 180;
const MAX_SEEN_OVERFETCH = 150;
const MAX_CLUSTER_VECTOR_LIMIT = 120;
const DEFAULT_INTEREST_CLUSTERS = 3;
const DEFAULT_CLUSTER_SIMILARITY_THRESHOLD = 0.65;
const DEFAULT_MAX_TITLE_MATCHES = 5;
const SUMMARY_MAX_CHARS = 100;

// A script instead of MULTI so an absent source skips rewriting the destination. Redis runs it
// atomically, so concurrent first requests after login cannot interleave the union and the delete.
const MERGE_SORTED_SET_SCRIPT = `
if redis.call('exists', KEYS[1]) == 0 then return 0 end
redis.call('zunionstore', KEYS[2], 2, KEYS[2], KEYS[1], 'AGGREGATE', 'MAX')
redis.call('zremrangebyrank', KEYS[2], 0, -tonumber(ARGV[1]) - 1)
redis.call('expire', KEYS[2], ARGV[2])
redis.call('del', KEYS[1])
return 1
`;

function vectorNorm(vector: readonly number[]): number {
    let sumSq = 0;
    for (let i = 0; i < vector.length; i++) {
        sumSq += vector[i] * vector[i];
    }
    return Math.sqrt(sumSq);
}

function dotProduct(a: readonly number[], b: readonly number[]): number {
    let dot = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
    }
    return dot;
}

function computeHydrationTarget(count: number): number {
    return count + Math.min(10, Math.max(5, Math.ceil(count / 2)));
}

function buildSummaryPreview(summary?: string | null): string {
    return sliceCodePoints(summary?.trim() || '', SUMMARY_MAX_CHARS);
}

/**
 * Selects candidates across pools by quota, backfilling unmet slots in pool order, then smoothly
 * interleaves pools so each pool retains its internal ranking without lumping one source at the top.
 */
function mixRankedPools(
    pools: readonly MixPool[],
    targetCount: number,
    alreadyClaimed?: Set<string>
): SelectedCandidate[] {
    if (targetCount <= 0) return [];
    const claimed = alreadyClaimed ?? new Set<string>();
    const buckets: string[][] = pools.map(() => []);
    const cursors = pools.map(() => 0);
    let total = 0;

    const takeFromPool = (poolIndex: number, limit: number) => {
        const pool = pools[poolIndex];
        const bucket = buckets[poolIndex];
        let taken = 0;
        while (cursors[poolIndex] < pool.ids.length && taken < limit && total < targetCount) {
            const id = pool.ids[cursors[poolIndex]++];
            if (claimed.has(id)) continue;
            claimed.add(id);
            bucket.push(id);
            taken++;
            total++;
        }
    };

    for (let i = 0; i < pools.length && total < targetCount; i++) {
        takeFromPool(i, pools[i].quota);
    }
    for (let i = 0; i < pools.length && total < targetCount; i++) {
        takeFromPool(i, targetCount - total);
    }

    const positions = buckets.map(() => 0);
    const interleaved: SelectedCandidate[] = [];
    while (interleaved.length < total) {
        let bestBucket = -1;
        let bestProgress = Infinity;
        for (let i = 0; i < buckets.length; i++) {
            if (positions[i] >= buckets[i].length) continue;
            const progress = (positions[i] + 0.5) / buckets[i].length;
            if (progress < bestProgress) {
                bestProgress = progress;
                bestBucket = i;
            }
        }
        if (bestBucket === -1) break;
        interleaved.push({
            id: buckets[bestBucket][positions[bestBucket]++],
            reason: pools[bestBucket].reason
        });
    }
    return interleaved;
}

export class RecommendationService {
    private static async getSimilarArticles(id: string, count: number): Promise<string[]> {
        const vector = await EmbeddingService.getVector(id);
        if (!vector || vector.length === 0) {
            return [];
        }
        const similarIds = await EmbeddingService.getNearestArticleIds(vector, count + 1);
        return similarIds.filter(articleId => articleId !== id).slice(0, count);
    }

    private static async loadValidArticleVectors(
        articles: string[]
    ): Promise<Array<{ articleId: string; vector: number[] }>> {
        const vectors = await EmbeddingService.getVectors(articles);
        let dimension = 0;
        const validVectors: Array<{ articleId: string; vector: number[] }> = [];
        for (const articleId of articles) {
            const vector = vectors.get(articleId);
            if (!vector || vector.length === 0) continue;
            if (dimension === 0) dimension = vector.length;
            if (vector.length !== dimension) continue;
            validVectors.push({ articleId, vector });
        }
        return validVectors;
    }

    static async drawProfile(articles: string[]): Promise<number[]> {
        const validVectors = await this.loadValidArticleVectors(articles);
        if (validVectors.length === 0) return [];

        const dimension = validVectors[0].vector.length;
        const profile = new Array<number>(dimension).fill(0);
        let weightSum = 0;
        let factor = 1;
        for (const { vector } of validVectors) {
            for (let j = 0; j < dimension; j++) {
                profile[j] += vector[j] * factor;
            }
            weightSum += factor;
            factor *= config.recommendation.decayFactor;
        }
        for (let i = 0; i < dimension; i++) {
            profile[i] /= weightSum;
        }
        const norm = vectorNorm(profile);
        if (norm > 0) {
            for (let i = 0; i < dimension; i++) {
                profile[i] /= norm;
            }
        }
        return profile;
    }

    private static async buildInterestClustersWithVectors(
        articles: string[],
        maxClusters: number = DEFAULT_INTEREST_CLUSTERS,
        similarityThreshold: number = DEFAULT_CLUSTER_SIMILARITY_THRESHOLD
    ): Promise<{
        clusters: Array<InterestProfile & WeightedClusterInput>;
        vectorByArticleId: Map<string, number[]>;
    }> {
        const validVectors = await this.loadValidArticleVectors(articles);
        const vectorByArticleId = new Map<string, number[]>(
            validVectors.map(({ articleId, vector }) => [articleId, vector])
        );
        if (validVectors.length === 0) {
            return { clusters: [], vectorByArticleId };
        }

        const dimension = validVectors[0].vector.length;
        const clusters: Array<{
            sum: number[];
            norm: number;
            weight: number;
            articleIds: string[];
        }> = [];
        let factor = 1;

        for (const { articleId, vector } of validVectors) {
            const vecNorm = vectorNorm(vector);
            let bestIndex = -1;
            let bestSimilarity = -Infinity;
            for (let i = 0; i < clusters.length; i++) {
                const denom = clusters[i].norm * vecNorm;
                const sim = denom > 0 ? dotProduct(clusters[i].sum, vector) / denom : 0;
                if (sim > bestSimilarity) {
                    bestSimilarity = sim;
                    bestIndex = i;
                }
            }

            if (
                bestIndex !== -1 &&
                (bestSimilarity >= similarityThreshold || clusters.length >= maxClusters)
            ) {
                const target = clusters[bestIndex];
                for (let j = 0; j < dimension; j++) {
                    target.sum[j] += vector[j] * factor;
                }
                target.norm = vectorNorm(target.sum);
                target.weight += factor;
                target.articleIds.push(articleId);
            } else {
                const sum = new Array<number>(dimension);
                for (let j = 0; j < dimension; j++) {
                    sum[j] = vector[j] * factor;
                }
                clusters.push({
                    sum,
                    norm: vecNorm * factor,
                    weight: factor,
                    articleIds: [articleId]
                });
            }
            factor *= config.recommendation.decayFactor;
        }

        const normalizedClusters = clusters
            .map(cluster => {
                if (cluster.norm <= 0) return null;
                return {
                    vector: cluster.sum.map(value => value / cluster.norm),
                    weight: cluster.weight,
                    articleIds: cluster.articleIds
                };
            })
            .filter((item): item is InterestProfile & WeightedClusterInput => item !== null)
            .sort((a, b) => b.weight - a.weight);

        return { clusters: normalizedClusters, vectorByArticleId };
    }

    private static async buildInterestClusters(
        articles: string[],
        maxClusters: number = DEFAULT_INTEREST_CLUSTERS,
        similarityThreshold: number = DEFAULT_CLUSTER_SIMILARITY_THRESHOLD
    ): Promise<Array<InterestProfile & WeightedClusterInput>> {
        const { clusters } = await this.buildInterestClustersWithVectors(
            articles,
            maxClusters,
            similarityThreshold
        );
        return clusters;
    }

    static async drawInterestProfiles(
        articles: string[],
        maxClusters: number = DEFAULT_INTEREST_CLUSTERS,
        similarityThreshold: number = DEFAULT_CLUSTER_SIMILARITY_THRESHOLD
    ): Promise<InterestProfile[]> {
        const clusters = await this.buildInterestClusters(
            articles,
            maxClusters,
            similarityThreshold
        );
        return clusters.map(({ vector, weight }) => ({ vector, weight }));
    }

    static async getInterestProfileSummary(
        subject: RecommendationSubject
    ): Promise<InterestProfileSummary> {
        const storage = this.getStorage(subject);
        const viewEntries = await this.getBehaviorEntries(subject, storage);
        const viewedIds = this.selectProfileArticles(viewEntries, storage.maxCount);
        const profileIds = viewedIds.slice(0, config.recommendation.profileSize);

        const viewedAtByArticleId = new Map<string, number>();
        for (const entry of viewEntries) {
            if (!viewedAtByArticleId.has(entry.articleId)) {
                viewedAtByArticleId.set(entry.articleId, entry.timestamp);
            }
        }

        const [hydratedRows, clusters] = await Promise.all([
            ArticleService.getRecommendationArticlesByIds(viewedIds),
            this.buildInterestClusters(profileIds)
        ]);

        return buildInterestProfileSummary({
            subjectKind: subject.kind,
            retentionDays: Math.max(1, Math.round(storage.behaviorExpireSeconds / 86400)),
            decayFactor: config.recommendation.decayFactor,
            hydratedRows,
            viewedAtByArticleId,
            clusters
        });
    }

    static async clearSubjectHistory(subject: RecommendationSubject): Promise<void> {
        const storage = this.getStorage(subject);
        await redisClient.del(storage.behaviorKey, storage.recommendedKey);
    }

    static selectProfileArticles(entries: TimedArticle[], limit: number): string[] {
        const selected = new Set<string>();
        for (const { articleId } of [...entries].sort((a, b) => b.timestamp - a.timestamp)) {
            if (selected.size >= limit) break;
            selected.add(articleId);
        }
        return [...selected];
    }

    private static formatRecommendationCard(
        row: RecommendationArticleRow,
        reason: string
    ): RecommendationCard {
        return {
            id: row.id,
            title: row.title,
            summary: buildSummaryPreview(row.summary),
            author: row.author,
            updatedAt: row.updatedAt,
            category: row.category,
            tags: row.tags,
            reason,
            viewCount: row.viewCount ?? 0
        };
    }

    private static async hydrateCandidates(
        candidates: readonly SelectedCandidate[],
        limit?: number
    ): Promise<RecommendationCard[]> {
        if (candidates.length === 0) return [];
        const reasonById = new Map(candidates.map(item => [item.id, item.reason]));
        const rows = await ArticleService.getRecommendationArticlesByIds(
            candidates.map(item => item.id)
        );
        const capped = limit === undefined ? rows : rows.slice(0, limit);
        return capped.map(row =>
            this.formatRecommendationCard(row, reasonById.get(row.id) ?? 'other')
        );
    }

    private static async addRecentSortedSetEntries(
        key: string,
        entries: RedisSortedSetEntry[],
        maxCount: number,
        expireSeconds: number
    ) {
        if (entries.length === 0) return;

        const redisArgs: (string | number)[] = entries.flatMap(([score, member]) => [
            score,
            member
        ]);
        const transaction = redisClient.multi();
        transaction.zadd(key, ...redisArgs);
        transaction.zremrangebyrank(key, 0, -maxCount - 1);
        transaction.expire(key, expireSeconds);
        await transaction.exec();
    }

    private static getStorage(subject: RecommendationSubject): SubjectStorage {
        if (subject.kind === 'user') {
            return {
                behaviorKey: `user_behavior:${subject.userId}`,
                recommendedKey: `user_recommendations:${subject.userId}`,
                maxCount: config.recommendation.maxHistory,
                behaviorExpireSeconds: config.recommendation.user.expireTime
            };
        }
        return {
            behaviorKey: `anon_behavior:${subject.deviceId}`,
            recommendedKey: `anon_recommendations:${subject.deviceId}`,
            maxCount: config.recommendation.anonymous.maxCount,
            behaviorExpireSeconds: config.recommendation.anonymous.expireTime
        };
    }

    private static async getBehaviorEntries(
        subject: RecommendationSubject,
        storage: SubjectStorage
    ): Promise<TimedArticle[]> {
        try {
            const flat = await redisClient.zrevrange(
                storage.behaviorKey,
                0,
                storage.maxCount - 1,
                'WITHSCORES'
            );
            const entries: TimedArticle[] = [];
            for (let i = 0; i + 1 < flat.length; i += 2) {
                entries.push({ articleId: flat[i], timestamp: Number(flat[i + 1]) });
            }
            return entries;
        } catch (error) {
            logger.error({ error, subject }, `Failed to get behavior entries`);
            return [];
        }
    }

    static async recordBehavior(subject: RecommendationSubject, articleId: string) {
        const storage = this.getStorage(subject);
        try {
            await this.addRecentSortedSetEntries(
                storage.behaviorKey,
                [[Date.now(), articleId]],
                storage.maxCount,
                storage.behaviorExpireSeconds
            );
        } catch (error) {
            logger.error({ error, subject, articleId }, `Failed to record behavior`);
        }
    }

    private static async recordRecommendedArticles(
        subject: RecommendationSubject,
        articleIds: string[]
    ) {
        if (articleIds.length === 0) return;
        const storage = this.getStorage(subject);
        try {
            const now = Date.now();
            await this.addRecentSortedSetEntries(
                storage.recommendedKey,
                articleIds.map(articleId => [now, articleId]),
                storage.maxCount,
                RECOMMENDED_EXPIRE_SECONDS
            );
        } catch (error) {
            logger.error({ error, subject, articleIds }, `Failed to record recommended articles`);
        }
    }

    private static async getRecommendedArticles(subject: RecommendationSubject) {
        try {
            return await redisClient.zrange(this.getStorage(subject).recommendedKey, 0, -1);
        } catch (error) {
            logger.error({ error, subject }, `Failed to get recommended articles`);
            return [];
        }
    }

    /** Moves a device's anonymous history into the user's history; repeated calls write nothing. */
    static async mergeDeviceHistory(deviceId: string, userId: number) {
        const device = this.getStorage({ kind: 'device', deviceId });
        const user = this.getStorage({ kind: 'user', userId });
        try {
            await redisClient.eval(
                MERGE_SORTED_SET_SCRIPT,
                2,
                device.behaviorKey,
                user.behaviorKey,
                user.maxCount,
                user.behaviorExpireSeconds
            );
            await redisClient.eval(
                MERGE_SORTED_SET_SCRIPT,
                2,
                device.recommendedKey,
                user.recommendedKey,
                user.maxCount,
                RECOMMENDED_EXPIRE_SECONDS
            );
        } catch (error) {
            logger.error({ error, deviceId, userId }, `Failed to merge device history`);
        }
    }

    private static async retrieveVectorPool(
        interestProfiles: readonly InterestProfile[],
        count: number,
        strictExcludedSize: number
    ): Promise<{ ids: string[]; clusterIndexByArticleId: Map<string, number> }> {
        const clusterIndexByArticleId = new Map<string, number>();
        if (interestProfiles.length === 0) return { ids: [], clusterIndexByArticleId };

        const totalBudget = Math.min(
            MAX_VECTOR_BUDGET,
            count * 3 + Math.min(strictExcludedSize, MAX_SEEN_OVERFETCH)
        );
        const perClusterLimit = Math.min(
            MAX_CLUSTER_VECTOR_LIMIT,
            Math.max(count * 2, Math.ceil(totalBudget / interestProfiles.length))
        );
        const perClusterResults = await EmbeddingService.getNearestArticleIdsBatch(
            interestProfiles.map(cluster => cluster.vector),
            perClusterLimit
        );

        const ids: string[] = [];
        const maxLen = perClusterResults.reduce((max, list) => Math.max(max, list.length), 0);
        for (let rank = 0; rank < maxLen; rank++) {
            for (let clusterIdx = 0; clusterIdx < perClusterResults.length; clusterIdx++) {
                const list = perClusterResults[clusterIdx];
                if (rank >= list.length) continue;
                const id = list[rank];
                if (!clusterIndexByArticleId.has(id)) {
                    clusterIndexByArticleId.set(id, clusterIdx);
                    ids.push(id);
                }
            }
        }
        return { ids, clusterIndexByArticleId };
    }

    private static async attachVectorReasonSources(
        cards: RecommendationCard[],
        clusters: readonly (InterestProfile & WeightedClusterInput)[],
        clusterIndexByArticleId: ReadonlyMap<string, number>,
        viewedVectorByArticleId: ReadonlyMap<string, number[]>
    ): Promise<void> {
        const vectorCards = cards.filter(card => card.reason === 'vector');
        if (vectorCards.length === 0 || clusters.length === 0) return;

        const recommendedVectors = await EmbeddingService.getVectors(
            vectorCards.map(card => card.id)
        );
        const chosenSourceByCardId = new Map<string, string>();

        const sourceNorms = new Map<string, number>();
        for (const [id, vec] of viewedVectorByArticleId) {
            sourceNorms.set(id, vectorNorm(vec));
        }

        for (const card of vectorCards) {
            const clusterIdx = clusterIndexByArticleId.get(card.id);
            if (clusterIdx === undefined) continue;
            const cluster = clusters[clusterIdx];
            if (!cluster || cluster.articleIds.length === 0) continue;

            const cardVector = recommendedVectors.get(card.id);
            let bestSourceId = cluster.articleIds[0];
            if (cardVector && cardVector.length > 0) {
                const cardNorm = vectorNorm(cardVector);
                let bestSimilarity = -Infinity;
                for (const sourceId of cluster.articleIds) {
                    const sourceVector = viewedVectorByArticleId.get(sourceId);
                    if (!sourceVector || sourceVector.length !== cardVector.length) continue;
                    const denom = cardNorm * (sourceNorms.get(sourceId) ?? 0);
                    const similarity = denom > 0 ? dotProduct(cardVector, sourceVector) / denom : 0;
                    if (similarity > bestSimilarity) {
                        bestSimilarity = similarity;
                        bestSourceId = sourceId;
                    }
                }
            }
            chosenSourceByCardId.set(card.id, bestSourceId);
        }

        if (chosenSourceByCardId.size === 0) return;

        try {
            const titleById = await ArticleService.getArticleTitlesByIds([
                ...chosenSourceByCardId.values()
            ]);
            for (const card of vectorCards) {
                const sourceId = chosenSourceByCardId.get(card.id);
                if (!sourceId) continue;
                const title = titleById.get(sourceId);
                if (title) {
                    card.reasonSource = { id: sourceId, title };
                }
            }
        } catch (error) {
            logger.error({ error }, 'Failed to hydrate recommendation reason source titles');
        }
    }

    static async getPersonalizedRecommendations(
        subject: RecommendationSubject,
        count: number = 10,
        excludedArticles: string[] = []
    ): Promise<RecommendationCard[]> {
        const storage = this.getStorage(subject);
        const [viewEntries, previouslyRecommended, hotPool, recentPool] = await Promise.all([
            this.getBehaviorEntries(subject, storage),
            this.getRecommendedArticles(subject),
            ArticleService.getHotArticleIds(HOT_POOL_SIZE),
            ArticleService.getRecentArticleIdPool()
        ]);

        const viewedIds = viewEntries.map(entry => entry.articleId);
        const hardExcluded = new Set<string>([...viewedIds, ...excludedArticles]);
        const strictExcluded = new Set<string>([...hardExcluded, ...previouslyRecommended]);

        const profileIds = this.selectProfileArticles(
            viewEntries,
            config.recommendation.profileSize
        );
        const { clusters: interestProfiles, vectorByArticleId } =
            await this.buildInterestClustersWithVectors(profileIds);
        const { ids: vectorPool, clusterIndexByArticleId } = await this.retrieveVectorPool(
            interestProfiles,
            count,
            strictExcluded.size
        );
        const buildPersonalizedPools = (
            excluded: ReadonlySet<string>,
            budget: number,
            recycle: boolean
        ): { pools: MixPool[]; randomCount: number } => {
            const vectorCandidates = vectorPool.filter(id => !excluded.has(id));
            const hotCandidates = hotPool.filter(id => !excluded.has(id));
            const randomCandidates = sampleWithoutReplacement(
                recentPool,
                Math.max(budget * 2, 40),
                excluded
            );
            if (recycle || vectorCandidates.length > 0) {
                const vectorQuota = Math.ceil(budget * 0.6);
                const hotQuota = Math.ceil(budget * 0.25);
                return {
                    pools: [
                        { reason: 'vector', ids: vectorCandidates, quota: vectorQuota },
                        { reason: 'hot', ids: hotCandidates, quota: hotQuota },
                        {
                            reason: 'random',
                            ids: randomCandidates,
                            quota: recycle ? budget : Math.max(0, budget - vectorQuota - hotQuota)
                        }
                    ],
                    randomCount: randomCandidates.length
                };
            }
            const hotQuota = Math.ceil(budget * 0.5);
            return {
                pools: [
                    { reason: 'hot', ids: hotCandidates, quota: hotQuota },
                    {
                        reason: 'random',
                        ids: randomCandidates,
                        quota: Math.max(0, budget - hotQuota)
                    }
                ],
                randomCount: randomCandidates.length
            };
        };

        const targetCount = computeHydrationTarget(count);
        const primary = buildPersonalizedPools(strictExcluded, targetCount, false);
        const claimed = new Set<string>();
        let selected = mixRankedPools(primary.pools, targetCount, claimed);

        // Soft-recycle previously recommended items only when strict candidates cannot fill the page;
        // viewed articles and client-excluded IDs remain strictly excluded.
        if (selected.length < count) {
            const recycleRemaining = targetCount - selected.length;
            const recycleExcluded = new Set<string>([...hardExcluded, ...claimed]);
            const recycle = buildPersonalizedPools(recycleExcluded, recycleRemaining, true);
            selected = [...selected, ...mixRankedPools(recycle.pools, recycleRemaining, claimed)];
        }

        const hydrated = await this.hydrateCandidates(selected, count);
        const returnedIds = hydrated.map(item => item.id);
        await Promise.all([
            this.attachVectorReasonSources(
                hydrated,
                interestProfiles,
                clusterIndexByArticleId,
                vectorByArticleId
            ),
            this.recordRecommendedArticles(subject, returnedIds)
        ]);
        logger.debug(
            {
                subject,
                viewCount: viewEntries.length,
                clusters: interestProfiles.length,
                vL: vectorPool.length,
                hL: hotPool.length,
                rL: primary.randomCount,
                recommendation: returnedIds
            },
            `Personalized recommendations`
        );

        return hydrated;
    }

    static async getPublicRecommendations(
        count: number = 10,
        excludedArticles: string[] = []
    ): Promise<RecommendationCard[]> {
        const [hotPool, recentPool] = await Promise.all([
            ArticleService.getHotArticleIds(HOT_POOL_SIZE),
            ArticleService.getRecentArticleIdPool()
        ]);

        const excludedSet = new Set<string>(excludedArticles);
        const targetCount = computeHydrationTarget(count);
        const hotCandidates = hotPool.filter(id => !excludedSet.has(id));
        const recentUnseen = recentPool.filter(id => !excludedSet.has(id));
        const recentCandidates = recentUnseen.slice(0, Math.max(200, count * 5));
        const randomCandidates = sampleWithoutReplacement(
            recentUnseen,
            Math.max(targetCount * 2, 40)
        );

        const hotQuota = Math.ceil(targetCount * 0.4);
        const recentQuota = Math.ceil(targetCount * 0.35);
        const randomQuota = Math.max(0, targetCount - hotQuota - recentQuota);

        const selected = mixRankedPools(
            [
                { reason: 'hot', ids: hotCandidates, quota: hotQuota },
                { reason: 'other', ids: recentCandidates, quota: recentQuota },
                { reason: 'random', ids: randomCandidates, quota: randomQuota },
                { reason: 'other', ids: recentUnseen, quota: 0 }
            ],
            targetCount
        );

        const hydrated = await this.hydrateCandidates(selected, count);

        logger.debug(
            {
                excludedCount: excludedArticles.length,
                hL: hotCandidates.length,
                recentL: recentCandidates.length,
                rL: randomCandidates.length,
                recommendation: hydrated.map(item => item.id)
            },
            `Public recommendations`
        );

        return hydrated;
    }

    static async getRelevantArticle(
        articleId: string,
        fromVector: number = 5,
        sourceArticle?: Article | null,
        maxTitleMatches: number = DEFAULT_MAX_TITLE_MATCHES
    ): Promise<RecommendationCard[]> {
        const [similarIds, article] = await Promise.all([
            this.getSimilarArticles(articleId, fromVector * 3),
            sourceArticle !== undefined
                ? Promise.resolve(sourceArticle)
                : ArticleService.getArticleById(articleId)
        ]);

        const originTitle = (article?.title || '').trim();
        const authorId = article?.authorId || 0;
        const globalLimit = Math.max(maxTitleMatches * 6, 30);
        const [authorArticles, globalCandidates] = await Promise.all([
            authorId > 0 ? ArticleService.getArticleTitlesByAuthor(authorId) : Promise.resolve([]),
            originTitle.length > 0
                ? SearchService.searchArticleTitleCandidates(originTitle, globalLimit).catch(
                      error => {
                          logger.error(
                              { error, articleId },
                              'Site-wide title candidate recall failed'
                          );
                          return [];
                      }
                  )
                : Promise.resolve([])
        ]);

        const candidateById = new Map<string, { id: string; title: string; sameAuthor: boolean }>();
        for (const candidate of authorArticles) {
            if (candidate.id === articleId) continue;
            candidateById.set(candidate.id, {
                id: candidate.id,
                title: candidate.title,
                sameAuthor: true
            });
        }
        for (const candidate of globalCandidates) {
            if (candidate.id === articleId) continue;
            const existing = candidateById.get(candidate.id);
            if (existing) {
                existing.sameAuthor =
                    existing.sameAuthor || (authorId > 0 && candidate.authorId === authorId);
            } else {
                candidateById.set(candidate.id, {
                    id: candidate.id,
                    title: candidate.title,
                    sameAuthor: authorId > 0 && candidate.authorId === authorId
                });
            }
        }

        const normOrigin = originTitle.toLowerCase().replace(/\s+/g, ' ');
        const threshold = config.recommendation.relevantThreshold;
        const titleMatches: Array<{ id: string; similarity: number; sameAuthor: boolean }> = [];
        for (const candidate of candidateById.values()) {
            const normCandidate = candidate.title.trim().toLowerCase().replace(/\s+/g, ' ');
            const minLength = Math.min(normCandidate.length, normOrigin.length);
            let similarity = 0;
            if (minLength > 0) {
                const stringScore = stringSimilarity.compareTwoStrings(normOrigin, normCandidate);
                // Levenshtein distance is at least |len(a) - len(b)|, so this is a strict upper bound
                // on levenshteinSimilarity; skip DP allocation when it cannot affect inclusion or score.
                const levenshteinUpperBound = Math.max(
                    0,
                    1 - Math.abs(normOrigin.length - normCandidate.length) / minLength
                );
                if (levenshteinUpperBound > stringScore && levenshteinUpperBound >= threshold) {
                    const levenshteinSimilarity = Math.max(
                        0,
                        1 - Levenshtein.get(normOrigin, normCandidate) / minLength
                    );
                    similarity = Math.max(stringScore, levenshteinSimilarity);
                } else {
                    similarity = stringScore;
                }
            }
            if (similarity >= threshold) {
                titleMatches.push({
                    id: candidate.id,
                    similarity,
                    sameAuthor: candidate.sameAuthor
                });
            }
            if (logger.isLevelEnabled?.('debug')) {
                logger.debug(
                    { articleId: candidate.id, title: candidate.title, similarity },
                    `Title similarity check`
                );
            }
        }

        titleMatches.sort(
            (a, b) =>
                b.similarity - a.similarity ||
                Number(b.sameAuthor) - Number(a.sameAuthor) ||
                a.id.localeCompare(b.id)
        );
        const titleSimilarIds = titleMatches.slice(0, Math.max(0, maxTitleMatches)).map(m => m.id);
        const seen = new Set<string>(titleSimilarIds);
        const candidates: SelectedCandidate[] = titleSimilarIds.map(id => ({
            id,
            reason: 'title'
        }));

        let appendedCount = 0;
        for (const simId of similarIds) {
            if (appendedCount >= fromVector) break;
            if (seen.has(simId)) continue;
            seen.add(simId);
            candidates.push({ id: simId, reason: 'vector' });
            appendedCount++;
        }

        return this.hydrateCandidates(candidates);
    }
}
