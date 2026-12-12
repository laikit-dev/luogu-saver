import { apiFetch } from '@/utils/request.ts';
import type { ApiResponse } from '@/types/common';
import type { Article, PlazaArticle, ArticleHistory } from '@/types/article';
import { createWorkflowFromTemplate } from '@/api/workflow.ts';

const PREFETCH_TTL_MS = 10_000;
const prefetchedArticles = new Map<
    string,
    { promise: Promise<ApiResponse<Article>>; expiresAt: number }
>();

export function prefetchArticleById(id: string): void {
    if (!id) return;
    const existing = prefetchedArticles.get(id);
    if (existing && existing.expiresAt > Date.now()) return;
    const promise = (apiFetch(`/article/query/${id}`) as Promise<ApiResponse<Article>>).catch(
        err => {
            prefetchedArticles.delete(id);
            throw err;
        }
    );
    prefetchedArticles.set(id, { promise, expiresAt: Date.now() + PREFETCH_TTL_MS });
}

export async function getArticleById(id: string, fresh = false) {
    if (!fresh) {
        const cached = prefetchedArticles.get(id);
        if (cached && cached.expiresAt > Date.now()) {
            prefetchedArticles.delete(id);
            return await cached.promise;
        }
    }
    prefetchedArticles.delete(id);
    return (await apiFetch(
        `/article/query/${id}`,
        fresh ? { params: { _t: Date.now() } } : undefined
    )) as ApiResponse<Article>;
}

export async function getArticlesByIds(ids: string[]) {
    return await Promise.all(ids.map(id => getArticleById(id)));
}

export async function getRecentArticles(
    count: number,
    updatedAfter?: string,
    truncatedCount?: number
) {
    const params = new URLSearchParams();
    params.append('count', count.toString());
    if (updatedAfter) {
        params.append('updated_after', updatedAfter);
    }
    if (truncatedCount) {
        params.append('truncated_count', truncatedCount.toString());
    }
    return (await apiFetch(`/article/recent?${params.toString()}`)) as ApiResponse<Article[]>;
}

export async function getArticleCount() {
    return (await apiFetch('/article/count')) as ApiResponse<{ count: number }>;
}

export async function getRelevant(id: string) {
    return (await apiFetch(`/article/relevant/${id}`)) as ApiResponse<PlazaArticle[]>;
}

export async function getArticleHistory(id: string, fresh = false) {
    return (await apiFetch(
        `/article/history/${id}`,
        fresh ? { params: { _t: Date.now() } } : undefined
    )) as ApiResponse<ArticleHistory[]>;
}

export async function saveArticle(id: string) {
    return await createWorkflowFromTemplate('article-save-pipeline', {
        targetId: id
    });
}
