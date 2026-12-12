import { apiFetch } from '@/utils/request.ts';
import type { ApiResponse } from '@/types/common';
import type { Paste } from '@/types/paste';
import { createWorkflowFromTemplate } from '@/api/workflow.ts';

const PREFETCH_TTL_MS = 10_000;
const prefetchedPastes = new Map<
    string,
    { promise: Promise<ApiResponse<Paste>>; expiresAt: number }
>();

export function prefetchPasteById(id: string): void {
    if (!id) return;
    const existing = prefetchedPastes.get(id);
    if (existing && existing.expiresAt > Date.now()) return;
    const promise = (apiFetch(`/paste/query/${id}`) as Promise<ApiResponse<Paste>>).catch(err => {
        prefetchedPastes.delete(id);
        throw err;
    });
    prefetchedPastes.set(id, { promise, expiresAt: Date.now() + PREFETCH_TTL_MS });
}

export async function getPasteById(id: string, fresh = false) {
    if (!fresh) {
        const cached = prefetchedPastes.get(id);
        if (cached && cached.expiresAt > Date.now()) {
            prefetchedPastes.delete(id);
            return await cached.promise;
        }
    }
    prefetchedPastes.delete(id);
    return (await apiFetch(
        `/paste/query/${id}`,
        fresh ? { params: { _t: Date.now() } } : undefined
    )) as ApiResponse<Paste>;
}

export async function getPasteCount() {
    return (await apiFetch('/paste/count')) as ApiResponse<{ count: number }>;
}

export async function savePaste(id: string) {
    return await createWorkflowFromTemplate('paste-save-pipeline', {
        targetId: id
    });
}
