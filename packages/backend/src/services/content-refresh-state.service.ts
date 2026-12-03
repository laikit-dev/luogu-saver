import { emitToRoom } from '@/lib/socket';
import { SaveTarget, TaskType } from '@/shared/task';

export const CONTENT_REFRESH_STALE_TTL_MS = 15 * 60 * 1000;

export type ContentRefreshTarget =
    | SaveTarget.ARTICLE
    | SaveTarget.COMMENTS
    | SaveTarget.PASTE
    | SaveTarget.PROFILE;

export interface ContentRefreshStatePayload {
    refreshing: boolean;
    activeCount: number;
}

export interface RoomReplayEvent {
    event: string;
    state: ContentRefreshStatePayload;
}

const TARGET_CONFIG: Record<
    ContentRefreshTarget,
    { prefix: string; event: (id: string) => string }
> = {
    [SaveTarget.ARTICLE]: { prefix: 'article', event: id => `article:${id}:refresh-state` },
    [SaveTarget.COMMENTS]: {
        prefix: 'article',
        event: id => `article:${id}:comments-refresh-state`
    },
    [SaveTarget.PASTE]: { prefix: 'paste', event: id => `paste:${id}:refresh-state` },
    [SaveTarget.PROFILE]: { prefix: 'user', event: id => `user:${id}:profile-refresh-state` }
};

const TARGET_ENTRIES = Object.entries(TARGET_CONFIG) as Array<
    [ContentRefreshTarget, (typeof TARGET_CONFIG)[ContentRefreshTarget]]
>;

const activeTasksByTarget = new Map<string, Map<string, number>>();
const GLOBAL_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const GLOBAL_SWEEP_MIN_TARGETS = 64;
let lastGlobalSweepAt = 0;

function pruneExpired(tasks: Map<string, number>, now: number): number {
    let pruned = 0;
    for (const [taskId, timestamp] of tasks) {
        if (now - timestamp > CONTENT_REFRESH_STALE_TTL_MS) {
            tasks.delete(taskId);
            pruned += 1;
        }
    }
    return pruned;
}

function pruneTarget(
    key: string,
    now: number
): { tasks: Map<string, number> | null; pruned: number } {
    const tasks = activeTasksByTarget.get(key);
    if (!tasks) return { tasks: null, pruned: 0 };
    const pruned = pruneExpired(tasks, now);
    if (tasks.size === 0) {
        activeTasksByTarget.delete(key);
        return { tasks: null, pruned };
    }
    return { tasks, pruned };
}

function maybeSweepExpiredTargets(now: number, excludeKey?: string): void {
    if (
        activeTasksByTarget.size < GLOBAL_SWEEP_MIN_TARGETS ||
        now - lastGlobalSweepAt < GLOBAL_SWEEP_INTERVAL_MS
    ) {
        return;
    }
    lastGlobalSweepAt = now;
    for (const key of activeTasksByTarget.keys()) {
        if (key !== excludeKey) pruneTarget(key, now);
    }
}

function resolveDescriptor(
    type: unknown,
    payload: { target?: unknown; targetId?: unknown } | null | undefined
) {
    if (type !== TaskType.SAVE || !payload) return null;
    const target = payload.target as ContentRefreshTarget | undefined;
    if (!target || !Object.prototype.hasOwnProperty.call(TARGET_CONFIG, target)) return null;
    const targetId = payload.targetId != null ? String(payload.targetId).trim() : '';
    if (!targetId) return null;
    const cfg = TARGET_CONFIG[target];
    return {
        key: `${target}:${targetId}`,
        room: `${cfg.prefix}_${targetId}`,
        event: cfg.event(targetId)
    };
}

function toPayload(activeCount: number): ContentRefreshStatePayload {
    return { refreshing: activeCount > 0, activeCount };
}

export class ContentRefreshStateService {
    static markActive(
        taskId: string | undefined | null,
        type: unknown,
        payload: { target?: unknown; targetId?: unknown } | null | undefined,
        now = Date.now()
    ) {
        this.transition(true, taskId, type, payload, now);
    }

    static markInactive(
        taskId: string | undefined | null,
        type: unknown,
        payload: { target?: unknown; targetId?: unknown } | null | undefined,
        now = Date.now()
    ) {
        this.transition(false, taskId, type, payload, now);
    }

    private static transition(
        active: boolean,
        taskId: string | undefined | null,
        type: unknown,
        payload: { target?: unknown; targetId?: unknown } | null | undefined,
        now: number
    ) {
        const normalizedTaskId = typeof taskId === 'string' ? taskId.trim() : '';
        if (!normalizedTaskId) return;
        const descriptor = resolveDescriptor(type, payload);
        if (!descriptor) return;

        if (active) {
            maybeSweepExpiredTargets(now, descriptor.key);
            let tasks = activeTasksByTarget.get(descriptor.key);
            if (!tasks) {
                tasks = new Map<string, number>();
                activeTasksByTarget.set(descriptor.key, tasks);
            }
            const pruned = pruneExpired(tasks, now);
            const existed = tasks.has(normalizedTaskId);
            tasks.set(normalizedTaskId, now);
            if (!existed || pruned > 0) {
                emitToRoom(descriptor.room, descriptor.event, toPayload(tasks.size));
            }
            return;
        }

        const tasks = activeTasksByTarget.get(descriptor.key);
        if (!tasks) return;
        const pruned = pruneExpired(tasks, now);
        const deleted = tasks.delete(normalizedTaskId);
        const remainingCount = tasks.size;
        if (remainingCount === 0) activeTasksByTarget.delete(descriptor.key);
        if (deleted || pruned > 0) {
            emitToRoom(descriptor.room, descriptor.event, toPayload(remainingCount));
        }
    }

    static getState(
        target: ContentRefreshTarget,
        targetId: string,
        now = Date.now()
    ): ContentRefreshStatePayload {
        const normalizedId = String(targetId || '').trim();
        if (!normalizedId) return toPayload(0);
        const { tasks } = pruneTarget(`${target}:${normalizedId}`, now);
        return toPayload(tasks?.size ?? 0);
    }

    static getRoomReplayEvents(room: string, now = Date.now()): RoomReplayEvent[] {
        const sep = room.indexOf('_');
        if (sep <= 0 || sep === room.length - 1) return [];
        const prefix = room.slice(0, sep);
        const id = room.slice(sep + 1);
        const events: RoomReplayEvent[] = [];
        for (const [target, cfg] of TARGET_ENTRIES) {
            if (cfg.prefix === prefix) {
                events.push({ event: cfg.event(id), state: this.getState(target, id, now) });
            }
        }
        return events;
    }

    static reset() {
        activeTasksByTarget.clear();
        lastGlobalSweepAt = 0;
    }
}
