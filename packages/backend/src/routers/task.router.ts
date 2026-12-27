import Router from 'koa-router';
import { Context, DefaultState } from 'koa';
import { TaskService } from '@/services/task.service';
import { logger } from '@/lib/logger';
import { TaskType } from '@/shared/task';
import { requiresRole } from '@/middlewares/authorization';
import { UserRole } from '@/shared/permission';
import { sanitizePublicTaskResult } from '@/utils/task-result-sanitizer';
import { backendMsg } from '@/shared/message-keys';

const router = new Router<DefaultState, Context>({ prefix: '/task' });

router.post('/create', requiresRole(UserRole.ADMIN), async (ctx: Context) => {
    const { type, payload } = ctx.request.body as {
        type?: TaskType;
        payload?: any;
    };
    const target = payload.target;
    if (typeof type !== 'string' || typeof target !== 'string' || typeof payload !== 'object') {
        ctx.fail(400, backendMsg('task.invalidRequestBody'));
        return;
    }
    if (!type || !target || !payload) {
        ctx.fail(400, backendMsg('task.typeAndPayloadRequired'));
        return;
    }
    if (!Object.values(TaskType).includes(type as TaskType)) {
        ctx.fail(400, backendMsg('task.invalidType'));
        return;
    }
    try {
        const task = await TaskService.createTask(type, payload);
        await TaskService.dispatchTask(task.id);
        ctx.success({ taskId: task.id });
    } catch (error) {
        logger.error({ error }, 'Failed to create task');
        ctx.fail(500, backendMsg('task.createFailed'));
    }
});

router.get('/query/:id', async (ctx: Context) => {
    const taskId = ctx.params.id;
    try {
        const task = await TaskService.getTaskById(taskId);
        if (!task) {
            ctx.fail(404, backendMsg('task.notFound'));
            return;
        }
        ctx.success({
            ...task,
            result: sanitizePublicTaskResult(task.result)
        });
    } catch (error) {
        logger.error({ error }, 'Failed to get task status');
        ctx.fail(500, backendMsg('task.statusRetrieveFailed'));
    }
});

export default router;
