import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from 'typeorm';

const entities = vi.hoisted(() => {
    class Article {}
    class ArticleComment {}
    return { Article, ArticleComment };
});

vi.mock('@/decorators/cache-evict', () => ({ evictCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/entities/article', () => ({ Article: entities.Article }));
vi.mock('@/entities/article-comment', () => ({ ArticleComment: entities.ArticleComment }));

import {
    CommentService,
    decodeCommentCursor,
    encodeCommentCursor,
    parseCommentsQuery
} from '../src/services/comment.service';

describe('comment cursor & query parsing', () => {
    it('encodes and decodes a valid comment cursor', () => {
        const cursor = encodeCommentCursor(1700000123, '987654321098765432');
        expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(decodeCommentCursor(cursor)).toEqual({
            t: 1700000123,
            id: '987654321098765432'
        });
    });

    it('uses default limit 20 when omitted and accepts bounds [1, 50]', () => {
        expect(parseCommentsQuery({})).toEqual({ cursor: undefined, limit: 20 });
        expect(parseCommentsQuery({ limit: '1' })).toEqual({ cursor: undefined, limit: 1 });
        expect(parseCommentsQuery({ limit: '50' })).toEqual({ cursor: undefined, limit: 50 });
    });

    it('rejects out-of-range or non-integer limits with status 400', () => {
        for (const badLimit of ['0', '51', '-1', 'abc', '1.5', ['20']]) {
            let caught: unknown;
            try {
                parseCommentsQuery({ limit: badLimit });
            } catch (err) {
                caught = err;
            }
            expect((caught as { status?: number; message?: string })?.status).toBe(400);
            expect((caught as { message?: string })?.message).toBe(
                'Limit must be between 1 and 50'
            );
        }
    });

    it('rejects malformed or tampered cursors with status 400', () => {
        const badPayloads = [
            '',
            'not-base64url!',
            Buffer.from(JSON.stringify({ t: 1.5, id: '123' })).toString('base64url'),
            Buffer.from(JSON.stringify({ t: 100, id: 'abc' })).toString('base64url'),
            Buffer.from(JSON.stringify([100, '123'])).toString('base64url'),
            'a'.repeat(257)
        ];
        for (const badCursor of badPayloads) {
            let caught: unknown;
            try {
                parseCommentsQuery({ cursor: badCursor });
            } catch (err) {
                caught = err;
            }
            expect((caught as { status?: number; message?: string })?.status).toBe(400);
            expect((caught as { message?: string })?.message).toBe('Invalid comments cursor');
        }
    });
});

describe('CommentService.getCommentsPageByArticle', () => {
    function createMockManager(
        rows: Array<{
            id: string;
            article_id: string;
            author_id: number;
            comment_time: number;
            content: string;
            u_id?: number | null;
            u_name?: string | null;
            u_color?: string | null;
            u_ccf_level?: number | null;
            u_xcpc_level?: number | null;
            u_badge?: string | null;
        }>
    ) {
        const query = vi.fn().mockResolvedValue(rows);
        const manager = {
            getRepository: vi.fn().mockReturnValue({ query })
        } as unknown as EntityManager;
        return { manager, query };
    }

    it('returns up to limit comments and sets nextCursor when more rows exist', async () => {
        const rows = [
            { id: '10', article_id: 'abc12345', author_id: 1, comment_time: 1000, content: 'c1' },
            { id: '11', article_id: 'abc12345', author_id: 2, comment_time: 1000, content: 'c2' },
            { id: '12', article_id: 'abc12345', author_id: 3, comment_time: 1001, content: 'c3' }
        ];
        const { manager, query } = createMockManager(rows);

        const page = await CommentService.getCommentsPageByArticle(
            'abc12345',
            { limit: 2 },
            manager
        );

        expect(query).toHaveBeenCalledTimes(1);
        const [sql, params] = query.mock.calls[0];
        expect(sql).toContain('WHERE c.article_id = ?');
        expect(sql).not.toContain('c.comment_time > ?');
        expect(sql).toContain('ORDER BY c.comment_time ASC, c.id ASC');
        expect(params).toEqual(['abc12345', 3]);

        expect(page.comments.map(c => c.id)).toEqual(['10', '11']);
        expect(decodeCommentCursor(page.nextCursor)).toEqual({ t: 1000, id: '11' });
    });

    it('applies the keyset predicate when cursor is provided and returns nextCursor=null on last page', async () => {
        const rows = [
            {
                id: '12',
                article_id: 'abc12345',
                author_id: 42,
                comment_time: 1001,
                content: 'c3',
                u_id: 42,
                u_name: 'Alice',
                u_color: 'Red',
                u_ccf_level: 7,
                u_xcpc_level: 0,
                u_badge: 'NOI'
            }
        ];
        const { manager, query } = createMockManager(rows);
        const cursor = { t: 1000, id: '11' };

        const page = await CommentService.getCommentsPageByArticle(
            'abc12345',
            { cursor, limit: 2 },
            manager
        );

        const [sql, params] = query.mock.calls[0];
        expect(sql).toContain('AND (c.comment_time > ? OR (c.comment_time = ? AND c.id > ?))');
        expect(params).toEqual(['abc12345', 1000, 1000, '11', 3]);
        expect(page.comments).toEqual([
            {
                id: '12',
                articleId: 'abc12345',
                authorId: 42,
                content: 'c3',
                time: 1001,
                author: {
                    id: 42,
                    name: 'Alice',
                    color: 'Red',
                    ccfLevel: 7,
                    xcpcLevel: 0,
                    badge: 'NOI'
                }
            }
        ]);
        expect(page.nextCursor).toBeNull();
    });
});
