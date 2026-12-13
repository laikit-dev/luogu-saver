import pangu, { CJK } from 'pangu/shared';

const SKIP_SUBTREE_TAGS = new Set(['PRE', 'SCRIPT', 'STYLE', 'TEXTAREA', 'SVG', 'MATH']);

const SKIP_TEXT_ONLY_TAGS = new Set(['KBD', 'SAMP']);

const SKIP_SUBTREE_CLASSES = [
    'katex-display',
    'katex-mathml',
    'code-block-wrapper',
    'copy-code-btn',
    'lgs-link-user-inline',
    'lgs-link-icon'
] as const;

const SKIP_ANCESTOR_SELECTOR = [
    'pre',
    'code',
    'kbd',
    'samp',
    'script',
    'style',
    'textarea',
    'svg',
    'math',
    '.katex',
    '.katex-display',
    '.katex-mathml',
    '.code-block-wrapper',
    '.copy-code-btn',
    '.lgs-link-user-inline',
    '.lgs-link-icon'
].join(', ');

const SKIP_BOUNDARY_CONTAINER_SELECTOR = [
    'pre',
    'script',
    'style',
    'textarea',
    'svg',
    'math',
    '.code-block-wrapper',
    '.copy-code-btn',
    '.lgs-link-user-inline',
    '.lgs-link-icon'
].join(', ');

const RAW_URL_TEXT_PATTERN = /^(?:https?:\/\/|mailto:)/i;
const HAS_CJK = new RegExp(`[${CJK}]`);
const ENDS_WITH_CJK = new RegExp(`[${CJK}]$`);
const STARTS_WITH_CJK = new RegExp(`^[${CJK}]`);
const ENDS_WITH_CJK_OR_ALNUM = new RegExp(`[${CJK}A-Za-z0-9]$`);
const STARTS_WITH_CJK_OR_ALNUM = new RegExp(`^[${CJK}A-Za-z0-9]`);

/**
 * Applies pangu CJK/Latin spacing rules to a plain text string.
 */
export function formatPanguText(text: string): string {
    return pangu.spaceText(text);
}

function spaceInlineBoundary(el: Element): void {
    const prev = el.previousSibling;
    if (prev && prev.nodeType === 3 && prev.nodeValue && ENDS_WITH_CJK.test(prev.nodeValue)) {
        prev.nodeValue = `${prev.nodeValue} `;
    }
    const next = el.nextSibling;
    if (next && next.nodeType === 3 && next.nodeValue && STARTS_WITH_CJK.test(next.nodeValue)) {
        next.nodeValue = ` ${next.nodeValue}`;
    }
}

function spaceEnhancedLinkBoundary(el: Element): void {
    if (typeof el.querySelector === 'function' && el.querySelector('img')) {
        return;
    }
    const prev = el.previousSibling;
    if (
        prev &&
        prev.nodeType === 3 &&
        prev.nodeValue &&
        ENDS_WITH_CJK_OR_ALNUM.test(prev.nodeValue)
    ) {
        prev.nodeValue = `${prev.nodeValue} `;
    }
    const next = el.nextSibling;
    if (
        next &&
        next.nodeType === 3 &&
        next.nodeValue &&
        STARTS_WITH_CJK_OR_ALNUM.test(next.nodeValue)
    ) {
        next.nodeValue = ` ${next.nodeValue}`;
    } else if (
        next &&
        next.nodeType === 1 &&
        (next as Element).classList?.contains('lgs-link') &&
        el.parentNode &&
        typeof document !== 'undefined' &&
        typeof document.createTextNode === 'function'
    ) {
        el.parentNode.insertBefore(document.createTextNode(' '), next);
    }
}

function hasAnyClass(el: Element, classes: readonly string[]): boolean {
    const list = el.classList;
    if (!list) return false;
    for (let i = 0; i < classes.length; i++) {
        if (list.contains(classes[i]!)) return true;
    }
    return false;
}

function isSkippedRoot(root: Element): boolean {
    const tag = root.tagName?.toUpperCase() ?? '';
    if (
        SKIP_SUBTREE_TAGS.has(tag) ||
        SKIP_TEXT_ONLY_TAGS.has(tag) ||
        tag === 'CODE' ||
        hasAnyClass(root, SKIP_SUBTREE_CLASSES) ||
        Boolean(root.classList?.contains('katex'))
    ) {
        return true;
    }
    if (typeof root.closest === 'function' && root.closest(SKIP_ANCESTOR_SELECTOR)) {
        return true;
    }
    return false;
}

function isInsideRawUrlRoot(root: Element): boolean {
    const tag = root.tagName?.toUpperCase() ?? '';
    if (tag === 'A' && RAW_URL_TEXT_PATTERN.test(root.textContent?.trim() ?? '')) {
        return true;
    }
    if (typeof root.closest === 'function') {
        const anchor = root.closest('a');
        if (anchor && RAW_URL_TEXT_PATTERN.test(anchor.textContent?.trim() ?? '')) {
            return true;
        }
    }
    return false;
}

function walkPrunedDom(node: Node, insideRawUrlAnchor: boolean): void {
    for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) {
            if (insideRawUrlAnchor) continue;
            const value = child.nodeValue;
            if (!value || !HAS_CJK.test(value)) continue;
            const formatted = formatPanguText(value);
            if (formatted !== value) {
                child.nodeValue = formatted;
            }
            continue;
        }
        if (child.nodeType !== 1) continue;

        const el = child as Element;
        // Foreign-namespace elements (`svg`, `math`) expose lowercase tagName in HTML5 DOM.
        const tag = el.tagName.toUpperCase();
        // Prune entire non-prose subtrees (Shiki code blocks, display math, SVGs, badges) in O(1).
        if (SKIP_SUBTREE_TAGS.has(tag) || hasAnyClass(el, SKIP_SUBTREE_CLASSES)) {
            continue;
        }
        if (tag === 'CODE' || el.classList?.contains('katex')) {
            if (!insideRawUrlAnchor) {
                spaceInlineBoundary(el);
            }
            continue;
        }
        if (SKIP_TEXT_ONLY_TAGS.has(tag)) {
            continue;
        }

        if (tag === 'A' && el.classList?.contains('lgs-link') && !insideRawUrlAnchor) {
            spaceEnhancedLinkBoundary(el);
        }

        const isRawUrl =
            insideRawUrlAnchor ||
            (tag === 'A' && RAW_URL_TEXT_PATTERN.test(el.textContent?.trim() ?? ''));
        walkPrunedDom(el, isRawUrl);
    }
}

/**
 * Inserts spacing between CJK characters and Latin letters/digits/inline code/inline math,
 * skipping code internals, math internals, user badges/icons, and raw URL link labels.
 */
export function applyPanguToElement(root: HTMLElement): void {
    // Fast O(prose) recursive walk on real DOM trees; avoids descending into thousands of Shiki/KaTeX spans.
    if ('firstChild' in (root as unknown as Record<string, unknown>)) {
        if (isSkippedRoot(root)) return;
        walkPrunedDom(root, isInsideRawUrlRoot(root));
        return;
    }

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
        nodes.push(current as Text);
        current = walker.nextNode();
    }

    for (const node of nodes) {
        const value = node.nodeValue;
        if (!value || !HAS_CJK.test(value)) continue;

        const parent = node.parentElement;
        if (parent) {
            if (parent.closest(SKIP_ANCESTOR_SELECTOR)) continue;
            const anchor = parent.closest('a');
            if (anchor && RAW_URL_TEXT_PATTERN.test(anchor.textContent?.trim() ?? '')) {
                continue;
            }
        }

        const formatted = formatPanguText(value);
        if (formatted !== value) {
            node.nodeValue = formatted;
        }
    }

    for (const el of root.querySelectorAll<HTMLElement>('code, .katex, .lgs-link')) {
        if (el.closest(SKIP_BOUNDARY_CONTAINER_SELECTOR)) continue;
        if (el.classList.contains('katex')) {
            if (el.closest('.katex-display') || el.parentElement?.closest('.katex')) continue;
        }
        const anchor = el.closest('a');
        if (anchor && RAW_URL_TEXT_PATTERN.test(anchor.textContent?.trim() ?? '')) {
            continue;
        }
        if (el.classList.contains('lgs-link')) {
            if (el.tagName.toUpperCase() === 'A') {
                spaceEnhancedLinkBoundary(el);
            }
            continue;
        }
        spaceInlineBoundary(el);
    }
}
