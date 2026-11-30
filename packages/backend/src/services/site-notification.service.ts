import { In } from 'typeorm';
import { evictCache } from '@/decorators/cache-evict';
import { redisClient } from '@/lib/redis';
import { logger } from '@/lib/logger';
import { SiteNotification, type SiteNotificationChannel } from '@/entities/site-notification';
import { NotificationReadState } from '@/entities/notification-read-state';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { sanitizeSiteHtml } from '@/utils/html-sanitizer';

const ENABLED_NOTIFICATIONS_CACHE_KEY = 'site_notification:enabled';
const ENABLED_NOTIFICATIONS_CACHE_TTL_SECONDS = 300;

type CachedNotificationItem = {
    id: number;
    channel: NotificationChannel;
    title: string;
    content: string;
    loginOnly: boolean;
    sortOrder: number;
    updatedAt: Date;
};
export type NotificationChannel = SiteNotificationChannel;

type SiteNotificationInput = {
    id?: unknown;
    channel?: unknown;
    title?: unknown;
    content?: unknown;
    enabled?: unknown;
    loginOnly?: unknown;
    sortOrder?: unknown;
};

type ReplaceNotificationsInput = {
    notifications?: unknown;
};

type AdminNotificationItem = {
    id: number;
    channel: NotificationChannel;
    title: string;
    content: string;
    enabled: boolean;
    loginOnly: boolean;
    sortOrder: number;
    createdAt: Date;
    updatedAt: Date;
};

type CurrentNotificationItem = {
    id: number;
    channel: NotificationChannel;
    title: string;
    content: string;
    loginOnly: boolean;
    sortOrder: number;
    updatedAt: Date;
    read: boolean;
};

type NormalizedNotificationInput = {
    id: number | null;
    channel: NotificationChannel;
    title: string;
    content: string;
    enabled: boolean;
    loginOnly: boolean;
    sortOrder: number;
};

export class SiteNotificationService {
    static async getAdminNotifications(): Promise<AdminNotificationItem[]> {
        const rows = await this.findOrderedNotifications();
        return rows.map(row => this.toAdminItem(row));
    }

    static async replaceAdminNotifications(
        input: ReplaceNotificationsInput
    ): Promise<AdminNotificationItem[]> {
        if (!Array.isArray(input.notifications)) {
            throw Object.assign(new Error('notifications must be an array'), { status: 400 });
        }

        const normalized = input.notifications.map(item => this.normalizeInput(item));

        await SiteNotification.transaction(async manager => {
            const notificationRepository = getServiceRepository<SiteNotification>(
                SiteNotification,
                manager
            );
            const readStateRepository = getServiceRepository<NotificationReadState>(
                NotificationReadState,
                manager
            );
            const existing = await notificationRepository.find();
            const existingById = new Map(existing.map(row => [row.id, row]));
            const keptIds = new Set<number>();

            for (const item of normalized) {
                const notification =
                    item.id && existingById.has(item.id)
                        ? existingById.get(item.id)!
                        : notificationRepository.create();

                const changed = this.applyNotificationInput(notification, item);
                if (!notification.id || changed) {
                    await notificationRepository.save(notification);
                }
                keptIds.add(notification.id);
            }

            const deleteIds = existing.map(row => row.id).filter(id => !keptIds.has(id));
            if (deleteIds.length > 0) {
                await readStateRepository.delete({ notificationId: In(deleteIds) });
                await notificationRepository.delete(deleteIds);
            }
        });

        await evictCache(ENABLED_NOTIFICATIONS_CACHE_KEY);
        return await this.getAdminNotifications();
    }

    static async getCurrentNotifications(userId?: number): Promise<{
        banners: CurrentNotificationItem[];
        popups: CurrentNotificationItem[];
    }> {
        const rows = await this.getEnabledNotifications();
        const visibleRows = rows.filter(row => !row.loginOnly || userId);
        const readStates =
            userId && visibleRows.length > 0
                ? await this.getReadStates(
                      userId,
                      visibleRows.map(row => row.id)
                  )
                : new Map<number, Date>();
        const banners: CurrentNotificationItem[] = [];
        const popups: CurrentNotificationItem[] = [];
        for (const row of visibleRows) {
            const item = this.toCurrentItem(row, userId, readStates);
            if (item.channel === 'banner') {
                banners.push(item);
            } else {
                popups.push(item);
            }
        }

        return { banners, popups };
    }

    static async markNotificationRead(
        userId: number,
        notificationId: number,
        expectedUpdatedAt?: unknown
    ) {
        if (!Number.isInteger(notificationId) || notificationId <= 0) {
            throw Object.assign(new Error('Valid notificationId is required'), { status: 400 });
        }

        const notification = await getServiceRepository<SiteNotification>(SiteNotification).findOne(
            {
                where: { id: notificationId }
            }
        );
        if (!notification) {
            throw Object.assign(new Error('Notification not found'), { status: 404 });
        }

        if (
            expectedUpdatedAt !== undefined &&
            !this.isSameTimestamp(expectedUpdatedAt, notification.updatedAt)
        ) {
            throw Object.assign(new Error('Notification version changed'), { status: 409 });
        }

        const repository = getServiceRepository<NotificationReadState>(NotificationReadState);
        const existing = await repository.findOne({
            where: { registeredUserId: userId, notificationId }
        });
        const readState =
            existing ||
            repository.create({
                registeredUserId: userId,
                notificationId
            });

        readState.notificationUpdatedAt = notification.updatedAt;
        await repository.save(readState);

        return {
            notificationId,
            updatedAt: notification.updatedAt,
            read: true
        };
    }

    private static async getEnabledNotifications(): Promise<CachedNotificationItem[]> {
        try {
            const cached = await redisClient.get(ENABLED_NOTIFICATIONS_CACHE_KEY);
            if (cached !== null) {
                const parsed = JSON.parse(cached) as Array<
                    Omit<CachedNotificationItem, 'updatedAt'> & { updatedAt: string }
                >;
                if (Array.isArray(parsed)) {
                    return parsed.map(item => ({
                        ...item,
                        updatedAt: new Date(item.updatedAt)
                    }));
                }
            }
        } catch (error) {
            logger.error({ error }, 'Failed to read enabled site notifications cache');
        }

        const rows = await getServiceRepository<SiteNotification>(SiteNotification).find({
            where: { enabled: true },
            order: {
                channel: 'ASC',
                sortOrder: 'ASC',
                id: 'ASC'
            }
        });
        const items: CachedNotificationItem[] = rows.map(row => ({
            id: row.id,
            channel: row.channel,
            title: row.title,
            content: sanitizeSiteHtml(row.content),
            loginOnly: Boolean(row.loginOnly),
            sortOrder: row.sortOrder,
            updatedAt: row.updatedAt
        }));

        redisClient
            .set(
                ENABLED_NOTIFICATIONS_CACHE_KEY,
                JSON.stringify(items),
                'EX',
                ENABLED_NOTIFICATIONS_CACHE_TTL_SECONDS
            )
            .catch(error => {
                logger.error({ error }, 'Failed to write enabled site notifications cache');
            });

        return items;
    }

    private static async findOrderedNotifications() {
        return await getServiceRepository<SiteNotification>(SiteNotification).find({
            order: {
                channel: 'ASC',
                sortOrder: 'ASC',
                id: 'ASC'
            }
        });
    }

    private static normalizeInput(input: unknown): NormalizedNotificationInput {
        const item = (input && typeof input === 'object' ? input : {}) as SiteNotificationInput;
        const channel = item.channel;
        if (channel !== 'banner' && channel !== 'popup') {
            throw Object.assign(new Error('Invalid notification channel'), { status: 400 });
        }

        const id = Number(item.id);
        const sortOrder = Number(item.sortOrder);

        return {
            id: Number.isInteger(id) && id > 0 ? id : null,
            channel,
            title: String(item.title ?? '').trim(),
            content: sanitizeSiteHtml(item.content),
            enabled: Boolean(item.enabled),
            loginOnly: Boolean(item.loginOnly),
            sortOrder: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0
        };
    }

    private static applyNotificationInput(
        notification: SiteNotification,
        input: NormalizedNotificationInput
    ) {
        const changed =
            notification.channel !== input.channel ||
            notification.title !== input.title ||
            (notification.content ?? '') !== input.content ||
            Boolean(notification.enabled) !== input.enabled ||
            Boolean(notification.loginOnly) !== input.loginOnly ||
            notification.sortOrder !== input.sortOrder;

        notification.channel = input.channel;
        notification.title = input.title;
        notification.content = input.content;
        notification.enabled = input.enabled;
        notification.loginOnly = input.loginOnly;
        notification.sortOrder = input.sortOrder;

        return changed;
    }

    private static async getReadStates(userId: number, notificationIds: number[]) {
        const rows = await getServiceRepository<NotificationReadState>(NotificationReadState).find({
            where: {
                registeredUserId: userId,
                notificationId: In(notificationIds)
            }
        });
        return new Map(rows.map(row => [row.notificationId, row.notificationUpdatedAt]));
    }

    private static toAdminItem(row: SiteNotification): AdminNotificationItem {
        return {
            id: row.id,
            channel: row.channel,
            title: row.title,
            content: sanitizeSiteHtml(row.content),
            enabled: Boolean(row.enabled),
            loginOnly: Boolean(row.loginOnly),
            sortOrder: row.sortOrder,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        };
    }

    private static toCurrentItem(
        row: CachedNotificationItem,
        userId: number | undefined,
        readStates: Map<number, Date>
    ): CurrentNotificationItem {
        const readUpdatedAt = readStates.get(row.id);

        return {
            id: row.id,
            channel: row.channel,
            title: row.title,
            content: row.content,
            loginOnly: Boolean(row.loginOnly),
            sortOrder: row.sortOrder,
            updatedAt: row.updatedAt,
            read: userId
                ? Boolean(readUpdatedAt && readUpdatedAt.getTime() >= row.updatedAt.getTime())
                : false
        };
    }

    private static isSameTimestamp(input: unknown, expected: Date) {
        const inputTime = new Date(String(input)).getTime();
        return Number.isFinite(inputTime) && inputTime === expected.getTime();
    }
}
