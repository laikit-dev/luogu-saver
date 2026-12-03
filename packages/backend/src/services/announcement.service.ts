import { Announcement } from '@/entities/announcement';
import { Cacheable } from '@/decorators/cacheable';
import { evictCache } from '@/decorators/cache-evict';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { sanitizeSiteHtml } from '@/utils/html-sanitizer';

export type AnnouncementInput = {
    title?: unknown;
    content?: unknown;
    enabled?: unknown;
};

export type AnnouncementResponse = {
    id: number;
    title: string;
    content: string;
    enabled: boolean;
    createdAt?: Date;
    updatedAt?: Date;
};

const ANNOUNCEMENT_ID = 1;
const DEFAULT_TITLE = '公告';
const PUBLIC_ANNOUNCEMENT_CACHE_KEY = 'announcement:public';
const PUBLIC_ANNOUNCEMENT_CACHE_TTL_SECONDS = 300;

export class AnnouncementService {
    @Cacheable(
        PUBLIC_ANNOUNCEMENT_CACHE_TTL_SECONDS,
        () => PUBLIC_ANNOUNCEMENT_CACHE_KEY,
        undefined,
        parsed =>
            parsed
                ? {
                      ...parsed,
                      updatedAt: parsed.updatedAt ? new Date(parsed.updatedAt) : undefined
                  }
                : null
    )
    static async getPublicAnnouncement(): Promise<AnnouncementResponse | null> {
        const announcement = await this.getStoredAnnouncement();
        return !announcement || !announcement.enabled ? null : this.toResponse(announcement, false);
    }

    static async getAdminAnnouncement(): Promise<AnnouncementResponse> {
        const announcement = await this.getStoredAnnouncement();
        if (announcement) return this.toResponse(announcement, true);

        return {
            id: ANNOUNCEMENT_ID,
            title: DEFAULT_TITLE,
            content: '',
            enabled: true
        };
    }

    static async updateAnnouncement(input: AnnouncementInput): Promise<AnnouncementResponse> {
        const announcement =
            (await this.getStoredAnnouncement()) || Announcement.create({ id: ANNOUNCEMENT_ID });

        announcement.title = String(input.title ?? '').trim() || DEFAULT_TITLE;
        announcement.content = sanitizeSiteHtml(input.content);
        announcement.enabled = Boolean(input.enabled);

        await getServiceRepository<Announcement>(Announcement).save(announcement);
        await evictCache(PUBLIC_ANNOUNCEMENT_CACHE_KEY);
        return this.toResponse(announcement, true);
    }

    private static async getStoredAnnouncement(): Promise<Announcement | null> {
        return await getServiceRepository<Announcement>(Announcement).findOne({
            where: { id: ANNOUNCEMENT_ID }
        });
    }

    private static toResponse(
        announcement: Announcement,
        includeCreatedAt: boolean
    ): AnnouncementResponse {
        return {
            id: announcement.id,
            title: announcement.title,
            content: sanitizeSiteHtml(announcement.content),
            enabled: Boolean(announcement.enabled),
            ...(includeCreatedAt ? { createdAt: announcement.createdAt } : {}),
            updatedAt: announcement.updatedAt
        };
    }
}
