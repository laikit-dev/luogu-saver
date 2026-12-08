export class TtlLruCache<V> {
    private readonly entries = new Map<string, { value: V; expiresAt: number }>();
    private invalidationEpoch = 0;

    constructor(
        private readonly maxEntries: number,
        private readonly defaultTtlMs: number
    ) {}

    get epoch(): number {
        return this.invalidationEpoch;
    }

    get(key: string, now: number = Date.now()): V | undefined {
        const entry = this.entries.get(key);
        if (!entry) return undefined;
        if (entry.expiresAt <= now) {
            this.entries.delete(key);
            return undefined;
        }
        // Refresh insertion order for LRU eviction.
        this.entries.delete(key);
        this.entries.set(key, entry);
        return entry.value;
    }

    set(key: string, value: V, ttlMs: number = this.defaultTtlMs, now: number = Date.now()): void {
        if (this.entries.has(key)) {
            this.entries.delete(key);
        } else if (this.entries.size >= this.maxEntries) {
            const oldestKey = this.entries.keys().next().value;
            if (oldestKey !== undefined) {
                this.entries.delete(oldestKey);
            }
        }
        this.entries.set(key, { value, expiresAt: now + ttlMs });
    }

    delete(key: string): void {
        this.invalidationEpoch += 1;
        this.entries.delete(key);
    }

    deleteByPrefix(prefix: string): void {
        this.invalidationEpoch += 1;
        for (const key of this.entries.keys()) {
            if (key.startsWith(prefix)) {
                this.entries.delete(key);
            }
        }
    }

    clear(): void {
        this.invalidationEpoch += 1;
        this.entries.clear();
    }

    get size(): number {
        return this.entries.size;
    }
}

export interface PublicAuthorSummary {
    id: number;
    name: string;
    color: string;
    ccfLevel: number;
    xcpcLevel: number;
    badge: string | null;
}

export const MAX_HOT_JSON_BYTES = 256 * 1024;
export const hotResponseJsonCache = new TtlLruCache<string>(128, 10_000);
export const publicAuthorCache = new TtlLruCache<PublicAuthorSummary | null>(2048, 30_000);

export function setHotResponseJson(
    key: string,
    rawJson: string,
    ttlMs?: number,
    expectedEpoch?: number
): void {
    if (expectedEpoch !== undefined && hotResponseJsonCache.epoch !== expectedEpoch) return;
    if (Buffer.byteLength(rawJson, 'utf8') > MAX_HOT_JSON_BYTES) return;
    hotResponseJsonCache.set(key, rawJson, ttlMs);
}

export function serializeSuccessEnvelope(data: unknown, message: string = 'Success'): string {
    return JSON.stringify({ code: 200, message, data });
}
