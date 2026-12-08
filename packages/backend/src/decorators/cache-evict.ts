import { redisClient } from '@/lib/redis';
import { logger } from '@/lib/logger';
import { hotResponseJsonCache, publicAuthorCache } from '@/utils/lru-cache';

const USER_CACHE_KEY_PATTERN = /^user:(\d+)$/;
const ARTICLE_ITEM_CACHE_KEY_PATTERN = /^article:[A-Za-z0-9]{1,8}$/;
export const JUDGEMENT_CACHE_VERSION_KEY = 'judgement:cache_version';

export async function evictCache(keys: string | string[]): Promise<void> {
    const inputKeys = Array.isArray(keys) ? keys : [keys];
    if (inputKeys.length === 0) return;

    const keysToDelete = new Set<string>();
    let bumpJudgementVersion = false;
    for (const key of inputKeys) {
        if (key === JUDGEMENT_CACHE_VERSION_KEY) {
            bumpJudgementVersion = true;
            hotResponseJsonCache.deleteByPrefix('judgement:');
            continue;
        }
        keysToDelete.add(key);
        hotResponseJsonCache.delete(key);
        if (
            key === 'article:count' ||
            key.startsWith('article:recent:') ||
            ARTICLE_ITEM_CACHE_KEY_PATTERN.test(key)
        ) {
            hotResponseJsonCache.deleteByPrefix('article:recent:');
        }
        const userMatch = USER_CACHE_KEY_PATTERN.exec(key);
        if (userMatch) {
            const uid = userMatch[1];
            publicAuthorCache.delete(uid);
            keysToDelete.add(`user:public:${uid}`);
        }
    }

    const redisKeys = [...keysToDelete];
    try {
        if (redisKeys.length > 0) {
            await redisClient.del(...redisKeys);
        }
        if (bumpJudgementVersion) {
            await redisClient.incr(JUDGEMENT_CACHE_VERSION_KEY);
        }
        logger.debug({ keys: redisKeys, bumpJudgementVersion }, 'Cache evicted successfully');
    } catch (err) {
        logger.error({ err }, 'Error evicting Redis cache');
    }
}

export function CacheEvict(keyGenerator: (...args: any[]) => string | string[]): MethodDecorator {
    return function (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) {
        const originalMethod = descriptor.value;
        descriptor.value = async function (...args: any[]) {
            const result = await originalMethod.apply(this, args);
            try {
                await evictCache(keyGenerator(...args));
            } catch (err) {
                logger.error({ err }, 'Error evicting Redis cache');
            }
            return result;
        };
        return descriptor;
    };
}
