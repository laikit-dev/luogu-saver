import { Advertisement } from '@/entities/advertisement';
import { Cacheable } from '@/decorators/cacheable';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { replaceManagedList } from '@/services/helpers/managed-list.helper';
import { httpError } from '@/utils/http-error';
import {
    hotResponseJsonCache,
    serializeSuccessEnvelope,
    setHotResponseJson
} from '@/utils/lru-cache';

const ADVERTISEMENT_CACHE_KEY = 'advertisement:current';
const ADVERTISEMENT_HOT_CACHE_TTL_MS = 15_000;

type AdvertisementInput = {
    id?: unknown;
    imageUrl?: unknown;
    altText?: unknown;
    targetUrl?: unknown;
    enabled?: unknown;
    sortOrder?: unknown;
};

type ReplaceAdvertisementsInput = {
    advertisements?: unknown;
};

type NormalizedAdvertisementInput = {
    id: number | null;
    imageUrl: string;
    altText: string;
    targetUrl: string | null;
    enabled: boolean;
    sortOrder: number;
};

export type AdminAdvertisementItem = {
    id: number;
    imageUrl: string;
    altText: string;
    targetUrl: string | null;
    enabled: boolean;
    sortOrder: number;
    createdAt: Date;
    updatedAt: Date;
};

export type CurrentAdvertisementItem = {
    id: number;
    imageUrl: string;
    altText: string;
    targetUrl: string | null;
    sortOrder: number;
};

const MAX_ADVERTISEMENTS = 10;
const MAX_URL_LENGTH = 2048;
const MAX_ALT_TEXT_LENGTH = 255;

export class AdvertisementService {
    static async getAdminAdvertisements(): Promise<AdminAdvertisementItem[]> {
        const rows = await this.findOrderedAdvertisements();
        return rows.map(row => this.toAdminItem(row));
    }

    static async replaceAdminAdvertisements(
        input: ReplaceAdvertisementsInput
    ): Promise<AdminAdvertisementItem[]> {
        if (!Array.isArray(input.advertisements)) {
            throw httpError(400, 'advertisements must be an array');
        }
        if (input.advertisements.length > MAX_ADVERTISEMENTS) {
            throw httpError(400, `advertisements must contain at most ${MAX_ADVERTISEMENTS} items`);
        }

        const normalized = input.advertisements.map(item => this.normalizeInput(item));

        await replaceManagedList<Advertisement, NormalizedAdvertisementInput>({
            entity: Advertisement,
            items: normalized,
            apply: (advertisement, item) => {
                const changed =
                    advertisement.imageUrl !== item.imageUrl ||
                    advertisement.altText !== item.altText ||
                    advertisement.targetUrl !== item.targetUrl ||
                    Boolean(advertisement.enabled) !== item.enabled ||
                    advertisement.sortOrder !== item.sortOrder;

                advertisement.imageUrl = item.imageUrl;
                advertisement.altText = item.altText;
                advertisement.targetUrl = item.targetUrl;
                advertisement.enabled = item.enabled;
                advertisement.sortOrder = item.sortOrder;
                return changed;
            },
            cacheKey: 'advertisement:current'
        });

        return await this.getAdminAdvertisements();
    }

    static async getCurrentAdvertisementsResponseJson(): Promise<string> {
        const cachedJson = hotResponseJsonCache.get(ADVERTISEMENT_CACHE_KEY);
        if (cachedJson) return cachedJson;
        const epochBefore = hotResponseJsonCache.epoch;
        const advertisements = await this.getCurrentAdvertisements();
        const envelopeJson = serializeSuccessEnvelope({ advertisements });
        setHotResponseJson(
            ADVERTISEMENT_CACHE_KEY,
            envelopeJson,
            ADVERTISEMENT_HOT_CACHE_TTL_MS,
            epochBefore
        );
        return envelopeJson;
    }

    @Cacheable(300, () => ADVERTISEMENT_CACHE_KEY)
    static async getCurrentAdvertisements(): Promise<CurrentAdvertisementItem[]> {
        const rows = await getServiceRepository<Advertisement>(Advertisement).find({
            where: { enabled: true },
            order: { sortOrder: 'ASC', id: 'ASC' },
            take: MAX_ADVERTISEMENTS
        });
        return rows.map(row => this.toCurrentItem(row));
    }

    private static async findOrderedAdvertisements() {
        return await getServiceRepository<Advertisement>(Advertisement).find({
            order: { sortOrder: 'ASC', id: 'ASC' }
        });
    }

    private static normalizeInput(input: unknown): NormalizedAdvertisementInput {
        const item = (input && typeof input === 'object' ? input : {}) as AdvertisementInput;
        const id = Number(item.id);
        const sortOrder = Number(item.sortOrder);
        const altText = String(item.altText ?? '').trim();

        if (!altText) {
            throw httpError(400, 'altText is required');
        }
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

    private static toAdminItem(row: Advertisement): AdminAdvertisementItem {
        return {
            id: row.id,
            imageUrl: row.imageUrl,
            altText: row.altText,
            targetUrl: row.targetUrl,
            enabled: Boolean(row.enabled),
            sortOrder: row.sortOrder,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        };
    }

    private static toCurrentItem(row: Advertisement): CurrentAdvertisementItem {
        return {
            id: row.id,
            imageUrl: row.imageUrl,
            altText: row.altText,
            targetUrl: row.targetUrl,
            sortOrder: row.sortOrder
        };
    }
}
