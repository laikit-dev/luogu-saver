import { EntityManager } from 'typeorm';

import { evictCache } from '@/decorators/cache-evict';
import { Article } from '@/entities/article';
import { ArticleComment } from '@/entities/article-comment';
import type { User } from '@/entities/user';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import type { UserColor } from '@/shared/user';
import { httpError } from '@/utils/http-error';

const COMMENTS_TTL_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_COMMENTS_PAGE_LIMIT = 20;
export const MAX_COMMENTS_PAGE_LIMIT = 50;

export interface CommentCursor {
    t: number;
    id: string;
}

export interface CommentsPageQuery {
    cursor?: CommentCursor;
    limit: number;
}

export interface CommentsPageResult {
    comments: ArticleComment[];
    nextCursor: string | null;
}

function invalidCommentsQuery(message: string): never {
    throw httpError(400, message);
}

export function encodeCommentCursor(time: number | string, id: number | string): string {
    return Buffer.from(JSON.stringify({ t: Number(time), id: String(id) }), 'utf8').toString(
        'base64url'
    );
}

export function decodeCommentCursor(raw: unknown): CommentCursor {
    if (
        typeof raw !== 'string' ||
        raw.length === 0 ||
        raw.length > 256 ||
        !/^[A-Za-z0-9_-]+$/.test(raw)
    ) {
        invalidCommentsQuery('Invalid comments cursor');
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    } catch {
        invalidCommentsQuery('Invalid comments cursor');
    }
    if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !Number.isInteger((parsed as { t?: unknown }).t) ||
        typeof (parsed as { id?: unknown }).id !== 'string' ||
        !/^\d+$/.test((parsed as { id: string }).id)
    ) {
        invalidCommentsQuery('Invalid comments cursor');
    }
    return {
        t: (parsed as { t: number }).t,
        id: (parsed as { id: string }).id
    };
}

export function parseCommentsQuery(query: Record<string, unknown>): CommentsPageQuery {
    let limit = DEFAULT_COMMENTS_PAGE_LIMIT;
    if (query.limit !== undefined) {
        const raw = query.limit;
        if (typeof raw !== 'number' && (typeof raw !== 'string' || !/^-?\d+$/.test(raw))) {
            invalidCommentsQuery('Limit must be between 1 and 50');
        }
        const parsed = Number(raw);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_COMMENTS_PAGE_LIMIT) {
            invalidCommentsQuery('Limit must be between 1 and 50');
        }
        limit = parsed;
    }

    const cursor = query.cursor === undefined ? undefined : decodeCommentCursor(query.cursor);
    return { cursor, limit };
}

export interface LuoguComment {
    id: number;
    authorId: number;
    time: number; // Unix seconds.
    content: string;
}

interface RawCommentRow {
    id: string | number;
    article_id: string;
    author_id: string | number;
    content: string;
    comment_time: string | number;
    u_id: string | number | null;
    u_name: string | null;
    u_color: string | null;
    u_ccf_level: string | number | null;
    u_xcpc_level: string | number | null;
    u_badge: string | null;
}

export class CommentService {
    /**
     * Returns all stored comments for an article, oldest first, with authors joined.
     */
    static async getCommentsByArticle(
        articleId: string,
        manager?: EntityManager
    ): Promise<ArticleComment[]> {
        return await getServiceRepository<ArticleComment>(ArticleComment, manager).find({
            where: { articleId },
            relations: ['author'],
            order: { time: 'ASC', id: 'ASC' }
        });
    }

    /**
     * Returns a cursor-paginated slice of stored comments ordered by (comment_time ASC, id ASC).
     */
    static async getCommentsPageByArticle(
        articleId: string,
        options: { cursor?: CommentCursor; limit?: number } = {},
        manager?: EntityManager
    ): Promise<CommentsPageResult> {
        const limit = options.limit ?? DEFAULT_COMMENTS_PAGE_LIMIT;
        const params: unknown[] = [articleId];
        let cursorClause = '';
        if (options.cursor) {
            cursorClause = 'AND (c.comment_time > ? OR (c.comment_time = ? AND c.id > ?))';
            params.push(options.cursor.t, options.cursor.t, options.cursor.id);
        }
        params.push(limit + 1);

        const rawRows: RawCommentRow[] = await getServiceRepository<ArticleComment>(
            ArticleComment,
            manager
        ).query(
            `SELECT c.id, c.article_id, c.author_id, c.content, c.comment_time,
                    u.id AS u_id, u.name AS u_name, u.color AS u_color,
                    u.ccf_level AS u_ccf_level, u.xcpc_level AS u_xcpc_level, u.badge AS u_badge
             FROM article_comment c
             LEFT JOIN \`user\` u ON u.id = c.author_id
             WHERE c.article_id = ?
               ${cursorClause}
             ORDER BY c.comment_time ASC, c.id ASC
             LIMIT ?`,
            params
        );

        const hasMore = rawRows.length > limit;
        const slice = hasMore ? rawRows.slice(0, limit) : rawRows;
        const comments = slice.map(row => {
            const comment = {
                id: String(row.id),
                articleId: row.article_id,
                authorId: Number(row.author_id),
                content: row.content,
                time: Number(row.comment_time)
            } as unknown as ArticleComment;
            if (row.u_id != null && row.u_name != null) {
                comment.author = {
                    id: Number(row.u_id),
                    name: row.u_name,
                    color: row.u_color as UserColor,
                    ccfLevel: Number(row.u_ccf_level ?? 0),
                    xcpcLevel: Number(row.u_xcpc_level ?? 0),
                    badge: row.u_badge ?? null
                } as User;
            }
            return comment;
        });
        const last = comments[comments.length - 1];
        const nextCursor = hasMore && last ? encodeCommentCursor(last.time, last.id) : null;

        return { comments, nextCursor };
    }

    /**
     * True when the article's comments have never been fetched, or the last fetch
     * is older than COMMENTS_TTL_MS. Unknown article (null) is treated as stale.
     */
    static isCommentsStale(article: Pick<Article, 'commentsFetchedAt'> | null): boolean {
        if (!article) return true;
        if (!article.commentsFetchedAt) return true;
        const last = new Date(article.commentsFetchedAt).getTime();
        return Date.now() - last > COMMENTS_TTL_MS;
    }

    /**
     * Authoritative comment write path (the save:comments handler). Replaces the
     * full comment set for the article wholesale and bumps `comments_fetched_at`.
     *
     * Authors are NOT written here; the handler bulk-upserts them into `user` first
     * (reusing buildUser / upsertLuoguUsers) so that badges and colors are available.
     *
     * The whole operation is transactional: delete-then-insert plus the timestamp
     * bump succeed or fail together, so readers never see a half-replaced set.
     */
    static async saveLuoguComments(articleId: string, comments: LuoguComment[]): Promise<void> {
        await Article.transaction(async manager => {
            const commentRepo = getServiceRepository<ArticleComment>(ArticleComment, manager);
            const articleRepo = getServiceRepository<Article>(Article, manager);

            await commentRepo.delete({ articleId });

            if (comments.length > 0) {
                const rows = comments.map(c =>
                    commentRepo.create({
                        id: c.id,
                        articleId,
                        authorId: c.authorId,
                        content: c.content,
                        time: c.time
                    })
                );
                // chunk to keep the insert statement size bounded
                const CHUNK = 500;
                for (let i = 0; i < rows.length; i += CHUNK) {
                    await commentRepo.insert(rows.slice(i, i + CHUNK));
                }
            }

            await articleRepo.update({ id: articleId }, { commentsFetchedAt: new Date() });
        });
        await evictCache(`article:${articleId}`);
    }
}
