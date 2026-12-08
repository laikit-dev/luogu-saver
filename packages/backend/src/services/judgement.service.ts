import { AppDataSource } from '@/data-source';
import { JUDGEMENT_CACHE_VERSION_KEY } from '@/decorators/cache-evict';
import { JudgementFetchLog } from '@/entities/judgement-fetch-log';
import {
    createJudgementCardGroupHash,
    createJudgementDedupKey,
    JudgementRecord
} from '@/entities/judgement-record';
import { logger } from '@/lib/logger';
import { redisClient } from '@/lib/redis';
import { retryOnTransactionConflict } from '@/utils/db-errors';
import { normalizeErrorReason } from '@/utils/error-reason';
import {
    hotResponseJsonCache,
    serializeSuccessEnvelope,
    setHotResponseJson
} from '@/utils/lru-cache';
import { In } from 'typeorm';

const JUDGEMENT_CACHE_TTL_SECONDS = 1200;
const JUDGEMENT_HOT_CACHE_TTL_MS = 15_000;
const JUDGEMENT_STATS_CACHE_KEY = 'judgement:stats';
const JUDGEMENT_MAX_CACHED_PAGE = 20;
const ALLOWED_CACHED_LIMITS = new Set([10, 20, 50, 100]);
const JUDGEMENT_BACKFILL_BATCH_SIZE = 5000;
const CARD_GROUP_HASH_SQL_EXPR =
    "SHA2(CONCAT(revoked_permission, ':', added_permission, ':', IF(reason IS NULL, 'N', CONCAT('S:', HEX(CONVERT(reason USING utf8mb4))))), 256)";

export interface JudgementPaginationQuery {
    page: number;
    limit: number;
}

export interface JudgementQuery extends JudgementPaginationQuery {
    uids: number[];
    name?: string;
    reason?: string;
    startTime?: number;
    endTime?: number;
    revokedPermissions: number[];
    addedPermissions: number[];
    noPermission: boolean;
    group?: 'card';
}

export interface JudgementSyncResult {
    fetchLogId: number;
    fetchedCount: number;
    newRecordCount: number;
    skippedCount: number;
}

interface JudgementFetchedRecord extends Record<string, unknown> {
    user: {
        uid: number;
        name: string;
        [key: string]: unknown;
    };
    reason?: string | null;
    revokedPermission: number;
    addedPermission: number;
    time: number;
}

export interface JudgementFetchedResult {
    data: {
        logs: JudgementFetchedRecord[];
        [key: string]: unknown;
    };
    rawResponse: string;
}

interface JudgementListRecord {
    id: number;
    uid: number;
    name: string;
    reason: string | null;
    revokedPermission: number;
    addedPermission: number;
    time: number;
    userSnapshot: Record<string, unknown>;
    fetchLogId: number;
    fetchLog?: { fetchedAt: Date } | null;
    createdAt: Date;
}

function toJudgementListItem(record: JudgementListRecord) {
    return {
        id: record.id,
        uid: record.uid,
        name: record.name,
        reason: record.reason,
        revoked_permission: record.revokedPermission,
        added_permission: record.addedPermission,
        time: record.time,
        user: record.userSnapshot,
        fetch_log_id: record.fetchLogId,
        log_fetched_at: record.fetchLog?.fetchedAt ?? null,
        created_at: record.createdAt
    };
}

type JudgementListItem = ReturnType<typeof toJudgementListItem>;

interface JudgementListResult {
    items: JudgementListItem[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}

function recordValues(record: JudgementFetchedRecord, fetchLogId: number) {
    return {
        dedupKey: createJudgementDedupKey({
            uid: record.user.uid,
            time: record.time,
            reason: record.reason,
            revokedPermission: record.revokedPermission,
            addedPermission: record.addedPermission
        }),
        cardGroupHash: createJudgementCardGroupHash({
            reason: record.reason,
            revokedPermission: record.revokedPermission,
            addedPermission: record.addedPermission
        }),
        uid: record.user.uid,
        name: record.user.name,
        reason: record.reason ?? null,
        revokedPermission: record.revokedPermission,
        addedPermission: record.addedPermission,
        time: record.time,
        userSnapshot: record.user,
        fullRecord: record,
        fetchLogId
    };
}

function isCacheableDefaultListQuery(query: JudgementQuery): boolean {
    return (
        query.page <= JUDGEMENT_MAX_CACHED_PAGE &&
        ALLOWED_CACHED_LIMITS.has(query.limit) &&
        query.uids.length === 0 &&
        !query.name &&
        !query.reason &&
        query.startTime === undefined &&
        query.endTime === undefined &&
        query.revokedPermissions.length === 0 &&
        query.addedPermissions.length === 0 &&
        !query.noPermission
    );
}

function rehydrateListDates<
    T extends { items: Array<{ log_fetched_at: Date | string | null; created_at: Date | string }> }
>(payload: T): T {
    for (const item of payload.items) {
        if (item.log_fetched_at && !(item.log_fetched_at instanceof Date)) {
            item.log_fetched_at = new Date(item.log_fetched_at);
        }
        if (item.created_at && !(item.created_at instanceof Date)) {
            item.created_at = new Date(item.created_at);
        }
    }
    return payload;
}

export class JudgementService {
    private static invalidationEpoch = 0;
    private static readonly inFlightLists = new Map<string, Promise<JudgementListResult>>();

    private static async getCacheVersion(): Promise<string> {
        try {
            return (await redisClient.get(JUDGEMENT_CACHE_VERSION_KEY)) || '0';
        } catch (err) {
            logger.error({ err }, 'Error reading judgement cache version');
            return '0';
        }
    }

    static async invalidateCache(invalidateList: boolean): Promise<void> {
        this.invalidationEpoch += 1;
        hotResponseJsonCache.delete(JUDGEMENT_STATS_CACHE_KEY);
        if (invalidateList) {
            hotResponseJsonCache.deleteByPrefix('judgement:list:');
        }
        try {
            await redisClient.del(JUDGEMENT_STATS_CACHE_KEY);
            if (invalidateList) {
                await redisClient.incr(JUDGEMENT_CACHE_VERSION_KEY);
            }
        } catch (err) {
            logger.error({ err }, 'Error invalidating judgement cache');
        }
    }

    /**
     * Populates `card_group_hash` for legacy rows created before the column existed.
     * Runs in ordered bounded batches with deadlock retry so concurrent startups stay safe.
     */
    static async backfillCardGroupHashes(
        batchSize: number = JUDGEMENT_BACKFILL_BATCH_SIZE
    ): Promise<number> {
        const repo = JudgementRecord.getRepository();
        let totalUpdated = 0;
        while (true) {
            const result = await retryOnTransactionConflict(() =>
                repo.query(
                    `UPDATE judgement_record
                     SET card_group_hash = ${CARD_GROUP_HASH_SQL_EXPR}
                     WHERE card_group_hash IS NULL
                     ORDER BY id ASC
                     LIMIT ?`,
                    [batchSize]
                )
            );
            const affected = Number(result?.affectedRows ?? 0);
            totalUpdated += affected;
            if (affected < batchSize) break;
        }
        if (totalUpdated > 0) {
            logger.info({ updated: totalUpdated }, 'Backfilled judgement card_group_hash values');
        }
        return totalUpdated;
    }
    static async persistFetchedResult(
        upstream: JudgementFetchedResult
    ): Promise<JudgementSyncResult> {
        const result = await AppDataSource.transaction(async manager => {
            const logRepository = manager.getRepository(JudgementFetchLog);
            const recordRepository = manager.getRepository(JudgementRecord);
            const fetchLog = await logRepository.save(
                logRepository.create({
                    recordCount: upstream.data.logs.length,
                    newRecordCount: 0,
                    skippedCount: 0,
                    status: 'success',
                    errorMessage: null,
                    rawResponse: upstream.rawResponse
                })
            );

            const uniqueRecords = new Map<string, ReturnType<typeof recordValues>>();
            for (const record of upstream.data.logs) {
                const values = recordValues(record, fetchLog.id);
                if (!uniqueRecords.has(values.dedupKey)) {
                    uniqueRecords.set(values.dedupKey, values);
                }
            }

            const values = [...uniqueRecords.values()];
            const existingRecords = values.length
                ? await recordRepository.find({
                      select: { dedupKey: true },
                      where: { dedupKey: In(values.map(record => record.dedupKey)) }
                  })
                : [];
            const existingKeys = new Set(existingRecords.map(record => record.dedupKey));
            const pendingValues = values.filter(record => !existingKeys.has(record.dedupKey));
            if (pendingValues.length) {
                await recordRepository
                    .createQueryBuilder()
                    .insert()
                    .values(pendingValues as any)
                    .orIgnore()
                    .execute();
            }
            const newRecordCount = await recordRepository.countBy({ fetchLogId: fetchLog.id });
            const skippedCount = upstream.data.logs.length - newRecordCount;

            await logRepository.update(fetchLog.id, { newRecordCount, skippedCount });
            return {
                fetchLogId: fetchLog.id,
                fetchedCount: upstream.data.logs.length,
                newRecordCount,
                skippedCount
            };
        });

        await this.invalidateCache(result.newRecordCount > 0);
        logger.info(result, 'Judgement synchronization completed');
        return result;
    }

    static async recordFetchFailure(reason: string): Promise<void> {
        await JudgementFetchLog.getRepository().save({
            recordCount: 0,
            newRecordCount: 0,
            skippedCount: 0,
            status: 'error',
            errorMessage: normalizeErrorReason(reason),
            rawResponse: null
        });
        await this.invalidateCache(false);
    }

    private static async hydrateFetchLogs(records: JudgementRecord[]): Promise<void> {
        if (records.length === 0) return;
        const fetchLogIds = [...new Set(records.map(record => record.fetchLogId))];
        const logs = await JudgementFetchLog.getRepository().find({
            select: ['id', 'fetchedAt'],
            where: { id: In(fetchLogIds) }
        });
        const logById = new Map(logs.map(log => [log.id, log]));
        for (const record of records) {
            const log = logById.get(record.fetchLogId);
            if (log) record.fetchLog = log;
        }
    }

    static async listResponseJson(query: JudgementQuery): Promise<string | null> {
        if (!isCacheableDefaultListQuery(query)) return null;
        const hotKey = `judgement:list:${query.group ?? 'table'}:${query.page}:${query.limit}`;
        const cachedJson = hotResponseJsonCache.get(hotKey);
        if (cachedJson) return cachedJson;

        const epochBefore = this.invalidationEpoch;
        const version = await this.getCacheVersion();
        const redisCacheKey = `judgement:list:v${version}:${query.group ?? 'table'}:${query.page}:${query.limit}`;
        try {
            const raw = await redisClient.get(redisCacheKey);
            if (raw) {
                // Validate cached JSON before wrapping into the HTTP response envelope directly.
                JSON.parse(raw);
                const envelopeJson = `{"code":200,"message":"Success","data":${raw}}`;
                if (this.invalidationEpoch === epochBefore) {
                    setHotResponseJson(hotKey, envelopeJson, JUDGEMENT_HOT_CACHE_TTL_MS);
                }
                return envelopeJson;
            }
        } catch (err) {
            logger.error({ err }, 'Error reading judgement list cache');
        }

        const data = await this.list(query);
        const envelopeJson = serializeSuccessEnvelope(data);
        if (this.invalidationEpoch === epochBefore) {
            setHotResponseJson(hotKey, envelopeJson, JUDGEMENT_HOT_CACHE_TTL_MS);
        }
        return envelopeJson;
    }

    static async list(query: JudgementQuery): Promise<JudgementListResult> {
        const cacheable = isCacheableDefaultListQuery(query);
        if (!cacheable) {
            return this.executeListQuery(query);
        }

        const version = await this.getCacheVersion();
        const redisCacheKey = `judgement:list:v${version}:${query.group ?? 'table'}:${query.page}:${query.limit}`;
        try {
            const raw = await redisClient.get(redisCacheKey);
            if (raw) {
                return rehydrateListDates(JSON.parse(raw));
            }
        } catch (err) {
            logger.error({ err }, 'Error reading judgement list cache');
        }

        const existing = this.inFlightLists.get(redisCacheKey);
        if (existing) return existing;

        const loadPromise = (async () => {
            const response = await this.executeListQuery(query);
            redisClient
                .set(redisCacheKey, JSON.stringify(response), 'EX', JUDGEMENT_CACHE_TTL_SECONDS)
                .catch(err => logger.error({ err }, 'Error writing judgement list cache'));
            return response;
        })();

        this.inFlightLists.set(redisCacheKey, loadPromise);
        try {
            return await loadPromise;
        } finally {
            this.inFlightLists.delete(redisCacheKey);
        }
    }

    private static async executeListQuery(
        query: JudgementQuery,
        retriedAfterBackfill: boolean = false
    ): Promise<JudgementListResult> {
        const builder = JudgementRecord.getRepository()
            .createQueryBuilder('record')
            .select([
                'record.id',
                'record.uid',
                'record.name',
                'record.reason',
                'record.revokedPermission',
                'record.addedPermission',
                'record.time',
                'record.userSnapshot',
                'record.fetchLogId',
                'record.createdAt'
            ]);

        if (query.uids.length) builder.andWhere('record.uid IN (:...uids)', { uids: query.uids });
        if (query.name) {
            builder.andWhere("record.name LIKE :name ESCAPE '!'", {
                name: `%${query.name.replaceAll('!', '!!').replaceAll('%', '!%').replaceAll('_', '!_')}%`
            });
        }
        if (query.reason) {
            builder.andWhere("record.reason LIKE :reason ESCAPE '!'", {
                reason: `%${query.reason.replaceAll('!', '!!').replaceAll('%', '!%').replaceAll('_', '!_')}%`
            });
        }
        if (query.startTime !== undefined) {
            builder.andWhere('record.time >= :startTime', { startTime: query.startTime });
        }
        if (query.endTime !== undefined) {
            builder.andWhere('record.time <= :endTime', { endTime: query.endTime });
        }
        if (query.noPermission) {
            builder.andWhere('record.revoked_permission = 0');
            builder.andWhere('record.added_permission = 0');
        }
        query.revokedPermissions.forEach((mask, index) => {
            builder.andWhere(
                `(record.revoked_permission & :revokedMask${index}) = :revokedMask${index}`,
                { [`revokedMask${index}`]: mask }
            );
        });
        query.addedPermissions.forEach((mask, index) => {
            builder.andWhere(
                `(record.added_permission & :addedMask${index}) = :addedMask${index}`,
                { [`addedMask${index}`]: mask }
            );
        });

        let records: JudgementRecord[];
        let total: number;
        if (query.group === 'card') {
            const offset = (query.page - 1) * query.limit;
            // Grouping on the indexed persisted `card_group_hash` avoids per-row charset conversion
            // and replaces the N-way OR hydration scan with an index range lookup on (card_group_hash, time, id).
            const groupOrderExpr =
                'MAX(CAST(record.time AS UNSIGNED) * 4294967296 + CAST(record.id AS UNSIGNED))';
            const pageGroupsQb = builder
                .clone()
                .select('record.card_group_hash', 'cardGroupHash')
                .addSelect(groupOrderExpr, 'sortKey')
                .addSelect('COUNT(*) OVER()', 'total')
                .groupBy('record.card_group_hash')
                .orderBy(groupOrderExpr, 'DESC')
                .limit(query.limit)
                .offset(offset);

            const pageGroups = await pageGroupsQb.getRawMany<{
                cardGroupHash: string | null;
                total: string | number;
            }>();

            // Self-heal if unbackfilled rows (e.g. from a rolling upgrade or raw insert) surface as NULL,
            // since GROUP BY NULL merges distinct reasons and `IN (NULL)` silently drops them.
            if (!retriedAfterBackfill && pageGroups.some(group => !group.cardGroupHash)) {
                await this.backfillCardGroupHashes();
                return this.executeListQuery(query, true);
            }

            total = Number(pageGroups[0]?.total ?? 0);
            if (pageGroups.length === 0) {
                // A window total disappears with an out-of-range page; count only in this case.
                const [groupSubSql, groupSubParams] = pageGroupsQb
                    .clone()
                    .select('1', 'g')
                    .orderBy()
                    .limit(undefined)
                    .offset(undefined)
                    .getQueryAndParameters();
                const countRows: Array<{ total: string | number }> =
                    await JudgementRecord.getRepository().query(
                        `SELECT COUNT(*) AS total FROM (${groupSubSql}) AS card_groups`,
                        groupSubParams
                    );
                total = Number(countRows[0]?.total ?? 0);
                records = [];
            } else {
                const hashes = pageGroups
                    .map(group => group.cardGroupHash)
                    .filter((hash): hash is string => Boolean(hash));
                records = hashes.length
                    ? await builder
                          .clone()
                          .andWhere('record.card_group_hash IN (:...cardGroupHashes)', {
                              cardGroupHashes: hashes
                          })
                          .leftJoin('record.fetchLog', 'fetchLog')
                          .addSelect(['fetchLog.id', 'fetchLog.fetchedAt'])
                          .orderBy('record.time', 'DESC')
                          .addOrderBy('record.id', 'DESC')
                          .getMany()
                    : [];
            }
        } else {
            [records, total] = await builder
                .orderBy('record.time', 'DESC')
                .addOrderBy('record.id', 'DESC')
                .skip((query.page - 1) * query.limit)
                .take(query.limit)
                .getManyAndCount();
            await this.hydrateFetchLogs(records);
        }
        return {
            items: records.map(toJudgementListItem),
            pagination: {
                page: query.page,
                limit: query.limit,
                total,
                totalPages: Math.ceil(total / query.limit)
            }
        };
    }

    static async listLogs(query: JudgementPaginationQuery) {
        const [logs, total] = await JudgementFetchLog.getRepository().findAndCount({
            order: { id: 'DESC' },
            skip: (query.page - 1) * query.limit,
            take: query.limit
        });
        return {
            items: logs.map(log => ({
                id: log.id,
                fetched_at: log.fetchedAt,
                record_count: log.recordCount,
                new_record_count: log.newRecordCount,
                skipped_count: log.skippedCount,
                status: log.status,
                error_message: log.errorMessage,
                source: log.source
            })),
            pagination: {
                page: query.page,
                limit: query.limit,
                total,
                totalPages: Math.ceil(total / query.limit)
            }
        };
    }

    static async statsResponseJson(): Promise<string> {
        const cachedJson = hotResponseJsonCache.get(JUDGEMENT_STATS_CACHE_KEY);
        if (cachedJson) return cachedJson;
        const epochBefore = this.invalidationEpoch;
        const envelopeJson = serializeSuccessEnvelope(await this.stats());
        if (this.invalidationEpoch === epochBefore) {
            setHotResponseJson(JUDGEMENT_STATS_CACHE_KEY, envelopeJson, JUDGEMENT_HOT_CACHE_TTL_MS);
        }
        return envelopeJson;
    }

    static async stats() {
        try {
            const raw = await redisClient.get(JUDGEMENT_STATS_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw) as {
                    totalJudgements: number;
                    totalFetchLogs: number;
                    lastFetchAt: string | Date | null;
                    lastFetchStatus: string | null;
                };
                if (parsed.lastFetchAt && !(parsed.lastFetchAt instanceof Date)) {
                    parsed.lastFetchAt = new Date(parsed.lastFetchAt);
                }
                return parsed;
            }
        } catch (err) {
            logger.error({ err }, 'Error reading judgement stats cache');
        }

        const [totalJudgements, totalFetchLogs, lastFetch] = await Promise.all([
            JudgementRecord.getRepository().count(),
            JudgementFetchLog.getRepository().count(),
            JudgementFetchLog.getRepository().findOne({
                where: { source: 'luogu' },
                order: { id: 'DESC' }
            })
        ]);
        const result = {
            totalJudgements,
            totalFetchLogs,
            lastFetchAt: lastFetch?.fetchedAt ?? null,
            lastFetchStatus: lastFetch?.status ?? null
        };
        redisClient
            .set(
                JUDGEMENT_STATS_CACHE_KEY,
                JSON.stringify(result),
                'EX',
                JUDGEMENT_CACHE_TTL_SECONDS
            )
            .catch(err => logger.error({ err }, 'Error writing judgement stats cache'));
        return result;
    }
}
