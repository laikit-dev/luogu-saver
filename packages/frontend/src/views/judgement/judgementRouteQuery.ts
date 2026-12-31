import type { LocationQuery } from 'vue-router';
import { serializeJudgementParams, type JudgementQueryParams } from '@/api/judgement-query.ts';

export const DEFAULT_JUDGEMENT_LIMIT = 50;

const UINT32_MAX = 0xffff_ffff;

export type JudgementFilters = Omit<JudgementQueryParams, 'page' | 'limit' | 'group'>;

interface JudgementRouteState {
    filters: JudgementFilters;
    page: number;
    limit: number;
    view?: 'card' | 'table';
}

export const JUDGEMENT_UID_HISTORY_STATE = 'judgementUidDrilldown';

function positiveInteger(value: unknown, max = Number.MAX_SAFE_INTEGER): number | undefined {
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return undefined;
    const parsed = Number(value);
    return parsed <= max ? parsed : undefined;
}

function permissionList(value: unknown): number[] | undefined {
    if (typeof value !== 'string') return undefined;
    const values = value.split(',').flatMap(entry => positiveInteger(entry, UINT32_MAX) ?? []);
    return values.length ? [...new Set(values)] : undefined;
}

export function readJudgementRoute(query: LocationQuery): JudgementRouteState {
    const uid = positiveInteger(query.uid, UINT32_MAX);
    const start = positiveInteger(query.start_time, UINT32_MAX);
    const end = positiveInteger(query.end_time, UINT32_MAX);
    const hasDateRange = start !== undefined && end !== undefined && start <= end;

    return {
        filters: {
            reason:
                typeof query.reason === 'string'
                    ? query.reason.trim().slice(0, 200) || undefined
                    : undefined,
            name:
                typeof query.name === 'string'
                    ? query.name.trim().slice(0, 100) || undefined
                    : undefined,
            uid: uid === undefined ? undefined : [uid],
            start_time: hasDateRange ? start : undefined,
            end_time: hasDateRange ? end : undefined,
            rev_perm: permissionList(query.rev_perm),
            add_perm: permissionList(query.add_perm),
            no_perm: query.no_perm === '1' ? 1 : undefined
        },
        page: positiveInteger(query.page) ?? 1,
        limit: positiveInteger(query.limit, 500) ?? DEFAULT_JUDGEMENT_LIMIT,
        view: query.view === 'card' || query.view === 'table' ? query.view : undefined
    };
}

export function writeJudgementRoute({ filters, page, limit, view }: JudgementRouteState) {
    const params = serializeJudgementParams({
        ...filters,
        name: filters.name || undefined,
        reason: filters.reason || undefined,
        page: page > 1 ? page : undefined,
        limit: limit !== DEFAULT_JUDGEMENT_LIMIT ? limit : undefined
    });
    const query = new URLSearchParams(params);
    if (view) query.set('view', view);
    return Object.fromEntries(query);
}
