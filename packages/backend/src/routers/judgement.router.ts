import Router from 'koa-router';
import { Context, DefaultState } from 'koa';
import { JudgementService } from '@/services/judgement.service';
import {
    JudgementQueryError,
    parseJudgementPagination,
    parseJudgementQuery
} from './helpers/judgement-query.helper';

const router = new Router<DefaultState, Context>({ prefix: '/judgement' });

router.get('/', async (ctx: Context) => {
    try {
        const query = parseJudgementQuery(ctx.query);
        const cachedJson = await JudgementService.listResponseJson(query);
        if (cachedJson) {
            ctx.successJson(cachedJson);
            return;
        }
        ctx.success(await JudgementService.list(query));
    } catch (error) {
        if (!(error instanceof JudgementQueryError)) throw error;
        ctx.fail(error.status, error.message);
    }
});

router.get('/logs', async (ctx: Context) => {
    try {
        ctx.success(await JudgementService.listLogs(parseJudgementPagination(ctx.query)));
    } catch (error) {
        if (!(error instanceof JudgementQueryError)) throw error;
        ctx.fail(error.status, error.message);
    }
});

router.get('/stats', async (ctx: Context) => {
    ctx.successJson(await JudgementService.statsResponseJson());
});

export default router;
