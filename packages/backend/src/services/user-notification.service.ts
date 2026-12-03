import { EntityManager, In, IsNull } from 'typeorm';
import { UserNotification } from '@/entities/user-notification';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { httpError } from '@/utils/http-error';
import { clampInt } from '@/utils/number';

type CreateNotificationInput = {
    recipientId: number;
    type: string;
    title: string;
    content?: string | null;
    metadata?: Record<string, unknown> | null;
};

type NotificationItem = {
    id: number;
    type: string;
    title: string;
    content: string | null;
    metadata: Record<string, unknown> | null;
    read: boolean;
    createdAt: Date;
};

export class UserNotificationService {
    static async createNotification(
        input: CreateNotificationInput,
        manager?: EntityManager
    ): Promise<UserNotification> {
        if (!Number.isInteger(input.recipientId) || input.recipientId <= 0) {
            throw httpError(400, 'Valid recipientId is required');
        }

        const type = String(input.type ?? '').trim();
        const title = String(input.title ?? '').trim();
        if (!type || !title) {
            throw httpError(400, 'Valid type and title are required');
        }

        const content = String(input.content ?? '').trim();
        const repository = getServiceRepository<UserNotification>(UserNotification, manager);
        return await repository.save(
            repository.create({
                recipientId: input.recipientId,
                type,
                title,
                content: content || null,
                metadata: input.metadata ?? null,
                readAt: null
            })
        );
    }

    static async listNotifications(
        userId: number,
        page?: unknown,
        pageSize?: unknown
    ): Promise<{
        notifications: NotificationItem[];
        total: number;
        unreadCount: number;
        page: number;
        pageSize: number;
    }> {
        const normalizedPage = clampInt(page, 1, 1, Number.MAX_SAFE_INTEGER);
        const normalizedPageSize = clampInt(pageSize, 20, 1, 100);

        const [[rows, total], unreadCount] = await Promise.all([
            getServiceRepository<UserNotification>(UserNotification).findAndCount({
                where: { recipientId: userId },
                order: { createdAt: 'DESC', id: 'DESC' },
                skip: (normalizedPage - 1) * normalizedPageSize,
                take: normalizedPageSize
            }),
            this.getUnreadCount(userId)
        ]);

        return {
            notifications: rows.map(row => ({
                id: row.id,
                type: row.type,
                title: row.title,
                content: row.content ?? null,
                metadata: row.metadata ?? null,
                read: row.readAt !== null,
                createdAt: row.createdAt
            })),
            total,
            unreadCount,
            page: normalizedPage,
            pageSize: normalizedPageSize
        };
    }

    static async getUnreadCount(userId: number): Promise<number> {
        return await getServiceRepository<UserNotification>(UserNotification).count({
            where: { recipientId: userId, readAt: IsNull() }
        });
    }

    static async markRead(userId: number, ids: unknown): Promise<{ updated: number }> {
        const isValidIdArray =
            Array.isArray(ids) &&
            ids.length >= 1 &&
            ids.length <= 100 &&
            ids.every(id => Number.isInteger(id) && id > 0);
        if (!isValidIdArray) {
            throw httpError(400, 'Valid ids array is required');
        }
        return this.markUnreadRows(userId, ids as number[]);
    }

    static async markAllRead(userId: number): Promise<{ updated: number }> {
        return this.markUnreadRows(userId);
    }

    private static async markUnreadRows(
        userId: number,
        ids?: number[]
    ): Promise<{ updated: number }> {
        const result = await getServiceRepository<UserNotification>(UserNotification).update(
            {
                ...(ids ? { id: In(ids) } : {}),
                recipientId: userId,
                readAt: IsNull()
            },
            { readAt: new Date() }
        );
        return { updated: result.affected ?? 0 };
    }
}
