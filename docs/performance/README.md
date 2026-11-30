# Backend performance verification

Baseline: `1aea99f9ca8fc794f652fa1dc406b4bd0c271887`. The benchmark loads the actual baseline services from Git and the actual working-tree services, rather than copying their algorithms. Each runtime has its own disposable MariaDB database and Redis namespace. No application `config.yml` is loaded.

## Results

The final run used Windows 11, Node 26.13.1, MariaDB 11.4.5, Redis 5.0.14.1, and an Intel Core i5-13500. Each case has two warmups and nine measured samples; baseline and optimized execution alternate, with explicit GC outside the timed section. Values below are median milliseconds for the entire named workload.

| Workload                                            | Baseline ms | Optimized ms |   Speedup | SQL statements |
| --------------------------------------------------- | ----------: | -----------: | --------: | -------------- |
| Recent articles, 20 uncached rows                   |       13.08 |         6.15 |     2.13x | 2 → 1          |
| Recommendation hydration, 20 rows                   |        5.51 |         2.95 |     1.87x | 1 → 1          |
| Bearer validation, 100 sequential warm reads        |       39.46 |        15.01 |     2.63x | 100 → 0        |
| View counts, 300 increments including durable flush |      480.69 |        43.08 |    11.16x | 300 → 1        |
| Comment authors, 200 existing users                 |      133.29 |        11.89 |    11.21x | 200 → 2        |
| Judgement cards, 10,000 records / 1,000 groups      |       87.20 |        45.85 |     1.90x | 2 → 2          |
| Title matching, 2,000 varied-length candidates      |       86.42 |        73.67 |     1.17x | 0 → 0          |
| Hybrid formatting, 200 candidates / 5 page hits     |    2,127.59 |         0.77 | 2,780.80x | 0 → 0          |

All eight measured workloads improved. These are local service-call measurements, not HTTP or production latency estimates. The last two cases use fixed external-service responses. The highlight stress case contains long Unicode summaries; its large ratio combines removing repeated suffix allocation with formatting only the requested page, and does not describe overall search latency. External LLM, Chroma, Tor, and Meilisearch network performance was not measured.

Fixture sizes are 200 users with 66,000-byte introductions, 300 articles with 84,000-byte Unicode bodies, and 10,000 judgement records in 1,000 groups. Query-result serialization sizes are recorded outside the timed section and are not HTTP payload sizes. The final machine-readable report includes every sample, p95, SQL count, returned JSON bytes, versions, and fixture sizes: [backend-performance.json](backend-performance.json).

The [initial report](backend-performance.initial.json) exposed a regression in card pagination: 47.71 → 82.38 ms (0.58x baseline speed). The repair removes a duplicate grouping/count scan using `COUNT(*) OVER()` and joins only the selected records' fetch timestamps, retaining exact binary reason equality and correct totals on out-of-range pages. The final card workload executes two statements instead of the initial four. Compare each run's own baseline/optimized pair; absolute times vary between runs.

## Regression coverage

The change adds 61 test cases beyond the previous 231-case backend suite. Running the existing Redis-dependent cases as well gives **292 backend tests, zero skips**. The complete workspace run also passes **62 frontend tests and 38 Markdown-renderer tests**. Backend build, ESLint, and Prettier pass.

| Area                       | Added coverage                                                                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Article reads              | Authoritative deletion checks before cached bodies; moderator/admin access; restoration and missing-row handling; Unicode SQL previews; transaction-manager/cache bypass; public author projection                             |
| Article writes             | Narrow summary updates preserve concurrent bodies; targeted cache invalidation; author title cache refresh                                                                                                                     |
| View counts                | Real Redis atomic drain; concurrent flushes; 201 IDs spanning SQL chunks; deleted/missing rows; unchanged timestamps; Redis/direct-SQL failures; restoration and graceful shutdown                                             |
| Authentication             | Actual MariaDB case/trailing-space collation behavior; exact token comparison; actual Redis Lua races for logout, role change, and account binding; Redis read/write failures                                                  |
| Public content             | Announcement null caching, sanitization, TTLs, date rehydration, invalidation/rollback; notification visibility and per-user read states; empty visible sets; advertisement public projection                                  |
| Comments and peering       | Transactional comment replacement/rollback, public authors, covering index, post-commit cache invalidation for peer inserts, author changes, and version imports                                                               |
| Embeddings and LLM         | Maximum four concurrent chunk requests; stable single-batch vector writes; concurrent deletion repair; upstream records without LLM calls; provider failures; document-free recall; cancellation forwarding and client timeout |
| Search and recommendations | Timeout abort and timer cleanup; page-only Unicode highlights; omitted vector documents; equivalence to exhaustive title scoring and tie order                                                                                 |
| Judgements                 | Real SQL exact grouping for case, trailing whitespace, null/empty, long prefixes, and Unicode normalization; all pages and filters; bounded statement count; log projection                                                    |
| Workers and lifecycle      | Summary/embedding/censorship metadata paths and missing targets; rebuild failure isolation; non-overlapping queue polling; cleanup; cold refresh-state sweep; top-ten equivalence to full sorting                              |

The integration suite is opt-in locally and always enabled in [CI Backend Tests](../../.github/workflows/ci-backend-tests.yml), which provisions MariaDB 11.4 and Redis 7.4. Unit tests remain usable without running services.

## Reproduce

Start disposable MariaDB and Redis instances on loopback ports `23306` and `26379`, respectively. The database user must be able to create and drop databases. Only newly created random `luogu_perf_*` databases and unique `luogu-perf:*` Redis prefixes are cleaned up by the harness.

From the repository root in PowerShell:

```powershell
$env:BACKEND_INTEGRATION = '1'
$env:BACKEND_TEST_MYSQL_PASSWORD = '<test instance password>'
$env:WORKFLOW_REDIS_TEST_PORT = '26379'
npm test

$env:TS_NODE_PROJECT = 'packages/backend/tsconfig.json'
node --expose-gc -r ts-node/register/transpile-only packages/backend/test/benchmark-backend.ts
```

Optional variables: `BACKEND_TEST_MYSQL_PORT`, `BACKEND_TEST_MYSQL_USER`, and `BACKEND_TEST_REDIS_PORT`. The benchmark accepts `--base=<git-ref>` and `--case=judgement` (or another workload substring) for focused comparisons. It requires the baseline commit to be present in the local Git history. Each run creates its own data, verifies equivalent result identities, and removes its databases and Redis keys in `finally`.
