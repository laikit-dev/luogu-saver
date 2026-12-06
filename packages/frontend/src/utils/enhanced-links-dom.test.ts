import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    applyResolvedArticleLink,
    scanAndApplyInitialLinkEnhancements,
    syncLuoguContentLinkTargets
} from '@/utils/enhanced-links-dom';

interface FakeNode {
    tagName: string;
    attrs: Map<string, string>;
    classes: Set<string>;
    classList: {
        add(...tokens: string[]): void;
        contains(token: string): boolean;
    };
    dataset: Record<string, string>;
    children: FakeNode[];
    textContent: string;
    title: string;
    readonly firstChild: FakeNode | null;
    setAttribute(name: string, value: string): void;
    getAttribute(name: string): string | null;
    removeAttribute(name: string): void;
    appendChild(child: FakeNode): FakeNode;
    append(...nodes: FakeNode[]): void;
    prepend(...nodes: FakeNode[]): void;
    replaceChildren(...nodes: FakeNode[]): void;
    cloneNode(deep?: boolean): FakeNode;
    querySelector(selector: string): FakeNode | null;
    querySelectorAll(selector: string): FakeNode[];
}

function createFakeNode(tagName: string, textContent = ''): FakeNode {
    const attrs = new Map<string, string>();
    const classes = new Set<string>();
    const children: FakeNode[] = [];

    const syncClassAttr = (value: string) => {
        classes.clear();
        for (const token of value.split(/\s+/).filter(Boolean)) {
            classes.add(token);
        }
    };

    const node: FakeNode = {
        tagName: tagName.toUpperCase(),
        attrs,
        classes,
        classList: {
            add(...tokens: string[]) {
                for (const token of tokens) {
                    classes.add(token);
                }
                attrs.set('class', [...classes].join(' '));
            },
            contains(token: string) {
                return classes.has(token);
            }
        },
        dataset: {},
        children,
        textContent,
        title: '',
        get firstChild() {
            return children[0] ?? null;
        },
        setAttribute(name: string, value: string) {
            attrs.set(name, value);
            if (name === 'class') {
                syncClassAttr(value);
            }
        },
        getAttribute(name: string) {
            return attrs.get(name) ?? null;
        },
        removeAttribute(name: string) {
            attrs.delete(name);
            if (name === 'class') {
                classes.clear();
            }
        },
        appendChild(child: FakeNode) {
            children.push(child);
            return child;
        },
        append(...nodes: FakeNode[]) {
            children.push(...nodes);
        },
        prepend(...nodes: FakeNode[]) {
            children.unshift(...nodes);
        },
        replaceChildren(...nodes: FakeNode[]) {
            children.splice(0, children.length, ...nodes);
            node.textContent = nodes.map(n => n.textContent).join('');
        },
        cloneNode(deep = false) {
            const copy = createFakeNode(node.tagName, node.textContent);
            for (const [k, v] of attrs.entries()) {
                copy.setAttribute(k, v);
            }
            copy.title = node.title;
            copy.dataset = { ...node.dataset };
            if (deep) {
                for (const child of children) {
                    copy.appendChild(child.cloneNode(true));
                }
            }
            return copy;
        },
        querySelector(selector: string) {
            if (selector === ':scope > .lgs-link-meta') {
                return children.find(child => child.classes.has('lgs-link-meta')) ?? null;
            }
            return node.querySelectorAll(selector)[0] ?? null;
        },
        querySelectorAll(selector: string) {
            const results: FakeNode[] = [];
            const visit = (cur: FakeNode) => {
                for (const child of cur.children) {
                    const matches =
                        (selector === 'a[href]' &&
                            child.tagName === 'A' &&
                            child.attrs.has('href')) ||
                        (selector === 'a[data-lgs-luogu-prompt]' &&
                            child.tagName === 'A' &&
                            Boolean(child.dataset.lgsLuoguPrompt)) ||
                        (selector === 'img' && child.tagName === 'IMG');
                    if (matches) {
                        results.push(child);
                    }
                    visit(child);
                }
            };
            visit(node);
            return results;
        }
    };

    return node;
}

function setupFakeDocument() {
    vi.stubGlobal('document', {
        createElement: (tag: string) => createFakeNode(tag),
        createElementNS: (_ns: string, tag: string) => createFakeNode(tag)
    });
}

function createAnchorContainer(href: string, text = href) {
    const container = createFakeNode('div');
    const anchor = createFakeNode('a', text);
    anchor.setAttribute('href', href);
    container.appendChild(anchor);
    return {
        container: container as unknown as HTMLElement,
        anchor: anchor as unknown as HTMLAnchorElement
    };
}

describe('enhanced-links-dom', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('initializes Luogu article and paste href/target/rel according to preference mode', () => {
        setupFakeDocument();

        const askCase = createAnchorContainer('https://www.luogu.com.cn/article/abcd1234');
        scanAndApplyInitialLinkEnhancements(askCase.container, 'ask');
        expect(askCase.anchor.getAttribute('href')).toBe(
            'https://www.luogu.com.cn/article/abcd1234'
        );
        expect(askCase.anchor.getAttribute('target')).toBe('_blank');
        expect(askCase.anchor.getAttribute('rel')).toBe('noopener noreferrer');
        expect(askCase.anchor.getAttribute('data-lgs-route')).toBe('/article/abcd1234');
        expect(askCase.anchor.title).toBe('https://www.luogu.com.cn/article/abcd1234');

        const saverCase = createAnchorContainer('https://www.luogu.com.cn/paste/wxyz5678');
        scanAndApplyInitialLinkEnhancements(saverCase.container, 'saver');
        expect(saverCase.anchor.getAttribute('href')).toBe('/paste/wxyz5678');
        expect(saverCase.anchor.getAttribute('target')).toBeNull();
        expect(saverCase.anchor.getAttribute('rel')).toBeNull();
        expect(saverCase.anchor.getAttribute('data-lgs-route')).toBe('/paste/wxyz5678');
        expect(saverCase.anchor.title).toBe('站内打开');

        const luoguCase = createAnchorContainer('https://www.luogu.com.cn/article/abcd1234');
        scanAndApplyInitialLinkEnhancements(luoguCase.container, 'luogu');
        expect(luoguCase.anchor.getAttribute('href')).toBe(
            'https://www.luogu.com.cn/article/abcd1234'
        );
        expect(luoguCase.anchor.getAttribute('target')).toBe('_blank');
        expect(luoguCase.anchor.getAttribute('rel')).toBe('noopener noreferrer');
        expect(luoguCase.anchor.title).toBe('https://www.luogu.com.cn/article/abcd1234');
    });

    it('updates href/target/rel in place on sync while preserving resolved titles', () => {
        setupFakeDocument();

        const { container, anchor } = createAnchorContainer(
            'https://www.luogu.com.cn/article/abcd1234'
        );
        const scanned = scanAndApplyInitialLinkEnhancements(container, 'ask');

        syncLuoguContentLinkTargets(container, 'saver');
        expect(anchor.getAttribute('href')).toBe('/article/abcd1234');
        expect(anchor.getAttribute('target')).toBeNull();
        expect(anchor.getAttribute('rel')).toBeNull();
        expect(anchor.title).toBe('站内打开');

        applyResolvedArticleLink(scanned.items[0]!, {
            id: 'abcd1234',
            title: '测试标题',
            category: 1,
            authorName: '作者'
        });
        expect(anchor.title).toBe('测试标题 · 作者');

        syncLuoguContentLinkTargets(container, 'luogu');
        expect(anchor.getAttribute('href')).toBe('https://www.luogu.com.cn/article/abcd1234');
        expect(anchor.getAttribute('target')).toBe('_blank');
        expect(anchor.getAttribute('rel')).toBe('noopener noreferrer');
        expect(anchor.title).toBe('测试标题 · 作者');

        syncLuoguContentLinkTargets(container, 'saver');
        expect(anchor.getAttribute('href')).toBe('/article/abcd1234');
        expect(anchor.getAttribute('target')).toBeNull();
        expect(anchor.title).toBe('测试标题 · 作者');
    });
});
