# Paste System Specification

## 1. Overview

The paste system manages code/text pastes archived from Luogu. It provides storage, retrieval, caching, and content rendering.

## 2. Paste Entity

### 2.1 Schema

Table name: `paste`

| Column          | Type         | Constraints             | Description                        |
| --------------- | ------------ | ----------------------- | ---------------------------------- |
| `id`            | VARCHAR(8)   | PRIMARY KEY             | Paste ID (from Luogu)              |
| `content`       | MEDIUMTEXT   | NOT NULL                | Paste content                      |
| `author_id`     | INT UNSIGNED | NOT NULL, FK -> user.id | Author user ID                     |
| `deleted`       | TINYINT      | DEFAULT 0               | Soft delete flag                   |
| `publish_time`  | INT UNSIGNED | NULLABLE                | Luogu publish time in Unix seconds |
| `created_at`    | DATETIME     | NOT NULL                | Local persistence time             |
| `updated_at`    | DATETIME     | NOT NULL                | Local update time                  |
| `delete_reason` | VARCHAR      | DEFAULT '管理员删除'    | Reason for deletion                |
| `content_hash`  | VARCHAR      | NULLABLE                | SHA-256 hash of content            |
| `checked_at`    | DATETIME(3)  | NULLABLE                | Latest comparison with Luogu       |

`checked_at` is the instant of the row's latest comparison with Luogu. A row whose `checked_at` is
`NULL` was last saved before the column existed; readers SHALL use `updated_at` in its place.

### 2.2 Indexes

- `idx_author_id`: (`author_id`)
- `idx_paste_deleted`: (`deleted`)
- `idx_paste_checked_at_id`: (`checked_at`, `id`)
- `idx_paste_checked_at_updated_at_id`: (`checked_at`, `updated_at`, `id`)

The last two indexes serve the peering feed (`peering-system.spec.md`).

### 2.3 Relations

- `author`: ManyToOne relationship to `User` entity via `author_id`

## 3. API Endpoints

### 3.1 GET /paste/query/:id

Retrieve a single paste by ID.

**Request:**

- Path parameter: `id` (string) - Paste ID

**Response:**

- 200: Paste object with raw `content` and no `renderedContent` field when `deleted = false`
- 200: Paste object with raw `content` and no `renderedContent` field when `deleted = true` and `ctx.user.role = ROLE_ADMIN`
- 403: If `deleted = true` and the requester is not an authenticated administrator, returns
  `deleteReason` as error message
- 404: Paste not found
- 500: Server error

If `deleted = true` and the requester is an authenticated administrator, the endpoint SHALL return
the stored raw paste content.

Viewing a paste via `GET /paste/query/:id` or opening the frontend paste detail view SHALL NOT
automatically trigger a paste save/update workflow. Paste updates SHALL only be submitted upon
explicit user action.

When the frontend paste detail request returns code `403`, the frontend SHALL:

1. Clear any loaded paste object and rendered paste content.
2. Render one result state with status `403` and exact title `剪贴板不可查看`.
3. Render the response message as the result description; if the message is empty, use
   `剪贴板已删除`.
4. Render commands for returning to the previous route and opening the original Luogu paste.
5. Not render the paste content card.

If `deleted = true` and the backend returns code `200`, the frontend paste detail view SHALL:

1. Render the stored paste content.
2. Render the title in `--ui-error-color`.
3. Render one error tag with exact text `已删除` beside the title.
4. Hide update and deletion-request commands.
5. For an authenticated administrator, render one command whose label is `恢复` and whose icon is
   the Lucide `RotateCcw` icon.
6. The restore command SHALL show a confirmation dialog before calling
   `POST /admin/pastes/:id/restore`. Canceling SHALL make no request. A successful request SHALL
   reload the current paste data.

### 3.2 GET /paste/count

Get total count of non-deleted pastes.

**Response:**

- 200: `{ count: number }`
- 500: Server error

### 3.3 POST /admin/pastes/:id/restore

Restore one soft-deleted paste.

1. The endpoint SHALL require `UserRole.MODERATOR`.
2. Response data SHALL be `{ id, restored }`.
3. Detailed service behavior is defined by `deletion-request-system.spec.md`.

### 3.4 POST /workflow/create/template/paste-save-pipeline

Create a workflow that saves one Luogu paste.

Input body:

```json
{
    "targetId": "paste_id"
}
```

Postconditions:

1. If `targetId` is absent or empty, workflow creation SHALL fail.
2. The template SHALL be public and require no authentication.
3. The workflow SHALL contain one reported task named `save` with type `save`, target `paste`, and `targetId` equal to the input `targetId`.
4. Workflow creation SHALL use deduplication key `paste-save:${targetId}` and return the active existing workflow descriptor when that key already exists.
5. The workflow MAY contain content safety tasks for the saved paste.
6. The workflow SHALL NOT contain an LLM task with target `summary`.
7. The workflow SHALL NOT contain an LLM task with target `embedding`.
8. The workflow SHALL NOT contain an update task with target `search_index`.

## 4. Service Layer

### 4.1 PasteService

| Method                                   | Cache TTL | Cache Key Pattern | Eviction                          |
| ---------------------------------------- | --------- | ----------------- | --------------------------------- |
| `getPasteById(id)`                       | 600s      | `paste:${id}`     | -                                 |
| `getPasteCount()`                        | 600s      | `paste:count`     | -                                 |
| `savePaste(paste)`                       | evicts    | -                 | `paste:${id}`, `paste:count`      |
| `setDeletionState(id, deleted, reason?)` | evicts    | -                 | `paste:${id}`, `paste:count`      |
| `saveLuoguPaste(data, forceUpdate)`      | evicts    | -                 | `paste:${data.id}`, `paste:count` |

Each PasteService read/write method that accepts an optional `manager` argument SHALL use that `EntityManager` for database access when it is provided.
When a cached read method receives a manager argument, it SHALL bypass Redis cache reads and writes.

PasteService SHALL perform repository operations directly through
`getServiceRepository(Paste, manager?)`; it SHALL NOT use separate CRUD forwarding helpers.

### 4.2 Method Specifications

#### getPasteById(id: string): Promise<Paste | null>

1. Check Redis cache for key `paste:${id}`.
2. If cache hit, deserialize and return the paste.
3. If cache miss, query database projecting public `author` identity/timestamp fields (`id`, `name`, `color`, `ccfLevel`, `xcpcLevel`, `badge`, `createdAt`, `updatedAt`, omitting `introduction`, `prizes`, and `slogan`).
4. Cache the result for 600 seconds.
5. Return the paste or null.

#### pasteExists(id: string, manager?): Promise<boolean>

1. Query the `paste` table selecting only `id` where `id = :id` without joining `author`.
2. Return `true` if a row exists, otherwise `false`.

#### getPasteCount(): Promise<number>

1. Check Redis cache for key `paste:count`.
2. If cache hit, return the cached count.
3. If cache miss, count non-deleted pastes in database.
4. Cache the result for 600 seconds.
5. Return the count.

#### savePaste(paste: Paste): Promise<Paste>

1. Save the paste entity to database.
2. Evict cache keys: `paste:${paste.id}`, `paste:count`.
3. Return the saved paste.

#### saveLuoguPaste(data: LuoguPaste, forceUpdate = false): Promise<{ skipped: boolean; content: string }>

Let `t = normalizePublishTime(data.time)`, defined in section 7.1 of the article system
specification: `t` equals `data.time` when that value is an integer satisfying
`1 <= data.time <= 4294967295`, and is `null` otherwise.

1. Compute `SHA-256(data.data)`.
2. If a paste with `id=data.id` exists, `forceUpdate=false`, and `content_hash` equals the computed hash, run the backfill of step 7 and return `{ skipped: true, content: "" }` without otherwise updating the database.
3. Otherwise upsert a paste row with `id=data.id`, `content=data.data`, `author_id=data.user.uid`, `publish_time=t`, `content_hash` equal to the computed hash, and `deleted=false` for newly inserted rows. If `t` is `null`, `publish_time` SHALL be absent from the upsert payload, so that a malformed `time` neither inserts nor overwrites a value.
4. Return `{ skipped: false, content }` where `content` equals the saved paste content.
5. A missing paste row SHALL be inserted before any pessimistic row lock is requested.
6. MariaDB deadlock and lock-wait timeout errors SHALL retry the complete paste transaction at most three times.
7. When step 2 skips, coalesce the `checked_at` update of step 11 and any non-null `publish_time` backfill into one statement inside the same transaction: `UPDATE paste SET checked_at = :c, publish_time = :t, updated_at = updated_at WHERE id = :id` (omitting `publish_time` when `t` is `null` or when the locked row already has a non-null `publish_time`). It SHALL leave `updated_at` unchanged and SHALL NOT overwrite an existing non-null `publish_time`.
8. After the method returns successfully, evict Redis keys `paste:${data.id}` and `paste:count`,
   including when the result has `skipped=true`.
9. A successful hashed-content save SHALL always provide a non-null paste entity. Paste unchanged
   detection SHALL compare only the content hash unless `forceUpdate=true`; it SHALL NOT compare
   article titles or create article-history versions.
10. Redis eviction failures SHALL be logged without changing the successful save result. A failed
    transaction SHALL roll back the paste write and SHALL NOT evict the paste or count cache.
11. Let `c` be the instant at which the transaction attempt started. The insert or update of step 3
    SHALL write `checked_at = c`. When step 2 skips, `checked_at = c` is written by the combined
    statement of step 7 so `updated_at` does not change.

## 5. Raw Markdown Delivery

For each response with code `200` from `GET /paste/query/:id`, the endpoint SHALL:

1. Return the stored `paste.content` string without modification.
2. Not add a `renderedContent` field.
3. Not invoke `@luogu-saver-next/markdown-renderer`, `RendererService`, or any equivalent renderer.
4. Not generate a table of contents for the response.

The frontend SHALL render the returned `paste.content` value.

### 5.1 Save Task Behavior

The `save:paste` task SHALL:

1. Fetch `https://www.luogu.com/paste/{targetId}`.
2. Read paste data from `response.currentData.paste`.
3. If `response.currentData.paste` is absent or null, fail permanently with exact error message `剪贴板不存在`.
4. Do not read `response.currentData.paste.user` before step 3 succeeds.
5. Upsert the Luogu paste author before saving the paste.
6. Save the paste through `PasteService.saveLuoguPaste`.
7. If `saveLuoguPaste` returns `skipped=true`, return `skipNextStep=true` and `data.text=""`.
8. If `saveLuoguPaste` returns `skipped=false`, emit websocket event `paste:{id}:updated` to room `paste_{id}`.
9. If saved content is empty, return `skipNextStep=true` and `data.text=""`.
10. If saved content is non-empty, return `skipNextStep=false` and `data.text` equal to saved content.

## 6. Soft Deletion

### 6.1 Behavior

- Pastes are never physically deleted from the database.
- The `deleted` flag marks a paste as removed.
- When `deleted = true`, the detail API returns 200 only when `hasRole(ctx.user.role, UserRole.MODERATOR)` and
  returns 403 with `deleteReason` for every other requester.

### 6.2 Default Delete Reason

The default value for `delete_reason` is `'管理员删除'` (Administrator deleted).

## 7. Invariants

1. Full paste retrieval queries (`getPasteById`, `getPasteByIdWithoutCache`) project public `author` identity/timestamp fields (`id`, `name`, `color`, `ccfLevel`, `xcpcLevel`, `badge`, `createdAt`, `updatedAt`, omitting `introduction`, `prizes`, and `slogan`). Lightweight existence and metadata lookups (`pasteExists`, admin deletion-request batch metadata) omit `content` and `author`.
2. Non-deleted pastes (`deleted = false`) are counted in `getPasteCount()`.
3. Deleted pastes remain queryable. Their detail endpoint returns 200 for an authenticated
   administrator and 403 for every other requester.
4. `publish_time` and `created_at` denote different instants and SHALL NOT be substituted for one
   another. `publish_time` is the instant Luogu reports for the paste itself; `created_at` is the
   instant this system first persisted the row.
5. `publish_time` is never `0` and never derived from `created_at`. Local saves write it only from
   a Luogu `time` that `normalizePublishTime` accepts. Peer import writes the peer's `publishedAt`,
   including `NULL`, when its `checkedAt` is newer than the local one (`peering-system.spec.md`
   Section 6.6 rule 3).
6. Writing `publish_time` into a row that stored `NULL` is not an update of the archived paste and
   SHALL NOT advance `updated_at`.
7. Peer import MAY lower `created_at` to the peer's earlier first-copy instant (`archivedAt`). When
   peer import changes `content`, `updated_at` becomes the peer's `checkedAt`.
8. Pastes SHALL be reachable by ID only: no endpoint lists, searches, recommends, or looks up pastes
   by author.

## 8. File Locations

- Paste entity: `packages/backend/src/entities/paste.ts`
- Paste router: `packages/backend/src/routers/paste.router.ts`
- Paste service: `packages/backend/src/services/paste.service.ts`
