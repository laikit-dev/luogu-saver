import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getTaskById: vi.fn(),
    fail: vi.fn(),
    success: vi.fn()
}));

vi.mock('koa-router', () => ({
    default: class {
        get(path: string, handler: (ctx: any) => Promise<void>) {
            routes.set(path, handler);
        }
        post() {}
    }
}));

vi.mock('@/middlewares/authorization', () => ({
    requiresRole: () => async (_ctx: unknown, next: () => Promise<void>) => {
        await next();
    }
}));

vi.mock('@/services/task.service', () => ({
    TaskService: { getTaskById: mocks.getTaskById }
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

const routes = new Map<string, (ctx: any) => Promise<void>>();
await import('../src/routers/task.router');

const queryTask = async () => {
    const handler = routes.get('/query/:id');
    if (!handler) throw new Error('Task query handler not registered');
    await handler({
        params: { id: 'task-1' },
        fail: mocks.fail,
        success: mocks.success
    });
};

const savedTask = (overrides: Record<string, unknown> = {}) => ({
    id: 'task-1',
    type: 'read',
    status: 2,
    info: 'done',
    workflowId: 'workflow-1',
    taskName: 'read-text',
    priority: 0,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:01Z'),
    payload: {
        metadata: { note: 'private note', text: 'private input', nested: { secret: 'opaque' } }
    },
    result: {
        __result: { data: { text: 'private input', summary: 'safe summary' } },
        __name: 'read-text'
    },
    unexpectedDatabaseField: 'private database field',
    ...overrides
});

describe('GET /task/query/:id', () => {
    beforeEach(() => {
        mocks.getTaskById.mockReset();
        mocks.fail.mockReset();
        mocks.success.mockReset();
    });

    it('returns only public task fields and filters result without changing the persisted task', async () => {
        const task = savedTask();
        const snapshot = JSON.parse(JSON.stringify(task));
        mocks.getTaskById.mockResolvedValue(task);

        await queryTask();

        expect(mocks.fail).not.toHaveBeenCalled();
        expect(mocks.success).toHaveBeenCalledOnce();
        const response = mocks.success.mock.calls[0][0];
        expect(response).toEqual({
            id: 'task-1',
            type: 'read',
            status: 2,
            info: 'done',
            workflowId: 'workflow-1',
            taskName: 'read-text',
            priority: 0,
            createdAt: task.createdAt,
            updatedAt: task.updatedAt,
            result: { __result: { data: { summary: 'safe summary' } }, __name: 'read-text' }
        });
        expect(response).not.toHaveProperty('payload');
        expect(response).not.toHaveProperty('unexpectedDatabaseField');
        expect(JSON.parse(JSON.stringify(task))).toEqual(snapshot);
    });

    it('filters result arrays and returns null when a pending task has no result', async () => {
        mocks.getTaskById
            .mockResolvedValueOnce(
                savedTask({
                    result: { __result: { items: [{ note: 'public extra', content: 'private' }] } }
                })
            )
            .mockResolvedValueOnce(savedTask({ result: null }));

        await queryTask();
        await queryTask();

        expect(mocks.success.mock.calls[0][0].result).toEqual({
            __result: { items: [{ note: 'public extra' }] }
        });
        expect(mocks.success.mock.calls[1][0].result).toBeNull();
    });

    it('returns the original 404 when the task does not exist', async () => {
        mocks.getTaskById.mockResolvedValue(null);

        await queryTask();

        expect(mocks.success).not.toHaveBeenCalled();
        expect(mocks.fail).toHaveBeenCalledWith(404, 'Task not found');
    });
});
