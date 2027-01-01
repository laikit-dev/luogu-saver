import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    buildTagSynonymsFromLocales,
    EXCLUDED_SYNONYM_LOCALES,
    resolveDefaultLocalesDir
} from '../src/utils/tag-synonyms';

function writeLocale(root: string, locale: string, tags: Record<string, string>) {
    const dir = path.join(root, locale);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'article.json'), JSON.stringify({ tags }), 'utf8');
}

describe('buildTagSynonymsFromLocales', () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        for (const dir of tempDirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('builds bidirectional synonyms across standard locales while excluding joke locales', () => {
        const root = mkdtempSync(path.join(tmpdir(), 'lgs-synonyms-'));
        tempDirs.push(root);

        writeLocale(root, 'zh-CN', {
            dp: '动态规划',
            segmentTree: '线段树',
            same: 'NOIP',
            empty: '闲话'
        });
        writeLocale(root, 'en-US', {
            dp: 'Dynamic Programming',
            segmentTree: 'Segment Tree',
            same: 'noip',
            empty: '   '
        });
        writeLocale(root, 'ja', {
            dp: '動的計画法',
            segmentTree: 'セグメント木'
        });
        writeLocale(root, 'zh-meme', {
            dp: '动归梗',
            segmentTree: '线段树梗'
        });
        writeLocale(root, 'zh-dragon', {
            dp: '龙之规划',
            segmentTree: '龙纹树'
        });

        expect(EXCLUDED_SYNONYM_LOCALES.has('zh-meme')).toBe(true);
        expect(EXCLUDED_SYNONYM_LOCALES.has('zh-dragon')).toBe(true);

        const synonyms = buildTagSynonymsFromLocales(root);
        expect(synonyms['动态规划']).toEqual(['Dynamic Programming', '動的計画法']);
        expect(synonyms['Dynamic Programming']).toEqual(['动态规划', '動的計画法']);
        expect(synonyms['動的計画法']).toEqual(['动态规划', 'Dynamic Programming']);
        expect(synonyms['线段树']).toEqual(['Segment Tree', 'セグメント木']);

        // Identical (case-insensitive) or empty translations must not generate synonym entries.
        expect(synonyms['NOIP']).toBeUndefined();
        expect(synonyms['闲话']).toBeUndefined();

        // Joke locales must never appear as keys or values.
        const serialized = JSON.stringify(synonyms);
        expect(serialized).not.toContain('动归梗');
        expect(serialized).not.toContain('线段树梗');
        expect(serialized).not.toContain('龙之规划');
        expect(serialized).not.toContain('龙纹树');
    });

    it('loads real repo locale synonyms from resolveDefaultLocalesDir()', () => {
        const localesDir = resolveDefaultLocalesDir();
        expect(localesDir).not.toBeNull();
        const synonyms = buildTagSynonymsFromLocales(localesDir!);
        expect(synonyms['动态规划']).toContain('Dynamic Programming');
        expect(synonyms['Dynamic Programming']).toContain('动态规划');
        expect(synonyms['线段树']).toContain('Segment Tree');
        expect(synonyms['Segment Tree']).toContain('线段树');
    });
});
