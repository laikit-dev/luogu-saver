import { createHash } from 'node:crypto';
import { AppDataSource } from '@/data-source';
import { Article } from '@/entities/article';
import {
    toArchiveArticleSummary,
    type ArchiveArticleSummary,
    type ArchiveKind,
    type AuthorArticlesQuery,
    type TimelineQuery
} from '@/utils/archive-query';
import { normalizePublishTime } from '@/services/helpers/publish-time.helper';
import { httpError } from '@/utils/http-error';

export interface ArchiveEvent {
    eventId: string;
    kind: ArchiveKind;
    observedAt: string;
    uid: number;
    title: string;
    articleId: string | null;
    version: number | null;
    publishedAt: string | null;
}

export interface TimelinePage {
    items: ArchiveEvent[];
    nextCursor: string | null;
}

export interface ArchiveArticlePage {
    items: ArchiveArticleSummary[];
    nextCursor: string | null;
}

export interface ArchiveStats {
    articles: number;
    versions: number;
    profiles: number;
}

const ALL_KINDS: ArchiveKind[] = ['article', 'version', 'profile'];
const KIND_RANK: Record<ArchiveKind, number> = { article: 1, version: 2, profile: 3 };
const STATS_KEY: Record<ArchiveKind, keyof ArchiveStats> = {
    article: 'articles',
    version: 'versions',
    profile: 'profiles'
};

type EventSourceSpec = {
    from: string;
    baseWhere: string;
    observedAt: string;
    sourceId: string;
    sortId: string;
    uid: string;
    title: string;
    articleId: string;
    version: string;
    publishTime: string;
};

const EVENT_SOURCE_SPECS: Record<ArchiveKind, EventSourceSpec> = {
    article: {
        from: 'article a',
        baseWhere: 'a.deleted = 0 AND a.author_id = ?',
        observedAt: 'a.created_at',
        sourceId: 'a.id',
        sortId: 'a.id',
        uid: 'a.author_id',
        title: 'a.title',
        articleId: 'a.id',
        version: 'NULL',
        publishTime: 'a.publish_time'
    },
    version: {
        from: 'article_history h INNER JOIN article a ON a.id = h.article_id',
        baseWhere: 'a.deleted = 0 AND h.version > 1 AND a.author_id = ?',
        observedAt: 'h.created_at',
        sourceId: 'h.id',
        sortId: "LPAD(CAST(h.id AS CHAR), 20, '0')",
        uid: 'a.author_id',
        title: 'h.title',
        articleId: 'a.id',
        version: 'h.version',
        publishTime: 'a.publish_time'
    },
    profile: {
        from: 'user_profile_history h',
        baseWhere: 'h.user_id = ?',
        observedAt: 'h.created_at',
        sourceId: 'h.id',
        sortId: "LPAD(CAST(h.id AS CHAR), 20, '0')",
        uid: 'h.user_id',
        title: "CONCAT('资料快照 #', h.version, ' · ', JSON_UNQUOTE(JSON_EXTRACT(h.snapshot, '$.name')))",
        articleId: 'NULL',
        version: 'h.version',
        publishTime: 'NULL'
    }
};

type EventRow = {
    kind: ArchiveKind;
    kind_rank: number | string;
    observed_at: Date | string;
    source_id: string | number;
    sort_id: string;
    uid: number | string;
    title: string;
    article_id: string | null;
    version: number | string | null;
    publish_time: number | string | null;
};

type ArticleRow = {
    id: string;
    title: string;
    category: number | string;
    summary: string | null;
    created_at: Date | string;
    published_seconds: number | string | null;
};

type Cursor = { v: 2; b: string; t: number; i: string; k?: number; p?: number | null };

function cursorBinding(tuple: unknown[]): string {
    return createHash('sha256').update(JSON.stringify(tuple)).digest('hex');
}

function encodeCursor(cursor: Cursor): string {
    return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(raw: string, binding: string): Cursor {
    const bytes = Buffer.from(raw, 'base64url');
    if (bytes.toString('base64url') !== raw) {
        throw httpError(400, 'Invalid archive cursor');
    }
    let value: Cursor;
    try {
        value = JSON.parse(bytes.toString('utf8')) as Cursor;
    } catch {
        throw httpError(400, 'Invalid archive cursor');
    }
    if (
        !value ||
        Array.isArray(value) ||
        value.v !== 2 ||
        value.b !== binding ||
        !Number.isSafeInteger(value.t) ||
        Math.abs(value.t) > 8_640_000_000_000_000 ||
        typeof value.i !== 'string'
    ) {
        throw httpError(400, 'Invalid archive cursor');
    }
    return value;
}

function sliceKeysetPage<TRow, TItem>(
    rows: TRow[],
    limit: number,
    mapRow: (row: TRow) => TItem,
    buildCursor: (last: TRow) => Cursor
): { items: TItem[]; nextCursor: string | null } {
    const pageRows = rows.slice(0, limit);
    const last = pageRows[pageRows.length - 1];
    return {
        items: pageRows.map(mapRow),
        nextCursor: rows.length > limit && last ? encodeCursor(buildCursor(last)) : null
    };
}

export class UserTimelineService {
    public static async listForUser(uid: number, query: TimelineQuery = {}): Promise<TimelinePage> {
        const kinds = query.kinds?.length ? query.kinds : ALL_KINDS;
        const binding = cursorBinding([
            'timeline',
            'user',
            uid,
            kinds,
            query.from ?? null,
            query.to ?? null
        ]);
        const cursor = query.cursor ? decodeCursor(query.cursor, binding) : null;
        if (
            cursor &&
            (!Number.isInteger(cursor.k) ||
                !kinds.some(kind => KIND_RANK[kind] === cursor.k) ||
                !(cursor.k === 1 ? /^[A-Za-z0-9]{1,8}$/ : /^\d{20}$/).test(cursor.i) ||
                (cursor.k !== 1 && Number(cursor.i) < 1))
        ) {
            throw httpError(400, 'Invalid archive cursor');
        }

        // Millisecond truncation only rounds sub-millisecond fractions down (by < 1 ms), so pushing
        // [from, min(to, cursor + 1ms)) onto raw `created_at` columns lets MariaDB use branch
        // indexes without dropping any row that satisfies the outer millisecond predicate.
        const MAX_DATE_MS = 8_640_000_000_000_000;
        const innerLower = query.from !== undefined ? new Date(query.from) : null;
        const toMs = query.to !== undefined ? Date.parse(query.to) : null;
        const upperMs =
            toMs !== null && cursor
                ? Math.min(toMs + 1, cursor.t + 1)
                : cursor
                  ? cursor.t + 1
                  : toMs !== null
                    ? toMs + 1
                    : null;
        const innerUpper = upperMs !== null && upperMs <= MAX_DATE_MS ? new Date(upperMs) : null;

        const parameters: unknown[] = [];
        const projections = kinds.map(kind => {
            const spec = EVENT_SOURCE_SPECS[kind];
            const branchClauses = [spec.baseWhere];
            parameters.push(uid);
            if (innerLower) {
                branchClauses.push(`${spec.observedAt} >= ?`);
                parameters.push(innerLower);
            }
            if (innerUpper) {
                branchClauses.push(`${spec.observedAt} < ?`);
                parameters.push(innerUpper);
            }
            return `SELECT '${kind}' AS kind, ${KIND_RANK[kind]} AS kind_rank,
                TIMESTAMPADD(MICROSECOND, -MOD(MICROSECOND(${spec.observedAt}), 1000), ${spec.observedAt}) AS observed_at,
                ${spec.sourceId} AS source_id,
                CONVERT(${spec.sortId} USING utf8mb4) COLLATE utf8mb4_bin AS sort_id,
                ${spec.uid} AS uid, ${spec.title} AS title,
                ${spec.articleId} AS article_id, ${spec.version} AS version,
                ${spec.publishTime} AS publish_time
                FROM ${spec.from} WHERE ${branchClauses.join(' AND ')}`;
        });

        const conditions: string[] = [];
        if (query.from !== undefined) {
            conditions.push('observed_at >= ?');
            parameters.push(new Date(query.from));
        }
        if (query.to !== undefined) {
            conditions.push('observed_at < ?');
            parameters.push(new Date(query.to));
        }
        if (cursor) {
            conditions.push(
                '(observed_at < ? OR (observed_at = ? AND (kind_rank < ? OR (kind_rank = ? AND sort_id < CONVERT(? USING utf8mb4) COLLATE utf8mb4_bin))))'
            );
            const observedAt = new Date(cursor.t);
            parameters.push(observedAt, observedAt, cursor.k, cursor.k, cursor.i);
        }

        const limit = query.limit ?? 20;
        const builder = AppDataSource.createQueryBuilder()
            .select('archive_events.*')
            .from(`(${projections.join(' UNION ALL ')})`, 'archive_events')
            .orderBy('archive_events.observed_at', 'DESC')
            .addOrderBy('archive_events.kind_rank', 'DESC')
            .addOrderBy('archive_events.sort_id', 'DESC')
            .limit(limit + 1);
        if (conditions.length) builder.where(conditions.join(' AND '));

        // Preserve the union projections' positional parameter order.
        const rows: EventRow[] = await AppDataSource.manager.query(builder.getQuery(), parameters);
        return sliceKeysetPage(
            rows,
            limit,
            row => {
                const publishTime = normalizePublishTime(
                    row.publish_time === null ? null : Number(row.publish_time)
                );
                return {
                    eventId: `${row.kind}:${row.source_id}`,
                    kind: row.kind,
                    observedAt: new Date(row.observed_at).toISOString(),
                    uid: Number(row.uid),
                    title: row.title,
                    articleId: row.article_id,
                    version: row.version === null ? null : Number(row.version),
                    publishedAt:
                        publishTime === null ? null : new Date(publishTime * 1000).toISOString()
                };
            },
            last => ({
                v: 2,
                b: binding,
                t: new Date(last.observed_at).getTime(),
                k: Number(last.kind_rank),
                i: last.sort_id
            })
        );
    }

    public static async statsForUser(uid: number): Promise<ArchiveStats> {
        const rows: { kind: ArchiveKind; event_count: string | number }[] =
            await AppDataSource.manager.query(
                ALL_KINDS.map(kind => {
                    const spec = EVENT_SOURCE_SPECS[kind];
                    return `SELECT '${kind}' AS kind, COUNT(*) AS event_count FROM ${spec.from} WHERE ${spec.baseWhere}`;
                }).join(' UNION ALL '),
                ALL_KINDS.map(() => uid)
            );
        const stats: ArchiveStats = { articles: 0, versions: 0, profiles: 0 };
        for (const row of rows) {
            stats[STATS_KEY[row.kind]] = Number(row.event_count);
        }
        return stats;
    }

    public static async articlesForUser(
        uid: number,
        query: AuthorArticlesQuery = {}
    ): Promise<ArchiveArticlePage> {
        const sort = query.sort ?? 'archived';
        const binding = cursorBinding(['articles', uid, sort, query.category ?? null]);
        const cursor = query.cursor ? decodeCursor(query.cursor, binding) : null;
        if (
            cursor &&
            (!/^[A-Za-z0-9]{1,8}$/.test(cursor.i) ||
                (sort === 'published' &&
                    cursor.p !== null &&
                    (typeof cursor.p !== 'number' || normalizePublishTime(cursor.p) === null)))
        ) {
            throw httpError(400, 'Invalid archive cursor');
        }

        const articleQuery = AppDataSource.getRepository(Article)
            .createQueryBuilder('article')
            .select('article.id', 'id')
            .addSelect('article.title', 'title')
            .addSelect('article.category', 'category')
            .addSelect('article.summary', 'summary')
            .addSelect(
                'TIMESTAMPADD(MICROSECOND, -MOD(MICROSECOND(article.createdAt), 1000), article.createdAt)',
                'created_at'
            )
            .addSelect(
                'CASE WHEN article.publishTime BETWEEN 1 AND 4294967295 THEN article.publishTime END',
                'published_seconds'
            )
            .where('article.authorId = :uid', { uid })
            .andWhere('article.deleted = 0');
        if (query.category !== undefined) {
            articleQuery.andWhere('article.category = :category', { category: query.category });
        }
        // Push sargable cursor upper-bounds into the inner table scan so composite author indexes
        // prune rows before derived-table materialization.
        if (
            cursor &&
            (sort === 'archived' || cursor.p === null) &&
            cursor.t < 8_640_000_000_000_000
        ) {
            articleQuery.andWhere('article.createdAt < :innerCursorUpper', {
                innerCursorUpper: new Date(cursor.t + 1)
            });
        }

        const builder = AppDataSource.createQueryBuilder()
            .select('archive_articles.*')
            .from(`(${articleQuery.getQuery()})`, 'archive_articles')
            .setParameters(articleQuery.getParameters());
        if (cursor) {
            const archivedAfter =
                '(archive_articles.created_at < :cursorTime OR (archive_articles.created_at = :cursorTime AND BINARY archive_articles.id < BINARY :cursorId))';
            const parameters = { cursorTime: new Date(cursor.t), cursorId: cursor.i };
            if (sort === 'archived' || cursor.p === null) {
                if (sort === 'published') {
                    builder.andWhere('archive_articles.published_seconds IS NULL');
                }
                builder.andWhere(archivedAfter, parameters);
            } else {
                builder.andWhere(
                    `(archive_articles.published_seconds IS NULL OR archive_articles.published_seconds < :cursorPublished OR (archive_articles.published_seconds = :cursorPublished AND ${archivedAfter}))`,
                    { ...parameters, cursorPublished: cursor.p }
                );
            }
        }
        if (sort === 'published') {
            builder
                .orderBy('archive_articles.published_seconds IS NULL', 'ASC')
                .addOrderBy('archive_articles.published_seconds', 'DESC');
        }
        builder
            .addOrderBy('archive_articles.created_at', 'DESC')
            .addOrderBy('BINARY archive_articles.id', 'DESC');

        const limit = query.limit ?? 20;
        const rows = await builder.limit(limit + 1).getRawMany<ArticleRow>();
        return sliceKeysetPage(
            rows,
            limit,
            row =>
                toArchiveArticleSummary({
                    id: row.id,
                    title: row.title,
                    category: Number(row.category),
                    summary: row.summary,
                    createdAt: row.created_at,
                    publishTime:
                        row.published_seconds === null ? null : Number(row.published_seconds)
                }),
            last => ({
                v: 2,
                b: binding,
                t: new Date(last.created_at).getTime(),
                i: last.id,
                p:
                    sort === 'published' && last.published_seconds !== null
                        ? Number(last.published_seconds)
                        : null
            })
        );
    }
}
