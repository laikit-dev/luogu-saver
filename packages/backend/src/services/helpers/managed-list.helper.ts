import { EntityManager } from 'typeorm';
import { BaseEntity } from '@/entities/base';
import { evictCache } from '@/decorators/cache-evict';
import { getServiceRepository } from '@/services/helpers/repository.helper';

type ManagedEntityClass<TEntity extends BaseEntity & { id: number }> = {
    new (): TEntity;
    transaction<R>(runInTransaction: (entityManager: EntityManager) => Promise<R>): Promise<R>;
};

export async function replaceManagedList<
    TEntity extends BaseEntity & { id: number },
    TInput extends { id: number | null }
>(options: {
    entity: ManagedEntityClass<TEntity>;
    items: TInput[];
    apply: (target: TEntity, input: TInput) => boolean;
    beforeDelete?: (manager: EntityManager, deleteIds: number[]) => Promise<void>;
    cacheKey: string;
}): Promise<void> {
    await options.entity.transaction(async manager => {
        const repository = getServiceRepository<TEntity>(options.entity as never, manager);
        const existing = await repository.find();
        const existingById = new Map(existing.map(row => [row.id, row]));
        const keptExistingIds = new Set<number>();
        const toSave = new Set<TEntity>();

        for (const item of options.items) {
            const existingRow = item.id ? existingById.get(item.id) : undefined;
            if (existingRow) {
                keptExistingIds.add(existingRow.id);
                if (options.apply(existingRow, item)) {
                    toSave.add(existingRow);
                }
            } else {
                const created = repository.create();
                options.apply(created, item);
                toSave.add(created);
            }
        }

        if (toSave.size > 0) {
            await repository.save([...toSave]);
        }

        const deleteIds = existing.map(row => row.id).filter(id => !keptExistingIds.has(id));
        if (deleteIds.length > 0) {
            await options.beforeDelete?.(manager, deleteIds);
            await repository.delete(deleteIds);
        }
    });

    await evictCache(options.cacheKey);
}
