import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
    cache: new Map<string, string>(),
    get: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
    announcement: { findOne: vi.fn(), save: vi.fn(), create: vi.fn() },
    notifications: { find: vi.fn(), save: vi.fn(), create: vi.fn(), delete: vi.fn() },
    readStates: { find: vi.fn(), delete: vi.fn() },
    advertisements: { find: vi.fn(), save: vi.fn(), create: vi.fn(), delete: vi.fn() },
    error: vi.fn()
}));

vi.mock('@/lib/redis', () => ({
    redisClient: { get: fixtures.get, set: fixtures.set, del: fixtures.del }
}));
vi.mock('@/lib/logger', () => ({ logger: { error: fixtures.error, debug: vi.fn() } }));
vi.mock('@/entities/announcement', () => ({
    Announcement: {
        getRepository: () => fixtures.announcement,
        create: (data: unknown) => fixtures.announcement.create(data)
    }
}));
vi.mock('@/entities/site-notification', () => ({
    SiteNotification: {
        getRepository: () => fixtures.notifications,
        transaction: async (callback: (manager: unknown) => Promise<void>) =>
            callback({
                getRepository: (entity: { getRepository: () => unknown }) => entity.getRepository()
            })
    }
}));
vi.mock('@/entities/notification-read-state', () => ({
    NotificationReadState: { getRepository: () => fixtures.readStates }
}));
vi.mock('@/entities/advertisement', () => ({
    Advertisement: {
        getRepository: () => fixtures.advertisements,
        transaction: async (callback: (manager: unknown) => Promise<void>) =>
            callback({
                getRepository: (entity: { getRepository: () => unknown }) => entity.getRepository()
            })
    }
}));

import { AnnouncementService } from '../src/services/announcement.service';
import { SiteNotificationService } from '../src/services/site-notification.service';
import { AdvertisementService } from '../src/services/advertisement.service';

const updatedAt = new Date('2026-01-02T03:04:05Z');

beforeEach(() => {
    vi.resetAllMocks();
    fixtures.cache.clear();
    fixtures.get.mockImplementation(async key => fixtures.cache.get(key) ?? null);
    fixtures.set.mockImplementation(async (key, value) => {
        fixtures.cache.set(key, value);
        return 'OK';
    });
    fixtures.del.mockImplementation(async (...keys: string[]) => {
        keys.forEach(key => fixtures.cache.delete(key));
        return keys.length;
    });
    fixtures.announcement.findOne.mockResolvedValue({
        id: 1,
        title: 'News',
        content: '<p onclick="bad()">Safe</p><script>bad()</script>',
        enabled: true,
        updatedAt
    });
    fixtures.announcement.create.mockImplementation(data => ({ ...data }));
    fixtures.announcement.save.mockImplementation(async row => row);
    fixtures.notifications.find.mockResolvedValue([]);
    fixtures.readStates.find.mockResolvedValue([]);
    fixtures.advertisements.find.mockResolvedValue([]);
});

describe('sanitized announcement read cache', () => {
    it('caches sanitized public data for 300s and restores Date on a cache hit', async () => {
        const first = await AnnouncementService.getPublicAnnouncement();
        const second = await AnnouncementService.getPublicAnnouncement();
        expect(first).toEqual(second);
        expect(second?.content).toBe('<p>Safe</p>');
        expect(second?.updatedAt).toBeInstanceOf(Date);
        expect(fixtures.announcement.findOne).toHaveBeenCalledTimes(1);
        expect(fixtures.set).toHaveBeenCalledWith(
            'announcement:public',
            JSON.stringify(first),
            'EX',
            300
        );
    });

    it.each([null, { enabled: false }])(
        'caches an absent or disabled announcement as null: %j',
        async row => {
            fixtures.announcement.findOne.mockResolvedValue(row);
            expect(await AnnouncementService.getPublicAnnouncement()).toBeNull();
            expect(await AnnouncementService.getPublicAnnouncement()).toBeNull();
            expect(fixtures.announcement.findOne).toHaveBeenCalledTimes(1);
            expect(fixtures.cache.get('announcement:public')).toBe('null');
        }
    );

    it.each(['broken-json', 'redis-error'])(
        'falls back to authoritative reads after %s',
        async failure => {
            if (failure === 'broken-json') {
                fixtures.cache.set('announcement:public', '{');
            } else {
                fixtures.get.mockRejectedValueOnce(new Error('Redis down'));
                fixtures.set.mockRejectedValueOnce(new Error('Redis down'));
            }
            expect(await AnnouncementService.getPublicAnnouncement()).toMatchObject({
                content: '<p>Safe</p>'
            });
            expect(fixtures.error).toHaveBeenCalled();
        }
    );

    it('evicts on successful writes and retains the cache when persistence fails', async () => {
        await AnnouncementService.getPublicAnnouncement();
        await AnnouncementService.updateAnnouncement({
            title: 'Changed',
            content: '<b>New</b>',
            enabled: true
        });
        expect(fixtures.cache.has('announcement:public')).toBe(false);
        await AnnouncementService.getPublicAnnouncement();
        fixtures.del.mockClear();
        fixtures.announcement.save.mockRejectedValueOnce(new Error('Database down'));
        await expect(AnnouncementService.updateAnnouncement({ enabled: false })).rejects.toThrow(
            'Database down'
        );
        expect(fixtures.del).not.toHaveBeenCalled();
        expect(fixtures.cache.has('announcement:public')).toBe(true);
    });
});

describe('enabled notification cache and private read states', () => {
    function setRows() {
        fixtures.notifications.find.mockResolvedValue([
            {
                id: 1,
                channel: 'banner',
                title: 'Public',
                content: '<b>Hi</b><script>x()</script>',
                loginOnly: false,
                sortOrder: 0,
                updatedAt
            },
            {
                id: 2,
                channel: 'popup',
                title: 'Members',
                content: '<i>Private</i>',
                loginOnly: true,
                sortOrder: 0,
                updatedAt
            }
        ]);
    }

    it('shares only sanitized rows while evaluating visibility and read states separately per user', async () => {
        setRows();
        const anonymous = await SiteNotificationService.getCurrentNotifications();
        expect(anonymous.banners[0]).toMatchObject({ id: 1, content: '<b>Hi</b>', read: false });
        expect(anonymous.popups).toEqual([]);
        expect(fixtures.readStates.find).not.toHaveBeenCalled();
        fixtures.readStates.find.mockResolvedValueOnce([
            { notificationId: 2, notificationUpdatedAt: updatedAt }
        ]);
        const first = await SiteNotificationService.getCurrentNotifications(7);
        const second = await SiteNotificationService.getCurrentNotifications(8);
        expect(first.popups[0].read).toBe(true);
        expect(second.popups[0].read).toBe(false);
        expect(first.popups[0].updatedAt).toBeInstanceOf(Date);
        expect(fixtures.notifications.find).toHaveBeenCalledTimes(1);
        expect(fixtures.readStates.find.mock.calls[0][0].where).toMatchObject({
            registeredUserId: 7,
            notificationId: { _type: 'in', _value: [1, 2] }
        });
        expect(fixtures.cache.get('site_notification:enabled')).not.toContain(
            'notificationUpdatedAt'
        );
        expect(fixtures.set.mock.calls[0].slice(2)).toEqual(['EX', 300]);
    });

    it('does not query read states when no enabled rows are visible', async () => {
        expect(await SiteNotificationService.getCurrentNotifications(7)).toEqual({
            banners: [],
            popups: []
        });
        expect(fixtures.readStates.find).not.toHaveBeenCalled();
        expect(fixtures.notifications.find).toHaveBeenCalledWith({
            where: { enabled: true },
            order: { channel: 'ASC', sortOrder: 'ASC', id: 'ASC' }
        });
    });

    it('recovers from malformed cache data and Redis failures without losing notifications', async () => {
        setRows();
        fixtures.cache.set('site_notification:enabled', '{');
        expect((await SiteNotificationService.getCurrentNotifications()).banners).toHaveLength(1);
        fixtures.get.mockRejectedValueOnce(new Error('Redis down'));
        fixtures.set.mockRejectedValueOnce(new Error('Redis down'));
        expect((await SiteNotificationService.getCurrentNotifications()).banners).toHaveLength(1);
    });

    it('evicts the enabled projection only after a replacement transaction succeeds', async () => {
        fixtures.cache.set('site_notification:enabled', '[]');
        await SiteNotificationService.replaceAdminNotifications({ notifications: [] });
        expect(fixtures.cache.has('site_notification:enabled')).toBe(false);
        fixtures.cache.set('site_notification:enabled', '[]');
        fixtures.del.mockClear();
        fixtures.notifications.find.mockRejectedValueOnce(new Error('Rollback'));
        await expect(
            SiteNotificationService.replaceAdminNotifications({ notifications: [] })
        ).rejects.toThrow('Rollback');
        expect(fixtures.del).not.toHaveBeenCalled();
    });
});

describe('current advertisement cache', () => {
    it('caches only the public projection and bypasses storage on the next read', async () => {
        fixtures.advertisements.find.mockResolvedValue([
            {
                id: 1,
                imageUrl: '/banner.png',
                altText: 'Banner',
                targetUrl: null,
                sortOrder: 2,
                enabled: true,
                internal: 'omit'
            }
        ]);
        const first = await AdvertisementService.getCurrentAdvertisements();
        expect(first).toEqual([
            { id: 1, imageUrl: '/banner.png', altText: 'Banner', targetUrl: null, sortOrder: 2 }
        ]);
        expect(await AdvertisementService.getCurrentAdvertisements()).toEqual(first);
        expect(fixtures.advertisements.find).toHaveBeenCalledTimes(1);
        expect(fixtures.advertisements.find).toHaveBeenCalledWith({
            where: { enabled: true },
            order: { sortOrder: 'ASC', id: 'ASC' },
            take: 10
        });
        expect(fixtures.set.mock.calls[0].slice(2)).toEqual(['EX', 300]);
    });

    it('evicts after replacement and keeps the projection when a replacement fails', async () => {
        await AdvertisementService.getCurrentAdvertisements();
        await AdvertisementService.replaceAdminAdvertisements({ advertisements: [] });
        expect(fixtures.cache.has('advertisement:current')).toBe(false);
        fixtures.cache.set('advertisement:current', '[]');
        fixtures.del.mockClear();
        fixtures.advertisements.find.mockRejectedValueOnce(new Error('Rollback'));
        await expect(
            AdvertisementService.replaceAdminAdvertisements({ advertisements: [] })
        ).rejects.toThrow('Rollback');
        expect(fixtures.del).not.toHaveBeenCalled();
    });
});
