# Article Tagging System Specification

## 1. Scope

This specification defines the controlled-vocabulary hybrid tagging system for articles (`article.tags`), covering:

1. The shared controlled taxonomy `ARTICLE_TAG_TAXONOMY` (`packages/backend/src/services/article-tagging.service.ts`).
2. Tiered deterministic rule scoring (`scoreArticleTagsByRules`, `extractArticleTagsByRules`, `mergeArticleTags`, `canonicalizeTag`).
3. Incremental tag generation piggybacked on `ArticleSummaryService` (`packages/backend/src/services/article-summary.service.ts`).
4. Persistence in `ArticleService`, worker integration (`SummaryHandler`, `UpdateArticleSummaryHandler`, `UpdateArticleSummaryRebuildHandler`), Meilisearch partial tag sync (`SearchService.updateArticleTagsBatch`), and stock backfill CLI (`packages/backend/src/scripts/backfill-article-tags.ts`).

## 2. Controlled Taxonomy & Normalization

### 2.1 Constants

- `MAX_ARTICLE_TAGS = 5`
- `BODY_TAG_SCAN_CHARS = 2000`
- `MIN_BODY_MATCH_COUNT = 2`

### 2.2 Taxonomy Entries

`ARTICLE_TAG_TAXONOMY` is an ordered array of canonical tag definitions (`ArticleTagDefinition`), divided into 4 domains (`algorithm`, `contest`, `genre`, `engineering`), preserving all 34 topic tags used by `recommendation-profile.ts`:

- `algorithm`: `动态规划`, `线段树`, `树状数组`, `图论`, `最短路`, `最小生成树`, `二分图`, `树上问题`, `网络流`, `数论`, `字符串`, `平衡树`, `多项式`, `概率期望`, `博弈论`, `计算几何`, `分块与莫队`, `搜索与剪枝`, `贪心与二分`, `组合数学`, `线性代数`, `构造`, `模拟`, `数据结构`, `数学`
- `contest`: `NOIP`, `NOI`, `CSP-J`, `CSP-S`, `CSP`, `省选`, `ICPC / XCPC`, `Codeforces`, `AtCoder`, `USACO`, `UVA`, `SPOJ`, `IOI`
- `genre`: `题解`, `游记`, `退役记`, `模板整理`, `题单与总结`, `学习笔记`, `错题复盘`, `文化课`, `闲话`, `赛事总结`
- `engineering`: `C++`, `Python`, `Java`, `Rust`, `Go`, `前端开发`, `后端开发`, `数据库`, `Linux / 运维`, `AI / 大模型`, `计算机底层`, `LaTeX`, `工具教程`

`ARTICLE_TAG_NAMES` is `ARTICLE_TAG_TAXONOMY.map(entry => entry.tag)`.

Each entry defines:

- `tag: string` (unique canonical display name, `<= 24` chars)
- `domain: 'algorithm' | 'contest' | 'genre' | 'engineering'`
- `pattern: RegExp` (case-insensitive pattern without stateful global flag `g`)
- `aliases?: readonly string[]` (canonicalization aliases, case-insensitive)
- `categoryBoost?: readonly number[]` (`ArticleCategory` values matching this tag's natural category)

### 2.3 `canonicalizeTag(raw: string): string | null`

1. Trim `raw`, strip any leading `#`, strip matching wrapping quotes or brackets (`"`, `'`, `` ` ``, `「`, `」`, `【`, `】`, `[`, `]`), and trim again.
2. Reject empty strings and reserved sentinel tokens (`NONE`, `无`, `NULL`, `N/A`, case-insensitive).
3. Match case-insensitively against every entry's `tag` and `aliases` (and trimmed space-collapsed form).
4. Return the canonical `entry.tag`, or `null` when not found (strict closed-world whitelist).

## 3. Tiered Rule Engine & Tag Merging

### 3.1 `scoreArticleTagsByRules(input: ArticleTaggingInput): ScoredArticleTag[]`

`ArticleTaggingInput` accepts `{ title?: string | null; summary?: string | null; content?: string | null; category?: number | null; solutionForPid?: string | null }`.

For each entry in `ARTICLE_TAG_TAXONOMY`:

1. **`title` match**: if `entry.pattern.test(title)`, add `+3`.
2. **`summary` match**: if `entry.pattern.test(summary)`, add `+2`.
3. **`content` prefix match**: normalize `contentPrefix = content.slice(0, BODY_TAG_SCAN_CHARS)`. Count non-overlapping matches using a global clone of `entry.pattern` (guarding zero-width matches). If `matchCount >= MIN_BODY_MATCH_COUNT` (`2`), add `+1`. Single incidental mentions in body text contribute `0`.
4. **`solutionForPid` platform & genre signal**:
    - Trim `pid = (input.solutionForPid ?? '').trim()`.
    - When `pid` is non-empty:
        - `/^CF/i` adds `+3` to `Codeforces`.
        - `/^AT_/i` adds `+3` to `AtCoder`.
        - `/^UVA/i` adds `+2` to `UVA`.
        - `/^SP\d/i` adds `+2` to `SPOJ`.
5. **`categoryBoost` & solution genre signal**:
    - When `entry.tag === '题解'` and (`input.category === 2` or `pid.length > 0`): add `+2`.
    - For all other entries, when `input.category` is included in `entry.categoryBoost` AND the entry already accumulated `score > 0` from steps 1–4: add `+1`.
6. Keep entries with `score >= 2`.
7. Sort by `score` descending, breaking ties by ascending taxonomy order.

### 3.2 `extractArticleTagsByRules(input: ArticleTaggingInput, maxTags = MAX_ARTICLE_TAGS): string[]`

Returns `scoreArticleTagsByRules(input).slice(0, clamp(maxTags)).map(item => item.tag)`.

### 3.3 `mergeArticleTags(ruleScores: readonly ScoredArticleTag[], llmTags: readonly string[], maxTags = MAX_ARTICLE_TAGS): string[]`

1. Collect unique canonical tags in priority order:
   a. High-confidence rule tags where `score >= 3` (in `ruleScores` order).
   b. Validated LLM tags mapped via `canonicalizeTag` (ignoring `null` / out-of-vocabulary strings).
   c. Remaining qualifying rule tags where `score >= 2` (in `ruleScores` order).
2. Deduplicate preserving first-seen order and truncate to `maxTags`.

## 4. LLM Summary Piggybacking (`ArticleSummaryService`)

### 4.1 Prompt & Output Contract

- `SUMMARY_SYSTEM_PROMPT` and `ArticleSummaryService.generateWithTags(content)` instruct the `summary` model to output:
    - Line 1: the clean single-paragraph summary obeying all summary rules (or `__EMPTY_SUMMARY__` for invalid/empty content).
    - Final line: `TAGS: 标签1, 标签2` selecting 0–4 tags strictly from `ARTICLE_TAG_NAMES` (or `TAGS: NONE` when none apply; omitted/empty when `__EMPTY_SUMMARY__`).

### 4.2 `parseSummaryAndTagsOutput(raw: string): { summary: string; tags: string[] }`

1. Unwrap outer Markdown code fences and wrapper XML tags (`<summary>`, `<content>`, etc.).
2. Detect a trailing line matching `/^(?:TAGS|标签)\s*[:：]\s*(.*)$/i`:
    - Remove that trailing line from the summary candidate text.
    - Split its value on `,`, `，`, `、`, `;`, `；`; map each token via `canonicalizeTag`; deduplicate and cap at `MAX_ARTICLE_TAGS`.
3. Pass the remaining summary text through `normalizeSummaryOutput`.
4. If the resulting `summary` is empty (including `__EMPTY_SUMMARY__`), return `{ summary: '', tags: [] }` (tags are never emitted for empty summaries).

### 4.3 `normalizeSummaryOutput(raw: string): string`

Strips any trailing `TAGS:` / `标签：` line after fence/wrapper unwrapping (before collapsing whitespace) so `ArticleSummaryService.generate(content)` returns pure summary text with zero tag-line leakage.

### 4.4 `ArticleSummaryService.generateWithTags(content: string)`

1. If `content.trim().length === 0`, return `{ summary: '', tags: [] }` without calling `llm.chat`.
2. Truncate to `12000` characters, neutralize forged delimiter markers, call `llm.chat(..., 'summary')`, and return `parseSummaryAndTagsOutput(result.content ?? '')`.
3. `ArticleSummaryService.generate(content)` delegates to `(await this.generateWithTags(content)).summary`.

## 5. Persistence, Workers, Search Sync & Backfill

1. **`ArticleService.saveLuoguArticle`**: sets `tags` to `extractArticleTagsByRules({ title: data.title, content: data.content, category: data.category, solutionForPid: data.solutionFor?.pid })` on insert and non-skipped updates.
2. **`SummaryHandler` (`llm:summary`)**: calls `ArticleSummaryService.generateWithTags(content)` and returns `{ text: result.summary, tags: result.tags }`.
3. **`UpdateArticleSummaryHandler` (`update:article_summary`)**: reads `summary = data.text` and optional `llmTags = Array.isArray(data.tags) ? data.tags : []` from upstream `ChildrenValues`, and calls `ArticleService.updateArticleSummaryAndTags(articleId, summary, llmTags)`.
4. **`ArticleService.updateArticleSummaryAndTags(id, summary, llmTags?, manager?)`**:
    - Loads `{ id, title, category, solution_for_pid, LEFT(content, 2000) AS content_prefix }` for `id` (returning `null` if absent).
    - Computes `ruleScores = scoreArticleTagsByRules({ title, summary, content: contentPrefix, category, solutionForPid })`.
    - Computes `mergedTags = mergeArticleTags(ruleScores, llmTags ?? [])`.
    - Updates both `summary` and `tags: mergedTags` in one `repo.update({ id }, { summary, tags: mergedTags })` call, evicts `article:${id}` when `manager` is absent, and returns `mergedTags`.
5. **`UpdateArticleSummaryRebuildHandler` (`update:article_summary_rebuild`)**: calls `ArticleSummaryService.generateWithTags(article.content)`, calls `ArticleService.updateArticleSummaryAndTags(article.id, summary, tags)`, and then calls `SearchService.upsertArticleById(article.id)`.
6. **`SearchService.updateArticleTagsBatch(updates)`**: when Meilisearch is enabled and `updates` is non-empty, issues `index.updateDocuments(updates, { primaryKey: 'id' })` and waits with `config.network.timeout`; returns count of synced records (`0` when disabled or empty).
7. **Stock backfill CLI (`packages/backend/src/scripts/backfill-article-tags.ts`, script `backfill:article-tags`)**:
    - Scans `SELECT id, title, summary, category, solution_for_pid, tags, LEFT(content, 2000) AS content_prefix FROM article WHERE deleted = 0 AND id > ? ORDER BY id ASC LIMIT ?` in cursor batches.
    - Supports `--batch-size=N` (`1..2000`, default `500`), `--dry-run`, `--only-empty`, `--skip-search`.
    - Computes `extractArticleTagsByRules(...)`; updates changed rows in MariaDB inside a per-batch transaction and calls `SearchService.updateArticleTagsBatch(...)` unless `--dry-run` or `--skip-search`.
8. **Automatic Startup Backfill (`ArticleService.backfillEmptyArticleTags(batchSize = 500)`)**:
    - Triggered non-blockingly inside the `server.listen(...)` callback in `packages/backend/src/index.ts`.
    - Checks Redis key `article:tags:backfill:v1:done`; if set, returns `{ skipped: true, processed: 0, updated: 0, searchSynced: 0 }`.
    - Acquires Redis lock `article:tags:backfill:v1:lock` via `SET ... '1' EX 600 NX`; if not acquired, returns `{ skipped: true, processed: 0, updated: 0, searchSynced: 0 }`.
    - Scans non-deleted articles in cursor batches (`WHERE deleted = 0 AND id > ? ORDER BY id ASC LIMIT ?`) selecting only `id, title, summary, category, solution_for_pid, tags, LEFT(content, 2000) AS content_prefix`.
    - Only updates rows whose existing `tags` array is empty and `extractArticleTagsByRules(...)` produces non-empty tags (never overwrites existing tags).
    - Persists each changed batch inside a MariaDB transaction, performs best-effort `SearchService.updateArticleTagsBatch` sync (catching/logging search errors without aborting), refreshes `article:tags:backfill:v1:lock` TTL (`EXPIRE 600`), and yields `50` ms between batches.
    - Upon clean completion, sets `article:tags:backfill:v1:done` (`'1'`) in Redis and deletes `article:tags:backfill:v1:lock` in `finally`.

## 6. File Locations

- Entry point hook: `packages/backend/src/index.ts`
- Tagging service: `packages/backend/src/services/article-tagging.service.ts`
- Summary service: `packages/backend/src/services/article-summary.service.ts`
- Article service: `packages/backend/src/services/article.service.ts`
- Search service: `packages/backend/src/services/search.service.ts`
- Workers: `packages/backend/src/workers/types.ts`, `packages/backend/src/workers/handlers/task/llm/summary.handler.ts`, `packages/backend/src/workers/handlers/task/update/update-article-summary.handler.ts`, `packages/backend/src/workers/handlers/task/update/update-article-summary-rebuild.handler.ts`
- Profile topic extraction: `packages/backend/src/services/recommendation-profile.ts`
- Backfill script: `packages/backend/src/scripts/backfill-article-tags.ts`
- Tests: `packages/backend/test/article-tagging.test.ts`, `packages/backend/test/article-summary.test.ts`
