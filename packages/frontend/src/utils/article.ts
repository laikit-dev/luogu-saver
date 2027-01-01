import { ARTICLE_CATEGORIES, UNKNOWN_CATEGORY } from '@/utils/article-categories.ts';
import type { TocItem } from '@/types/article';
import { i18n, MANUAL_ONLY_LOCALES } from '@/i18n';

const getCategory = (id?: number) => (id && ARTICLE_CATEGORIES[id]) || UNKNOWN_CATEGORY;

export const getCategoryLabel = (id?: number) => {
    if (id && ARTICLE_CATEGORIES[id]) {
        return String(i18n.global.t(`article.categories.${id}`));
    }
    return String(i18n.global.t('article.categories.unknown'));
};

const ARTICLE_TAG_I18N_KEYS: Readonly<Record<string, string>> = {
    动态规划: 'article.tags.dp',
    线段树: 'article.tags.segmentTree',
    树状数组: 'article.tags.fenwickTree',
    最短路: 'article.tags.shortestPath',
    最小生成树: 'article.tags.mst',
    二分图: 'article.tags.bipartiteGraph',
    图论: 'article.tags.graphTheory',
    树上问题: 'article.tags.treeProblems',
    网络流: 'article.tags.networkFlow',
    数论: 'article.tags.numberTheory',
    字符串: 'article.tags.strings',
    平衡树: 'article.tags.balancedTree',
    多项式: 'article.tags.polynomials',
    概率期望: 'article.tags.probability',
    博弈论: 'article.tags.gameTheory',
    计算几何: 'article.tags.geometry',
    分块与莫队: 'article.tags.sqrtMo',
    搜索与剪枝: 'article.tags.searchPruning',
    贪心与二分: 'article.tags.greedyBinarySearch',
    组合数学: 'article.tags.combinatorics',
    线性代数: 'article.tags.linearAlgebra',
    构造: 'article.tags.constructive',
    模拟: 'article.tags.implementation',
    数据结构: 'article.tags.dataStructures',
    数学: 'article.tags.math',
    省选: 'article.tags.provincialSelection',
    题解: 'article.tags.solution',
    游记: 'article.tags.tripReport',
    退役记: 'article.tags.retirement',
    模板整理: 'article.tags.templates',
    题单与总结: 'article.tags.problemList',
    学习笔记: 'article.tags.studyNotes',
    错题复盘: 'article.tags.postmortem',
    文化课: 'article.tags.academics',
    闲话: 'article.tags.ramblings',
    赛事总结: 'article.tags.contestRecap',
    前端开发: 'article.tags.frontend',
    后端开发: 'article.tags.backend',
    数据库: 'article.tags.database',
    'Linux / 运维': 'article.tags.linuxOps',
    'AI / 大模型': 'article.tags.aiLlm',
    计算机底层: 'article.tags.systems',
    工具教程: 'article.tags.tooling'
};

export const getArticleTagLabel = (tag: string): string => {
    const key = ARTICLE_TAG_I18N_KEYS[tag.trim()];
    return key ? String(i18n.global.t(key)) : tag;
};

type ArticleLocaleModule = { tags?: Record<string, string> };

const eagerArticleLocaleModules = import.meta.glob<
    ArticleLocaleModule | { default: ArticleLocaleModule }
>('../locales/*/article.json', { eager: true });

function buildCanonicalTagReverseMap(): Map<string, string> {
    const reverseMap = new Map<string, string>();
    const excluded = new Set<string>(MANUAL_ONLY_LOCALES);

    const extractTags = (
        mod: ArticleLocaleModule | { default: ArticleLocaleModule } | undefined
    ) => {
        if (!mod) return undefined;
        if ('default' in mod && mod.default) return mod.default.tags;
        return (mod as ArticleLocaleModule).tags;
    };

    const zhTags = extractTags(eagerArticleLocaleModules['../locales/zh-CN/article.json']);
    if (!zhTags) return reverseMap;

    for (const zhLabel of Object.values(zhTags)) {
        if (typeof zhLabel === 'string' && zhLabel.trim()) {
            const trimmed = zhLabel.trim();
            reverseMap.set(trimmed.toLowerCase(), trimmed);
        }
    }

    for (const [modulePath, mod] of Object.entries(eagerArticleLocaleModules)) {
        const match = modulePath.match(/\.\.\/locales\/([^/]+)\/article\.json$/);
        const locale = match?.[1];
        if (!locale || locale === 'zh-CN' || excluded.has(locale)) continue;
        const localeTags = extractTags(mod);
        if (!localeTags) continue;

        for (const [key, translated] of Object.entries(localeTags)) {
            const canonical = zhTags[key]?.trim();
            if (!canonical || typeof translated !== 'string') continue;
            const normalized = translated.trim().toLowerCase();
            if (normalized && !reverseMap.has(normalized)) {
                reverseMap.set(normalized, canonical);
            }
        }
    }

    return reverseMap;
}

const CANONICAL_TAG_REVERSE_MAP = buildCanonicalTagReverseMap();

/**
 * Resolves a translated tag from any non-excluded Weblate locale back to its canonical Chinese tag.
 */
export const resolveCanonicalArticleTag = (input: string): string => {
    const trimmed = input.trim();
    if (!trimmed) return '';
    return CANONICAL_TAG_REVERSE_MAP.get(trimmed.toLowerCase()) ?? trimmed;
};

export const getCategoryColor = (id?: number) => getCategory(id).color;

export const getTagStyle = (color: string) => ({
    '--n-color': `color-mix(in srgb, ${color} 20%, transparent)`,
    '--n-text-color': color,
    '--n-border': `1px solid ${color}`,
    '--article-tag-color': color,
    '--article-tag-background-color': `color-mix(in srgb, ${color} 20%, transparent)`
});

export const getCategoryTagStyle = (id?: number) => getTagStyle(getCategoryColor(id));

export const getCategoryIcon = (id?: number) => getCategory(id).icon;

export const getHeadingTitle = (header: Element) => {
    const title = header.cloneNode(true) as HTMLElement;
    title.querySelectorAll('.katex-mathml').forEach(element => element.remove());
    return title.textContent?.trim() || '';
};

export const extractTocFromElement = (container: ParentNode | null): TocItem[] => {
    if (!container) return [];

    const headers = container.querySelectorAll('h1, h2, h3, h4, h5, h6');
    const toc: TocItem[] = [];
    const stack: { level: number; item: TocItem }[] = [];

    headers.forEach((header, index) => {
        if (header.classList.contains('sr-only') || header.closest('section.footnotes')) {
            return;
        }
        const level = parseInt(header.tagName.substring(1), 10);
        const title = getHeadingTitle(header);

        let id = header.getAttribute('id');

        if (!id) {
            id = `toc-heading-${index}`;
            header.setAttribute('id', id);
        }

        const item: TocItem = { title, href: `#${id}`, children: [] };

        while (stack.length > 0 && stack[stack.length - 1]!.level >= level) {
            stack.pop();
        }

        if (stack.length === 0) {
            toc.push(item);
        } else {
            const parent = stack[stack.length - 1]!.item;
            if (!parent.children) parent.children = [];
            parent.children.push(item);
        }

        stack.push({ level, item });
    });

    return toc;
};

/**
 * Linear-time pre-scan to predict whether rendered Markdown will produce TOC headings,
 * ignoring `#` lines inside fenced code blocks so the TOC rail can reserve space without CLS.
 */
export function hasMarkdownHeadings(markdown: string): boolean {
    if (!markdown) return false;
    const lines = markdown.split(/\r?\n/);
    let fenceChar = '';
    let fenceLen = 0;
    let prevContentLine = false;

    for (const rawLine of lines) {
        const trimmedStart = rawLine.replace(/^[ \t]{0,3}/, '');
        const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmedStart);
        if (fenceMatch) {
            const marker = fenceMatch[1]!;
            if (!fenceChar) {
                fenceChar = marker[0]!;
                fenceLen = marker.length;
                prevContentLine = false;
                continue;
            }
            if (
                marker[0] === fenceChar &&
                marker.length >= fenceLen &&
                /^[ \t]*$/.test(trimmedStart.slice(marker.length))
            ) {
                fenceChar = '';
                fenceLen = 0;
                prevContentLine = false;
                continue;
            }
        }
        if (fenceChar) continue;

        if (/^#{1,6}(?:[ \t]+|$)/.test(trimmedStart)) return true;
        if (prevContentLine && /^(?:={2,}|-{2,})[ \t]*$/.test(trimmedStart)) return true;
        if (/<h[1-6](?:\s|>)/i.test(trimmedStart)) return true;

        prevContentLine = trimmedStart.length > 0;
    }

    return false;
}
