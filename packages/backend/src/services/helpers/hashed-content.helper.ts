import { createHash } from 'crypto';
import {
    DeepPartial,
    EntityManager,
    EntityTarget,
    FindOptionsSelect,
    FindOptionsWhere,
    ObjectLiteral,
    QueryDeepPartialEntity
} from 'typeorm';
import { isDuplicateKeyError } from '@/utils/db-errors';
import { normalizePublishTime } from '@/services/helpers/publish-time.helper';

type HashedContentEntity = ObjectLiteral & {
    id: string;
    content: string;
    contentHash?: string;
    publishTime?: number | null;
};

type SaveHashedContentOptions<TEntity extends HashedContentEntity> = {
    manager: EntityManager;
    entity: EntityTarget<TEntity>;
    id: string;
    content: string;
    forceUpdate?: boolean;
    incomingData: DeepPartial<TEntity>;
    defaults?: DeepPartial<TEntity>;
    isUnchanged?: (entity: TEntity, hash: string) => boolean;
    comparisonFields?: Array<keyof TEntity>;
};

/**
 * Assigns an entity's `@UpdateDateColumn` to itself so TypeORM's `UpdateQueryBuilder` does not
 * append `= CURRENT_TIMESTAMP` on non-content maintenance updates.
 */
export function withPreservedUpdatedAt(
    manager: EntityManager,
    entity: EntityTarget<ObjectLiteral>,
    values: ObjectLiteral
): ObjectLiteral {
    const updateDateColumn = manager.connection.getMetadata(entity).updateDateColumn;
    if (!updateDateColumn) return values;
    const column = manager.connection.driver.escape(updateDateColumn.databaseName);
    return { ...values, [updateDateColumn.propertyName]: () => column };
}

/**
 * Coalesces `checked_at` recording and null-only `publish_time` backfill for a skipped save into
 * one `UPDATE` statement while holding the row's pessimistic write lock, leaving `updated_at`
 * unchanged.
 */
export async function recordSkippedContentCheck(
    manager: EntityManager,
    entity: EntityTarget<ObjectLiteral>,
    id: string,
    checkedAt: Date,
    rawPublishTime: unknown,
    existingPublishTime: number | null | undefined
): Promise<void> {
    const publishTime = existingPublishTime == null ? normalizePublishTime(rawPublishTime) : null;
    const values: ObjectLiteral = {
        checkedAt,
        ...(publishTime === null ? {} : { publishTime })
    };
    await manager.update(entity, { id }, withPreservedUpdatedAt(manager, entity, values));
}

export async function saveHashedContent<TEntity extends HashedContentEntity>(
    options: SaveHashedContentOptions<TEntity>
): Promise<{ skipped: boolean; entity: TEntity }> {
    const repository = options.manager.getRepository<TEntity>(options.entity);
    const hash = createHash('sha256').update(options.content).digest('hex');
    const select = { id: true, contentHash: true, publishTime: true } as FindOptionsSelect<TEntity>;
    for (const field of options.comparisonFields || []) {
        (select as Record<keyof TEntity, boolean>)[field] = true;
    }

    const findExisting = (lock: boolean) =>
        repository.findOne({
            where: { id: options.id } as FindOptionsWhere<TEntity>,
            select,
            ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {})
        });

    const incomingData = {
        ...options.incomingData,
        id: options.id,
        content: options.content,
        contentHash: hash
    } as DeepPartial<TEntity>;

    let entity = await findExisting(false);
    if (!entity) {
        const insertData = {
            ...options.defaults,
            ...incomingData
        } as QueryDeepPartialEntity<TEntity>;
        try {
            await repository.insert(insertData);
            return {
                skipped: false,
                entity: repository.create(insertData as DeepPartial<TEntity>)
            };
        } catch (error) {
            if (!isDuplicateKeyError(error)) throw error;
        }
    }

    entity = await findExisting(true);
    if (!entity) throw new Error(`Concurrent row for ${options.id} disappeared before update`);

    const isUnchanged = options.isUnchanged || ((item: TEntity) => item.contentHash === hash);
    if (!options.forceUpdate && isUnchanged(entity, hash)) {
        return { skipped: true, entity };
    }

    await repository.update(
        { id: options.id } as FindOptionsWhere<TEntity>,
        incomingData as QueryDeepPartialEntity<TEntity>
    );
    return { skipped: false, entity: repository.create({ ...entity, ...incomingData }) };
}
