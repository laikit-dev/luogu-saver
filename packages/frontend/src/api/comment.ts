import { apiFetch } from '@/utils/request.ts';
import type { ApiResponse } from '@/types/common';
import type { ArticleCommentsQuery, ArticleCommentsResponse } from '@/types/comment';

export async function getArticleComments(
    id: string,
    query: ArticleCommentsQuery = {},
    signal?: AbortSignal,
    fresh = false
) {
    return (await apiFetch(`/article/comments/${id}`, {
        params: fresh ? { ...query, _t: Date.now() } : query,
        signal
    })) as ApiResponse<ArticleCommentsResponse>;
}

export async function refreshArticleComments(id: string) {
    return (await apiFetch(`/article/comments/${id}/refresh`, {
        method: 'POST'
    })) as ApiResponse<{ taskId: string }>;
}
