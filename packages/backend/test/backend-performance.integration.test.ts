import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackendRuntime, integrationEnabled } from './helpers/backend-runtime';

describe.skipIf(!integrationEnabled)('backend performance contracts with MariaDB and Redis', () => {
    let runtime: Awaited<ReturnType<typeof createBackendRuntime>>;
    let Article: any;
    let User: any;
    let ArticleService: any;
    let UserService: any;
    let RegisteredUser: any;
    let RegisteredUserService: any;
    let JudgementRecord: any;
    let JudgementService: any;

    beforeAll(async () => {
        runtime = await createBackendRuntime();
        ({ Article } = runtime.load('entities/article'));
        ({ User } = runtime.load('entities/user'));
        ({ ArticleService } = runtime.load('services/article.service'));
        ({ UserService } = runtime.load('services/user.service'));
        ({ RegisteredUser } = runtime.load('entities/registered-user'));
        ({ RegisteredUserService } = runtime.load('services/registered-user.service'));
        ({ JudgementRecord } = runtime.load('entities/judgement-record'));
        ({ JudgementService } = runtime.load('services/judgement.service'));
    }, 60_000);

    afterAll(async () => {
        if (runtime) {
            await ArticleService.stopViewCountFlusher();
            await runtime.close();
        }
    });

    beforeEach(async () => {
        vi.restoreAllMocks();
        await runtime.clearCache();
        for (const table of [
            'article_comment',
            'article_history',
            'article',
            'user_profile_history',
            'user',
            'judgement_record',
            'judgement_fetch_log',
            'registered_user'
        ]) {
            await runtime.database.query(`DELETE FROM ${table}`);
        }
        runtime.queries.length = 0;
    });

    async function seedArticle(id = 'art00001', overrides: Record<string, unknown> = {}) {
        await User.getRepository().upsert(
            {
                id: 1,
                name: 'Author',
                color: 'Blue',
                ccfLevel: 4,
                xcpcLevel: 2,
                badge: 'NOI',
                introduction: 'private profile text'.repeat(1000),
                prizes: [{ year: 2026, contest: 'NOI', event: null, prize: 'Gold' }],
                slogan: 'profile slogan'
            },
            ['id']
        );
        return Article.getRepository().save(
            Article.create({
                id,
                title: `Title ${id}`,
                content: '😀中文abc'.repeat(2000),
                authorId: 1,
                category: 2,
                tags: ['dp'],
                summary: 'Summary',
                deleted: false,
                ...overrides
            })
        );
    }

    it('projects access/existence metadata without fetching article or user bodies', async () => {
        await seedArticle();
        runtime.queries.length = 0;
        const meta = await ArticleService.getArticleAccessMeta('art00001');
        expect(meta).toMatchObject({ id: 'art00001', title: 'Title art00001', authorId: 1 });
        expect(meta.content).toBeUndefined();
        expect(meta.author).toBeUndefined();
        expect(await ArticleService.articleExists('art00001')).toBe(true);
        expect(await ArticleService.articleExists('missing')).toBe(false);
        expect(await ArticleService.getArticleAccessMeta('missing')).toBeNull();
        expect(runtime.queries.join('\n')).not.toMatch(/JOIN|`content`|`introduction`/i);
    });

    it('preserves Unicode previews, ordering, and manager/filter cache bypass', async () => {
        const older = await seedArticle('art00001', { priority: 0 });
        await seedArticle('art00002', { priority: 3 });
        await seedArticle('art00003', { deleted: true, priority: 9 });
        const recent = await ArticleService.getRecentArticles(10);
        expect(recent.map((row: any) => row.id)).toEqual(['art00002', 'art00001']);
        expect(recent[0].content).toBe(Array.from(older.content).slice(0, 600).join(''));
        expect(recent[0].author.name).toBe('Author');
        expect(recent[0].author.introduction).toBeUndefined();
        expect(await runtime.redis.ttl('article:recent:10:all')).toBeGreaterThan(590);
        await runtime.redis.set('article:recent:10:all', '[]');
        expect(await ArticleService.getRecentArticles(10)).toEqual([]);
        expect(
            await ArticleService.getRecentArticles(10, undefined, runtime.database.manager)
        ).toHaveLength(2);
        expect(await ArticleService.getRecentArticles(10, new Date(0))).toHaveLength(2);
        expect(await runtime.redis.get('article:recent:10:0')).toBeNull();
    });

    it('hydrates public recommendation authors while omitting profile text and article content', async () => {
        await seedArticle('art00001');
        await seedArticle('art00002', { deleted: true });
        runtime.queries.length = 0;
        const rows = await ArticleService.getRecommendationArticlesByIds([
            'missing',
            'art00002',
            'art00001'
        ]);
        expect(rows.map((row: any) => row.id)).toEqual(['art00001']);
        expect(rows[0].author).toMatchObject({ id: 1, name: 'Author', badge: 'NOI', ccfLevel: 4 });
        expect(rows[0].author.createdAt).toBeInstanceOf(Date);
        expect(rows[0].author.introduction).toBeUndefined();
        expect(runtime.queries.join('\n')).not.toMatch(
            /`content`|`introduction`|`prizes`|`slogan`/
        );
    });

    it('updates a summary without overwriting a concurrent body and invalidates only its article', async () => {
        await seedArticle();
        await ArticleService.getArticleById('art00001');
        await runtime.redis.set('article:count', '17');
        await Article.getRepository().update('art00001', { content: 'concurrent body' });
        expect(await ArticleService.updateArticleSummary('art00001', 'new summary')).toBe(true);
        expect(await runtime.redis.get('article:art00001')).toBeNull();
        expect(await runtime.redis.get('article:count')).toBe('17');
        expect(await ArticleService.getArticleByIdWithoutCache('art00001')).toMatchObject({
            content: 'concurrent body',
            summary: 'new summary'
        });
        expect(await ArticleService.updateArticleSummary('missing', 'summary')).toBe(false);
    });

    it('makes author title caches reflect saved and deleted articles', async () => {
        const article = await seedArticle();
        expect(await ArticleService.getArticleTitlesByAuthor(1)).toEqual([
            { id: article.id, title: article.title }
        ]);
        article.title = 'Changed title';
        await ArticleService.saveArticle(article);
        expect(await ArticleService.getArticleTitlesByAuthor(1)).toEqual([
            { id: article.id, title: 'Changed title' }
        ]);
        article.deleted = true;
        await ArticleService.saveArticle(article);
        expect(await ArticleService.getArticleTitlesByAuthor(1)).toEqual([]);
    });

    it('atomically drains concurrent views, ignores deleted rows, and preserves update timestamps', async () => {
        const article = await seedArticle();
        await seedArticle('art00002', { deleted: true });
        await Promise.all(
            Array.from({ length: 80 }, () => ArticleService.incrementViewCount(article.id))
        );
        await ArticleService.incrementViewCount('art00002');
        await ArticleService.incrementViewCount('missing');
        expect((await ArticleService.getArticleByIdWithoutCache(article.id)).viewCount).toBe(0);
        await Promise.all([ArticleService.flushViewCounts(), ArticleService.flushViewCounts()]);
        await ArticleService.flushViewCounts();
        const updated = await ArticleService.getArticleByIdWithoutCache(article.id);
        expect(updated.viewCount).toBe(80);
        expect(updated.updatedAt).toEqual(article.updatedAt);
        expect((await ArticleService.getArticleByIdWithoutCache('art00002')).viewCount).toBe(0);
        expect(await runtime.redis.hlen('article:view_count_buffer')).toBe(0);
    });

    it('flushes more than 200 distinct view counters without mixing IDs or deltas', async () => {
        await seedArticle();
        await Article.getRepository().insert(
            Array.from({ length: 201 }, (_, index) => ({
                id: `v${String(index).padStart(7, '0')}`,
                title: 'Batch',
                content: 'Body',
                authorId: 1,
                category: 2,
                tags: []
            }))
        );
        const counters = Object.fromEntries(
            Array.from({ length: 201 }, (_, index) => [
                `v${String(index).padStart(7, '0')}`,
                String(index + 1)
            ])
        );
        await runtime.redis.hset('article:view_count_buffer', counters);
        runtime.queries.length = 0;
        expect(await ArticleService.flushViewCounts()).toBe(201);
        expect(
            runtime.queries.filter(query => query.startsWith('UPDATE article SET'))
        ).toHaveLength(2);
        const rows = await Article.getRepository().find();
        for (const row of rows) {
            expect(row.viewCount).toBe(Number(counters[row.id] || 0));
        }
    });

    it('bulk author upsert preserves rich profiles, omitted badges, and last explicit badge', async () => {
        await seedArticle();
        await UserService.upsertLuoguUsers([
            { id: 1, name: 'Updated', color: 'Red' },
            { id: 2, name: 'Old', color: 'Blue', badge: '  IOI  ' },
            { id: 2, name: 'New', color: 'Green' },
            { id: 3, name: 'Clear', color: 'Gray', badge: '  ' }
        ]);
        const first = await User.findOneByOrFail({ id: 1 });
        expect(first).toMatchObject({ name: 'Updated', badge: 'NOI', slogan: 'profile slogan' });
        expect(first.introduction).toContain('private profile text');
        expect(first.prizes).toHaveLength(1);
        expect(await User.findOneByOrFail({ id: 2 })).toMatchObject({ name: 'New', badge: 'IOI' });
        expect((await User.findOneByOrFail({ id: 3 })).badge).toBeNull();
    });

    it('comment replacement commits before cache eviction and rolls back a failed replacement', async () => {
        const article = await seedArticle();
        const { CommentService } = runtime.load('services/comment.service');
        await ArticleService.getArticleById(article.id);
        await CommentService.saveLuoguComments(article.id, [
            { id: '100', authorId: 1, time: 1000, content: 'Earlier' },
            { id: '101', authorId: 1, time: 1000, content: 'Later' }
        ]);
        expect(await runtime.redis.get(`article:${article.id}`)).toBeNull();
        const cached = await ArticleService.getArticleById(article.id);
        expect(cached.commentsFetchedAt).toBeInstanceOf(Date);
        const page = await CommentService.getCommentsPageByArticle(article.id, { limit: 1 });
        expect(page.comments[0].id).toBe('100');
        expect(page.comments[0].author.badge).toBe('NOI');
        expect(page.comments[0].author.introduction).toBeUndefined();
        await expect(
            CommentService.saveLuoguComments(article.id, [
                { id: '102', authorId: 999999, time: 2000, content: 'Invalid author FK' }
            ])
        ).rejects.toThrow();
        expect(await runtime.redis.get(`article:${article.id}`)).not.toBeNull();
        expect(
            (await CommentService.getCommentsPageByArticle(article.id, { limit: 5 })).comments
        ).toHaveLength(2);
        const index = await runtime.database.query(
            "SHOW INDEX FROM article_comment WHERE Key_name = 'idx_article_comment_article_time_id'"
        );
        expect(index.map((column: any) => column.Column_name)).toEqual([
            'article_id',
            'comment_time',
            'id'
        ]);
    });

    it.each(['insert', 'author-change', 'version'] as const)(
        'peer %s invalidates the affected author title caches after commit',
        async mode => {
            const article = await seedArticle();
            await User.getRepository().upsert({ id: 2, name: 'Second', color: 'Red' }, ['id']);
            await ArticleService.getArticleTitlesByAuthor(1);
            await ArticleService.getArticleTitlesByAuthor(2);
            const { PeerImportService } = runtime.load('services/peer-import.service');
            const id = mode === 'insert' ? 'peer0001' : article.id;
            const stream = mode === 'version' ? 'article-versions' : 'articles';
            const observedAt = new Date('2030-01-01T00:00:00Z').getTime() * 1000;
            const items =
                mode === 'version'
                    ? [{ articleId: id, title: 'Peer title', content: 'Peer body', observedAt }]
                    : [
                          {
                              id,
                              title: 'Peer title',
                              content: 'Peer body',
                              authorId: 2,
                              category: 2,
                              solutionForPid: null,
                              upvote: 0,
                              favorCount: 0,
                              publishTime: null,
                              archivedAt: new Date('2020-01-01T00:00:00Z').getTime() * 1000,
                              checkedAt: observedAt
                          }
                      ];
            const effects = await PeerImportService.applyPage(items, {
                peer: 'test-peer',
                stream,
                after: '',
                next: 'next-page',
                skipMissingUsers: false,
                limits: { textLimit: 1024 * 1024, statementBudget: 2 * 1024 * 1024 }
            });
            const authorIds = mode === 'author-change' ? [1, 2] : mode === 'version' ? [1] : [2];
            for (const authorId of authorIds) {
                expect(effects.cacheKeys.has(`article:author_titles:${authorId}`)).toBe(true);
            }
            await runtime.load('decorators/cache-evict').evictCache([...effects.cacheKeys]);
            const owner = mode === 'version' ? 1 : 2;
            expect(await ArticleService.getArticleTitlesByAuthor(owner)).toContainEqual({
                id,
                title: 'Peer title'
            });
            if (mode === 'author-change') {
                expect(await ArticleService.getArticleTitlesByAuthor(1)).toEqual([]);
            }
        }
    );

    it('loads only the newest censorship and keeps full history available separately', async () => {
        const { Censorship } = runtime.load('entities/censorship');
        const { CensorshipService } = runtime.load('services/censorship.service');
        await Censorship.getRepository().insert([
            {
                type: 'article',
                targetId: 'censor01',
                rating: 1,
                category: 'safe',
                reason: 'first',
                userDisplayMessage: 'First',
                createdAt: new Date('2025-01-01')
            },
            {
                type: 'article',
                targetId: 'censor01',
                rating: 2,
                category: 'safe',
                reason: 'last',
                userDisplayMessage: 'Latest',
                createdAt: new Date('2026-01-01')
            }
        ]);
        expect(
            (await CensorshipService.getLatestCensorshipByTypeAndId('article', 'censor01')).map(
                (row: any) => row.reason
            )
        ).toEqual(['last']);
        expect(
            await CensorshipService.getCensorshipsByTypeAndId('article', 'censor01')
        ).toHaveLength(2);
    });

    async function seedToken() {
        return RegisteredUser.getRepository().save(
            RegisteredUser.create({
                cpOAuthSub: 'test-sub',
                luoguUid: 42,
                name: 'Account',
                role: 2,
                token: 'abcdef0123456789abcdef0123456789'
            })
        );
    }

    it('rejects real MariaDB collation variants and immediately applies role changes and logout', async () => {
        const user = await seedToken();
        expect(await RegisteredUser.findOneBy({ token: user.token.toUpperCase() })).not.toBeNull();
        expect(
            await RegisteredUserService.validateBearerToken(user.token.toUpperCase())
        ).toBeNull();
        expect(await RegisteredUserService.validateBearerToken(`${user.token} `)).toBeNull();
        expect(await RegisteredUserService.validateBearerToken(user.token)).toMatchObject({
            role: 2
        });
        await RegisteredUserService.updateRole(user.id, 0);
        expect(await RegisteredUserService.validateBearerToken(user.token)).toMatchObject({
            role: 0
        });
        await RegisteredUserService.revokeToken(user.id);
        expect(await RegisteredUserService.validateBearerToken(user.token)).toBeNull();
    });

    it.each(['role', 'logout', 'binding'] as const)(
        'actual Redis Lua prevents stale cache refill after concurrent %s mutation',
        async mutation => {
            const user = await seedToken();
            const original = RegisteredUser.findOne.bind(RegisteredUser);
            const gate = Promise.withResolvers<void>();
            const started = Promise.withResolvers<void>();
            let held = false;
            vi.spyOn(RegisteredUser, 'findOne').mockImplementation(async (options: any) => {
                const row = await original(options);
                if (options.where.token && !held) {
                    held = true;
                    started.resolve();
                    await gate.promise;
                }
                return row;
            });
            const reading = RegisteredUserService.validateBearerToken(user.token);
            await started.promise;
            if (mutation === 'role') {
                await RegisteredUserService.updateRole(user.id, 0);
            } else if (mutation === 'logout') {
                await RegisteredUserService.revokeToken(user.id);
            } else {
                await RegisteredUserService.upsertCpOAuthUser({
                    cpOAuthSub: 'test-sub',
                    luoguUid: 77
                });
            }
            gate.resolve();
            await reading;
            const next = await RegisteredUserService.validateBearerToken(user.token);
            if (mutation === 'logout') {
                expect(next).toBeNull();
            } else {
                expect(next).toMatchObject(mutation === 'role' ? { role: 0 } : { luoguUid: 77 });
            }
        }
    );

    async function seedJudgements() {
        const { JudgementFetchLog } = runtime.load('entities/judgement-fetch-log');
        const { createJudgementCardGroupHash } = runtime.load('entities/judgement-record');
        const log = await JudgementFetchLog.getRepository().save({ recordCount: 8 });
        const reasons = [null, '', 'Case', 'case', 'case ', '中文😀', 'Case', 'case'];
        for (const [index, reason] of reasons.entries()) {
            await JudgementRecord.getRepository().save({
                dedupKey: String(index).padStart(64, '0'),
                cardGroupHash: createJudgementCardGroupHash({
                    reason,
                    revokedPermission: 1,
                    addedPermission: 2
                }),
                uid: index + 1,
                name: `User ${index + 1}`,
                reason,
                revokedPermission: 1,
                addedPermission: 2,
                time: index % 2 === 0 ? 100 : 101,
                userSnapshot: { uid: index + 1, name: `User ${index + 1}` },
                fullRecord: { payload: 'upstream data'.repeat(1000) },
                fetchLogId: log.id
            });
        }
        return JudgementRecord.getRepository().find({ order: { time: 'DESC', id: 'DESC' } });
    }

    const judgementQuery = {
        page: 1,
        limit: 2,
        uids: [],
        revokedPermissions: [],
        addedPermissions: [],
        noPermission: false,
        group: 'card'
    };

    it('SQL card pagination matches an independent exact-string reference across all pages', async () => {
        const records = await seedJudgements();
        const groups = new Map<string, any[]>();
        for (const record of records) {
            const key = JSON.stringify([
                record.revokedPermission,
                record.addedPermission,
                record.reason
            ]);
            const group = groups.get(key) || [];
            group.push(record);
            groups.set(key, group);
        }
        expect(groups.size).toBe(6);
        for (let page = 1; page <= 4; page++) {
            const selected = [...groups.values()].slice((page - 1) * 2, page * 2).flat();
            const expected = records.filter((record: any) => selected.includes(record));
            runtime.queries.length = 0;
            const result = await JudgementService.list({ ...judgementQuery, page });
            expect(result.pagination).toMatchObject({ total: 6, totalPages: 3 });
            expect(result.items.map((record: any) => record.id)).toEqual(
                expected.map((record: any) => record.id)
            );
            expect(runtime.queries).toHaveLength(2);
            for (const item of result.items) {
                expect(item.log_fetched_at).toBeInstanceOf(Date);
                expect(item.full_record).toBeUndefined();
            }
        }
    });

    it('applies filters before grouping and keeps table pagination/log hydration aligned', async () => {
        await seedJudgements();
        const result = await JudgementService.list({ ...judgementQuery, uids: [3, 7], limit: 1 });
        expect(result.pagination.total).toBe(1);
        expect(result.items).toHaveLength(2);
        runtime.queries.length = 0;
        const table = await JudgementService.list({
            ...judgementQuery,
            group: undefined,
            limit: 3
        });
        expect(table.items).toHaveLength(3);
        expect(table.pagination.total).toBe(8);
        expect(
            runtime.queries.filter(query => /FROM `judgement_fetch_log`/.test(query))
        ).toHaveLength(1);
        expect(runtime.queries.join('\n')).not.toMatch(/`full_record`|`raw_response`|JOIN/);
    });

    it('keeps reasons distinct beyond MariaDB sort prefixes and Unicode normalization', async () => {
        const { JudgementFetchLog } = runtime.load('entities/judgement-fetch-log');
        const log = await JudgementFetchLog.getRepository().save({ recordCount: 4 });
        const reasons = [`${'x'.repeat(2048)}A`, `${'x'.repeat(2048)}B`, 'é', 'e\u0301'];
        for (const [index, reason] of reasons.entries()) {
            await JudgementRecord.getRepository().insert({
                dedupKey: String(index).padStart(64, '0'),
                uid: index + 1,
                name: 'User',
                reason,
                revokedPermission: 1,
                addedPermission: 0,
                time: 1000 + index,
                userSnapshot: {},
                fullRecord: {},
                fetchLogId: log.id
            });
        }
        // Verify SQL backfill produces identical card_group_hash values for legacy/raw-inserted rows.
        expect(await JudgementService.backfillCardGroupHashes()).toBe(4);
        expect(await JudgementService.backfillCardGroupHashes()).toBe(0);
        const response = await JudgementService.list({ ...judgementQuery, limit: 10 });
        expect(response.pagination.total).toBe(4);
        expect(response.items.map((item: any) => item.reason)).toEqual([...reasons].reverse());

        // Second identical unfiltered page read should hit Redis cache with zero SQL queries.
        runtime.queries.length = 0;
        const cached = await JudgementService.list({ ...judgementQuery, limit: 10 });
        expect(cached.pagination.total).toBe(4);
        expect(runtime.queries).toHaveLength(0);

        const cardIndex = await runtime.database.query(
            "SHOW INDEX FROM judgement_record WHERE Key_name = 'idx_judgement_record_card_group_time_id'"
        );
        expect(cardIndex.map((column: any) => column.Column_name)).toEqual([
            'card_group_hash',
            'time',
            'id'
        ]);
    });
});
