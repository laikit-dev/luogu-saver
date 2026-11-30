import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { createBackendRuntime, loadBackend } from './helpers/backend-runtime';

const base =
    process.argv.find(value => value.startsWith('--base='))?.slice(7) ||
    '1aea99f9ca8fc794f652fa1dc406b4bd0c271887';
const repositoryRoot = resolve(__dirname, '../../..');
const selectedCase = process.argv.find(value => value.startsWith('--case='))?.slice(7);
if (selectedCase && !/^[a-z-]+$/.test(selectedCase)) {
    throw new Error('--case must contain lowercase letters or hyphens');
}
const output = resolve(
    repositoryRoot,
    `docs/performance/backend-performance${selectedCase ? `.${selectedCase}` : ''}.json`
);
const sampleCount = 9;
type Runtime = Awaited<ReturnType<typeof createBackendRuntime>>;
type Operation = { run: () => Promise<unknown>; queries?: string[] };
type Measurements = { ms: number[]; queries: number[]; bytes: number };

function median(values: number[]) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

async function compare(name: string, before: Operation, after: Operation) {
    if (selectedCase && !name.toLowerCase().includes(selectedCase)) {
        return undefined;
    }
    const observations: Measurements[] = [
        { ms: [], queries: [], bytes: 0 },
        { ms: [], queries: [], bytes: 0 }
    ];
    for (let iteration = -2; iteration < sampleCount; iteration++) {
        const order = iteration % 2 === 0 ? [0, 1] : [1, 0];
        for (const side of order) {
            global.gc?.();
            const operation = side === 0 ? before : after;
            if (operation.queries) {
                operation.queries.length = 0;
            }
            const start = performance.now();
            const result = await operation.run();
            const elapsed = performance.now() - start;
            if (iteration >= 0) {
                observations[side].ms.push(elapsed);
                observations[side].queries.push(operation.queries?.length || 0);
                observations[side].bytes = Buffer.byteLength(JSON.stringify(result) || 'null');
            }
        }
    }
    const summarize = (data: Measurements) => ({
        medianMs: median(data.ms),
        p95Ms: [...data.ms].sort((a, b) => a - b)[Math.ceil(data.ms.length * 0.95) - 1],
        sqlQueries: median(data.queries),
        returnedJsonBytes: data.bytes,
        samplesMs: data.ms
    });
    const baseline = summarize(observations[0]);
    const optimized = summarize(observations[1]);
    const result = { name, baseline, optimized, speedup: baseline.medianMs / optimized.medianMs };
    console.log(
        `${name}: ${baseline.medianMs.toFixed(2)} -> ${optimized.medianMs.toFixed(2)} ms (${result.speedup.toFixed(2)}x); SQL ${baseline.sqlQueries} -> ${optimized.sqlQueries}`
    );
    return result;
}

async function seed(runtime: Runtime) {
    const { User } = runtime.load('entities/user');
    const { Article } = runtime.load('entities/article');
    const { RegisteredUser } = runtime.load('entities/registered-user');
    const { JudgementRecord } = runtime.load('entities/judgement-record');
    const { JudgementFetchLog } = runtime.load('entities/judgement-fetch-log');
    await User.getRepository().insert(
        Array.from({ length: 200 }, (_, index) => ({
            id: index + 1,
            name: `Author ${index + 1}`,
            color: 'Blue',
            badge: 'NOI',
            introduction: 'Profile introduction. '.repeat(3000),
            slogan: 'Slogan',
            prizes: []
        }))
    );
    const body = '中文 article content 😀 '.repeat(3000);
    for (let start = 0; start < 300; start += 30) {
        await Article.getRepository().insert(
            Array.from({ length: 30 }, (_, offset) => {
                const index = start + offset;
                return {
                    id: `a${String(index).padStart(7, '0')}`,
                    title: `Title ${index}`,
                    content: body,
                    authorId: (index % 200) + 1,
                    category: 2,
                    tags: ['dp'],
                    summary: 'Summary '.repeat(20)
                };
            })
        );
    }
    await RegisteredUser.getRepository().insert({
        cpOAuthSub: 'benchmark',
        luoguUid: 42,
        name: 'Account',
        role: 1,
        token: 'abcdef0123456789abcdef0123456789'
    });
    const log = await JudgementFetchLog.getRepository().save({
        recordCount: 10_000,
        rawResponse: 'raw'.repeat(100_000)
    });
    for (let start = 0; start < 10_000; start += 200) {
        await JudgementRecord.getRepository().insert(
            Array.from({ length: 200 }, (_, offset) => {
                const index = start + offset;
                return {
                    dedupKey: String(index).padStart(64, '0'),
                    uid: index + 1,
                    name: `User ${index}`,
                    reason: `Reason ${index % 1000}`,
                    revokedPermission: 1,
                    addedPermission: 0,
                    time: 1_700_000_000 + index,
                    userSnapshot: { name: `User ${index}`, detail: 'x'.repeat(500) },
                    fullRecord: { snapshot: 'x'.repeat(2000) },
                    fetchLogId: log.id
                };
            })
        );
    }
}

function cpuServices(revision?: string) {
    const config = {
        meilisearch: { enable: true, articleIndexName: 'test' },
        network: { timeout: 5000 },
        chroma: { enable: true },
        recommendation: { relevantThreshold: 0.75 },
        llm: { scenarios: { embedding: { use: 'fixture:model' } } }
    };
    const source = 'P3372 线段树 题解';
    const titles = Array.from({ length: 2000 }, (_, index) => ({
        id: `t${index}`,
        title:
            index % 100 === 0
                ? source
                : `unrelated ${'long-title '.repeat((index % 60) + 20)} ${index}`
    }));
    const rows = (ids: string[]) =>
        ids.map(id => ({
            id,
            title: id,
            category: 2,
            summary: '',
            tags: [],
            updatedAt: new Date(0)
        }));
    const { load } = loadBackend(
        {
            '@/config': { config },
            '@/lib/logger': {
                logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }
            },
            '@/lib/redis': { redisClient: {} },
            '@/lib/llm': { llm: { embedding: async () => ({ embedding: [] }) } },
            '@/services/article.service': {
                ArticleService: {
                    getArticleTitlesByAuthor: async () => titles,
                    getRecommendationArticlesByIds: async (ids: string[]) => rows(ids)
                }
            },
            '@/services/search.service': {
                SearchService: { searchArticleTitleCandidates: async () => [] }
            },
            '@/services/embedding.service': { EmbeddingService: { getVector: async () => null } }
        },
        revision
    );
    const { RecommendationService } = load('services/recommendation.service');
    const { SearchService } = load('services/search.service');
    const hits = Array.from({ length: 200 }, (_, index) => ({
        id: `h${index}`,
        summary: '😀 Summary '.repeat(500),
        _formatted: { summary: `<mark>${'😀 Summary '.repeat(500)}</mark>` }
    }));
    SearchService.client = {
        index: () => ({ search: async () => ({ hits, totalHits: 200, processingTimeMs: 0 }) })
    };
    SearchService.articleIndexReady = Promise.resolve();
    return {
        titles: () =>
            RecommendationService.getRelevantArticle(
                'source',
                0,
                { id: 'source', title: source, authorId: 1 },
                20
            ),
        highlights: () => SearchService.searchArticles({ q: 'fixture', page: 4, limit: 5 })
    };
}

async function main() {
    const baseline = await createBackendRuntime(base);
    let optimized: Runtime | undefined;
    try {
        optimized = await createBackendRuntime();
        console.log(`Seeding identical isolated databases for ${base} and working tree...`);
        await seed(baseline);
        await seed(optimized);
        const before = baseline.load('services/article.service').ArticleService;
        const after = optimized.load('services/article.service').ArticleService;
        const beforeAuth = baseline.load('services/registered-user.service').RegisteredUserService;
        const afterAuth = optimized.load('services/registered-user.service').RegisteredUserService;
        const beforeUser = baseline.load('services/user.service').UserService;
        const afterUser = optimized.load('services/user.service').UserService;
        const beforeJudgement = baseline.load('services/judgement.service').JudgementService;
        const afterJudgement = optimized.load('services/judgement.service').JudgementService;
        const ids = Array.from({ length: 20 }, (_, index) => `a${String(index).padStart(7, '0')}`);
        const results = [];
        assert.deepEqual(
            (await before.getRecommendationArticlesByIds(ids)).map((row: any) => row.id),
            (await after.getRecommendationArticlesByIds(ids)).map((row: any) => row.id)
        );
        results.push(
            await compare(
                'recent articles: 20 uncached rows',
                {
                    run: () => before.getRecentArticles(20, new Date(0), baseline.database.manager),
                    queries: baseline.queries
                },
                {
                    run: () =>
                        after.getRecentArticles(20, new Date(0), optimized!.database.manager),
                    queries: optimized.queries
                }
            )
        );
        results.push(
            await compare(
                'recommendation hydration: 20 rows',
                {
                    run: () => before.getRecommendationArticlesByIds(ids),
                    queries: baseline.queries
                },
                { run: () => after.getRecommendationArticlesByIds(ids), queries: optimized.queries }
            )
        );
        const token = 'abcdef0123456789abcdef0123456789';
        await afterAuth.validateBearerToken(token);
        results.push(
            await compare(
                'bearer validation: 100 sequential warm reads',
                {
                    run: async () => {
                        let value;
                        for (let i = 0; i < 100; i++) {
                            value = await beforeAuth.validateBearerToken(token);
                        }
                        return value;
                    },
                    queries: baseline.queries
                },
                {
                    run: async () => {
                        let value;
                        for (let i = 0; i < 100; i++) {
                            value = await afterAuth.validateBearerToken(token);
                        }
                        return value;
                    },
                    queries: optimized.queries
                }
            )
        );
        results.push(
            await compare(
                'view counts: 300 increments including durable flush',
                {
                    run: async () => {
                        for (let i = 0; i < 300; i++) {
                            await before.incrementViewCount(ids[i % ids.length]);
                        }
                        return { views: 300 };
                    },
                    queries: baseline.queries
                },
                {
                    run: async () => {
                        for (let i = 0; i < 300; i++) {
                            await after.incrementViewCount(ids[i % ids.length]);
                        }
                        await after.flushViewCounts();
                        return { views: 300 };
                    },
                    queries: optimized.queries
                }
            )
        );
        const authors = Array.from({ length: 200 }, (_, index) => ({
            id: index + 1,
            name: `Commenter ${index}`,
            color: 'Blue',
            ccfLevel: 0,
            xcpcLevel: 0
        }));
        results.push(
            await compare(
                'comment authors: 200 existing users',
                {
                    run: async () => {
                        for (const author of authors) {
                            await beforeUser.upsertLuoguUser(author);
                        }
                        return { authors: authors.length };
                    },
                    queries: baseline.queries
                },
                {
                    run: async () => {
                        await afterUser.upsertLuoguUsers(authors);
                        return { authors: authors.length };
                    },
                    queries: optimized.queries
                }
            )
        );
        const query = {
            page: 2,
            limit: 10,
            uids: [],
            revokedPermissions: [],
            addedPermissions: [],
            noPermission: false,
            group: 'card'
        };
        const judgementIdentity = (result: any) => ({
            pagination: result.pagination,
            items: result.items.map((item: any) => ({
                id: item.id,
                uid: item.uid,
                reason: item.reason,
                time: item.time,
                revoked: item.revoked_permission,
                added: item.added_permission
            }))
        });
        assert.deepEqual(
            judgementIdentity(await beforeJudgement.list(query)),
            judgementIdentity(await afterJudgement.list(query))
        );
        results.push(
            await compare(
                'judgement cards: 10000 records / 1000 groups',
                { run: () => beforeJudgement.list(query), queries: baseline.queries },
                { run: () => afterJudgement.list(query), queries: optimized.queries }
            )
        );
        const beforeCpu = cpuServices(base);
        const afterCpu = cpuServices();
        assert.deepEqual(await beforeCpu.titles(), await afterCpu.titles());
        results.push(
            await compare(
                'title matching: 2000 varied-length candidates',
                { run: beforeCpu.titles },
                { run: afterCpu.titles }
            )
        );
        const beforeHighlights = await beforeCpu.highlights();
        const afterHighlights = await afterCpu.highlights();
        assert.deepEqual(beforeHighlights.hits, afterHighlights.hits);
        results.push(
            await compare(
                'hybrid formatting: 200 candidates / 5 page hits',
                { run: beforeCpu.highlights },
                { run: afterCpu.highlights }
            )
        );
        const server = await optimized.database.query('SELECT VERSION() AS version');
        const redisInfo = await optimized.redis.info('server');
        const report = {
            generatedAt: new Date().toISOString(),
            baselineRef: base,
            workingTreeBase: execFileSync('git', ['rev-parse', 'HEAD'], {
                cwd: repositoryRoot,
                encoding: 'utf8'
            }).trim(),
            environment: {
                node: process.version,
                platform: platform(),
                osRelease: release(),
                cpu: cpus()[0].model,
                mariaDB: server[0].version,
                redis: redisInfo.match(/redis_version:([^\r\n]+)/)?.[1]
            },
            method: {
                measuredSamples: sampleCount,
                warmupSamples: 2,
                order: 'alternating baseline/optimized',
                gc: Boolean(global.gc),
                data: {
                    users: 200,
                    userIntroductionBytes: Buffer.byteLength('Profile introduction. '.repeat(3000)),
                    articles: 300,
                    articleContentBytes: Buffer.byteLength('中文 article content 😀 '.repeat(3000)),
                    judgementRecords: 10_000,
                    judgementGroups: 1000
                },
                scope: 'local service calls against real loopback MariaDB and Redis; CPU cases use fixed external-service fixtures; not HTTP or production latency'
            },
            results: results.filter(Boolean)
        };
        mkdirSync(dirname(output), { recursive: true });
        writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
        console.log(`Saved ${output}`);
    } finally {
        await optimized?.close();
        await baseline.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
