import { Announcement } from '@/entities/announcement';
import { evictCache } from '@/decorators/cache-evict';
import { redisClient } from '@/lib/redis';
import { logger } from '@/lib/logger';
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
    static async getPublicAnnouncement(): Promise<AnnouncementResponse | null> {
        try {
            const cached = await redisClient.get(PUBLIC_ANNOUNCEMENT_CACHE_KEY);
            if (cached !== null) {
                const parsed = JSON.parse(cached) as AnnouncementResponse | null;
                if (!parsed) return null;
                return {
                    ...parsed,
                    updatedAt: parsed.updatedAt ? new Date(parsed.updatedAt) : undefined
                };
            }
        } catch (error) {
            logger.error({ error }, 'Failed to read public announcement cache');
        }

        const announcement = await this.getStoredAnnouncement();
        const response =
            !announcement || !announcement.enabled ? null : this.toResponse(announcement, false);

        redisClient
            .set(
                PUBLIC_ANNOUNCEMENT_CACHE_KEY,
                JSON.stringify(response),
                'EX',
                PUBLIC_ANNOUNCEMENT_CACHE_TTL_SECONDS
            )
            .catch(error => {
                logger.error({ error }, 'Failed to write public announcement cache');
            });

        return response;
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
        const existing = await this.getStoredAnnouncement();
        const announcement = existing || Announcement.create({ id: ANNOUNCEMENT_ID });

        announcement.title = this.normalizeTitle(input.title);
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

    private static normalizeTitle(value: unknown): string {
        const title = String(value ?? '').trim();
        return title || DEFAULT_TITLE;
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
