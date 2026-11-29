import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyPanguToElement, formatPanguText } from '@/utils/pangu-dom.ts';

interface FakeTextNode {
    nodeType: 3;
    nodeValue: string | null;
    parentElement: FakeElement | null;
}

interface FakeElement {
    tagName: string;
    classes: Set<string>;
    classList: { contains(cls: string): boolean };
    parentElement: FakeElement | null;
    textContent: string;
    previousSibling: FakeTextNode | FakeElement | null;
    nextSibling: FakeTextNode | FakeElement | null;
    closest(selector: string): FakeElement | null;
    querySelectorAll(selector: string): FakeElement[];
}

function matchesSingleSelector(el: FakeElement, selector: string): boolean {
    const trimmed = selector.trim();
    if (trimmed.startsWith('.')) {
        return el.classes.has(trimmed.slice(1));
    }
    return el.tagName.toLowerCase() === trimmed.toLowerCase();
}

function createFakeElement(
    tagName: string,
    classes: string[] = [],
    parentElement: FakeElement | null = null,
    textContent = '',
    descendants: FakeElement[] = []
): FakeElement {
    const classSet = new Set(classes);
    const el: FakeElement = {
        tagName,
        classes: classSet,
        classList: { contains: (cls: string) => classSet.has(cls) },
        parentElement,
        textContent,
        previousSibling: null,
        nextSibling: null,
        closest(selectorList: string) {
            const selectors = selectorList.split(',').map(s => s.trim());
            let cursor: FakeElement | null = el;
            while (cursor) {
                if (selectors.some(sel => matchesSingleSelector(cursor!, sel))) {
                    return cursor;
                }
                cursor = cursor.parentElement;
            }
            return null;
        },
        querySelectorAll(selectorList: string) {
            const selectors = selectorList.split(',').map(s => s.trim());
            return descendants.filter(node =>
                selectors.some(sel => matchesSingleSelector(node, sel))
            );
        }
    };
    descendants.push(el);
    return el;
}

function createFakeText(nodeValue: string, parentElement: FakeElement | null): FakeTextNode {
    return {
        nodeType: 3,
        nodeValue,
        parentElement
    };
}

function linkSiblings(nodes: Array<FakeTextNode | FakeElement>) {
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]!;
        if ('previousSibling' in node) {
            node.previousSibling = i > 0 ? nodes[i - 1]! : null;
            node.nextSibling = i + 1 < nodes.length ? nodes[i + 1]! : null;
        }
    }
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('pangu-dom', () => {
    it('adds CJK/Latin and digit spacing in prose strings', () => {
        expect(formatPanguText('使用DP求解P1001问题')).toBe('使用 DP 求解 P1001 问题');
        expect(formatPanguText('已通过AC测试并获得100%分数')).toBe(
            '已通过 AC 测试并获得 100% 分数'
        );
    });

    it('spaces normal prose text nodes while skipping code, math, user badges, and raw URLs', () => {
        const descendants: FakeElement[] = [];
        const root = createFakeElement('div', [], null, '', descendants);
        const p = createFakeElement('p', [], root, '', descendants);
        const heading = createFakeElement('h2', [], root, '', descendants);
        const code = createFakeElement('code', [], p, '', descendants);
        const pre = createFakeElement('pre', [], root, '', descendants);
        const katex = createFakeElement('span', ['katex'], p, '', descendants);
        const katexInner = createFakeElement('span', [], katex, '', descendants);
        const userInline = createFakeElement('span', ['lgs-link-user-inline'], p, '', descendants);
        const rawUrlAnchor = createFakeElement(
            'a',
            [],
            p,
            'https://example.com/P1001测试',
            descendants
        );
        const titledAnchor = createFakeElement('a', [], p, '查看P1001题解', descendants);

        const textNodes: FakeTextNode[] = [
            createFakeText('使用DP求解P1001问题', p),
            createFakeText('第1章DP综述', heading),
            createFakeText('int dp[100]; // 状态数组', code),
            createFakeText('cout<<"Hello世界";', pre),
            createFakeText('a_i+b_j测试', katexInner),
            createFakeText('Admin用户', userInline),
            createFakeText('https://example.com/P1001测试', rawUrlAnchor),
            createFakeText('查看P1001题解', titledAnchor)
        ];

        vi.stubGlobal('NodeFilter', { SHOW_TEXT: 4 });
        vi.stubGlobal('document', {
            createTreeWalker: () => {
                let index = 0;
                return {
                    nextNode: () => (index < textNodes.length ? textNodes[index++] : null)
                };
            }
        });

        applyPanguToElement(root as unknown as HTMLElement);

        expect(textNodes[0]?.nodeValue).toBe('使用 DP 求解 P1001 问题');
        expect(textNodes[1]?.nodeValue).toBe('第 1 章 DP 综述');
        expect(textNodes[2]?.nodeValue).toBe('int dp[100]; // 状态数组');
        expect(textNodes[3]?.nodeValue).toBe('cout<<"Hello世界";');
        expect(textNodes[4]?.nodeValue).toBe('a_i+b_j测试');
        expect(textNodes[5]?.nodeValue).toBe('Admin用户');
        expect(textNodes[6]?.nodeValue).toBe('https://example.com/P1001测试');
        expect(textNodes[7]?.nodeValue).toBe('查看 P1001 题解');
    });

    it('adds spacing around inline code and inline KaTeX while ignoring punctuation, existing spaces, and block elements', () => {
        const descendants: FakeElement[] = [];
        const root = createFakeElement('div', [], null, '', descendants);

        const p1 = createFakeElement('p', [], root, '', descendants);
        const math1 = createFakeElement('span', ['katex'], p1, '', descendants);
        const code1 = createFakeElement('code', [], p1, '', descendants);
        const tBeforeMath = createFakeText('所以有', p1);
        const tBetween = createFakeText('个东西，看起来像', p1);
        const tAfterCode = createFakeText('啊', p1);
        linkSiblings([tBeforeMath, math1, tBetween, code1, tAfterCode]);

        const pPunct = createFakeElement('p', [], root, '', descendants);
        const mathPunct = createFakeElement('span', ['katex'], pPunct, '', descendants);
        const tPunctBefore = createFakeText('因为', pPunct);
        const tPunctAfter = createFakeText('，所以', pPunct);
        linkSiblings([tPunctBefore, mathPunct, tPunctAfter]);

        const pSpaced = createFakeElement('p', [], root, '', descendants);
        const mathSpaced = createFakeElement('span', ['katex'], pSpaced, '', descendants);
        const tSpacedBefore = createFakeText('有 ', pSpaced);
        const tSpacedAfter = createFakeText(' 个', pSpaced);
        linkSiblings([tSpacedBefore, mathSpaced, tSpacedAfter]);

        const pre = createFakeElement('pre', [], root, '', descendants);
        const preCode = createFakeElement('code', [], pre, '', descendants);
        const tPreBefore = createFakeText('前缀', pre);
        const tPreAfter = createFakeText('后缀', pre);
        linkSiblings([tPreBefore, preCode, tPreAfter]);

        const displayMath = createFakeElement('span', ['katex-display'], root, '', descendants);
        const innerKatex = createFakeElement('span', ['katex'], displayMath, '', descendants);
        const tDisplayBefore = createFakeText('前', displayMath);
        const tDisplayAfter = createFakeText('后', displayMath);
        linkSiblings([tDisplayBefore, innerKatex, tDisplayAfter]);

        const allTextNodes = [
            tBeforeMath,
            tBetween,
            tAfterCode,
            tPunctBefore,
            tPunctAfter,
            tSpacedBefore,
            tSpacedAfter,
            tPreBefore,
            tPreAfter,
            tDisplayBefore,
            tDisplayAfter
        ];

        vi.stubGlobal('NodeFilter', { SHOW_TEXT: 4 });
        vi.stubGlobal('document', {
            createTreeWalker: () => {
                let index = 0;
                return {
                    nextNode: () => (index < allTextNodes.length ? allTextNodes[index++] : null)
                };
            }
        });

        applyPanguToElement(root as unknown as HTMLElement);

        expect(tBeforeMath.nodeValue).toBe('所以有 ');
        expect(tBetween.nodeValue).toBe(' 个东西，看起来像 ');
        expect(tAfterCode.nodeValue).toBe(' 啊');

        expect(tPunctBefore.nodeValue).toBe('因为 ');
        expect(tPunctAfter.nodeValue).toBe('，所以');

        expect(tSpacedBefore.nodeValue).toBe('有 ');
        expect(tSpacedAfter.nodeValue).toBe(' 个');

        expect(tPreBefore.nodeValue).toBe('前缀');
        expect(tPreAfter.nodeValue).toBe('后缀');

        expect(tDisplayBefore.nodeValue).toBe('前');
        expect(tDisplayAfter.nodeValue).toBe('后');
    });
});
