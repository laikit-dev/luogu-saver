import pangu, { CJK } from 'pangu/shared';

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
const ENDS_WITH_CJK = new RegExp(`[${CJK}]$`);
const STARTS_WITH_CJK = new RegExp(`^[${CJK}]`);

/**
 * Applies pangu CJK/Latin spacing rules to a plain text string.
 */
export function formatPanguText(text: string): string {
    return pangu.spaceText(text);
}

/**
 * Inserts spacing between CJK characters and Latin letters/digits/inline code/inline math,
 * skipping code internals, math internals, user badges/icons, and raw URL link labels.
 */
export function applyPanguToElement(root: HTMLElement): void {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
        nodes.push(current as Text);
        current = walker.nextNode();
    }

    for (const node of nodes) {
        const value = node.nodeValue;
        if (!value || !value.trim()) continue;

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

    for (const el of root.querySelectorAll<HTMLElement>('code, .katex')) {
        if (el.closest(SKIP_BOUNDARY_CONTAINER_SELECTOR)) continue;
        if (el.classList.contains('katex')) {
            if (el.closest('.katex-display') || el.parentElement?.closest('.katex')) continue;
        }

        const prev = el.previousSibling;
        if (prev && prev.nodeType === 3 && prev.nodeValue && ENDS_WITH_CJK.test(prev.nodeValue)) {
            prev.nodeValue = `${prev.nodeValue} `;
        }

        const next = el.nextSibling;
        if (next && next.nodeType === 3 && next.nodeValue && STARTS_WITH_CJK.test(next.nodeValue)) {
            next.nodeValue = ` ${next.nodeValue}`;
        }
    }
}
