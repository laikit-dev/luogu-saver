import { Cacheable } from '@/decorators/cacheable';
import { Paste } from '@/entities/paste';
import { CacheEvict } from '@/decorators/cache-evict';
import { EntityManager } from 'typeorm';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { markContentChecked, saveHashedContent } from '@/services/helpers/hashed-content.helper';
import {
    mapPublicAuthorFromRawRow,
    PUBLIC_AUTHOR_RAW_SELECT,
    toDateOrNull,
    toRequiredDate,
    type PublicAuthorRawRow
} from '@/services/helpers/public-author.helper';
import { backfillPublishTime, normalizePublishTime } from '@/services/helpers/publish-time.helper';
import type { Paste as LuoguPaste } from '@/types/luogu-api';
import { retryOnTransactionConflict } from '@/utils/db-errors';

interface RawPasteRow extends PublicAuthorRawRow {
    id: string;
    content: string;
    author_id: number | string;
    deleted: number | boolean;
    publish_time: number | string | null;
    created_at: Date | string;
    updated_at: Date | string;
    delete_reason: string;
    content_hash: string | null;
    checked_at: Date | string | null;
}

export class PasteService {
    /**
     * Get paste by ID (cached for 10 minutes without class-transformer hydration).
     * Note: Redis cache hits return plain JSON objects, so Date fields are serialized ISO strings.
     */
    @Cacheable(600, id => `paste:${id}`)
    static async getPasteById(id: string, manager?: EntityManager): Promise<Paste | null> {
        const rows: RawPasteRow[] = await getServiceRepository<Paste>(Paste, manager).query(
            `SELECT p.id, p.content, p.author_id, p.deleted, p.publish_time,
                    p.created_at, p.updated_at, p.delete_reason, p.content_hash, p.checked_at,
                    ${PUBLIC_AUTHOR_RAW_SELECT}
             FROM paste p
             LEFT JOIN \`user\` u ON u.id = p.author_id
             WHERE p.id = ?
             LIMIT 1`,
            [id]
        );
        if (rows.length === 0) return null;
        const row = rows[0];
        return {
            id: row.id,
            content: row.content,
            authorId: Number(row.author_id),
            deleted: Boolean(Number(row.deleted)),
            publishTime: row.publish_time == null ? null : Number(row.publish_time),
            createdAt: toRequiredDate(row.created_at),
            updatedAt: toRequiredDate(row.updated_at),
            deleteReason: row.delete_reason,
            contentHash: row.content_hash ?? null,
            checkedAt: toDateOrNull(row.checked_at),
            author: mapPublicAuthorFromRawRow(row) ?? null
        } as unknown as Paste;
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
                    await backfillPublishTime(manager, Paste, data.id, data.time);
                    await markContentChecked(manager, Paste, data.id, checkedAt);
                    return { skipped: true, content: '' };
                }

                return { skipped: false, content: saveResult.entity.content };
            })
        );
    }
}
