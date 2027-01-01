import { afterEach, describe, expect, it } from 'vitest';
import { ensureLocaleMessagesLoaded, i18n } from '@/i18n';
import { getArticleTagLabel, hasMarkdownHeadings, resolveCanonicalArticleTag } from './article';

describe('hasMarkdownHeadings', () => {
    it('detects ATX, setext, and HTML headings', () => {
        expect(hasMarkdownHeadings('# Title\n\nBody')).toBe(true);
        expect(hasMarkdownHeadings('   ### Section 3')).toBe(true);
        expect(hasMarkdownHeadings('Heading\n---')).toBe(true);
        expect(hasMarkdownHeadings('<h2>Section</h2>')).toBe(true);
    });

    it('ignores hash comments and underlines inside fenced code blocks', () => {
        expect(
            hasMarkdownHeadings('```cpp\n#include <iostream>\n// ---\n```\n\n普通正文内容')
        ).toBe(false);
        expect(hasMarkdownHeadings('~~~\n# python comment\n~~~\n')).toBe(false);
        expect(hasMarkdownHeadings('没有标题的短文\n\n只有正文段落。')).toBe(false);
    });
});

describe('getArticleTagLabel', () => {
    afterEach(() => {
        i18n.global.locale.value = 'zh-CN';
    });

    it('returns Chinese taxonomy labels in zh-CN', () => {
        expect(getArticleTagLabel('动态规划')).toBe('动态规划');
        expect(getArticleTagLabel('线段树')).toBe('线段树');
        expect(getArticleTagLabel('Linux / 运维')).toBe('Linux / 运维');
    });

    it('translates taxonomy tags in en-US and passes through unknown/Latin tags', async () => {
        await ensureLocaleMessagesLoaded('en-US');
        i18n.global.locale.value = 'en-US';

        expect(getArticleTagLabel('动态规划')).toBe('Dynamic Programming');
        expect(getArticleTagLabel('线段树')).toBe('Segment Tree');
        expect(getArticleTagLabel('Linux / 运维')).toBe('Linux / DevOps');
        expect(getArticleTagLabel('Codeforces')).toBe('Codeforces');
        expect(getArticleTagLabel('P1001')).toBe('P1001');
        expect(getArticleTagLabel('自定义长尾标签')).toBe('自定义长尾标签');
    });
});

describe('resolveCanonicalArticleTag', () => {
    it('maps translated tags case-insensitively back to canonical Chinese tags', () => {
        expect(resolveCanonicalArticleTag('Segment Tree')).toBe('线段树');
        expect(resolveCanonicalArticleTag('segment tree')).toBe('线段树');
        expect(resolveCanonicalArticleTag('Dynamic Programming')).toBe('动态规划');
        expect(resolveCanonicalArticleTag('Linux / DevOps')).toBe('Linux / 运维');
        expect(resolveCanonicalArticleTag('线段树')).toBe('线段树');
    });

    it('passes through unknown, Latin, or problem-ID tags unchanged', () => {
        expect(resolveCanonicalArticleTag('Codeforces')).toBe('Codeforces');
        expect(resolveCanonicalArticleTag('P1001')).toBe('P1001');
        expect(resolveCanonicalArticleTag('自定义')).toBe('自定义');
        expect(resolveCanonicalArticleTag('   ')).toBe('');
    });
});
