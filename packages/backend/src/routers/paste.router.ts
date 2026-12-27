import Router from 'koa-router';
import { Context, DefaultState } from 'koa';

const router = new Router<DefaultState, Context>({ prefix: '/paste' });

import { PasteService } from '@/services/paste.service';
import { hasRole, UserRole } from '@/shared/permission';
import { logger } from '@/lib/logger';
import { backendMsg } from '@/shared/message-keys';

router.get('/query/:id', async (ctx: Context) => {
    const pasteId = ctx.params.id;
    try {
        const paste = await PasteService.getPasteById(pasteId);
        if (!paste) {
            ctx.fail(404, backendMsg('paste.notFound'));
            return;
        }
        if (paste.deleted && !hasRole(ctx.user?.role, UserRole.MODERATOR)) {
            ctx.fail(403, paste.deleteReason || backendMsg('paste.deleted'));
            return;
        }
        ctx.success(paste);
    } catch (error) {
        logger.error({ error, pasteId }, 'Failed to retrieve paste');
        ctx.fail(500, backendMsg('paste.retrieveFailed'));
    }
});

router.get('/count', async (ctx: Context) => {
    try {
        const count = await PasteService.getPasteCount();
        ctx.success({ count });
    } catch (error) {
        logger.error({ error }, 'Failed to retrieve paste count');
        ctx.fail(500, backendMsg('paste.countRetrieveFailed'));
    }
});

export default router;
