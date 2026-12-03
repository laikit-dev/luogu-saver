import { Redis } from 'ioredis';
import { redisClient } from './redis';

const CONSUME_POINTS_SCRIPT = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])
local now = tonumber(ARGV[4])

local data = redis.call("HMGET", key, "tokens", "last_updated")
local tokens = tonumber(data[1])
local last_updated = tonumber(data[2])

if tokens == nil then
  tokens = capacity
  last_updated = now
end

local delta = math.max(0, now - last_updated)
local refill = (delta / 1000) * rate

tokens = math.min(capacity, tokens + refill)

if tokens >= cost then
  tokens = tokens - cost
  redis.call("HMSET", key, "tokens", tokens, "last_updated", now)
  return 1
else
  return 0
end
`;

type PointGuardRedis = Redis & {
    pointGuardConsume?: (
        key: string,
        capacity: number,
        rate: number,
        cost: number,
        now: number
    ) => Promise<number>;
};

const registeredClients = new WeakSet<object>();

function ensureConsumeCommand(redis: PointGuardRedis): boolean {
    if (typeof redis.defineCommand !== 'function') return false;
    if (!registeredClients.has(redis)) {
        // Register once per ioredis client so subsequent calls use EVALSHA instead of transmitting Lua source.
        redis.defineCommand('pointGuardConsume', {
            numberOfKeys: 1,
            lua: CONSUME_POINTS_SCRIPT
        });
        registeredClients.add(redis);
    }
    return typeof redis.pointGuardConsume === 'function';
}

export class PointGuard {
    private redis: PointGuardRedis;
    private readonly key: string;
    private readonly capacity: number;
    private readonly rate: number;

    /*
     * @param key Identifier for the point guard instance
     * @param capacity Maximum points in the bucket (default: 100)
     * @param rate Points regenerated per second (default: 1)
     */
    constructor(key: string, capacity: number, rate: number) {
        this.redis = redisClient as PointGuardRedis;
        this.key = `point_guard:${key}`;
        this.capacity = capacity;
        this.rate = rate;
    }

    getRegenerationInterval() {
        return (1 / this.rate) * 1000;
    }

    /*
     * Attempt to consume points from the bucket.
     * @param cost Number of points to consume (default: 1)
     * @return `true` if points were successfully consumed, `false` otherwise
     */
    async consume(cost: number = 1): Promise<boolean> {
        const now = Date.now();
        const result = ensureConsumeCommand(this.redis)
            ? await this.redis.pointGuardConsume!(this.key, this.capacity, this.rate, cost, now)
            : await this.redis.eval(
                  CONSUME_POINTS_SCRIPT,
                  1,
                  this.key,
                  this.capacity,
                  this.rate,
                  cost,
                  now
              );

        return result === 1;
    }
}
