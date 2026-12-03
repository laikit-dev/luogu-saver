import Router from 'koa-router';
import { Context, DefaultState } from 'koa';
import { requiresRole } from '@/middlewares/authorization';
import { isValidUserRole, normalizeUserRole, UserRole } from '@/shared/permission';
import { WORKFLOW_PRIORITY } from '@/shared/constants';
import { RegisteredUser } from '@/entities/registered-user';
import { WorkflowService } from '@/services/workflow.service';
import { RegisteredUserService } from '@/services/registered-user.service';
import { AnnouncementService } from '@/services/announcement.service';
import { SiteNotificationService } from '@/services/site-notification.service';
import { AdvertisementService } from '@/services/advertisement.service';
import { DeletionRequestService } from '@/services/deletion-request.service';

const router = new Router<DefaultState, Context>({ prefix: '/admin' });

function triggerRebuild(
    template: string,
    defaults: { batchSize: number; concurrency?: number },
    priority: number
) {
    return async (ctx: Context) => {
        const { batchSize, concurrency } = (ctx.request.body || {}) as {
            batchSize?: number;
            concurrency?: number;
        };
        const params: Record<string, number> = { batchSize: batchSize || defaults.batchSize };
        if (defaults.concurrency !== undefined) {
            params.concurrency = concurrency || defaults.concurrency;
        }
        ctx.success(
            await WorkflowService.createWorkflowFromTemplate(template, params, { priority })
        );
    };
}

function handleDeletionReview(
    action: (id: number, reviewerId: number, comment?: unknown) => Promise<unknown>
) {
    return async (ctx: Context) => {
        const id = Number(ctx.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            ctx.fail(400, 'Valid id is required');
            return;
        }

        const { comment } = (ctx.request.body || {}) as { comment?: unknown };
        ctx.success(await action(id, ctx.user.id, comment));
    };
}

router.get('/users', requiresRole(UserRole.ADMIN), async (ctx: Context) => {
    const users = await RegisteredUser.find({
        select: ['id', 'luoguUid', 'name', 'avatarUrl', 'createdAt', 'updatedAt', 'role'],
        order: { createdAt: 'DESC' }
    });

    ctx.success(
        users.map(user => ({
            id: user.id,
            luoguUid: user.luoguUid,
            name: user.name,
            avatarUrl: user.avatarUrl,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
            role: normalizeUserRole(user.role)
        }))
    );
});

router.patch('/users/:uid/role', requiresRole(UserRole.ADMIN), async (ctx: Context) => {
    const uid = Number(ctx.params.uid);
    const { role } = ctx.request.body as { role?: unknown };

    if (!Number.isInteger(uid) || uid <= 0) {
        ctx.fail(400, 'Valid uid is required');
        return;
    }

    if (!isValidUserRole(role)) {
        ctx.fail(400, 'Valid role is required');
        return;
    }

    if (uid === ctx.user.id) {
        ctx.fail(400, 'Cannot change your own role');
        return;
    }

    const updated = await RegisteredUserService.updateRole(uid, role);
    if (!updated) {
        ctx.fail(404, 'Registered user not found');
        return;
    }

    ctx.success({ uid, role });
});

router.post(
    '/search/reindex',
    requiresRole(UserRole.ADMIN),
    triggerRebuild('search-reindex-pipeline', { batchSize: 100 }, WORKFLOW_PRIORITY.AUTHENTICATED)
);

router.post(
    '/articles/summary/rebuild',
    requiresRole(UserRole.ADMIN),
    triggerRebuild(
        'article-summary-rebuild-pipeline',
        { batchSize: 20, concurrency: 5 },
        WORKFLOW_PRIORITY.AUTHENTICATED
    )
);

router.post(
    '/articles/embedding/rebuild',
    requiresRole(UserRole.ADMIN),
    triggerRebuild(
        'article-embedding-rebuild-pipeline',
        { batchSize: 20, concurrency: 5 },
        WORKFLOW_PRIORITY.LOW
    )
);

router.get('/announcement', requiresRole(UserRole.MODERATOR), async (ctx: Context) => {
    const announcement = await AnnouncementService.getAdminAnnouncement();
    ctx.success(announcement);
});

router.put('/announcement', requiresRole(UserRole.MODERATOR), async (ctx: Context) => {
    const announcement = await AnnouncementService.updateAnnouncement(ctx.request.body || {});
    ctx.success(announcement);
});

router.get('/notifications', requiresRole(UserRole.MODERATOR), async (ctx: Context) => {
    const notifications = await SiteNotificationService.getAdminNotifications();
    ctx.success({ notifications });
});

router.put('/notifications', requiresRole(UserRole.MODERATOR), async (ctx: Context) => {
    const notifications = await SiteNotificationService.replaceAdminNotifications(
        ctx.request.body || {}
    );
    ctx.success({ notifications });
});

router.get('/advertisements', requiresRole(UserRole.MODERATOR), async (ctx: Context) => {
    const advertisements = await AdvertisementService.getAdminAdvertisements();
    ctx.success({ advertisements });
});

router.put('/advertisements', requiresRole(UserRole.MODERATOR), async (ctx: Context) => {
    const advertisements = await AdvertisementService.replaceAdminAdvertisements(
        ctx.request.body || {}
    );
    ctx.success({ advertisements });
});

router.get('/deletion-requests', requiresRole(UserRole.MODERATOR), async (ctx: Context) => {
    const result = await DeletionRequestService.listAdminRequests(
        ctx.query.status ?? 'pending',
        ctx.query.page,
        ctx.query.pageSize
    );
    ctx.success(result);
});

router.post(
    '/deletion-requests/:id/approve',
    requiresRole(UserRole.MODERATOR),
    handleDeletionReview((id, reviewerId, comment) =>
        DeletionRequestService.approveRequest(id, reviewerId, comment)
    )
);

router.post(
    '/deletion-requests/:id/reject',
    requiresRole(UserRole.MODERATOR),
    handleDeletionReview((id, reviewerId, comment) =>
        DeletionRequestService.rejectRequest(id, reviewerId, comment)
    )
);

router.post('/articles/:id/restore', requiresRole(UserRole.MODERATOR), async (ctx: Context) => {
    const result = await DeletionRequestService.restoreArticle(ctx.params.id);
    ctx.success(result);
});

router.post('/pastes/:id/restore', requiresRole(UserRole.MODERATOR), async (ctx: Context) => {
    const result = await DeletionRequestService.restorePaste(ctx.params.id);
    ctx.success(result);
});

export default router;
