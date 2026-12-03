import { AppDataSource } from '@/data-source';
import { redisClient } from '@/lib/redis';
import { logger } from '@/lib/logger';
import { runWithConcurrency } from '@/utils/concurrency';
import { acquireRedisLock, releaseRedisLock } from '@/utils/redis-lock';

export const SITE_STATS_CACHE_KEY = 'stats:overview';
export const SITE_STATS_REFRESH_LOCK_KEY = 'stats:overview:refresh_lock';
export const SITE_STATS_CACHE_TTL_SECONDS = 3600;
export const SITE_STATS_RETENTION_TTL_SECONDS = 86400;
export const SITE_STATS_REFRESH_LOCK_TTL_SECONDS = 300;
export const SITE_STATS_QUERY_CONCURRENCY = 3;
export const MIN_PUBLISH_TIME_SECONDS = 1356998400; // 2013-01-01T00:00:00Z
const RECENT_ARCHIVE_DAYS = 30;
const BEIJING_OFFSET_SECONDS = 8 * 3600;

export interface SiteStatsSummary {
    articles: number;
    pastes: number;
    users: number;
    articleRevisions: number;
    comments: number;
    judgements: number;
    totalViews: number;
    totalUpvotes: number;
    totalFavors: number;
    publishedTimeKnown: number;
}

export interface CategoryStatItem {
    category: number;
    count: number;
    totalViews: number;
    totalUpvotes: number;
    totalFavors: number;
}

export interface DailyArchivePoint {
    date: string;
    count: number;
}

export interface HourlyPublishPoint {
    hour: number;
    count: number;
}

export interface YearlyPublishPoint {
    year: number;
    count: number;
}

export interface UserColorStatItem {
    color: string;
    count: number;
}

export interface CcfLevelStatItem {
    level: number;
    count: number;
}

export interface TopProblemStatItem {
    pid: string;
    solutionCount: number;
}

export interface StatsAuthorIdentity {
    id: number;
    name: string;
    color: string;
    ccfLevel: number;
    xcpcLevel: number;
    badge: string | null;
}

export interface TopAuthorStatItem extends StatsAuthorIdentity {
    articleCount: number;
    totalUpvotes: number;
    totalViews: number;
}

export interface TopArticleStatItem {
    id: string;
    title: string;
    category: number;
    upvote: number;
    favorCount: number;
    viewCount: number;
    author: StatsAuthorIdentity | null;
}

export interface SiteStatsOverviewResponse {
    generatedAt: string;
    cachedTtlSeconds: number;
    summary: SiteStatsSummary;
    categories: CategoryStatItem[];
    recentDailyArchives: DailyArchivePoint[];
    publishHourDistribution: HourlyPublishPoint[];
    publishYearDistribution: YearlyPublishPoint[];
    userColors: UserColorStatItem[];
    ccfLevels: CcfLevelStatItem[];
    topProblems: TopProblemStatItem[];
    topAuthors: TopAuthorStatItem[];
    topArticlesByUpvote: TopArticleStatItem[];
    topArticlesByView: TopArticleStatItem[];
}

type Num = string | number;
type CountRow = { count: Num };
type CategoryProblemRow = {
    category: Num;
    pid: string | null;
    count: Num;
    total_views: Num;
    total_upvotes: Num;
    total_favors: Num;
};
type DailyRow = { day: string; count: Num };
type PublishTimeRow = { year: Num; hour: Num; count: Num };
type UserEcoRow = { color: string | null; level: Num | null; count: Num };
type TopAuthorRow = {
    id: Num;
    name: string | null;
    color: string | null;
    ccf_level: Num | null;
    xcpc_level: Num | null;
    badge: string | null;
    article_count: Num;
    total_upvotes: Num;
    total_views: Num;
};
type TopArticleRow = {
    id: string;
    title: string;
    category: Num;
    upvote: Num;
    favor_count: Num;
    view_count: Num;
    author_id: Num | null;
    author_name: string | null;
    author_color: string | null;
    author_ccf_level: Num | null;
    author_xcpc_level: Num | null;
    author_badge: string | null;
};

function formatLocalDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function incMap<K>(map: Map<K, number>, key: K, delta: number): void {
    map.set(key, (map.get(key) ?? 0) + delta);
}

function toAuthorIdentity(fields: {
    id: Num;
    name: string;
    color: string | null;
    ccfLevel: Num | null;
    xcpcLevel: Num | null;
    badge: string | null;
}): StatsAuthorIdentity {
    return {
        id: Number(fields.id),
        name: fields.name,
        color: fields.color?.trim() || 'Gray',
        ccfLevel: Number(fields.ccfLevel ?? 0),
        xcpcLevel: Number(fields.xcpcLevel ?? 0),
        badge: fields.badge ?? null
    };
}

function mapTopArticleRows(rows: TopArticleRow[]): TopArticleStatItem[] {
    return rows.map(row => ({
        id: row.id,
        title: row.title,
        category: Number(row.category),
        upvote: Number(row.upvote),
        favorCount: Number(row.favor_count),
        viewCount: Number(row.view_count),
        author:
            row.author_id != null && row.author_name != null
                ? toAuthorIdentity({
                      id: row.author_id,
                      name: row.author_name,
                      color: row.author_color,
                      ccfLevel: row.author_ccf_level,
                      xcpcLevel: row.author_xcpc_level,
                      badge: row.author_badge
                  })
                : null
    }));
}

function topArticlesSql(metricCol: 'upvote' | 'view_count', indexName: string): string {
    return `SELECT a.id, a.title, a.category, a.upvote, a.favor_count, a.view_count,
                   u.id AS author_id, u.name AS author_name, u.color AS author_color,
                   u.ccf_level AS author_ccf_level, u.xcpc_level AS author_xcpc_level, u.badge AS author_badge
            FROM (
                SELECT id, title, category, upvote, favor_count, view_count, author_id
                FROM article FORCE INDEX (${indexName})
                WHERE deleted = 0
                ORDER BY ${metricCol} DESC, id DESC
                LIMIT 8
            ) a
            LEFT JOIN \`user\` u ON u.id = a.author_id
            ORDER BY a.${metricCol} DESC, a.id DESC`;
}

async function runNamedQueries<T extends Record<string, unknown[]>>(
    specs: { [K in keyof T]: { sql: string; params?: unknown[] } },
    concurrency: number
): Promise<T> {
    const manager = AppDataSource.manager;
    const keys = Object.keys(specs) as Array<keyof T>;
    const out = {} as T;
    await runWithConcurrency(keys, concurrency, async key => {
        const spec = specs[key];
        out[key] = (
            spec.params ? await manager.query(spec.sql, spec.params) : await manager.query(spec.sql)
        ) as T[typeof key];
    });
    return out;
}

function isFreshSnapshot(snapshot: SiteStatsOverviewResponse, now: Date): boolean {
    const generatedAtMs = Date.parse(snapshot.generatedAt);
    return (
        Number.isFinite(generatedAtMs) &&
        now.getTime() - generatedAtMs < SITE_STATS_CACHE_TTL_SECONDS * 1000
    );
}

export class SiteStatsService {
    private static inFlightOverview: Promise<SiteStatsOverviewResponse> | null = null;
    private static lastOverview: SiteStatsOverviewResponse | null = null;

    static resetMemoryCache(): void {
        this.lastOverview = null;
        this.inFlightOverview = null;
    }

    static async getOverview(now: Date = new Date()): Promise<SiteStatsOverviewResponse> {
        let cached: SiteStatsOverviewResponse | null = null;

        try {
            const raw = await redisClient.get(SITE_STATS_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw) as SiteStatsOverviewResponse;
                if (parsed && typeof parsed.generatedAt === 'string') {
                    cached = parsed;
                    this.lastOverview = parsed;
                }
            }
        } catch (error) {
            logger.error({ error }, 'Failed to read site stats overview cache');
        }

        const candidate = cached ?? this.lastOverview;
        if (candidate) {
            if (!isFreshSnapshot(candidate, now)) {
                this.triggerBackgroundRefresh(now);
            }
            return candidate;
        }

        return this.runSingleFlight(now);
    }

    private static triggerBackgroundRefresh(now: Date): void {
        if (this.inFlightOverview) return;

        void (async () => {
            let lockToken: string | null = null;
            try {
                lockToken = await acquireRedisLock(
                    SITE_STATS_REFRESH_LOCK_KEY,
                    SITE_STATS_REFRESH_LOCK_TTL_SECONDS * 1000
                );
                if (!lockToken) return;
            } catch (error) {
                logger.error({ error }, 'Failed to acquire site stats refresh lock');
            }

            try {
                await this.runSingleFlight(now);
            } catch (error) {
                logger.error({ error }, 'Failed to refresh site stats overview in background');
            } finally {
                if (lockToken) {
                    try {
                        await releaseRedisLock(SITE_STATS_REFRESH_LOCK_KEY, lockToken);
                    } catch (error) {
                        logger.error({ error }, 'Failed to release site stats refresh lock');
                    }
                }
            }
        })();
    }

    private static runSingleFlight(now: Date): Promise<SiteStatsOverviewResponse> {
        if (!this.inFlightOverview) {
            this.inFlightOverview = this.computeOverview(now).finally(() => {
                this.inFlightOverview = null;
            });
        }
        return this.inFlightOverview;
    }

    private static async computeOverview(now: Date): Promise<SiteStatsOverviewResponse> {
        // Aligns windowStart with mysql2's local-timezone DATETIME serialization for created_at.
        const windowStart = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() - (RECENT_ARCHIVE_DAYS - 1)
        );
        const maxPublishTimeSeconds = Math.floor(now.getTime() / 1000) + 86400;

        // Every query below is covered by secondary indexes (zero clustered scans) and bounded to
        // 3 concurrent connections so refreshes do not starve the default 10-connection pool.
        const rows = await runNamedQueries<{
            categoryProblem: CategoryProblemRow[];
            pasteCount: CountRow[];
            totalRevisions: CountRow[];
            deletedRevisions: CountRow[];
            totalComments: CountRow[];
            deletedComments: CountRow[];
            judgementCount: CountRow[];
            daily: DailyRow[];
            publishTime: PublishTimeRow[];
            userEco: UserEcoRow[];
            topAuthors: TopAuthorRow[];
            topUpvote: TopArticleRow[];
            topView: TopArticleRow[];
        }>(
            {
                categoryProblem: {
                    sql: `SELECT category,
                                 NULLIF(TRIM(solution_for_pid), '') AS pid,
                                 COUNT(*) AS count,
                                 COALESCE(SUM(view_count), 0) AS total_views,
                                 COALESCE(SUM(upvote), 0) AS total_upvotes,
                                 COALESCE(SUM(favor_count), 0) AS total_favors
                          FROM article FORCE INDEX (idx_articles_stats_category_pid)
                          WHERE deleted = 0
                          GROUP BY category, pid`
                },
                pasteCount: {
                    sql: `SELECT COUNT(*) AS count FROM paste FORCE INDEX (idx_paste_deleted) WHERE deleted = 0`
                },
                totalRevisions: {
                    sql: `SELECT COUNT(*) AS count FROM article_history FORCE INDEX (idx_article_id_version) WHERE version > 1`
                },
                deletedRevisions: {
                    sql: `SELECT COUNT(*) AS count
                          FROM article a FORCE INDEX (idx_articles_deleted_view_count)
                          STRAIGHT_JOIN article_history h FORCE INDEX (idx_article_id_version)
                              ON h.article_id = a.id AND h.version > 1
                          WHERE a.deleted = 1`
                },
                totalComments: {
                    sql: `SELECT COUNT(*) AS count FROM article_comment FORCE INDEX (idx_article_comment_article)`
                },
                deletedComments: {
                    sql: `SELECT COUNT(*) AS count
                          FROM article a FORCE INDEX (idx_articles_deleted_view_count)
                          STRAIGHT_JOIN article_comment c FORCE INDEX (idx_article_comment_article)
                              ON c.article_id = a.id
                          WHERE a.deleted = 1`
                },
                judgementCount: {
                    sql: `SELECT COUNT(*) AS count FROM judgement_record`
                },
                daily: {
                    sql: `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COUNT(*) AS count
                          FROM article FORCE INDEX (idx_articles_deleted_created_at)
                          WHERE deleted = 0 AND created_at >= ?
                          GROUP BY day
                          ORDER BY day ASC`,
                    params: [windowStart]
                },
                publishTime: {
                    sql: `SELECT YEAR(TIMESTAMPADD(SECOND, publish_time + ${BEIJING_OFFSET_SECONDS}, '1970-01-01 00:00:00')) AS year,
                                 MOD(FLOOR((publish_time + ${BEIJING_OFFSET_SECONDS}) / 3600), 24) AS hour,
                                 COUNT(*) AS count
                          FROM article FORCE INDEX (idx_articles_deleted_publish_time)
                          WHERE deleted = 0 AND publish_time >= ? AND publish_time <= ?
                          GROUP BY year, hour`,
                    params: [MIN_PUBLISH_TIME_SECONDS, maxPublishTimeSeconds]
                },
                userEco: {
                    sql: `SELECT COALESCE(NULLIF(TRIM(color), ''), 'Gray') AS color,
                                 ccf_level AS level,
                                 COUNT(*) AS count
                          FROM \`user\` FORCE INDEX (idx_user_color_ccf_level)
                          GROUP BY 1, 2`
                },
                topAuthors: {
                    sql: `SELECT t.author_id AS id,
                                 u.name AS name,
                                 u.color AS color,
                                 u.ccf_level AS ccf_level,
                                 u.xcpc_level AS xcpc_level,
                                 u.badge AS badge,
                                 t.article_count AS article_count,
                                 t.total_upvotes AS total_upvotes,
                                 t.total_views AS total_views
                          FROM (
                              SELECT author_id,
                                     COUNT(*) AS article_count,
                                     COALESCE(SUM(upvote), 0) AS total_upvotes,
                                     COALESCE(SUM(view_count), 0) AS total_views
                              FROM article FORCE INDEX (idx_articles_stats_author_metrics)
                              WHERE deleted = 0
                              GROUP BY author_id
                              ORDER BY article_count DESC, total_upvotes DESC, author_id ASC
                              LIMIT 10
                          ) t
                          LEFT JOIN \`user\` u ON u.id = t.author_id
                          ORDER BY t.article_count DESC, t.total_upvotes DESC, t.author_id ASC`
                },
                topUpvote: { sql: topArticlesSql('upvote', 'idx_articles_deleted_upvote') },
                topView: { sql: topArticlesSql('view_count', 'idx_articles_deleted_view_count') }
            },
            SITE_STATS_QUERY_CONCURRENCY
        );

        const categoryMap = new Map<number, CategoryStatItem>();
        const problemMap = new Map<string, number>();
        let articles = 0;
        let totalViews = 0;
        let totalUpvotes = 0;
        let totalFavors = 0;

        for (const row of rows.categoryProblem) {
            const category = Number(row.category);
            const count = Number(row.count);
            const views = Number(row.total_views);
            const upvotes = Number(row.total_upvotes);
            const favors = Number(row.total_favors);
            articles += count;
            totalViews += views;
            totalUpvotes += upvotes;
            totalFavors += favors;

            const existing = categoryMap.get(category);
            if (existing) {
                existing.count += count;
                existing.totalViews += views;
                existing.totalUpvotes += upvotes;
                existing.totalFavors += favors;
            } else {
                categoryMap.set(category, {
                    category,
                    count,
                    totalViews: views,
                    totalUpvotes: upvotes,
                    totalFavors: favors
                });
            }
            if (row.pid) incMap(problemMap, row.pid, count);
        }

        const categories = Array.from(categoryMap.values()).sort(
            (a, b) => b.count - a.count || a.category - b.category
        );
        const topProblems: TopProblemStatItem[] = Array.from(
            problemMap,
            ([pid, solutionCount]) => ({ pid, solutionCount })
        )
            .sort((a, b) => b.solutionCount - a.solutionCount || a.pid.localeCompare(b.pid))
            .slice(0, 10);

        const dailyMap = new Map(rows.daily.map(row => [String(row.day), Number(row.count)]));
        const recentDailyArchives: DailyArchivePoint[] = Array.from(
            { length: RECENT_ARCHIVE_DAYS },
            (_, i) => {
                const dateKey = formatLocalDate(
                    new Date(
                        windowStart.getFullYear(),
                        windowStart.getMonth(),
                        windowStart.getDate() + i
                    )
                );
                return { date: dateKey, count: dailyMap.get(dateKey) ?? 0 };
            }
        );

        const hourMap = new Map<number, number>();
        const yearMap = new Map<number, number>();
        let publishedTimeKnown = 0;
        for (const row of rows.publishTime) {
            const year = Number(row.year);
            const hour = Number(row.hour);
            const count = Number(row.count);
            if (Number.isInteger(year)) incMap(yearMap, year, count);
            if (Number.isInteger(hour) && hour >= 0 && hour <= 23) {
                incMap(hourMap, hour, count);
                publishedTimeKnown += count;
            }
        }
        const publishHourDistribution: HourlyPublishPoint[] = Array.from(
            { length: 24 },
            (_, hour) => ({ hour, count: hourMap.get(hour) ?? 0 })
        );
        const publishYearDistribution: YearlyPublishPoint[] = Array.from(
            yearMap,
            ([year, count]) => ({ year, count })
        ).sort((a, b) => a.year - b.year);

        const colorMap = new Map<string, number>();
        const ccfMap = new Map<number, number>();
        let users = 0;
        for (const row of rows.userEco) {
            const color = row.color?.trim() || 'Gray';
            const level = Number(row.level ?? 0);
            const count = Number(row.count);
            users += count;
            incMap(colorMap, color, count);
            if (Number.isInteger(level) && level > 0) incMap(ccfMap, level, count);
        }
        const userColors: UserColorStatItem[] = Array.from(colorMap, ([color, count]) => ({
            color,
            count
        })).sort((a, b) => b.count - a.count || a.color.localeCompare(b.color));
        const ccfLevels: CcfLevelStatItem[] = Array.from(ccfMap, ([level, count]) => ({
            level,
            count
        })).sort((a, b) => a.level - b.level);

        const topAuthors: TopAuthorStatItem[] = rows.topAuthors.map(row => ({
            ...toAuthorIdentity({
                id: row.id,
                name: row.name || '未知用户',
                color: row.color,
                ccfLevel: row.ccf_level,
                xcpcLevel: row.xcpc_level,
                badge: row.badge
            }),
            articleCount: Number(row.article_count),
            totalUpvotes: Number(row.total_upvotes),
            totalViews: Number(row.total_views)
        }));

        const payload: SiteStatsOverviewResponse = {
            generatedAt: now.toISOString(),
            cachedTtlSeconds: SITE_STATS_CACHE_TTL_SECONDS,
            summary: {
                articles,
                pastes: Number(rows.pasteCount[0]?.count ?? 0),
                users,
                articleRevisions: Math.max(
                    0,
                    Number(rows.totalRevisions[0]?.count ?? 0) -
                        Number(rows.deletedRevisions[0]?.count ?? 0)
                ),
                comments: Math.max(
                    0,
                    Number(rows.totalComments[0]?.count ?? 0) -
                        Number(rows.deletedComments[0]?.count ?? 0)
                ),
                judgements: Number(rows.judgementCount[0]?.count ?? 0),
                totalViews,
                totalUpvotes,
                totalFavors,
                publishedTimeKnown
            },
            categories,
            recentDailyArchives,
            publishHourDistribution,
            publishYearDistribution,
            userColors,
            ccfLevels,
            topProblems,
            topAuthors,
            topArticlesByUpvote: mapTopArticleRows(rows.topUpvote),
            topArticlesByView: mapTopArticleRows(rows.topView)
        };

        this.lastOverview = payload;
        try {
            await redisClient.set(
                SITE_STATS_CACHE_KEY,
                JSON.stringify(payload),
                'EX',
                SITE_STATS_RETENTION_TTL_SECONDS
            );
        } catch (error) {
            logger.error({ error }, 'Failed to write site stats overview cache');
        }

        return payload;
    }
}
