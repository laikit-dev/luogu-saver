import { AppDataSource } from '@/data-source';
import { Cacheable } from '@/decorators/cacheable';
import { evictCache } from '@/decorators/cache-evict';
import { JudgementFetchLog } from '@/entities/judgement-fetch-log';
import { createJudgementDedupKey, JudgementRecord } from '@/entities/judgement-record';
import { logger } from '@/lib/logger';
import { normalizeErrorReason } from '@/utils/error-reason';
import { In } from 'typeorm';

const JUDGEMENT_STATS_CACHE_KEY = 'judgement:stats';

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

function escapeLike(value: string): string {
    return `%${value.replaceAll('!', '!!').replaceAll('%', '!%').replaceAll('_', '!_')}%`;
}

function buildPagination(page: number, limit: number, total: number) {
    return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

function combineBitmasks(masks: number[]): number {
    return masks.reduce((acc, mask) => (acc | mask) >>> 0, 0);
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

function recordValues(record: JudgementFetchedRecord, fetchLogId: number) {
    return {
        dedupKey: createJudgementDedupKey({
            uid: record.user.uid,
            time: record.time,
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

export class JudgementService {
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

        await evictCache(JUDGEMENT_STATS_CACHE_KEY);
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
        await evictCache(JUDGEMENT_STATS_CACHE_KEY);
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

    static async list(query: JudgementQuery) {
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
            builder.andWhere("record.name LIKE :name ESCAPE '!'", { name: escapeLike(query.name) });
        }
        if (query.reason) {
            builder.andWhere("record.reason LIKE :reason ESCAPE '!'", {
                reason: escapeLike(query.reason)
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
        // Checking every bit in a combined mask is algebraically equivalent to checking each mask.
        if (query.revokedPermissions.length) {
            const revokedMask = combineBitmasks(query.revokedPermissions);
            builder.andWhere('(record.revoked_permission & :revokedMask) = :revokedMask', {
                revokedMask
            });
        }
        if (query.addedPermissions.length) {
            const addedMask = combineBitmasks(query.addedPermissions);
            builder.andWhere('(record.added_permission & :addedMask) = :addedMask', { addedMask });
        }

        let records: JudgementRecord[];
        let total: number;
        if (query.group === 'card') {
            const offset = (query.page - 1) * query.limit;
            // CONVERT(... USING utf8mb4) + BINARY preserves exact case, trailing whitespace, and
            // NULL vs '' semantics regardless of table charset; time * 2^32 + id is an exact bijection.
            const binaryReasonExpr = 'CAST(CONVERT(record.reason USING utf8mb4) AS BINARY)';
            const nonNullBinaryReasonExpr =
                "CAST(CONVERT(COALESCE(record.reason, '') USING utf8mb4) AS BINARY)";
            const groupOrderExpr =
                'MAX(CAST(record.time AS UNSIGNED) * 4294967296 + CAST(record.id AS UNSIGNED))';
            const pageGroupsQb = builder
                .clone()
                .select('record.revoked_permission', 'revokedPermission')
                .addSelect('record.added_permission', 'addedPermission')
                .addSelect('(record.reason IS NULL)', 'reasonIsNull')
                .addSelect('MAX(record.reason)', 'reason')
                .addSelect(groupOrderExpr, 'sortKey')
                .addSelect('COUNT(*) OVER()', 'total')
                .groupBy('record.revoked_permission')
                .addGroupBy('record.added_permission')
                .addGroupBy('(record.reason IS NULL)')
                .addGroupBy(binaryReasonExpr)
                .orderBy(groupOrderExpr, 'DESC')
                .limit(query.limit)
                .offset(offset);

            const pageGroups = await pageGroupsQb.getRawMany<{
                revokedPermission: string | number;
                addedPermission: string | number;
                reasonIsNull: string | number;
                reason: string | null;
                total: string | number;
            }>();

            total = Number(pageGroups[0]?.total ?? 0);
            if (pageGroups.length === 0) {
                if (query.page > 1) {
                    // A window total disappears on out-of-range pages; count only when page > 1.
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
                }
                records = [];
            } else {
                const tupleParams: Record<string, unknown> = {};
                const tupleClauses = pageGroups.map((group, index) => {
                    const isNull = Number(group.reasonIsNull) === 1 || group.reason === null;
                    tupleParams[`cardRp${index}`] = Number(group.revokedPermission);
                    tupleParams[`cardAp${index}`] = Number(group.addedPermission);
                    tupleParams[`cardNull${index}`] = isNull ? 1 : 0;
                    tupleParams[`cardRs${index}`] = isNull ? '' : group.reason;
                    return `(:cardRp${index}, :cardAp${index}, :cardNull${index}, CAST(CONVERT(:cardRs${index} USING utf8mb4) AS BINARY))`;
                });
                records = await builder
                    .clone()
                    .andWhere(
                        `(record.revoked_permission, record.added_permission, (record.reason IS NULL), ${nonNullBinaryReasonExpr}) IN (${tupleClauses.join(', ')})`,
                        tupleParams
                    )
                    .leftJoin('record.fetchLog', 'fetchLog')
                    .addSelect(['fetchLog.id', 'fetchLog.fetchedAt'])
                    .orderBy('record.time', 'DESC')
                    .addOrderBy('record.id', 'DESC')
                    .getMany();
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
            pagination: buildPagination(query.page, query.limit, total)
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
            pagination: buildPagination(query.page, query.limit, total)
        };
    }

    @Cacheable(60, () => JUDGEMENT_STATS_CACHE_KEY, undefined, parsed =>
        parsed && typeof parsed === 'object'
            ? {
                  ...parsed,
                  lastFetchAt: parsed.lastFetchAt ? new Date(parsed.lastFetchAt) : null
              }
            : undefined
    )
    static async stats() {
        const [totalJudgements, totalFetchLogs, lastFetch] = await Promise.all([
            JudgementRecord.getRepository().count(),
            JudgementFetchLog.getRepository().count(),
            JudgementFetchLog.getRepository().findOne({
                where: { source: 'luogu' },
                order: { id: 'DESC' }
            })
        ]);
        return {
            totalJudgements,
            totalFetchLogs,
            lastFetchAt: lastFetch?.fetchedAt ?? null,
            lastFetchStatus: lastFetch?.status ?? null
        };
    }
}
