import type { JudgementRecord } from '@/entities/judgement-record';
import type { JudgementPaginationQuery } from '@/services/judgement.service';

export function paginateJudgementCards(
    records: Pick<JudgementRecord, 'id' | 'reason' | 'revokedPermission' | 'addedPermission'>[],
    query: JudgementPaginationQuery
): { ids: number[]; total: number } {
    const ids: number[] = [];
    const start = (query.page - 1) * query.limit;
    const end = start + query.limit;
    let index = -1;
    let previousKey: string | undefined;
    for (const record of records) {
        const key = JSON.stringify([
            record.revokedPermission,
            record.addedPermission,
            record.reason
        ]);
        if (key !== previousKey) {
            index++;
            previousKey = key;
        }
        if (index >= start && index < end) ids.push(record.id);
    }
    return { ids, total: index + 1 };
}
