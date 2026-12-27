import Router from 'koa-router';
import { Context, DefaultState } from 'koa';
import { config } from '@/config';
import { AuthService, type StoredOAuthState } from '@/services/auth.service';
import { RegisteredUserService } from '@/services/registered-user.service';
import { normalizeUserRole } from '@/shared/permission';
import { logger } from '@/lib/logger';
import { backendMsg } from '@/shared/message-keys';

const router = new Router<DefaultState, Context>({ prefix: '/auth' });

function getFrontendCallbackUrl(
    frontendOrigin: string,
    params: Record<string, string | number | undefined>
) {
    const template = new URL(config.auth.cpOAuth.frontendRedirectUri, 'http://localhost');
    const callbackUrl = new URL(frontendOrigin);
    callbackUrl.pathname = template.pathname;
    callbackUrl.search = template.search;
    callbackUrl.hash = template.hash;
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined) callbackUrl.searchParams.set(key, String(value));
    }
    return callbackUrl.toString();
}

router.get('/cp/login', async (ctx: Context) => {
    const frontendOrigin = ctx.query.frontendOrigin;
    if (!AuthService.isAllowedFrontendOrigin(frontendOrigin)) {
        ctx.fail(400, backendMsg('auth.invalidFrontendOrigin'));
        return;
    }

    try {
        ctx.redirect(await AuthService.createAuthorizationUrl(ctx.query.redirect, frontendOrigin));
    } catch (error) {
        logger.error({ error }, 'Failed to create CP OAuth authorization URL');
        ctx.fail(500, error instanceof Error ? error.message : backendMsg('auth.startLoginFailed'));
    }
});

router.get('/cp/callback', async (ctx: Context) => {
    const state = ctx.query.state;
    if (typeof state !== 'string' || !state) {
        ctx.fail(400, backendMsg('auth.missingOAuthState'));
        return;
    }

    let storedState: StoredOAuthState | null;
    try {
        storedState = await AuthService.consumeState(state);
    } catch (error) {
        logger.error({ error }, 'Failed to consume CP OAuth state');
        ctx.fail(500, backendMsg('auth.completeLoginFailed'));
        return;
    }

    if (!storedState) {
        ctx.fail(400, backendMsg('auth.invalidOAuthState'));
        return;
    }

    const { frontendOrigin, redirect, codeVerifier } = storedState;
    const error = ctx.query.error;
    if (typeof error === 'string' && error) {
        const description = ctx.query.error_description;
        ctx.redirect(
            getFrontendCallbackUrl(frontendOrigin, {
                error,
                message: typeof description === 'string' && description ? description : error
            })
        );
        return;
    }

    const code = ctx.query.code;
    if (error !== undefined || typeof code !== 'string' || !code) {
        ctx.redirect(getFrontendCallbackUrl(frontendOrigin, { error: 'invalid_request' }));
        return;
    }

    try {
        const result = await AuthService.completeCpOAuthLogin(code, codeVerifier);
        const exchangeCode = await AuthService.createExchangeCode({
            token: result.token,
            uid: result.uid,
            role: result.role,
            frontendOrigin
        });
        ctx.redirect(
            getFrontendCallbackUrl(frontendOrigin, {
                code: exchangeCode,
                redirect
            })
        );
    } catch (callbackError) {
        logger.error({ callbackError }, 'Failed to complete CP OAuth login');
        const rawCode =
            typeof callbackError === 'object' &&
            callbackError !== null &&
            'callbackCode' in callbackError
                ? callbackError.callbackCode
                : undefined;
        const errorCode =
            rawCode === 'luogu_account_not_linked' || rawCode === 'luogu_account_already_bound'
                ? rawCode
                : 'login_failed';
        ctx.redirect(
            getFrontendCallbackUrl(frontendOrigin, {
                error: errorCode,
                message:
                    callbackError instanceof Error
                        ? callbackError.message
                        : 'Failed to complete CP OAuth login'
            })
        );
    }
});

router.post('/cp/exchange', async (ctx: Context) => {
    const body = (ctx.request.body || {}) as { code?: unknown };
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!code) {
        ctx.fail(400, backendMsg('auth.missingExchangeCode'));
        return;
    }

    let stored;
    try {
        stored = await AuthService.consumeExchangeCode(code);
    } catch (error) {
        logger.error({ error }, 'Failed to consume CP OAuth exchange code');
        ctx.fail(500, backendMsg('auth.completeLoginFailed'));
        return;
    }

    if (!stored) {
        ctx.fail(400, backendMsg('auth.invalidExchangeCode'));
        return;
    }

    const requestOrigin = ctx.headers.origin;
    if (typeof requestOrigin === 'string' && requestOrigin !== stored.frontendOrigin) {
        ctx.fail(403, backendMsg('auth.originMismatch'));
        return;
    }
    const registeredUser = await RegisteredUserService.getById(stored.uid);
    ctx.success({
        token: stored.token,
        uid: stored.uid,
        role: normalizeUserRole(stored.role),
        registeredUser: RegisteredUserService.sanitizeForClient(registeredUser)
    });
});

router.get('/me', async (ctx: Context) => {
    if (!ctx.user || ctx.user.id === undefined) {
        ctx.fail(401, backendMsg('auth.unauthorized'));
        return;
    }

    const registeredUser = await RegisteredUserService.getById(ctx.user.id);
    ctx.success({
        uid: ctx.user.id,
        role: normalizeUserRole(ctx.user.role),
        registeredUser: RegisteredUserService.sanitizeForClient(registeredUser)
    });
});

router.post('/logout', async (ctx: Context) => {
    if (!ctx.user || ctx.user.id === undefined) {
        ctx.fail(401, backendMsg('auth.unauthorized'));
        return;
    }

    await RegisteredUserService.revokeToken(ctx.user.id);
    ctx.success({ loggedOut: true });
});

router.post('/whats-new/dismiss', async (ctx: Context) => {
    if (!ctx.user || ctx.user.id === undefined) {
        ctx.fail(401, backendMsg('auth.unauthorized'));
        return;
    }

    const body = (ctx.request.body || {}) as { releaseId?: unknown };
    const releaseId = typeof body.releaseId === 'string' ? body.releaseId.trim() : '';
    if (!releaseId || releaseId.length > 64) {
        ctx.fail(400, backendMsg('auth.invalidReleaseId'));
        return;
    }

    await RegisteredUserService.updateDismissedWhatsNewReleaseId(ctx.user.id, releaseId);
    ctx.success({ dismissedWhatsNewReleaseId: releaseId });
});

export default router;
