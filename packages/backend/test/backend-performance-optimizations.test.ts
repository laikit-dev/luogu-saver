import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io';

const mocks = vi.hoisted(() => ({
    redisGet: vi.fn(),
    redisMget: vi.fn(),
    redisSet: vi.fn(),
    redisDel: vi.fn(),
    redisHincrby: vi.fn(),
    redisEval: vi.fn(),
    redisPipeline: vi.fn(),
    emitToRoom: vi.fn(),
    getQueueStats: vi.fn(),
    registeredUserFindOne: vi.fn(),
    registeredUserUpdate: vi.fn(),
    articleQuery: vi.fn(),
    articleExecute: vi.fn(),
    userUpsert: vi.fn(),
    loggerError: vi.fn(),
    loggerWarn: vi.fn(),
    loggerDebug: vi.fn()
}));

vi.mock('@/lib/redis', () => ({
    redisClient: {
        get: mocks.redisGet,
        mget: mocks.redisMget,
        set: mocks.redisSet,
        del: mocks.redisDel,
        hincrby: mocks.redisHincrby,
        eval: mocks.redisEval,
        pipeline: mocks.redisPipeline
    }
}));

vi.mock('@/lib/logger', () => ({
    logger: {
        error: mocks.loggerError,
        warn: mocks.loggerWarn,
        debug: mocks.loggerDebug,
        info: vi.fn()
    }
}));

vi.mock('@/lib/socket', () => ({
    emitToRoom: mocks.emitToRoom
}));

vi.mock('@/services/queue-stats.service', () => ({
    QueueStatsService: {
        getQueueStats: mocks.getQueueStats
    }
}));

vi.mock('@/entities/registered-user', () => ({
    RegisteredUser: {
        findOne: mocks.registeredUserFindOne,
        update: mocks.registeredUserUpdate
    }
}));

vi.mock('@/entities/article', () => ({
    Article: {
        getRepository: () => ({
            query: mocks.articleQuery,
            metadata: { updateDateColumn: null },
            manager: { connection: { driver: { escape: (c: string) => c } } },
            createQueryBuilder: () => ({
                update: () => ({
                    set: () => ({
                        where: () => ({
                            andWhere: () => ({
                                execute: mocks.articleExecute
                            })
                        })
                    })
                })
            })
        })
    }
}));

vi.mock('@/entities/user', () => ({
    User: {
        getRepository: () => ({
            create: (data: Record<string, unknown>) => ({ ...data }),
            upsert: mocks.userUpsert
        })
    }
}));

import { ArticleService } from '../src/services/article.service';
import { RegisteredUserService } from '../src/services/registered-user.service';
import { UserService } from '../src/services/user.service';
import {
    QUEUE_STATS_EVENT,
    QUEUE_STATS_ROOM,
    QueueStatsBroadcaster
} from '../src/services/queue-stats-broadcaster.service';

describe('ArticleService buffered view count increments', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.redisHincrby.mockResolvedValue(1);
        mocks.redisEval.mockResolvedValue([]);
        mocks.articleQuery.mockResolvedValue(undefined);
        mocks.articleExecute.mockResolvedValue(undefined);
    });

    it('buffers increments in Redis and falls back to direct DB update on Redis error', async () => {
        await ArticleService.incrementViewCount('art00001');
        expect(mocks.redisHincrby).toHaveBeenCalledWith('article:view_count_buffer', 'art00001', 1);
        expect(mocks.articleExecute).not.toHaveBeenCalled();

        mocks.redisHincrby.mockRejectedValueOnce(new Error('redis down'));
        await ArticleService.incrementViewCount('art00002');
        expect(mocks.articleExecute).toHaveBeenCalledTimes(1);
    });

    it('flushes popped Redis increments in one parameterized batch SQL update', async () => {
        mocks.redisEval.mockResolvedValue(['art00001', '3', 'art00002', '5']);
        const flushed = await ArticleService.flushViewCounts();
        expect(flushed).toBe(2);
        expect(mocks.articleQuery).toHaveBeenCalledTimes(1);
        const [sql, params] = mocks.articleQuery.mock.calls[0];
        expect(sql).toContain('updated_at = updated_at');
        expect(sql).toContain('deleted = 0');
        expect(params).toEqual(['art00001', 3, 'art00002', 5, 'art00001', 'art00002']);
    });

    it('restores increments to Redis when batch SQL update fails', async () => {
        const pipe = {
            hincrby: vi.fn().mockReturnThis(),
            exec: vi.fn().mockResolvedValue([])
        };
        mocks.redisPipeline.mockReturnValue(pipe);
        mocks.redisEval.mockResolvedValue(['art00001', '4']);
        mocks.articleQuery.mockRejectedValueOnce(new Error('db deadlock'));

        const flushed = await ArticleService.flushViewCounts();
        expect(flushed).toBe(0);
        expect(pipe.hincrby).toHaveBeenCalledWith('article:view_count_buffer', 'art00001', 4);
        expect(pipe.exec).toHaveBeenCalledTimes(1);
    });

    it('stopViewCountFlusher awaits an in-flight flush before running a final draining flush', async () => {
        const firstSqlGate = Promise.withResolvers<void>();
        mocks.redisEval
            .mockResolvedValueOnce(['art00001', '2'])
            .mockResolvedValueOnce(['art00002', '1']);
        mocks.articleQuery
            .mockImplementationOnce(() => firstSqlGate.promise)
            .mockResolvedValueOnce(undefined);

        const inFlight = ArticleService.flushViewCounts();
        let stopped = false;
        const stopPromise = ArticleService.stopViewCountFlusher().then(() => {
            stopped = true;
        });

        await Promise.resolve();
        expect(stopped).toBe(false);

        firstSqlGate.resolve();
        await Promise.all([inFlight, stopPromise]);
        expect(stopped).toBe(true);
        expect(mocks.articleQuery).toHaveBeenCalledTimes(2);
    });

    it('logs Redis drain failures and permits the next flush to retry', async () => {
        mocks.redisEval.mockRejectedValueOnce(new Error('Redis down'));
        expect(await ArticleService.flushViewCounts()).toBe(0);
        mocks.redisEval.mockResolvedValueOnce(['art00001', '2']);
        expect(await ArticleService.flushViewCounts()).toBe(1);
        expect(mocks.articleQuery).toHaveBeenCalledTimes(1);
        expect(mocks.loggerError).toHaveBeenCalled();
    });

    it('bypasses Redis for an explicit EntityManager and contains direct SQL errors', async () => {
        const execute = vi.fn().mockRejectedValue(new Error('DB down'));
        const builder: any = {};
        for (const method of ['update', 'set', 'where', 'andWhere']) {
            builder[method] = vi.fn().mockReturnValue(builder);
        }
        builder.execute = execute;
        const manager = {
            getRepository: () => ({
                metadata: { updateDateColumn: null },
                createQueryBuilder: () => builder
            })
        };
        await expect(
            ArticleService.incrementViewCount('art00001', manager as any)
        ).resolves.toBeUndefined();
        expect(mocks.redisHincrby).not.toHaveBeenCalled();
        expect(execute).toHaveBeenCalledOnce();
        expect(mocks.loggerError).toHaveBeenCalled();
    });
});

describe('RegisteredUserService bearer token caching and eviction', () => {
    let redisStore: Map<string, string>;

    beforeEach(() => {
        vi.clearAllMocks();
        redisStore = new Map();
        mocks.redisMget.mockImplementation(async (...keys: string[]) =>
            keys.map(key => redisStore.get(key) ?? null)
        );
        mocks.redisDel.mockImplementation(async (...keys: string[]) => {
            let deleted = 0;
            for (const key of keys) {
                if (redisStore.delete(key)) deleted += 1;
            }
            return deleted;
        });
        mocks.redisEval.mockImplementation(
            async (
                script: string,
                _numKeys: number,
                cacheKey: string,
                verKey: string,
                ...args: string[]
            ) => {
                if (script.includes("redis.call('INCR', KEYS[2])")) {
                    const nextVer = String(Number(redisStore.get(verKey) ?? '0') + 1);
                    redisStore.set(verKey, nextVer);
                    if (args[0] === '__revoked__') {
                        redisStore.set(cacheKey, '__revoked__');
                    } else {
                        redisStore.delete(cacheKey);
                    }
                    return 1;
                }
                const currentVer = redisStore.get(verKey) ?? '0';
                if (currentVer === args[0] && !redisStore.has(cacheKey)) {
                    redisStore.set(cacheKey, args[1]);
                    return 1;
                }
                return 0;
            }
        );
    });

    it('caches exact-match principals with version guard, rejects case variants, and revokes via sentinel', async () => {
        const token = 'abcdef0123456789abcdef0123456789';
        const hash = crypto.createHash('sha256').update(token).digest('hex');
        const expectedKey = `auth:token:${hash}`;

        mocks.registeredUserFindOne.mockResolvedValueOnce({
            id: 7,
            role: 1,
            luoguUid: 12345,
            token
        });
        const first = await RegisteredUserService.validateBearerToken(token);
        expect(first).toEqual({ id: 7, role: 1, luoguUid: 12345 });
        expect(redisStore.get(expectedKey)).toBe(JSON.stringify(first));

        const cached = await RegisteredUserService.validateBearerToken(token);
        expect(cached).toEqual(first);
        expect(mocks.registeredUserFindOne).toHaveBeenCalledTimes(1);

        mocks.registeredUserFindOne.mockResolvedValueOnce({
            id: 7,
            role: 1,
            luoguUid: 12345,
            token
        });
        const uppercaseVariant = await RegisteredUserService.validateBearerToken(
            token.toUpperCase()
        );
        expect(uppercaseVariant).toBeNull();
        const upperHash = crypto.createHash('sha256').update(token.toUpperCase()).digest('hex');
        expect(redisStore.has(`auth:token:${upperHash}`)).toBe(false);

        mocks.registeredUserFindOne.mockResolvedValueOnce({ id: 7, token });
        await RegisteredUserService.revokeToken(7);
        expect(mocks.registeredUserUpdate).toHaveBeenCalledWith({ id: 7 }, { token: null });
        expect(redisStore.get(expectedKey)).toBe('__revoked__');

        const revoked = await RegisteredUserService.validateBearerToken(token);
        expect(revoked).toBeNull();
        expect(mocks.registeredUserFindOne).toHaveBeenCalledTimes(3);
    });

    it('prevents an in-flight cache miss from backfilling a stale role after updateRole', async () => {
        const token = '11223344556677889900aabbccddeeff';
        const hash = crypto.createHash('sha256').update(token).digest('hex');
        const expectedKey = `auth:token:${hash}`;
        const dbGate = Promise.withResolvers<void>();

        mocks.registeredUserFindOne
            .mockImplementationOnce(async () => {
                await dbGate.promise;
                return { id: 9, role: -1, luoguUid: 42, token };
            })
            .mockResolvedValueOnce({
                id: 9,
                role: -1,
                luoguUid: 42,
                token,
                save: vi.fn().mockResolvedValue({ id: 9, role: 0, luoguUid: 42, token })
            })
            .mockResolvedValueOnce({ id: 9, role: 0, luoguUid: 42, token });

        const inFlightRead = RegisteredUserService.validateBearerToken(token);
        await Promise.resolve();
        await RegisteredUserService.updateRole(9, 0);

        dbGate.resolve();
        await inFlightRead;

        expect(redisStore.has(expectedKey)).toBe(false);

        const nextRead = await RegisteredUserService.validateBearerToken(token);
        expect(nextRead).toEqual({ id: 9, role: 0, luoguUid: 42 });
    });

    it('does not query empty tokens or cache unknown and trailing-space token variants', async () => {
        expect(await RegisteredUserService.validateBearerToken('')).toBeNull();
        expect(mocks.redisMget).not.toHaveBeenCalled();
        expect(mocks.registeredUserFindOne).not.toHaveBeenCalled();
        mocks.registeredUserFindOne.mockResolvedValueOnce(null).mockResolvedValueOnce({
            id: 1,
            role: 1,
            luoguUid: 42,
            token: 'exact-token'
        });
        expect(await RegisteredUserService.validateBearerToken('unknown')).toBeNull();
        expect(await RegisteredUserService.validateBearerToken('exact-token ')).toBeNull();
        expect(mocks.redisEval).not.toHaveBeenCalled();
    });

    it('falls back to SQL after Redis read failure without attempting unsafe cache fill', async () => {
        mocks.redisMget.mockRejectedValueOnce(new Error('Redis down'));
        mocks.registeredUserFindOne.mockResolvedValueOnce({
            id: 1,
            role: 3,
            luoguUid: 42,
            token: 'exact'
        });
        expect(await RegisteredUserService.validateBearerToken('exact')).toEqual({
            id: 1,
            role: 1,
            luoguUid: 42
        });
        expect(mocks.redisEval).not.toHaveBeenCalled();
    });

    it('preserves a successful validation when cache filling fails', async () => {
        mocks.registeredUserFindOne.mockResolvedValueOnce({
            id: 1,
            role: 1,
            luoguUid: 42,
            token: 'exact'
        });
        mocks.redisEval.mockRejectedValueOnce(new Error('Redis write down'));
        expect(await RegisteredUserService.validateBearerToken('exact')).toMatchObject({
            id: 1,
            role: 1
        });
        expect(mocks.loggerError).toHaveBeenCalled();
    });
});

describe('QueueStatsBroadcaster lifecycle without timer or listener leaks', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        QueueStatsBroadcaster.reset();
        mocks.getQueueStats.mockResolvedValue({ generatedAt: 'now', queuePoolSize: 5, queues: [] });
    });

    afterEach(() => {
        QueueStatsBroadcaster.reset();
        vi.useRealTimers();
    });

    it('prevents overlapping ticks and stops polling after the last subscriber leaves', async () => {
        vi.useFakeTimers();
        const socket = new EventEmitter() as unknown as Socket;
        await QueueStatsBroadcaster.handleJoin(socket);
        const gate = Promise.withResolvers<any>();
        mocks.getQueueStats.mockImplementationOnce(() => gate.promise);
        await vi.advanceTimersByTimeAsync(6000);
        expect(mocks.getQueueStats).toHaveBeenCalledTimes(2);
        gate.resolve({ generatedAt: 'tick', queues: [] });
        await Promise.resolve();
        await Promise.resolve();
        expect(mocks.emitToRoom).toHaveBeenCalledOnce();
        socket.emit('leave', QUEUE_STATS_ROOM);
        await vi.advanceTimersByTimeAsync(6000);
        expect(mocks.getQueueStats).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('contains initial stats errors and still cleans up on disconnect', async () => {
        const socket = new EventEmitter() as unknown as Socket;
        mocks.getQueueStats.mockRejectedValueOnce(new Error('Queue down'));
        await expect(QueueStatsBroadcaster.handleJoin(socket)).resolves.toBeUndefined();
        expect(mocks.loggerError).toHaveBeenCalled();
        socket.emit('disconnect');
        expect(QueueStatsBroadcaster.getSubscriberCount()).toBe(0);
    });

    it('stops broadcasting and cleans up listeners when client leaves stats:queues or disconnects', async () => {
        const fakeSocket = new EventEmitter() as unknown as Socket & {
            emitted: Array<[string, unknown]>;
        };
        fakeSocket.emitted = [];
        const originalEmit = EventEmitter.prototype.emit.bind(fakeSocket);
        (fakeSocket as unknown as { emit: (event: string, ...args: unknown[]) => boolean }).emit = (
            event: string,
            ...args: unknown[]
        ) => {
            fakeSocket.emitted.push([event, args[0]]);
            return originalEmit(event, ...args);
        };

        await QueueStatsBroadcaster.handleJoin(fakeSocket);
        await QueueStatsBroadcaster.handleJoin(fakeSocket);
        expect(QueueStatsBroadcaster.getSubscriberCount()).toBe(1);
        expect(fakeSocket.emitted.some(([event]) => event === QUEUE_STATS_EVENT)).toBe(true);

        originalEmit('leave', 'article_12345');
        expect(QueueStatsBroadcaster.getSubscriberCount()).toBe(1);

        originalEmit('leave', QUEUE_STATS_ROOM);
        expect(QueueStatsBroadcaster.getSubscriberCount()).toBe(0);
        expect(fakeSocket.listenerCount('disconnect')).toBe(0);
        expect(fakeSocket.listenerCount('leave')).toBe(0);

        await QueueStatsBroadcaster.handleJoin(fakeSocket);
        expect(QueueStatsBroadcaster.getSubscriberCount()).toBe(1);
        originalEmit('disconnect');
        expect(QueueStatsBroadcaster.getSubscriberCount()).toBe(0);
        expect(fakeSocket.listenerCount('leave')).toBe(0);
    });
});

describe('UserService.upsertLuoguUsers bulk inline upsert', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.userUpsert.mockResolvedValue(undefined);
        mocks.redisDel.mockResolvedValue(1);
    });

    it('deduplicates by id, partitions badge-updating from badge-omitting rows, and evicts cache once', async () => {
        await UserService.upsertLuoguUsers([
            { id: 1, name: 'Old', color: 'Red' as any, ccfLevel: 7, xcpcLevel: 0, badge: 'NOI' },
            { id: 2, name: 'B', color: 'Blue' as any, ccfLevel: 0, xcpcLevel: 0 },
            { id: 1, name: 'New', color: 'Red' as any, ccfLevel: 8, xcpcLevel: 0 },
            { id: 3, name: 'C', color: 'Green' as any, ccfLevel: 3, xcpcLevel: 0, badge: null }
        ]);

        expect(mocks.userUpsert).toHaveBeenCalledTimes(2);
        const [withBadgeRows] = mocks.userUpsert.mock.calls[0];
        const [withoutBadgeRows] = mocks.userUpsert.mock.calls[1];
        expect(withBadgeRows.map((r: { id: number }) => r.id)).toEqual([1, 3]);
        expect(withBadgeRows[0].name).toBe('New');
        expect(withBadgeRows[0].badge).toBe('NOI');
        expect(withBadgeRows[1].badge).toBeNull();
        expect(withoutBadgeRows.map((r: { id: number }) => r.id)).toEqual([2]);
        expect('badge' in withoutBadgeRows[0]).toBe(false);
        expect(mocks.redisDel).toHaveBeenCalledWith(
            'user:1',
            'user:public:1',
            'user:2',
            'user:public:2',
            'user:3',
            'user:public:3'
        );
    });

    it('chunks large inputs, preserves explicit clears, and validates before writing', async () => {
        await UserService.upsertLuoguUsers([]);
        expect(mocks.userUpsert).not.toHaveBeenCalled();
        await expect(
            UserService.upsertLuoguUsers([{ id: 1 }, { name: 'Missing ID' }])
        ).rejects.toThrow('User ID is required');
        expect(mocks.userUpsert).not.toHaveBeenCalled();
        await UserService.upsertLuoguUsers(
            Array.from({ length: 201 }, (_, index) => ({
                id: index + 1,
                name: 'User',
                color: 'Blue' as any,
                badge: null
            }))
        );
        expect(mocks.userUpsert.mock.calls.map(([rows]) => rows.length)).toEqual([100, 100, 1]);
        expect(mocks.userUpsert.mock.calls[0][0][0].badge).toBeNull();
        expect(mocks.redisDel).toHaveBeenCalledTimes(1);
    });
});
