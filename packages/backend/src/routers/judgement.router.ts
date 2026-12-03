import Router from 'koa-router';
import { Context, DefaultState } from 'koa';
import { JudgementService } from '@/services/judgement.service';
import {
    JudgementQueryError,
    parseJudgementPagination,
    parseJudgementQuery
} from './helpers/judgement-query.helper';

const router = new Router<DefaultState, Context>({ prefix: '/judgement' });

function handleValidated(run: (ctx: Context) => Promise<unknown>) {
    return async (ctx: Context) => {
        try {
            ctx.success(await run(ctx));
        } catch (error) {
            if (!(error instanceof JudgementQueryError)) throw error;
            ctx.fail(error.status, error.message);
        }
    };
}

router.get(
    '/',
    handleValidated(ctx => JudgementService.list(parseJudgementQuery(ctx.query)))
);

router.get(
    '/logs',
    handleValidated(ctx => JudgementService.listLogs(parseJudgementPagination(ctx.query)))
);

router.get('/stats', async (ctx: Context) => {
    ctx.success(await JudgementService.stats());
});

export default router;
