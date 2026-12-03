import { In } from 'typeorm';
import { Cacheable } from '@/decorators/cacheable';
import { SiteNotification, type SiteNotificationChannel } from '@/entities/site-notification';
import { NotificationReadState } from '@/entities/notification-read-state';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { replaceManagedList } from '@/services/helpers/managed-list.helper';
import { sanitizeSiteHtml } from '@/utils/html-sanitizer';
import { httpError } from '@/utils/http-error';

const ENABLED_NOTIFICATIONS_CACHE_KEY = 'site_notification:enabled';
const ENABLED_NOTIFICATIONS_CACHE_TTL_SECONDS = 300;
const NOTIFICATION_ORDER = { channel: 'ASC', sortOrder: 'ASC', id: 'ASC' } as const;

export type NotificationChannel = SiteNotificationChannel;

type CachedNotificationItem = {
    id: number;
    channel: NotificationChannel;
    title: string;
    content: string;
    loginOnly: boolean;
    sortOrder: number;
    updatedAt: Date;
};

type AdminNotificationItem = CachedNotificationItem & {
    enabled: boolean;
    createdAt: Date;
};

type CurrentNotificationItem = CachedNotificationItem & {
    read: boolean;
};

type NormalizedNotificationInput = Omit<CachedNotificationItem, 'id' | 'updatedAt'> & {
    id: number | null;
    enabled: boolean;
};

export class SiteNotificationService {
    static async getAdminNotifications(): Promise<AdminNotificationItem[]> {
        const rows = await getServiceRepository<SiteNotification>(SiteNotification).find({
            order: NOTIFICATION_ORDER
        });
        return rows.map(row => this.toAdminItem(row));
    }

    static async replaceAdminNotifications(input: {
        notifications?: unknown;
    }): Promise<AdminNotificationItem[]> {
        if (!Array.isArray(input.notifications)) {
            throw httpError(400, 'notifications must be an array');
        }

        const normalized = input.notifications.map(item => this.normalizeInput(item));
        await replaceManagedList({
            entity: SiteNotification,
            items: normalized,
            apply: (target, item) => this.applyNotificationInput(target, item),
            beforeDelete: async (manager, deleteIds) => {
                await getServiceRepository<NotificationReadState>(
                    NotificationReadState,
                    manager
                ).delete({ notificationId: In(deleteIds) });
            },
            cacheKey: ENABLED_NOTIFICATIONS_CACHE_KEY
        });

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
            const readUpdatedAt = readStates.get(row.id);
            const item: CurrentNotificationItem = {
                ...row,
                loginOnly: Boolean(row.loginOnly),
                read: userId
                    ? Boolean(readUpdatedAt && readUpdatedAt.getTime() >= row.updatedAt.getTime())
                    : false
            };
            (item.channel === 'banner' ? banners : popups).push(item);
        }

        return { banners, popups };
    }

    static async markNotificationRead(
        userId: number,
        notificationId: number,
        expectedUpdatedAt?: unknown
    ) {
        if (!Number.isInteger(notificationId) || notificationId <= 0) {
            throw httpError(400, 'Valid notificationId is required');
        }

        const notification = await getServiceRepository<SiteNotification>(SiteNotification).findOne(
            { where: { id: notificationId } }
        );
        if (!notification) throw httpError(404, 'Notification not found');

        if (expectedUpdatedAt !== undefined) {
            const inputTime = new Date(String(expectedUpdatedAt)).getTime();
            if (!Number.isFinite(inputTime) || inputTime !== notification.updatedAt.getTime()) {
                throw httpError(409, 'Notification version changed');
            }
        }

        await getServiceRepository<NotificationReadState>(NotificationReadState).upsert(
            {
                registeredUserId: userId,
                notificationId,
                notificationUpdatedAt: notification.updatedAt,
                readAt: new Date()
            },
            ['registeredUserId', 'notificationId']
        );

        return { notificationId, updatedAt: notification.updatedAt, read: true };
    }

    @Cacheable(
        ENABLED_NOTIFICATIONS_CACHE_TTL_SECONDS,
        () => ENABLED_NOTIFICATIONS_CACHE_KEY,
        undefined,
        parsed =>
            Array.isArray(parsed)
                ? parsed.map(item => ({ ...item, updatedAt: new Date(item.updatedAt) }))
                : undefined
    )
    private static async getEnabledNotifications(): Promise<CachedNotificationItem[]> {
        const rows = await getServiceRepository<SiteNotification>(SiteNotification).find({
            where: { enabled: true },
            order: NOTIFICATION_ORDER
        });
        return rows.map(row => ({
            id: row.id,
            channel: row.channel,
            title: row.title,
            content: sanitizeSiteHtml(row.content),
            loginOnly: Boolean(row.loginOnly),
            sortOrder: row.sortOrder,
            updatedAt: row.updatedAt
        }));
    }

    private static normalizeInput(input: unknown): NormalizedNotificationInput {
        const item = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
        const channel = item.channel;
        if (channel !== 'banner' && channel !== 'popup') {
            throw httpError(400, 'Invalid notification channel');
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
    ): boolean {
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
            where: { registeredUserId: userId, notificationId: In(notificationIds) }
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
}
