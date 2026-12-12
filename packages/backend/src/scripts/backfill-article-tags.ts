import { AppDataSource } from '@/data-source';
import { redisClient } from '@/lib/redis';
import { BODY_TAG_SCAN_CHARS, extractArticleTagsByRules } from '@/services/article-tagging.service';
import { parseJsonStringArray } from '@/services/helpers/public-author.helper';
import { SearchService } from '@/services/search.service';
import { clampInt } from '@/utils/number';

interface BackfillArticleRow {
    id: string;
    title: string;
    summary: string | null;
    category: number | string;
    solution_for_pid: string | null;
    tags: unknown;
    content_prefix: string | null;
}

function readBatchSize(): number {
    const argument = process.argv.find(value => value.startsWith('--batch-size='));
    const value = argument?.slice('--batch-size='.length);
    return clampInt(value, 500, 1, 2000);
}

function hasFlag(flag: string): boolean {
    return process.argv.includes(flag);
}

function tagsEqual(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((tag, index) => tag === right[index]);
}

async function main(): Promise<void> {
    const batchSize = readBatchSize();
    const dryRun = hasFlag('--dry-run');
    const onlyEmpty = hasFlag('--only-empty');
    const skipSearch = hasFlag('--skip-search');

    let initialized = false;
    let processed = 0;
    let updated = 0;
    let unchanged = 0;
    let searchSynced = 0;
    let afterId = '';

    try {
        AppDataSource.setOptions({ synchronize: false });
        await AppDataSource.initialize();
        initialized = true;

        while (true) {
            const rows: BackfillArticleRow[] = await AppDataSource.query(
                `SELECT id, title, summary, category, solution_for_pid, tags,
                        LEFT(content, ?) AS content_prefix
                 FROM article
                 WHERE deleted = 0 AND id > ?
                 ORDER BY id ASC
                 LIMIT ?`,
                [BODY_TAG_SCAN_CHARS, afterId, batchSize]
            );
            if (rows.length === 0) break;
            afterId = rows[rows.length - 1].id;

            const updates: Array<{ id: string; tags: string[] }> = [];
            for (const row of rows) {
                processed += 1;
                const existingTags = parseJsonStringArray(row.tags);
                if (onlyEmpty && existingTags.length > 0) {
                    unchanged += 1;
                    continue;
                }

                const nextTags = extractArticleTagsByRules({
                    title: row.title,
                    summary: row.summary,
                    content: row.content_prefix,
                    category: Number(row.category),
                    solutionForPid: row.solution_for_pid
                });

                if (tagsEqual(existingTags, nextTags)) {
                    unchanged += 1;
                    continue;
                }
                updates.push({ id: row.id, tags: nextTags });
            }

            if (!dryRun && updates.length > 0) {
                await AppDataSource.transaction(async manager => {
                    for (const item of updates) {
                        await manager.query('UPDATE article SET tags = ? WHERE id = ?', [
                            JSON.stringify(item.tags),
                            item.id
                        ]);
                    }
                });
                updated += updates.length;
                if (!skipSearch) {
                    searchSynced += await SearchService.updateArticleTagsBatch(updates);
                }
            } else if (dryRun) {
                updated += updates.length;
            }

            if (processed % 5000 < batchSize) {
                console.error(
                    JSON.stringify({ progress: { processed, updated, unchanged, searchSynced } })
                );
            }
        }
    } finally {
        if (initialized) await AppDataSource.destroy();
        redisClient.disconnect();
    }

    console.log(
        JSON.stringify({
            batchSize,
            dryRun,
            onlyEmpty,
            skipSearch,
            processed,
            updated,
            unchanged,
            searchSynced
        })
    );
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
