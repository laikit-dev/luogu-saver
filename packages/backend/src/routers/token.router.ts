import Router from 'koa-router';
import { Context, DefaultState } from 'koa';
import { isValidUserRole, normalizeUserRole, UserRole } from '@/shared/permission';
import { VerificationService } from '@/services/verification.service';
import { requiresRole } from '@/middlewares/authorization';
import { RegisteredUser } from '@/entities/registered-user';
import { RegisteredUserService } from '@/services/registered-user.service';
import { backendMsg } from '@/shared/message-keys';

const router = new Router<DefaultState, Context>({ prefix: '/token' });

router.post('/verify', async (ctx: Context) => {
    const { uid } = ctx.request.body as any;

    if (!uid) {
        ctx.fail(400, backendMsg('token.uidRequired'));
        return;
    }

    const result = await VerificationService.prepareForLuogu(uid);
    ctx.success(result);
});

router.post('/create', async (ctx: Context) => {
    ctx.fail(410, backendMsg('token.movedToOAuth'));
});

router.post('/permission', requiresRole(UserRole.ADMIN), async (ctx: Context) => {
    const { uid, role } = ctx.request.body as { uid?: unknown; role?: unknown };
    const parsedUid = Number(uid);

    if (!Number.isInteger(parsedUid) || parsedUid <= 0 || !isValidUserRole(role)) {
        ctx.fail(400, backendMsg('token.validUidAndRoleRequired'));
        return;
    }

    if (parsedUid === ctx.user.id) {
        ctx.fail(400, backendMsg('admin.cannotChangeOwnRole'));
        return;
    }

    try {
        const registeredUser = await RegisteredUser.findOne({ where: { id: parsedUid } });
        if (!registeredUser) {
            ctx.fail(404, backendMsg('admin.registeredUserNotFound'));
            return;
        }

        await RegisteredUserService.updateRole(parsedUid, role);
        ctx.success({ uid: parsedUid, role });
    } catch (error) {
        ctx.fail(500, error instanceof Error ? error.message : backendMsg('common.unknownError'));
    }
});

router.get('/inspect', requiresRole(UserRole.USER), async (ctx: Context) => {
    try {
        const registeredUser = await RegisteredUser.findOne({ where: { id: ctx.user.id } });
        if (!registeredUser) {
            ctx.fail(404, backendMsg('admin.registeredUserNotFound'));
            return;
        }
        ctx.success({
            uid: registeredUser.id,
            role: normalizeUserRole(registeredUser.role),
            createdAt: registeredUser.createdAt
        });
    } catch (error) {
        ctx.fail(500, error instanceof Error ? error.message : backendMsg('common.unknownError'));
    }
});

export default router;
