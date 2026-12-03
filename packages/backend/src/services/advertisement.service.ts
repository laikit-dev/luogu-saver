import { Advertisement } from '@/entities/advertisement';
import { Cacheable } from '@/decorators/cacheable';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { replaceManagedList } from '@/services/helpers/managed-list.helper';
import { httpError } from '@/utils/http-error';

export type CurrentAdvertisementItem = {
    id: number;
    imageUrl: string;
    altText: string;
    targetUrl: string | null;
    sortOrder: number;
};

export type AdminAdvertisementItem = CurrentAdvertisementItem & {
    enabled: boolean;
    createdAt: Date;
    updatedAt: Date;
};

type NormalizedAdvertisementInput = Omit<CurrentAdvertisementItem, 'id'> & {
    id: number | null;
    enabled: boolean;
};

const MAX_ADVERTISEMENTS = 10;
const MAX_URL_LENGTH = 2048;
const MAX_ALT_TEXT_LENGTH = 255;
const ADVERTISEMENT_ORDER = { sortOrder: 'ASC', id: 'ASC' } as const;

export class AdvertisementService {
    static async getAdminAdvertisements(): Promise<AdminAdvertisementItem[]> {
        const rows = await getServiceRepository<Advertisement>(Advertisement).find({
            order: ADVERTISEMENT_ORDER
        });
        return rows.map(row => ({
            id: row.id,
            imageUrl: row.imageUrl,
            altText: row.altText,
            targetUrl: row.targetUrl,
            enabled: Boolean(row.enabled),
            sortOrder: row.sortOrder,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        }));
    }

    static async replaceAdminAdvertisements(input: {
        advertisements?: unknown;
    }): Promise<AdminAdvertisementItem[]> {
        if (!Array.isArray(input.advertisements)) {
            throw httpError(400, 'advertisements must be an array');
        }
        if (input.advertisements.length > MAX_ADVERTISEMENTS) {
            throw httpError(400, `advertisements must contain at most ${MAX_ADVERTISEMENTS} items`);
        }

        const normalized = input.advertisements.map(item => this.normalizeInput(item));
        await replaceManagedList({
            entity: Advertisement,
            items: normalized,
            apply: (target, item) => {
                target.imageUrl = item.imageUrl;
                target.altText = item.altText;
                target.targetUrl = item.targetUrl;
                target.enabled = item.enabled;
                target.sortOrder = item.sortOrder;
                return true;
            },
            cacheKey: 'advertisement:current'
        });

        return await this.getAdminAdvertisements();
    }

    @Cacheable(300, () => 'advertisement:current')
    static async getCurrentAdvertisements(): Promise<CurrentAdvertisementItem[]> {
        const rows = await getServiceRepository<Advertisement>(Advertisement).find({
            where: { enabled: true },
            order: ADVERTISEMENT_ORDER,
            take: MAX_ADVERTISEMENTS
        });
        return rows.map(row => ({
            id: row.id,
            imageUrl: row.imageUrl,
            altText: row.altText,
            targetUrl: row.targetUrl,
            sortOrder: row.sortOrder
        }));
    }

    private static normalizeInput(input: unknown): NormalizedAdvertisementInput {
        const item = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
        const id = Number(item.id);
        const sortOrder = Number(item.sortOrder);
        const altText = String(item.altText ?? '').trim();

        if (!altText) throw httpError(400, 'altText is required');
        if (altText.length > MAX_ALT_TEXT_LENGTH) {
            throw httpError(400, `altText must contain at most ${MAX_ALT_TEXT_LENGTH} characters`);
        }

        return {
            id: Number.isInteger(id) && id > 0 ? id : null,
            imageUrl: this.normalizeUrl(item.imageUrl, 'imageUrl', false)!,
            altText,
            targetUrl: this.normalizeUrl(item.targetUrl, 'targetUrl', true),
            enabled: Boolean(item.enabled),
            sortOrder: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0
        };
    }

    private static normalizeUrl(value: unknown, field: string, allowEmpty: boolean): string | null {
        const input = String(value ?? '').trim();
        if (!input) {
            if (allowEmpty) return null;
            throw httpError(400, `${field} is required`);
        }

        let url: URL;
        try {
            url = new URL(input);
        } catch {
            throw httpError(400, `${field} must be a valid HTTP(S) URL`);
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw httpError(400, `${field} must be a valid HTTP(S) URL`);
        }

        const normalized = url.toString();
        if (normalized.length > MAX_URL_LENGTH) {
            throw httpError(400, `${field} must contain at most ${MAX_URL_LENGTH} characters`);
        }
        return normalized;
    }
}
