import { Cacheable } from '@/decorators/cacheable';
import { Paste } from '@/entities/paste';
import { CacheEvict, evictCache } from '@/decorators/cache-evict';
import { EntityManager } from 'typeorm';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import {
    recordSkippedContentCheck,
    saveHashedContent
} from '@/services/helpers/hashed-content.helper';
import { normalizePublishTime } from '@/services/helpers/publish-time.helper';
import { PUBLIC_AUTHOR_SELECT } from '@/services/helpers/public-author.helper';
import type { Paste as LuoguPaste } from '@/types/luogu-api';
import { retryOnTransactionConflict } from '@/utils/db-errors';

const PASTE_DETAIL_SELECT = {
    id: true,
    content: true,
    authorId: true,
    deleted: true,
    publishTime: true,
    createdAt: true,
    updatedAt: true,
    deleteReason: true,
    contentHash: true,
    checkedAt: true,
    author: PUBLIC_AUTHOR_SELECT
} as const;

export class PasteService {
    @Cacheable(600, id => `paste:${id}`, Paste)
    static async getPasteById(id: string, manager?: EntityManager): Promise<Paste | null> {
        return await getServiceRepository<Paste>(Paste, manager).findOne({
            where: { id },
            relations: { author: true },
            select: PASTE_DETAIL_SELECT
        });
    }

    @Cacheable(600, () => 'paste:count')
    static async getPasteCount(manager?: EntityManager): Promise<number> {
        return await getServiceRepository<Paste>(Paste, manager).count({
            where: { deleted: false }
        });
    }

    static async getPasteByIdWithoutCache(id: string): Promise<Paste | null> {
        return await this.getPasteById(id, Paste.getRepository().manager);
    }

    static async pasteExists(id: string, manager?: EntityManager): Promise<boolean> {
        const row = await getServiceRepository<Paste>(Paste, manager).findOne({
            where: { id },
            select: ['id']
        });
        return Boolean(row);
    }

    @CacheEvict((paste: Paste) => [`paste:${paste.id}`, `paste:count`])
    static async savePaste(paste: Paste, manager?: EntityManager): Promise<Paste> {
        return await getServiceRepository<Paste>(Paste, manager).save(paste);
    }

    static async setDeletionState(
        id: string,
        deleted: boolean,
        deleteReason?: string | null,
        manager?: EntityManager
    ): Promise<void> {
        const patch: Partial<Paste> = {
            deleted,
            ...(typeof deleteReason === 'string' ? { deleteReason } : {})
        };
        await getServiceRepository<Paste>(Paste, manager).update({ id }, patch);
        if (!manager) {
            await evictCache([`paste:${id}`, 'paste:count']);
        }
    }

    @CacheEvict((paste: LuoguPaste) => [`paste:${paste.id}`, `paste:count`])
    static async saveLuoguPaste(
        data: LuoguPaste,
        forceUpdate: boolean = false
    ): Promise<{ skipped: boolean; content: string }> {
        const publishTime = normalizePublishTime(data.time);
        return retryOnTransactionConflict(() =>
            Paste.transaction(async manager => {
                const checkedAt = new Date();
                const saveResult = await saveHashedContent<Paste>({
                    manager,
                    entity: Paste,
                    id: data.id,
                    content: data.data,
                    forceUpdate,
                    incomingData: {
                        authorId: data.user.uid,
                        checkedAt,
                        // Omitted rather than written as null: an unusable `time` must not
                        // erase a publish time an earlier payload already delivered.
                        ...(publishTime === null ? {} : { publishTime })
                    },
                    defaults: {
                        deleted: false
                    }
                });

                if (saveResult.skipped) {
                    await recordSkippedContentCheck(
                        manager,
                        Paste,
                        data.id,
                        checkedAt,
                        data.time,
                        saveResult.entity.publishTime
                    );
                    return { skipped: true, content: '' };
                }

                return { skipped: false, content: saveResult.entity.content };
            })
        );
    }
}
