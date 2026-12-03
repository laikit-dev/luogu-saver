import { EntityManager } from 'typeorm';
import { z } from 'zod';

import { evictCache } from '@/decorators/cache-evict';
import { Article } from '@/entities/article';
import { ArticleComment } from '@/entities/article-comment';
import { PUBLIC_AUTHOR_COLUMNS } from '@/services/helpers/public-author.helper';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { httpError } from '@/utils/http-error';

const COMMENTS_TTL_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_COMMENTS_PAGE_LIMIT = 20;
export const MAX_COMMENTS_PAGE_LIMIT = 50;

const CommentCursorSchema = z.object({
    t: z.number().int(),
    id: z.string().regex(/^\d+$/)
});

const CommentLimitSchema = z
    .union([z.number(), z.string().regex(/^-?\d+$/)])
    .transform(Number)
    .pipe(z.number().int().min(1).max(MAX_COMMENTS_PAGE_LIMIT));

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
        throw httpError(400, 'Invalid comments cursor');
    }
    try {
        const parsed = CommentCursorSchema.safeParse(
            JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
        );
        if (!parsed.success) throw httpError(400, 'Invalid comments cursor');
        return parsed.data;
    } catch {
        throw httpError(400, 'Invalid comments cursor');
    }
}

export function parseCommentsQuery(query: Record<string, unknown>): CommentsPageQuery {
    let limit = DEFAULT_COMMENTS_PAGE_LIMIT;
    if (query.limit !== undefined) {
        const parsed = CommentLimitSchema.safeParse(query.limit);
        if (!parsed.success) throw httpError(400, 'Limit must be between 1 and 50');
        limit = parsed.data;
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
        const qb = getServiceRepository<ArticleComment>(ArticleComment, manager)
            .createQueryBuilder('comment')
            .leftJoin('comment.author', 'author')
            .addSelect([...PUBLIC_AUTHOR_COLUMNS])
            .where('comment.articleId = :articleId', { articleId });

        if (options.cursor) {
            qb.andWhere(
                '(comment.time > :cursorTime OR (comment.time = :cursorTime AND comment.id > :cursorId))',
                {
                    cursorTime: options.cursor.t,
                    cursorId: options.cursor.id
                }
            );
        }

        const rows = await qb
            .orderBy('comment.time', 'ASC')
            .addOrderBy('comment.id', 'ASC')
            .take(limit + 1)
            .getMany();

        const hasMore = rows.length > limit;
        const comments = hasMore ? rows.slice(0, limit) : rows;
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
