import Router from 'koa-router';
import type { Context, DefaultState } from 'koa';
import { UserTimelineService } from '@/services/user-timeline.service';
import { LinkResolveService, parseResolveLinksBody } from '@/services/link-resolve.service';
import {
    parseArchiveUid,
    parseAuthorArticlesQuery,
    parseTimelineQuery
} from '@/utils/archive-query';
import { logger } from '@/lib/logger';
import { backendMsg, type BackendMessageKey } from '@/shared/message-keys';

const router = new Router<DefaultState, Context>({ prefix: '/archive' });

function failArchiveRead(ctx: Context, error: unknown, messageKey: BackendMessageKey): void {
    if (error instanceof Error && 'status' in error && error.status === 400) {
        ctx.fail(400, error.message);
        return;
    }
    const spec = backendMsg(messageKey);
    logger.error({ error }, messageKey);
    ctx.fail(500, spec);
}

router.get('/user/:uid/timeline', async (ctx: Context) => {
    try {
        const uid = parseArchiveUid(ctx.params.uid);
        const query = parseTimelineQuery(ctx.query);
        ctx.success(await UserTimelineService.listForUser(uid, query));
    } catch (error) {
        failArchiveRead(ctx, error, 'archive.timelineRetrieveFailed');
    }
});

router.get('/user/:uid/stats', async (ctx: Context) => {
    try {
        const uid = parseArchiveUid(ctx.params.uid);
        ctx.success(await UserTimelineService.statsForUser(uid));
    } catch (error) {
        failArchiveRead(ctx, error, 'archive.statsRetrieveFailed');
    }
});

router.get('/user/:uid/articles', async (ctx: Context) => {
    try {
        const uid = parseArchiveUid(ctx.params.uid);
        const query = parseAuthorArticlesQuery(ctx.query);
        ctx.success(await UserTimelineService.articlesForUser(uid, query));
    } catch (error) {
        failArchiveRead(ctx, error, 'archive.articlesRetrieveFailed');
    }
});

router.post('/resolve-links', async (ctx: Context) => {
    try {
        const input = parseResolveLinksBody(ctx.request.body);
        ctx.success(await LinkResolveService.resolve(input));
    } catch (error) {
        failArchiveRead(ctx, error, 'archive.resolveLinksFailed');
    }
});

export default router;
