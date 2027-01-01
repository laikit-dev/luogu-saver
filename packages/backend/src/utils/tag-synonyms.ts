import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Joke locales that must never pollute search synonyms or tag reverse-lookup. */
export const EXCLUDED_SYNONYM_LOCALES: ReadonlySet<string> = new Set(['zh-meme', 'zh-dragon']);

function readArticleTags(articleJsonPath: string): Record<string, string> | null {
    if (!existsSync(articleJsonPath)) return null;
    try {
        const parsed = JSON.parse(readFileSync(articleJsonPath, 'utf8')) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        const tags = (parsed as { tags?: unknown }).tags;
        if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return null;

        const result: Record<string, string> = {};
        for (const [key, value] of Object.entries(tags)) {
            if (typeof value === 'string') {
                const trimmed = value.trim();
                if (trimmed) result[key] = trimmed;
            }
        }
        return result;
    } catch {
        return null;
    }
}

export function resolveDefaultLocalesDir(): string | null {
    const candidates = [
        path.resolve(__dirname, '../../../frontend/src/locales'),
        path.resolve(process.cwd(), 'packages/frontend/src/locales'),
        path.resolve(process.cwd(), '../frontend/src/locales')
    ];
    for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate;
    }
    return null;
}

/**
 * Derives bidirectional Meilisearch synonyms from Weblate-managed locale `article.json` files.
 * `zh-CN` is the canonical source; all other locale directories are included except those in
 * `EXCLUDED_SYNONYM_LOCALES`.
 */
export function buildTagSynonymsFromLocales(localesDir: string): Record<string, string[]> {
    const zhTags = readArticleTags(path.join(localesDir, 'zh-CN', 'article.json'));
    if (!zhTags) return {};

    const otherLocaleMaps: Record<string, string>[] = [];
    let entries: string[];
    try {
        entries = readdirSync(localesDir, { withFileTypes: true })
            .filter(
                entry =>
                    entry.isDirectory() &&
                    entry.name !== 'zh-CN' &&
                    !EXCLUDED_SYNONYM_LOCALES.has(entry.name)
            )
            .map(entry => entry.name)
            .sort();
    } catch {
        return {};
    }

    for (const locale of entries) {
        const localeTags = readArticleTags(path.join(localesDir, locale, 'article.json'));
        if (localeTags) otherLocaleMaps.push(localeTags);
    }

    const synonymSets = new Map<string, { term: string; targets: Map<string, string> }>();
    const ensureEntry = (term: string) => {
        const normalized = term.toLowerCase();
        let entry = synonymSets.get(normalized);
        if (!entry) {
            entry = { term, targets: new Map() };
            synonymSets.set(normalized, entry);
        }
        return entry;
    };

    for (const [key, zhTerm] of Object.entries(zhTags)) {
        const group = new Map<string, string>();
        group.set(zhTerm.toLowerCase(), zhTerm);
        for (const localeTags of otherLocaleMaps) {
            const translated = localeTags[key];
            if (!translated) continue;
            const lower = translated.toLowerCase();
            if (!group.has(lower)) {
                group.set(lower, translated);
            }
        }
        if (group.size < 2) continue;

        for (const [sourceLower, sourceTerm] of group.entries()) {
            const entry = ensureEntry(sourceTerm);
            for (const [targetLower, targetTerm] of group.entries()) {
                if (targetLower === sourceLower) continue;
                if (!entry.targets.has(targetLower)) {
                    entry.targets.set(targetLower, targetTerm);
                }
            }
        }
    }

    const result: Record<string, string[]> = {};
    for (const { term, targets } of synonymSets.values()) {
        if (targets.size > 0) {
            result[term] = [...targets.values()];
        }
    }
    return result;
}
