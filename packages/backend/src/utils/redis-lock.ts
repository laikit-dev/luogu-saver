import { randomUUID } from 'node:crypto';
import { redisClient } from '@/lib/redis';

const RELEASE_LOCK_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
end
return 0
`;

const EXTEND_LOCK_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0
`;

export async function acquireRedisLock(
    key: string,
    ttlMs: number,
    token = randomUUID()
): Promise<string | null> {
    const acquired = await redisClient.set(key, token, 'PX', ttlMs, 'NX');
    return acquired === 'OK' ? token : null;
}

export async function extendRedisLock(key: string, token: string, ttlMs: number): Promise<boolean> {
    const extended = await redisClient.eval(EXTEND_LOCK_SCRIPT, 1, key, token, String(ttlMs));
    return Number(extended) === 1;
}

export async function releaseRedisLock(key: string, token: string): Promise<void> {
    await redisClient.eval(RELEASE_LOCK_SCRIPT, 1, key, token);
}
