# Judgement System Specification

## 1. Scope

The judgement system integrates the Luogu judgement history into the main Luogu Saver backend and frontend. It owns persistence, fixed-interval synchronization, and public read APIs.

The legacy Express server, legacy static pages, the legacy SQLite runtime, and browser requests to `jdmt.luogu.me` are outside the integrated runtime.

## 2. Persistence

### 2.1 Judgement Record

Table name: `judgement_record`.

| Column               | Type         | Constraints      | Description                                 |
| -------------------- | ------------ | ---------------- | ------------------------------------------- |
| `id`                 | INT UNSIGNED | PRIMARY KEY      | Record identifier                           |
| `dedup_key`          | CHAR(64)     | UNIQUE, NOT NULL | Stable SHA-256 duplicate key                |
| `card_group_hash`    | CHAR(64)     | NULLABLE         | Deterministic SHA-256 card grouping key     |
| `uid`                | INT UNSIGNED | NOT NULL         | Luogu user ID                               |
| `name`               | VARCHAR(255) | NOT NULL         | User name captured with the event           |
| `reason`             | TEXT         | NULLABLE         | Judgement reason                            |
| `revoked_permission` | INT UNSIGNED | DEFAULT 0        | Revoked permission bit set                  |
| `added_permission`   | INT UNSIGNED | DEFAULT 0        | Added permission bit set                    |
| `time`               | INT UNSIGNED | NOT NULL         | Luogu event time in Unix seconds            |
| `user_snapshot`      | JSON         | NOT NULL         | Complete user object returned by Luogu      |
| `full_record`        | JSON         | NOT NULL         | Complete judgement object returned by Luogu |
| `fetch_log_id`       | INT UNSIGNED | NOT NULL         | Fetch that first persisted this record      |
| `created_at`         | DATETIME     | NOT NULL         | Local persistence time                      |

The duplicate key SHALL be the lowercase hexadecimal SHA-256 digest of the JSON array `[uid, time, reason ?? "", revokedPermission, addedPermission]`.

The card group hash (`card_group_hash`) SHALL be the lowercase hexadecimal SHA-256 digest of:

- `${revokedPermission}:${addedPermission}:N` when `reason === null`, or
- `${revokedPermission}:${addedPermission}:S:${Buffer.from(reason, 'utf8').toString('hex').toUpperCase()}` when `reason !== null`.

This digest is byte-for-byte identical to MariaDB `SHA2(CONCAT(revoked_permission, ':', added_permission, ':', IF(reason IS NULL, 'N', CONCAT('S:', HEX(CONVERT(reason USING utf8mb4))))), 256)`, preserving exact case, trailing whitespace, `NULL` vs `""`, long-prefix, and Unicode normalization distinctions.

The table SHALL index `(time, id)`, `(uid, time, id)`, `(created_at, id)`, `fetch_log_id`, and `(card_group_hash, time, id)`. Both `JudgementService.persistFetchedResult` and peer import SHALL populate `card_group_hash` on insert. `JudgementService.backfillCardGroupHashes()` SHALL idempotently populate any legacy rows with `card_group_hash IS NULL` in bounded `ORDER BY id` batches with transaction-conflict retry in the background after backend HTTP startup without blocking readiness. Grouped reads SHALL compute the equivalent hash in SQL for rows whose persisted hash is `NULL`. When the duplicate key already exists, synchronization SHALL preserve the first persisted snapshots and fetch-log association.

Peer import (`peering-system.spec.md` Section 12.6) inserts records received from the other peer with the same duplicate key. For such a record, `user_snapshot` is the peer's `user` object and `full_record` is `{ user, time, reason, revokedPermission, addedPermission }` rebuilt from the peer item.

### 2.2 Fetch Log

Table name: `judgement_fetch_log`.

| Column             | Type         | Constraints                 | Description                       |
| ------------------ | ------------ | --------------------------- | --------------------------------- |
| `id`               | INT UNSIGNED | PRIMARY KEY, AUTO_INCREMENT | Fetch identifier                  |
| `fetched_at`       | DATETIME     | NOT NULL                    | Fetch completion time             |
| `record_count`     | INT UNSIGNED | NOT NULL                    | Valid records returned by Luogu   |
| `new_record_count` | INT UNSIGNED | DEFAULT 0                   | Newly inserted records            |
| `skipped_count`    | INT UNSIGNED | DEFAULT 0                   | Duplicate records skipped         |
| `status`           | VARCHAR(16)  | `success` or `error`        | Fetch outcome                     |
| `error_message`    | VARCHAR(255) | NULLABLE                    | Normalized failure reason         |
| `raw_response`     | LONGTEXT     | NULLABLE                    | Successful upstream JSON response |
| `source`           | VARCHAR(16)  | NOT NULL, DEFAULT `luogu`   | `luogu` or `peer`                 |

Every persisted judgement record SHALL reference an existing fetch log. Fetches of the Luogu judgement page write `source = 'luogu'`. Peer import writes one `source = 'peer'` log per applied page that inserts at least one record, with `raw_response = NULL`.

## 3. Worker Handler Upstream Fetch

The `JudgementHandler` module SHALL request the fixed URL `https://www.luogu.com.cn/judgement` itself with:

1. Method `GET`.
2. Header `X-Requested-With: XMLHttpRequest`.
3. Header `Referer` equal to `https://www.luogu.com.cn/judgement`.
4. Browser-compatible `Accept`, `Accept-Language`, `Cache-Control`, `Pragma`, and `User-Agent` headers.
5. Timeout `config.network.timeout`.
6. Automatic response decompression.
7. Redirects disabled.
8. A maximum response size of 10 MiB.

Only HTTP 2xx responses SHALL be accepted. The response SHALL be JSON with a `logs` array. Every log SHALL contain a positive integer `user.uid`, non-empty `user.name`, non-negative integer permission fields, and a positive integer Unix timestamp. The numeric fields stored in unsigned 32-bit columns (`user.uid`, permission fields, and timestamp) SHALL NOT exceed `4294967295`. Additional upstream fields SHALL be preserved in the JSON snapshots.

When `config.network.tor.enabled` is `true`, `JudgementHandler` SHALL send the upstream request directly through Tor (`config.network.tor.socksProxyUrl`) without attempting a native request first, and SHALL rotate the Tor exit IP (`rotateTorExitIp`) once and retry once if the first Tor attempt throws a retriable network error, returns HTTP `429`, or returns a non-application HTTP `403`. When `config.network.tor.enabled` is `false`, Tor SHALL NOT run.

Upstream failure reasons SHALL NOT contain response bodies, cookies, HTML pages, or judgement snapshots.

## 4. Synchronization Persistence Service

`JudgementService.persistFetchedResult(result)` SHALL accept one already fetched and schema-validated upstream result containing `data` and `rawResponse`.

The method SHALL:

1. In one database transaction, create a successful fetch log and insert each non-duplicate judgement record.
2. Store the successful raw JSON response in the fetch log for forensic recovery.
3. Set `newRecordCount` to the number of judgement records whose `fetch_log_id` equals the new fetch log ID after the duplicate-safe insert.
4. Set `skippedCount` to the upstream log count minus `newRecordCount`.
5. Return `fetchLogId`, `fetchedCount`, `newRecordCount`, and `skippedCount`.

`JudgementService.recordFetchFailure(reason)` SHALL persist one error fetch log with zero counts, no raw response, and the supplied normalized reason. This method SHALL execute outside any failed successful-fetch transaction.

The persistence service SHALL not perform upstream HTTP requests or response validation. Runtime logs SHALL contain counts and identifiers but SHALL NOT contain raw responses or snapshots.

## 5. HTTP API

### 5.1 Common Pagination and Validation

`page` SHALL be a positive integer with default `1`. `limit` SHALL be an integer from `1` through `500` with default `50`. Invalid query values SHALL produce application error code `400`.

### 5.2 GET /judgement

The endpoint SHALL accept these optional filters:

| Query        | Meaning                                                               |
| ------------ | --------------------------------------------------------------------- |
| `uid`        | Comma-separated unique positive user IDs                              |
| `name`       | Trimmed literal substring of a known username, maximum 100 characters |
| `reason`     | Trimmed literal substring, maximum 200 characters                     |
| `start_time` | Positive Unix second; record time must be greater than or equal to it |
| `end_time`   | Positive Unix second; record time must be less than or equal to it    |
| `rev_perm`   | Comma-separated positive bit masks, all of which must be set          |
| `add_perm`   | Comma-separated positive bit masks, all of which must be set          |
| `no_perm`    | Exact value `1` requires both permission fields to equal zero         |

All supplied filters SHALL be combined with AND. `%`, `_`, and the SQL escape character in `name` and `reason` SHALL be treated literally. An omitted time boundary SHALL leave that side of the interval unbounded. If both time boundaries are supplied, `start_time` SHALL NOT exceed `end_time`. Each supplied time boundary SHALL NOT exceed `4294967295`. Results SHALL be ordered by `time DESC, id DESC`.

#### Username search

When `name` is supplied, a record SHALL match that filter if at least one name associated with its UID matches the literal substring. Candidate names SHALL come from `user.name`, the retained `user_profile_history.snapshot.name`, and all stored `judgement_record.name` values for that UID. Candidate names SHALL be evaluated independently of the other request filters. Search SHALL use case-insensitive SQL LIKE and preserve literal escaping. The other request filters and pagination SHALL apply to the matching judgement records.

Each item in a request with a username or UID filter SHALL include `current_name: string`. The current name SHALL be `user.name` if present, otherwise the name on the latest judgement by `time DESC, id DESC` for that UID. Requests with neither filter SHALL omit `current_name`. The existing `name` and `user` fields SHALL retain the event snapshot values in all responses.

Each item in a request with a username or UID filter SHALL also include `previous_recorded_names: string[]`. Select records with the same UID and a strictly smaller `(time, id)` pair than the item. Exclude names equal by byte equality to the item's recorded name or current name. Exclude names matching the case-sensitive MariaDB regular expression `^[[:space:]]*(#SUSPENDED#|封禁用户)[[:space:]]*$`. For each remaining distinct byte-exact name, retain its highest `(time, id)` pair. Return the names in descending order of their retained pairs. Requests with neither filter SHALL omit this field.

The endpoint SHALL return each record's persisted reason and permission fields without redaction. Existing legacy visibility-request rows SHALL NOT affect reads. The endpoint SHALL call `ctx.success` (or `ctx.successJson` with the identical JSON envelope when serving a pre-serialized cached page) with list-item fields:

```typescript
{
    items: Array<{
        id: number;
        uid: number;
        name: string;
        current_name?: string;
        previous_recorded_names?: string[];
        reason: string | null;
        revoked_permission: number;
        added_permission: number;
        time: number;
        user: Record<string, unknown>;
        fetch_log_id: number;
        log_fetched_at: Date | null;
        created_at: Date;
    }>;
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    }
}
```

The endpoint SHALL NOT return `full_record`. The `full_record` database column SHALL remain the complete immutable upstream snapshot for persistence and forensic recovery. The list query SHALL NOT select the `full_record` column from the database. Table and card pagination queries SHALL omit `judgement_fetch_log` from counting and grouping. Table pagination SHALL batch-load `fetched_at` only for the distinct `fetch_log_id` values present on the returned page. Card pagination SHALL join only `judgement_fetch_log.id` and `judgement_fetch_log.fetched_at` when hydrating records in selected groups, without a separate log query.

#### Card pagination

The optional query `group` SHALL accept only `card`. Any other supplied value SHALL produce application error code `400`. When omitted, pagination SHALL count individual records as specified above.

For `group=card`, the endpoint SHALL order all stored records by `time DESC, id DESC`. The first record and each record whose revoked permission value, added permission value, or reason differs from the immediately preceding record SHALL start a new group. Reason equality SHALL preserve case and whitespace and distinguish `null` from the empty string. Elapsed time and UID SHALL NOT start a new group by themselves.

The endpoint SHALL apply all filters to group members after assigning groups. It SHALL discard groups with no matching records, preserve the relative order of the remaining groups, and apply `page` and `limit` to those groups. `pagination.total` SHALL count the groups with at least one matching record, and `totalPages` SHALL equal `ceil(total / limit)`. The response `items` SHALL contain all matching records in each selected group in `time DESC, id DESC` order, and its length MAY exceed `limit`. Each of these items SHALL include a numeric `card_group_id` equal to the one-based position of the first record in its group in the full ordered sequence. Ungrouped items SHALL omit `card_group_id`.

SQL SHALL compare adjacent hashes, assign each row its group start, and rank the matching groups before selecting the page. The page query SHALL return the total and hydrate the selected records and log timestamps in one SQL statement. When the page query returns no records, a second SQL statement SHALL count the distinct matching groups. Requests with a username or UID filter SHALL batch-load current names for UIDs on the returned page and previous recorded names for records on that page. Judgement rows and user snapshots outside the requested page SHALL NOT be loaded into Node memory.

#### Default pagination and statistics caching

Unfiltered `GET /judgement` requests (`uid`, `name`, `reason`, `start_time`, `end_time`, `rev_perm`, `add_perm`, `no_perm` all absent/empty) with `page <= 20` and standard page sizes `limit ∈ {10, 20, 50, 100}` MAY be cached in Redis under versioned keys (`judgement:cache_version`, TTL 1200 seconds) with in-process single-flight deduplication and in a bounded short-TTL in-process pre-serialized response cache (15 seconds). `GET /judgement/stats` MAY be cached in Redis at fixed key `judgement:stats` (TTL 1200 seconds) and in the 15-second in-process pre-serialized response cache. Persisting new judgement records (via `JudgementService.persistFetchedResult` or peer import) SHALL invalidate cached list and stats entries by deleting `judgement:stats`, advancing `judgement:cache_version`, and clearing the in-process cache; recording a fetch log (including `recordFetchFailure`) SHALL invalidate `judgement:stats`. On Redis failure, reads and writes SHALL fall back cleanly to MariaDB without failing the request.

The frontend SHALL request `group=card` in card mode and omit `group` in table mode. It SHALL reset the page to `1` and reload when the mode changes. In card mode, the total and page-size controls SHALL count cards. The frontend SHALL use `card_group_id` to keep separate groups apart when filtering hides intervening records. Each card SHALL display each UID once and the minimum and maximum event times of its displayed records (one time when equal). Table mode SHALL retain record pagination.

The table SHALL render each UID as a link to the judgement list with that UID as its only filter. The link SHALL reset pagination to the first page and preserve page size and an explicit table view. User identity links SHALL continue to use the UID returned by the API.

### 5.3 GET /judgement/logs

This endpoint SHALL use common pagination, order by `id DESC`, and return fetch-log metadata without `raw_response`. Each item SHALL include `source`.

### 5.4 GET /judgement/stats

This endpoint SHALL return `totalJudgements`, `totalFetchLogs`, `lastFetchAt`, and `lastFetchStatus`. `lastFetchAt` and `lastFetchStatus` SHALL describe the fetch log with the highest `id` among logs with `source = 'luogu'`. `totalFetchLogs` counts every log.

## 6. Queue Handler and Scheduler

`JudgementHandler` SHALL register exact task key `save:judgement`. It SHALL accept only `targetId = "latest"`, perform the upstream fetch and response validation in the handler module, pass the validated result to `JudgementService.persistFetchedResult()`, and return the synchronization counts.

If the upstream request, response validation, or persistence fails, the handler SHALL normalize the failure reason, call `JudgementService.recordFetchFailure()` once, and rethrow the normalized error. Failure-log persistence errors SHALL be logged without replacing the original task failure.

The scheduler SHALL dispatch once during backend startup and then dispatch every 1200000 milliseconds. It SHALL create and dispatch a save task with target `judgement` and target ID `latest`.

Before dispatch, the scheduler SHALL acquire a Redis lock with `SET NX PX` so multiple backend processes do not enqueue the same scheduled run. The lock TTL SHALL equal 1200000 milliseconds. If task creation or dispatch fails, the scheduler SHALL release only the lock value it owns. Its timer SHALL call `unref()`.

The judgement source URL, scheduling enablement, startup run, and interval SHALL NOT be read from `config.yml`.

## 7. Frontend Refresh

The judgement list view SHALL request `GET /judgement` when mounted. While the view remains mounted, it SHALL repeat the same request every 60000 milliseconds using the current pagination and filter values. It SHALL stop the timer when unmounted.

## 8. Module Ownership and File Locations

`JudgementQuery` and `JudgementPaginationQuery` SHALL be declared and exported beside the service methods that consume them. HTTP query parsers SHALL import these contracts from the service and SHALL NOT declare or re-export them.

SQL card-group pagination SHALL execute inside `JudgementService.list()`. The pure in-memory reference helper `paginateJudgementCards` SHALL remain in `services/helpers/judgement-card.helper.ts` using the persisted record fields and service pagination contract without duplicate type declarations. The helper SHALL paginate contiguous groups in its ordered input.

The upstream response validator SHALL be private to `workers/handlers/task/save/judgement.handler.ts`. Its validation constraints and preservation of additional upstream fields SHALL remain as specified in Section 3. It SHALL NOT be exported through a separate schema module.

`JudgementFetchedResult` SHALL be declared by `judgement.service.ts` as its persistence input contract. Its data SHALL contain the validated log fields consumed by persistence and permit additional response, record, and user-snapshot fields. The handler SHALL return data assignable to this contract. The service SHALL NOT import types or runtime values from worker modules.

The list-record projection type and list-item mapper SHALL be private to `judgement.service.ts`. SQL LIKE literal escaping SHALL be performed within the service's query construction. The duplicate-key function SHALL be declared beside the persisted record entity and used by persistence. `utils/judgement.ts`, `shared/judgement.ts`, and `services/judgement.schema.ts` SHALL NOT exist as compatibility modules. This module relocation SHALL NOT change validation, database values, API response fields, or error codes.

- Entities: `packages/backend/src/entities/judgement-record.ts`, `packages/backend/src/entities/judgement-fetch-log.ts`
- Duplicate-key function: `packages/backend/src/entities/judgement-record.ts`
- HTTP query parsers: `packages/backend/src/routers/helpers/judgement-query.helper.ts`
- Card-group pagination: `packages/backend/src/services/helpers/judgement-card.helper.ts`
- Service and persistence input types: `packages/backend/src/services/judgement.service.ts`
- Router: `packages/backend/src/routers/judgement.router.ts`
- Queue handler and private upstream validation: `packages/backend/src/workers/handlers/task/save/judgement.handler.ts`
- Scheduler: `packages/backend/src/services/judgement-sync-scheduler.service.ts`
- Frontend list view: `packages/frontend/src/views/judgement/JudgementView.vue`
