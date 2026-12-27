import Router from 'koa-router';
import { Context, DefaultState } from 'koa';
import { WorkflowService } from '@/services/workflow.service';
import { logger } from '@/lib/logger';
import { checkWorkflowPermission, requiresRole } from '@/middlewares/authorization';
import { UserRole } from '@/shared/permission';
import { WORKFLOW_PRIORITY } from '@/shared/constants';
import { backendMsg } from '@/shared/message-keys';

const router = new Router<DefaultState, Context>({ prefix: '/workflow' });

router.post('/create', requiresRole(UserRole.ADMIN), async (ctx: Context) => {
    const flowDef = ctx.request.body as any;

    if (!flowDef) {
        ctx.fail(400, backendMsg('workflow.invalidFlowDefinition'));
        return;
    }

    try {
        const result = await WorkflowService.createWorkflow(flowDef, {
            priority: WORKFLOW_PRIORITY.AUTHENTICATED
        });
        ctx.success(result);
    } catch (error) {
        logger.error({ error }, 'Failed to create workflow');
        ctx.fail(500, error instanceof Error ? error.message : backendMsg('common.unknownError'));
    }
});

router.post('/create/template/:name', checkWorkflowPermission, async (ctx: Context) => {
    const { name } = ctx.params;
    const params = ctx.request.body;
    if (params && typeof params !== 'object') {
        ctx.fail(400, backendMsg('workflow.invalidParameters'));
        return;
    }

    if (!name) {
        ctx.fail(400, backendMsg('workflow.templateNameRequired'));
        return;
    }

    try {
        if (params && typeof params === 'object' && 'forceUpdate' in params) {
            delete params.forceUpdate;
        }
        const result = await WorkflowService.createWorkflowFromTemplate(name, params, {
            priority: ctx.user ? WORKFLOW_PRIORITY.AUTHENTICATED : WORKFLOW_PRIORITY.ANONYMOUS
        });
        ctx.success(result);
    } catch (error) {
        logger.error({ error, name }, 'Failed to create workflow from template');
        ctx.fail(500, error instanceof Error ? error.message : backendMsg('common.unknownError'));
    }
});

router.get('/query/:id', async (ctx: Context) => {
    const { id } = ctx.params;

    if (!id) {
        ctx.fail(400, backendMsg('workflow.idRequired'));
        return;
    }

    try {
        const workflow = await WorkflowService.getWorkflowById(id);
        if (!workflow) {
            ctx.fail(404, backendMsg('workflow.notFound'));
            return;
        }
        ctx.success(workflow);
    } catch (error) {
        logger.error({ error, id }, 'Failed to get workflow status');
        ctx.fail(500, error instanceof Error ? error.message : backendMsg('common.unknownError'));
    }
});

export default router;
