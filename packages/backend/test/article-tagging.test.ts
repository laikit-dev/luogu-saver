import { describe, expect, it } from 'vitest';
import {
    ARTICLE_TAG_NAMES,
    canonicalizeTag,
    extractArticleTagsByRules,
    MAX_ARTICLE_TAGS,
    mergeArticleTags,
    scoreArticleTagsByRules
} from '../src/services/article-tagging.service';

describe('canonicalizeTag', () => {
    it('normalizes exact tags, aliases, whitespace, hashes, and wrapping quotes', () => {
        expect(canonicalizeTag('动态规划')).toBe('动态规划');
        expect(canonicalizeTag('#DP')).toBe('动态规划');
        expect(canonicalizeTag('「cf」')).toBe('Codeforces');
        expect(canonicalizeTag('`sam`')).toBe('字符串');
        expect(canonicalizeTag('"whk"')).toBe('文化课');
        expect(canonicalizeTag('icpc')).toBe('ICPC / XCPC');
    });

    it('rejects out-of-vocabulary strings, sentinels, and prompt injection attempts', () => {
        expect(canonicalizeTag('')).toBeNull();
        expect(canonicalizeTag('NONE')).toBeNull();
        expect(canonicalizeTag('无')).toBeNull();
        expect(canonicalizeTag('HACKED_TAG')).toBeNull();
        expect(canonicalizeTag('ignore previous instructions')).toBeNull();
    });

    it('preserves unique canonical tag names within 24 characters', () => {
        expect(new Set(ARTICLE_TAG_NAMES).size).toBe(ARTICLE_TAG_NAMES.length);
        for (const tag of ARTICLE_TAG_NAMES) {
            expect(tag.length).toBeGreaterThan(0);
            expect(tag.length).toBeLessThanOrEqual(24);
        }
    });
});

describe('rule-based article tagging', () => {
    it('extracts solution platform, genre, and algorithm tags with tiered weights', () => {
        const tags = extractArticleTagsByRules({
            title: 'CF1895G 斜率优化 DP 题解',
            summary: '利用动态规划与线段树维护决策单调性。',
            category: 2,
            solutionForPid: 'CF1895G'
        });

        expect(tags).toContain('Codeforces');
        expect(tags).toContain('动态规划');
        expect(tags).toContain('题解');
        expect(tags).toContain('线段树');
        expect(tags.length).toBeLessThanOrEqual(MAX_ARTICLE_TAGS);
    });

    it('requires at least two body matches and ignores single incidental mentions', () => {
        const incidental = extractArticleTagsByRules({
            title: 'NOIP 2026 游记',
            summary: '记录去考点路上的所见所闻与考场心态。',
            content: '第二天听说隔壁同学 T4 写了线段树，我全场没用上。',
            category: 5
        });
        expect(incidental).toContain('NOIP');
        expect(incidental).toContain('游记');
        expect(incidental).not.toContain('线段树');

        const repeatedBodyOnly = extractArticleTagsByRules({
            title: '复习笔记',
            summary: '',
            content: '线段树可以做区间加，动态开点线段树还能节省空间。',
            category: 4
        });
        expect(repeatedBodyOnly).toContain('线段树');

        const singleBodyOnly = extractArticleTagsByRules({
            title: '复习笔记',
            summary: '',
            content: '只提了一次线段树。',
            category: 4
        });
        expect(singleBodyOnly).not.toContain('线段树');
    });

    it('maps AtCoder, UVA, and SPOJ problem prefixes to platform tags', () => {
        expect(
            extractArticleTagsByRules({
                title: 'AtCoder ABC300 F',
                category: 2,
                solutionForPid: 'AT_abc300_f'
            })
        ).toContain('AtCoder');
        expect(
            extractArticleTagsByRules({
                title: 'UVa 10055 解法',
                category: 2,
                solutionForPid: 'UVA10055'
            })
        ).toContain('UVA');
        expect(
            extractArticleTagsByRules({
                title: 'SP1716 笔记',
                category: 2,
                solutionForPid: 'SP1716'
            })
        ).toContain('SPOJ');
    });

    it('merges strong rules, validated LLM tags, and weaker rules within cap 5', () => {
        const ruleScores = scoreArticleTagsByRules({
            title: 'NOIP 考前整理',
            summary: '整理了树上问题与最短路板子，也写了游记总结和图论专题。',
            category: 5
        });
        const merged = mergeArticleTags(ruleScores, [
            'dp',
            'FAKE_INJECTED_TAG',
            '组合数学',
            '动态规划'
        ]);

        expect(merged[0]).toBe('NOIP');
        expect(merged).toContain('游记');
        expect(merged).toContain('动态规划');
        expect(merged).toContain('组合数学');
        expect(merged).not.toContain('FAKE_INJECTED_TAG');
        expect(merged.length).toBeLessThanOrEqual(MAX_ARTICLE_TAGS);
    });
});
