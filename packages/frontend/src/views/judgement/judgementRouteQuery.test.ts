import { describe, expect, it } from 'vitest';
import { parseQuery, stringifyQuery } from 'vue-router';
import { readJudgementRoute, writeJudgementRoute } from './judgementRouteQuery.ts';

describe('judgement URLs', () => {
    it('round-trips applied filters and pagination', () => {
        const state = {
            filters: {
                reason: '违规头像 + emoji 🐈',
                name: 'Example_User',
                uid: [456],
                start_time: 1798620000,
                end_time: 1798706400,
                rev_perm: [1, 2],
                add_perm: [4]
            },
            page: 3,
            limit: 20
        };

        const query = writeJudgementRoute(state);
        expect(query).not.toHaveProperty('view');
        expect(readJudgementRoute(parseQuery(stringifyQuery(query)))).toEqual(state);
    });

    it.each(['card', 'table'] as const)('preserves a manual %s override', view => {
        const state = readJudgementRoute({ reason: '违规', view, no_perm: '1' });
        expect(writeJudgementRoute({ ...state, page: 2 })).toEqual({
            reason: '违规',
            view,
            no_perm: '1',
            page: '2'
        });
    });

    it('omits defaults and ignores unsupported or ambiguous view overrides', () => {
        expect(writeJudgementRoute(readJudgementRoute({}))).toEqual({});
        expect(writeJudgementRoute(readJudgementRoute({ view: 'grid' }))).toEqual({});
        expect(writeJudgementRoute(readJudgementRoute({ view: ['card', 'table'] }))).toEqual({});
    });
});
