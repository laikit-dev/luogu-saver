import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkDirective from 'remark-directive';
import rehypeRaw from 'rehype-raw';
import remarkSmartypants from 'remark-smartypants';
import { visit } from 'unist-util-visit';
import rehypeSanitize, { defaultSchema, type Options } from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import rehypeAutolinkHeadings from 'rehype-autolink-headings';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import type { Options as KatexOptions } from 'rehype-katex';
import type { Element, ElementContent, Properties, Root } from 'hast';
import { VFile } from 'vfile';
import type { HighlighterCore, LanguageInput, ThemeRegistration } from '@shikijs/core';

const luoguCaptchaUrlFragment = 'https://www.luogu.com.cn/lg4/captcha';
const CALLOUT_TYPES = new Set(['info', 'warning', 'success', 'error']);

function el(
    tagName: string,
    properties: Properties = {},
    children: ElementContent[] = []
): Element {
    return { type: 'element', tagName, properties, children };
}

const headingAnchorIcon: ElementContent = el(
    'svg',
    {
        className: ['heading-pin-icon', 'lucide', 'lucide-pin'],
        xmlns: 'http://www.w3.org/2000/svg',
        width: 24,
        height: 24,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        ariaHidden: 'true',
        focusable: 'false'
    },
    [
        el('path', { d: 'M12 17v5' }),
        el('path', {
            d: 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z'
        })
    ]
);

let cachedProcessor: any = null;
const markdownStructureParser = unified().use(remarkParse);

type MathNode = {
    type: 'math';
    position?: {
        start: { line: number; offset?: number };
        end: { line: number; offset?: number };
    };
};

type MathFence = { end: number; length: number; offset: number };
type SourceRange = { end: number; start: number };
type TextEdit = { start: number; end: number; replacement: string };

function applyEdits(src: string, edits: readonly TextEdit[]): string {
    if (edits.length === 0) return src;
    const unique = [...new Map(edits.map(edit => [edit.start, edit])).values()].sort(
        (a, b) => a.start - b.start
    );
    const parts: string[] = [];
    let cursor = 0;
    for (const edit of unique) {
        parts.push(src.slice(cursor, edit.start), edit.replacement);
        cursor = edit.end;
    }
    parts.push(src.slice(cursor));
    return parts.join('');
}

function createTextOffsetLookup(src: string) {
    let ranges: SourceRange[] | undefined;

    return (offset: number) => {
        if (!ranges) {
            const textRanges: SourceRange[] = [];
            visit(markdownStructureParser.parse(src), 'text', node => {
                const start = node.position?.start.offset;
                const end = node.position?.end.offset;
                if (start !== undefined && end !== undefined) textRanges.push({ end, start });
            });
            ranges = textRanges.sort((a, b) => a.start - b.start);
        }

        let low = 0;
        let high = ranges.length - 1;
        while (low <= high) {
            const middle = (low + high) >>> 1;
            const range = ranges[middle];
            if (offset < range.start) high = middle - 1;
            else if (offset >= range.end) low = middle + 1;
            else return true;
        }

        return false;
    };
}

// Linear-time replacement for `/^(?:[ \t]*>[ \t]?)*[ \t]*(?:list)?[ \t]*(\${2,})[ \t]*$/`
// to eliminate catastrophic backtracking on repeated blockquote markers.
function matchStandaloneMathFence(
    line: string,
    allowListPrefix: boolean
): { length: number; offset: number } | null {
    const len = line.length;
    let i = 0;

    while (i < len) {
        let j = i;
        while (j < len && (line[j] === ' ' || line[j] === '\t')) j++;
        if (j < len && line[j] === '>') {
            i = j + 1;
            if (i < len && (line[i] === ' ' || line[i] === '\t')) i++;
        } else {
            i = j;
            break;
        }
    }

    if (allowListPrefix && i < len) {
        const ch = line[i];
        if (ch === '-' || ch === '+' || ch === '*') {
            let j = i + 1;
            while (j < len && (line[j] === ' ' || line[j] === '\t')) j++;
            if (j > i + 1) i = j;
        } else if (ch >= '0' && ch <= '9') {
            let j = i;
            while (j < len && line[j] >= '0' && line[j] <= '9') j++;
            if (j < len && (line[j] === '.' || line[j] === ')')) {
                let k = j + 1;
                while (k < len && (line[k] === ' ' || line[k] === '\t')) k++;
                if (k > j + 1) i = k;
            }
        }
    }

    while (i < len && (line[i] === ' ' || line[i] === '\t')) i++;

    const fenceStart = i;
    while (i < len && line[i] === '$') i++;
    const fenceLength = i - fenceStart;
    if (fenceLength < 2) return null;

    while (i < len && (line[i] === ' ' || line[i] === '\t')) i++;
    if (i !== len) return null;

    return { length: fenceLength, offset: fenceStart };
}

function lineEndOffset(src: string, start: number, bound = src.length): number {
    const lf = src.indexOf('\n', start);
    const cr = src.indexOf('\r', start);
    let end = bound;
    if (lf >= 0 && lf < end) end = lf;
    if (cr >= 0 && cr < end) end = cr;
    return end;
}

const UNINDENTED_FENCE_RE = /^ {0,3}\${2,}[ \t]*$/;
const CODE_OR_HTML_DELIM_RE = /[`~<[]/;

function isBlankLineBefore(src: string, lineStart: number): boolean {
    if (lineStart <= 0) return true;
    let prevEnd = lineStart - 1;
    if (prevEnd > 0 && src[prevEnd] === '\n' && src[prevEnd - 1] === '\r') {
        prevEnd -= 1;
    }
    const prevBreak = Math.max(
        src.lastIndexOf('\n', prevEnd - 1),
        src.lastIndexOf('\r', prevEnd - 1)
    );
    return /^[ \t]*$/.test(src.slice(prevBreak + 1, prevEnd));
}

function findUnclosedMathFences(
    src: string,
    tree: unknown,
    isTextOffset: (offset: number) => boolean
) {
    const fences: MathFence[] = [];

    visit(tree as any, 'math', (node: MathNode) => {
        const start = node.position?.start;
        const end = node.position?.end;
        if (start?.offset === undefined || end?.offset === undefined) return;

        const openingLineEnd = lineEndOffset(src, start.offset);
        const openingFence = /^(\${2,})[ \t]*$/.exec(src.slice(start.offset, openingLineEnd));
        if (!openingFence) return;

        const openingPrevBreak =
            start.offset > 0
                ? Math.max(
                      src.lastIndexOf('\n', start.offset - 1),
                      src.lastIndexOf('\r', start.offset - 1)
                  )
                : -1;
        const openingLineStart = openingPrevBreak + 1;
        const openingLine = src.slice(openingLineStart, openingLineEnd);

        // remark-math uses the same node shape at EOF, so only the source range reveals closure.
        const lineBreak = Math.max(
            src.lastIndexOf('\n', end.offset - 1),
            src.lastIndexOf('\r', end.offset - 1)
        );
        const finalLine = src.slice(lineBreak + 1, end.offset);
        const closingFence = matchStandaloneMathFence(finalLine, false);
        const closingFenceOffset = closingFence === null ? -1 : lineBreak + 1 + closingFence.offset;

        let isClosed = false;
        if (
            end.line > start.line &&
            closingFence !== null &&
            closingFence.length >= openingFence[1].length
        ) {
            // Fast path: when both fences are unindented, the block starts at BOF or after a blank
            // line (cannot interrupt an inline construct in a paragraph), and the body contains no
            // code/HTML/link delimiters, remarkParse is guaranteed to parse the closer as text.
            if (
                UNINDENTED_FENCE_RE.test(openingLine) &&
                isBlankLineBefore(src, openingLineStart) &&
                UNINDENTED_FENCE_RE.test(finalLine) &&
                !CODE_OR_HTML_DELIM_RE.test(
                    src.slice(openingLineEnd, Math.max(openingLineEnd, lineBreak))
                )
            ) {
                isClosed = true;
            } else {
                isClosed = isTextOffset(closingFenceOffset);
            }
        }
        if (!isClosed) {
            fences.push({ end: end.offset, length: openingFence[1].length, offset: start.offset });
        }
    });

    return fences;
}

function findStandaloneMathFences(
    src: string,
    range: MathFence,
    isTextOffset: (offset: number) => boolean
) {
    const fences: Array<{ length: number; offset: number }> = [];
    let lineStart =
        Math.max(src.lastIndexOf('\n', range.offset - 1), src.lastIndexOf('\r', range.offset - 1)) +
        1;

    while (lineStart < range.end) {
        const lineEnd = lineEndOffset(src, lineStart, range.end);
        const match = matchStandaloneMathFence(src.slice(lineStart, lineEnd), true);

        if (match) {
            const offset = lineStart + match.offset;
            if (range.offset <= offset && isTextOffset(offset)) {
                fences.push({ length: match.length, offset });
            }
        }

        lineStart = lineEnd + (src[lineEnd] === '\r' && src[lineEnd + 1] === '\n' ? 2 : 1);
    }

    if (!fences.some(fence => fence.offset === range.offset)) {
        fences.unshift({ length: range.length, offset: range.offset });
    }

    return fences;
}

function findFenceOpenersWithoutClosers(fences: Array<{ length: number; offset: number }>) {
    const nextClosingFence = new Array<number>(fences.length).fill(-1);
    const stack: number[] = [];

    // The stack gives each opener the nearest later fence with at least the same width.
    for (let index = fences.length - 1; index >= 0; index--) {
        while (stack.length > 0 && fences[stack[stack.length - 1]].length < fences[index].length) {
            stack.pop();
        }
        if (stack.length > 0) nextClosingFence[index] = stack[stack.length - 1];
        stack.push(index);
    }

    const openers: Array<{ length: number; offset: number }> = [];
    for (let index = 0; index < fences.length; ) {
        const closingIndex = nextClosingFence[index];
        if (closingIndex === -1) {
            openers.push(fences[index]);
            index++;
        } else {
            index = closingIndex + 1;
        }
    }

    return openers;
}

function escapeMathFences(src: string, fences: Array<{ length: number; offset: number }>) {
    return applyEdits(
        src,
        fences.map(fence => ({
            start: fence.offset,
            end: fence.offset + fence.length,
            replacement: '\\$'.repeat(fence.length)
        }))
    );
}

const OPENER_PATTERN = /^[ \t]*(\${2,})(?!\$)[ \t]*(\S.*)$/;
const CLOSER_PATTERN = /(\${2,})[ \t]*$/;

function normalizeDisplayMathFences(src: string): {
    text: string;
    isTextOffset: ((offset: number) => boolean) | null;
} {
    if (!src.includes('$$')) return { text: src, isTextOffset: null };

    const lines: Array<{ start: number; text: string }> = [];
    let lineStart = 0;
    while (lineStart <= src.length) {
        const lineFeed = src.indexOf('\n', lineStart);
        const rawEnd = lineFeed === -1 ? src.length : lineFeed;
        const lineEnd = rawEnd > lineStart && src[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd;
        lines.push({ start: lineStart, text: src.slice(lineStart, lineEnd) });
        if (lineFeed === -1) break;
        lineStart = lineFeed + 1;
    }

    // Pre-collect candidate closing lines so an unclosed attached opener scans only candidate
    // closers instead of O(L) lines each (prevents O(L^2) on repeated unclosed openers).
    const candidateClosers: Array<{
        lineIndex: number;
        matchIndex: number;
        fenceLength: number;
        hasLeadingContent: boolean;
        offset: number;
    }> = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const closingMatch = CLOSER_PATTERN.exec(line.text);
        if (!closingMatch) continue;
        const selfContainedMatch = OPENER_PATTERN.exec(line.text);
        const selfContainedClosing = selfContainedMatch
            ? CLOSER_PATTERN.exec(selfContainedMatch[2])
            : null;
        if (
            selfContainedMatch &&
            selfContainedClosing &&
            selfContainedClosing[1].length >= selfContainedMatch[1].length
        ) {
            continue;
        }
        candidateClosers.push({
            lineIndex: i,
            matchIndex: closingMatch.index,
            fenceLength: closingMatch[1].length,
            hasLeadingContent: line.text.slice(0, closingMatch.index).trim() !== '',
            offset: line.start + closingMatch.index
        });
    }

    const isTextOffset = createTextOffsetLookup(src);
    const edits: TextEdit[] = [];
    const lineEnding = src.includes('\r\n') ? '\r\n' : '\n';
    let closerCursor = 0;

    for (let index = 0; index < lines.length; index++) {
        const openingLine = lines[index];
        const openingMatch = OPENER_PATTERN.exec(openingLine.text);
        if (!openingMatch) continue;
        const openingFenceOffset = openingLine.start + openingLine.text.indexOf(openingMatch[1]);
        if (!isTextOffset(openingFenceOffset)) continue;
        const insertedLine =
            lineEnding + openingLine.text.slice(0, openingFenceOffset - openingLine.start);

        const sameLineClosingFence = CLOSER_PATTERN.exec(openingMatch[2]);
        if (sameLineClosingFence && sameLineClosingFence[1].length >= openingMatch[1].length) {
            const closingFenceOffset =
                openingLine.start + openingLine.text.lastIndexOf(sameLineClosingFence[1]);
            if (
                closingFenceOffset > openingFenceOffset + openingMatch[1].length &&
                isTextOffset(closingFenceOffset)
            ) {
                const afterOpen = openingFenceOffset + openingMatch[1].length;
                edits.push(
                    { start: afterOpen, end: afterOpen, replacement: insertedLine },
                    {
                        start: closingFenceOffset,
                        end: closingFenceOffset,
                        replacement: insertedLine
                    }
                );
            }
            continue;
        }

        while (
            closerCursor < candidateClosers.length &&
            candidateClosers[closerCursor].lineIndex <= index
        ) {
            closerCursor++;
        }
        for (let ci = closerCursor; ci < candidateClosers.length; ci++) {
            const closer = candidateClosers[ci];
            if (closer.fenceLength < openingMatch[1].length) continue;
            if (!isTextOffset(closer.offset)) continue;

            // remark-math drops content attached to a multiline opening fence unless the fence is isolated.
            const afterOpen = openingFenceOffset + openingMatch[1].length;
            edits.push({ start: afterOpen, end: afterOpen, replacement: insertedLine });
            if (closer.hasLeadingContent) {
                edits.push({ start: closer.offset, end: closer.offset, replacement: insertedLine });
            }
            index = closer.lineIndex;
            break;
        }
    }

    if (edits.length === 0) return { text: src, isTextOffset };
    return { text: applyEdits(src, edits), isTextOffset: null };
}

function parseMarkdown(processor: any, src: string) {
    const normalized = normalizeDisplayMathFences(src);
    let protectedSrc = normalized.text;
    let cachedLookup = normalized.isTextOffset;

    while (true) {
        const file = new VFile(protectedSrc);
        file.data.macros = {};
        const tree = processor.parse(file);
        if (!protectedSrc.includes('$$')) return { file, tree };

        const isTextOffset = cachedLookup ?? createTextOffsetLookup(protectedSrc);
        const fences = findUnclosedMathFences(protectedSrc, tree, isTextOffset);
        if (fences.length === 0) return { file, tree };

        const openers = fences.flatMap(fence => {
            const unclosedOpeners = findFenceOpenersWithoutClosers(
                findStandaloneMathFences(protectedSrc, fence, isTextOffset)
            );
            return unclosedOpeners.length > 0 ? unclosedOpeners : [fence];
        });
        protectedSrc = escapeMathFences(protectedSrc, openers);
        cachedLookup = null;
    }
}

function rehypeSafeKatex(options?: Readonly<KatexOptions> | null) {
    return (tree: Root, file: VFile) => {
        const macros = (file.data.macros || {}) as NonNullable<KatexOptions['macros']>;
        return rehypeKatex({ ...options, macros })(tree, file);
    };
}

type ShikiLanguageModule = { default: LanguageInput | LanguageInput[] };
type ShikiLanguageLoader = () => Promise<ShikiLanguageModule>;

const shikiLanguageLoaders = {
    bash: () => import('@shikijs/langs/bash'),
    c: () => import('@shikijs/langs/c'),
    cpp: () => import('@shikijs/langs/cpp'),
    css: () => import('@shikijs/langs/css'),
    go: () => import('@shikijs/langs/go'),
    html: () => import('@shikijs/langs/html'),
    java: () => import('@shikijs/langs/java'),
    javascript: () => import('@shikijs/langs/javascript'),
    json: () => import('@shikijs/langs/json'),
    markdown: () => import('@shikijs/langs/markdown'),
    python: () => import('@shikijs/langs/python'),
    rust: () => import('@shikijs/langs/rust'),
    typescript: () => import('@shikijs/langs/typescript'),
    vue: () => import('@shikijs/langs/vue'),
    yaml: () => import('@shikijs/langs/yaml')
} satisfies Record<string, ShikiLanguageLoader>;

type ShikiLanguage = keyof typeof shikiLanguageLoaders;

const shikiLanguageAliases: Record<string, ShikiLanguage> = {
    'c++': 'cpp',
    cjs: 'javascript',
    'cpp-macro': 'cpp',
    cts: 'typescript',
    glsl: 'cpp',
    'html-derivative': 'vue',
    js: 'javascript',
    'markdown-vue': 'vue',
    md: 'markdown',
    mjs: 'javascript',
    mts: 'typescript',
    py: 'python',
    regex: 'cpp',
    regexp: 'cpp',
    rs: 'rust',
    sh: 'bash',
    shell: 'bash',
    shellscript: 'bash',
    sql: 'cpp',
    ts: 'typescript',
    'vue-directives': 'vue',
    'vue-interpolations': 'vue',
    'vue-sfc-style-variable-injection': 'vue',
    yml: 'yaml',
    zsh: 'bash'
};

const shikiSpecialLanguages = new Set(['ansi', 'plain', 'plaintext', 'text', 'txt']);
const shikiLanguagePromises = new Map<ShikiLanguage, Promise<void>>();
type LineRange = readonly [start: number, end: number];

const HIGHLIGHT_LINES_PATTERN = /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/;
const CODE_META_LINES_PATTERN = /(?:^|\s)lines=(?:"([^"]*)"|'([^']*)'|([^\s]+))/i;

function resolveShikiLanguage(raw: string): ShikiLanguage | null {
    if (Object.hasOwn(shikiLanguageLoaders, raw)) return raw as ShikiLanguage;
    if (Object.hasOwn(shikiLanguageAliases, raw)) return shikiLanguageAliases[raw];
    return null;
}

function parseHighlightLineRanges(raw: string): LineRange[] {
    const ranges: LineRange[] = [];
    for (const segment of raw.split(',')) {
        const trimmed = segment.trim();
        if (!trimmed) continue;
        const match = /^([1-9]\d*)(?:-([1-9]\d*))?$/.exec(trimmed);
        if (!match) continue;
        const start = Number(match[1]);
        const end = match[2] ? Number(match[2]) : start;
        if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end) {
            ranges.push([start, end]);
        }
    }
    return ranges;
}

function extractHighlightSpec(info: string): string {
    const match = CODE_META_LINES_PATTERN.exec(info);
    if (!match) return '';
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    const ranges = parseHighlightLineRanges(value);
    return ranges
        .map(([start, end]) => (start === end ? String(start) : `${start}-${end}`))
        .join(',');
}

function isLineHighlighted(ranges: readonly LineRange[], line: number): boolean {
    return ranges.some(([start, end]) => line >= start && line <= end);
}

function applyPlainCodeHighlight(codeNode: Element, ranges: readonly LineRange[]) {
    let text = '';
    for (const child of codeNode.children) {
        if (child.type === 'text') text += child.value;
    }
    if (text.endsWith('\n')) text = text.slice(0, -1);
    const lines = text.split('\n');
    const children: ElementContent[] = [];
    lines.forEach((lineText, index) => {
        if (index > 0) children.push({ type: 'text', value: '\n' });
        const lineNumber = index + 1;
        children.push(
            el(
                'span',
                {
                    className: isLineHighlighted(ranges, lineNumber)
                        ? ['line', 'highlighted']
                        : ['line']
                },
                lineText ? [{ type: 'text', value: lineText }] : []
            )
        );
    });
    codeNode.children = children;
}

type ShikiThemeModule = { default: ThemeRegistration };
type ShikiThemeLoader = () => Promise<ShikiThemeModule>;

const shikiThemeLoaders = {
    'github-light': () => import('@shikijs/themes/github-light'),
    'github-dark': () => import('@shikijs/themes/github-dark'),
    'one-light': () => import('@shikijs/themes/one-light'),
    'one-dark-pro': () => import('@shikijs/themes/one-dark-pro'),
    'vitesse-light': () => import('@shikijs/themes/vitesse-light'),
    'vitesse-dark': () => import('@shikijs/themes/vitesse-dark'),
    'catppuccin-latte': () => import('@shikijs/themes/catppuccin-latte'),
    'catppuccin-mocha': () => import('@shikijs/themes/catppuccin-mocha'),
    'tokyo-night': () => import('@shikijs/themes/tokyo-night'),
    nord: () => import('@shikijs/themes/nord'),
    dracula: () => import('@shikijs/themes/dracula'),
    'gruvbox-light-medium': () => import('@shikijs/themes/gruvbox-light-medium'),
    'gruvbox-dark-medium': () => import('@shikijs/themes/gruvbox-dark-medium'),
    'solarized-light': () => import('@shikijs/themes/solarized-light'),
    'solarized-dark': () => import('@shikijs/themes/solarized-dark'),
    monokai: () => import('@shikijs/themes/monokai')
} satisfies Record<string, ShikiThemeLoader>;

export type ShikiThemeId = keyof typeof shikiThemeLoaders;

export type RenderMarkdownOptions = {
    codeThemes?: {
        light?: ShikiThemeId;
        dark?: ShikiThemeId;
    };
};

const DEFAULT_LIGHT_SHIKI_THEME: ShikiThemeId = 'github-light';
const DEFAULT_DARK_SHIKI_THEME: ShikiThemeId = 'github-dark';

function normalizeShikiTheme(raw: unknown, fallback: ShikiThemeId): ShikiThemeId {
    return typeof raw === 'string' && Object.hasOwn(shikiThemeLoaders, raw)
        ? (raw as ShikiThemeId)
        : fallback;
}

type ShikiRuntime = {
    highlighter: HighlighterCore;
};

const CODE_BLOCK_CACHE_MAX = 256;
const CODE_BLOCK_CACHE_MAX_CHARS = 16_384;
const CODE_BLOCK_CACHE_MAX_TOTAL_CHARS = 262_144;

type CachedCodeBlockEntry = {
    source: string;
    pre: Element;
};

let shikiRuntimePromise: Promise<ShikiRuntime> | null = null;
const shikiThemePromises = new Map<ShikiThemeId, Promise<void>>();
const codeBlockHastCache = new Map<string, CachedCodeBlockEntry>();
let codeBlockCacheTotalChars = 0;

function fnv1aHashPair(text: string): string {
    let h1 = 0x811c9dc5;
    let h2 = 0x050c5d1f;
    for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= ch ^ (i & 0xff);
        h2 = Math.imul(h2, 0x01000193);
    }
    return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function cloneHastNode<T extends ElementContent>(node: T): T {
    if (node.type === 'text') {
        return { type: 'text', value: node.value } as T;
    }
    if (node.type === 'element') {
        const clonedProps: Record<string, unknown> = {};
        if (node.properties) {
            for (const [key, value] of Object.entries(node.properties)) {
                clonedProps[key] = Array.isArray(value) ? [...value] : value;
            }
        }
        return {
            type: 'element',
            tagName: node.tagName,
            properties: clonedProps,
            children: node.children.map(cloneHastNode)
        } as T;
    }
    return { ...node };
}

function getCachedCodeBlock(key: string, source: string): Element | undefined {
    const cached = codeBlockHastCache.get(key);
    if (!cached || cached.source !== source) return undefined;
    codeBlockHastCache.delete(key);
    codeBlockHastCache.set(key, cached);
    return cloneHastNode(cached.pre);
}

function setCachedCodeBlock(key: string, source: string, pre: Element): void {
    const existing = codeBlockHastCache.get(key);
    if (existing) {
        codeBlockCacheTotalChars -= existing.source.length;
        codeBlockHastCache.delete(key);
    }
    while (
        codeBlockHastCache.size >= CODE_BLOCK_CACHE_MAX ||
        codeBlockCacheTotalChars + source.length > CODE_BLOCK_CACHE_MAX_TOTAL_CHARS
    ) {
        const oldest = codeBlockHastCache.entries().next().value as
            | [string, CachedCodeBlockEntry]
            | undefined;
        if (!oldest) break;
        codeBlockHastCache.delete(oldest[0]);
        codeBlockCacheTotalChars -= oldest[1].source.length;
    }
    codeBlockHastCache.set(key, { source, pre: cloneHastNode(pre) });
    codeBlockCacheTotalChars += source.length;
}

function collectNodeText(node: ElementContent): string {
    if (node.type === 'text') return node.value;
    if (node.type === 'element') {
        let text = '';
        for (const child of node.children) text += collectNodeText(child);
        return text;
    }
    return '';
}

function extractCodeText(codeNode: Element): string {
    const text = collectNodeText(codeNode);
    return text.endsWith('\n') ? text.slice(0, -1) : text;
}

function getSoleCodeChild(preNode: Element): Element | null {
    let codeChild: Element | null = null;
    for (const child of preNode.children) {
        if (child.type === 'text' && child.value.trim() === '') continue;
        if (child.type === 'element' && child.tagName === 'code' && !codeChild) {
            codeChild = child;
            continue;
        }
        return null;
    }
    return codeChild;
}

async function getShikiRuntime(): Promise<ShikiRuntime> {
    if (!shikiRuntimePromise) {
        shikiRuntimePromise = Promise.all([
            import('@shikijs/core'),
            import('@shikijs/engine-oniguruma'),
            import('@shikijs/engine-oniguruma/wasm-inlined')
        ])
            .then(async ([core, oniguruma, wasmModule]) => {
                // Oniguruma WASM runs native C regex matching, avoiding the heavy JS regex
                // engine fallback (#execCore) on large code blocks in both Node and Web Workers.
                const engine = await oniguruma.createOnigurumaEngine(wasmModule);
                const highlighter = await core.createHighlighterCore({
                    engine,
                    langs: [],
                    themes: []
                });
                return { highlighter };
            })
            .catch(err => {
                shikiRuntimePromise = null;
                throw err;
            });
    }
    return shikiRuntimePromise;
}

function loadCached<K>(cache: Map<K, Promise<void>>, key: K, loader: () => Promise<void>) {
    let promise = cache.get(key);
    if (!promise) {
        promise = loader().catch(err => {
            if (cache.get(key) === promise) {
                cache.delete(key);
            }
            throw err;
        });
        cache.set(key, promise);
    }
    return promise;
}

function loadShikiTheme(runtimePromise: Promise<ShikiRuntime>, themeId: ShikiThemeId) {
    return loadCached(shikiThemePromises, themeId, async () => {
        const [runtime, module] = await Promise.all([runtimePromise, shikiThemeLoaders[themeId]()]);
        await runtime.highlighter.loadTheme(module.default);
    });
}

function loadShikiLanguage(runtimePromise: Promise<ShikiRuntime>, language: ShikiLanguage) {
    return loadCached(shikiLanguagePromises, language, async () => {
        const [runtime, module] = await Promise.all([
            runtimePromise,
            shikiLanguageLoaders[language]()
        ]);
        const registrations = Array.isArray(module.default) ? module.default : [module.default];
        await runtime.highlighter.loadLanguage(...registrations);
    });
}

function highlightCodeBlockToPre(
    runtime: ShikiRuntime,
    codeText: string,
    lang: string,
    lightTheme: ShikiThemeId,
    darkTheme: ShikiThemeId,
    highlightSpec: string
): Element | null {
    const cacheable = codeText.length <= CODE_BLOCK_CACHE_MAX_CHARS;
    const cacheKey = cacheable
        ? `${lang}\0${lightTheme}\0${darkTheme}\0${highlightSpec}\0${codeText.length}\0${fnv1aHashPair(codeText)}`
        : '';
    if (cacheable) {
        const hit = getCachedCodeBlock(cacheKey, codeText);
        if (hit) return hit;
    }

    const highlightRanges = highlightSpec ? parseHighlightLineRanges(highlightSpec) : [];
    const hastRoot = runtime.highlighter.codeToHast(codeText, {
        lang,
        defaultColor: false,
        themes: { dark: darkTheme, light: lightTheme },
        transformers:
            highlightRanges.length > 0
                ? [
                      {
                          name: 'highlight-lines',
                          line(node, line) {
                              if (isLineHighlighted(highlightRanges, line)) {
                                  this.addClassToHast(node, 'highlighted');
                              }
                          }
                      }
                  ]
                : []
    });
    const firstChild = hastRoot.children[0];
    if (!firstChild || firstChild.type !== 'element') return null;

    if (cacheable) {
        setCachedCodeBlock(cacheKey, codeText, firstChild);
    }
    return firstChild;
}

function isIndentedCodeLine(source: string, node: Element): boolean {
    const startOffset = node.position?.start.offset;
    if (typeof startOffset === 'number') {
        const prevBreak =
            startOffset > 0
                ? Math.max(
                      source.lastIndexOf('\n', startOffset - 1),
                      source.lastIndexOf('\r', startOffset - 1)
                  )
                : -1;
        const lineStart = prevBreak + 1;
        return source.slice(lineStart, lineStart + 4) === '    ';
    }
    const startLine = node.position?.start.line;
    if (!startLine) return false;
    let line = 1;
    let pos = 0;
    while (line < startLine && pos < source.length) {
        const lf = source.indexOf('\n', pos);
        const cr = source.indexOf('\r', pos);
        if (lf === -1 && cr === -1) return false;
        if (cr !== -1 && (lf === -1 || cr < lf)) {
            pos = cr + (source[cr + 1] === '\n' ? 2 : 1);
        } else {
            pos = lf + 1;
        }
        line++;
    }
    return source.slice(pos, pos + 4) === '    ';
}

function rehypeLazyShiki() {
    return async (tree: Root, file: VFile) => {
        const source = String(file.value ?? '');
        const languages = new Set<ShikiLanguage>();
        const shikiBlocks: Array<{
            preParent: Root | Element;
            pre: Element;
            code: Element;
            lang: string;
            highlightSpec: string;
        }> = [];
        const fallbackHighlightTargets: Array<{
            preParent: Root | Element;
            pre: Element;
            code: Element;
            highlightSpec: string;
        }> = [];

        // Single pass: normalize highlight meta, assign default C++ language for fenced blocks,
        // collect requested Shiki languages, and partition code blocks for Shiki vs plain fallback.
        visit(tree, 'element', (node, _index, parent) => {
            if (node.tagName !== 'pre' || !parent) return;

            const soleCodeChild = getSoleCodeChild(node);
            for (const child of node.children) {
                if (child.type !== 'element' || child.tagName !== 'code') continue;
                const rawHighlight = child.properties?.dataHighlightLines;
                if (child.properties && 'dataHighlightLines' in child.properties) {
                    delete child.properties.dataHighlightLines;
                }
                const highlightSpec =
                    typeof rawHighlight === 'string' && HIGHLIGHT_LINES_PATTERN.test(rawHighlight)
                        ? rawHighlight
                        : '';

                let classes = Array.isArray(child.properties?.className)
                    ? child.properties.className
                    : [];
                if (
                    !isIndentedCodeLine(source, child) &&
                    !classes.some(
                        value => typeof value === 'string' && value.startsWith('language-')
                    )
                ) {
                    classes = [...classes, 'language-cpp'];
                    child.properties = {
                        ...(child.properties || {}),
                        className: classes
                    };
                }

                let targetLang: string | null = null;
                if (child === soleCodeChild) {
                    for (const className of classes) {
                        if (typeof className !== 'string' || !className.startsWith('language-')) {
                            continue;
                        }
                        const rawLang = className.slice('language-'.length).toLowerCase();
                        const resolved = resolveShikiLanguage(rawLang);
                        if (resolved) {
                            languages.add(resolved);
                            // Preserve rawLang so embedded sub-grammars (e.g. sql, glsl, regex,
                            // vue-directives) highlight with their own grammar instead of the host bundle.
                            targetLang = rawLang;
                            break;
                        }
                        if (shikiSpecialLanguages.has(rawLang)) {
                            targetLang = rawLang;
                            break;
                        }
                    }
                }

                if (targetLang) {
                    shikiBlocks.push({
                        preParent: parent as Root | Element,
                        pre: node,
                        code: child,
                        lang: targetLang,
                        highlightSpec
                    });
                } else if (highlightSpec) {
                    fallbackHighlightTargets.push({
                        preParent: parent as Root | Element,
                        pre: node,
                        code: child,
                        highlightSpec
                    });
                }
            }
        });

        if (shikiBlocks.length > 0) {
            const requestedThemes = (
                file.data as { codeThemes?: { light?: unknown; dark?: unknown } }
            ).codeThemes;
            const lightTheme = normalizeShikiTheme(
                requestedThemes?.light,
                DEFAULT_LIGHT_SHIKI_THEME
            );
            const darkTheme = normalizeShikiTheme(requestedThemes?.dark, DEFAULT_DARK_SHIKI_THEME);
            // Download the Shiki runtime, language grammars, and themes concurrently to avoid a two-RTT waterfall.
            const runtimePromise = getShikiRuntime();
            const [runtime] = await Promise.all([
                runtimePromise,
                ...[...languages].map(language => loadShikiLanguage(runtimePromise, language)),
                loadShikiTheme(runtimePromise, lightTheme),
                ...(darkTheme !== lightTheme ? [loadShikiTheme(runtimePromise, darkTheme)] : [])
            ]);

            for (const block of shikiBlocks) {
                const preIndex = block.preParent.children.indexOf(block.pre);
                if (preIndex === -1) continue;
                const codeText = extractCodeText(block.code);
                const highlightedPre = highlightCodeBlockToPre(
                    runtime,
                    codeText,
                    block.lang,
                    lightTheme,
                    darkTheme,
                    block.highlightSpec
                );
                if (highlightedPre) {
                    block.preParent.children[preIndex] = highlightedPre;
                } else if (block.highlightSpec) {
                    fallbackHighlightTargets.push({
                        preParent: block.preParent,
                        pre: block.pre,
                        code: block.code,
                        highlightSpec: block.highlightSpec
                    });
                }
            }
        }

        // Fallback line highlighting only for tracked blocks that Shiki did not handle.
        for (const { preParent, pre, code, highlightSpec } of fallbackHighlightTargets) {
            if (!preParent.children.includes(pre) || !pre.children.includes(code)) continue;
            const ranges = parseHighlightLineRanges(highlightSpec);
            if (ranges.length > 0) applyPlainCodeHighlight(code, ranges);
        }
    };
}

const ESCAPED_TABLE_MARKERS: Record<string, string> = {
    '\\^': '^',
    '\\<': '<',
    '\\>': '>',
    '\\v': 'v'
};

const TABLE_MERGE_DIRS: Record<
    string,
    { dRow: number; dCol: number; span: 'rowSpan' | 'colSpan'; copyTarget: boolean }
> = {
    '^': { dRow: -1, dCol: 0, span: 'rowSpan', copyTarget: false },
    '<': { dRow: 0, dCol: -1, span: 'colSpan', copyTarget: false },
    '>': { dRow: 0, dCol: 1, span: 'colSpan', copyTarget: true },
    v: { dRow: 1, dCol: 0, span: 'rowSpan', copyTarget: true }
};

function getProcessor() {
    if (cachedProcessor) return cachedProcessor;

    const schema: Options = {
        ...defaultSchema,
        // remark-rehype already prefixes footnote IDs with `user-content-`; avoid double-prefixing.
        clobberPrefix: '',
        attributes: {
            ...defaultSchema.attributes,
            '*': [],
            div: [
                ...(defaultSchema.attributes?.div || []),
                [
                    'className',
                    'md-align-left',
                    'md-align-center',
                    'md-align-right',
                    'md-epigraph',
                    'md-block',
                    'info',
                    'warning',
                    'success',
                    'error',
                    'has-title-children',
                    'bilibili-video-container'
                ],
                'dataTitle',
                ['dataOpen', 'true', 'false'],
                ['dataBilibiliBvid', /^BV[0-9A-Za-z]+$/],
                ['dataBilibiliAid', /^\d+$/],
                ['dataBilibiliPage', /^[1-9]\d*$/],
                ['dataBilibiliT', /^\d+$/]
            ],
            span: [...(defaultSchema.attributes?.span || []), ['className', 'epigraph-author']],
            input: [...(defaultSchema.attributes?.input || []), 'checked'],
            pre: [],
            code: [
                ['className', /^language-[a-z0-9_+-]+$/i, 'math-inline', 'math-display'],
                ['dataHighlightLines', HIGHLIGHT_LINES_PATTERN]
            ],
            table: [
                ...(defaultSchema.attributes?.table || []),
                ['className', 'cute-table', 'cute-table-three']
            ],
            section: [
                ...(defaultSchema.attributes?.section || []),
                ['className', 'footnotes'],
                'dataFootnotes'
            ],
            h2: [
                ...(defaultSchema.attributes?.h2 || []),
                ['className', 'sr-only'],
                ['id', 'footnote-label']
            ],
            li: [
                ...(defaultSchema.attributes?.li || []),
                ['id', /^(?:user-content-)?fn-[A-Za-z0-9_.-]+$/]
            ],
            a: [
                ...(defaultSchema.attributes?.a || []),
                ['id', /^(?:user-content-)?fnref-[A-Za-z0-9_.-]+$/],
                ['className', 'data-footnote-backref'],
                'dataFootnoteRef',
                'dataFootnoteBackref'
            ],
            th: [
                ...(defaultSchema.attributes?.th || []),
                'align',
                ['className', 'md-table-merged-cell'],
                'rowSpan',
                'colSpan'
            ],
            td: [
                ...(defaultSchema.attributes?.td || []),
                'align',
                ['className', 'md-table-merged-cell'],
                'rowSpan',
                'colSpan'
            ]
        },
        tagNames: [...(defaultSchema.tagNames || [])]
    };

    const stringifyDirective = (node: any) => {
        const label = node.children?.map((child: any) => child.value || '').join('') || '';
        const attributes = Object.entries(node.attributes || {})
            .map(([key, value]) => (value === true ? key : `${key}="${value}"`))
            .join(' ');
        return `:${node.name}${label ? `[${label}]` : ''}${attributes ? `{${attributes}}` : ''}`;
    };
    const inlineText = (node: any): string =>
        node.value || node.children?.map(inlineText).join('') || '';

    const applyCuteTableDirectives = (container: any) => {
        const children = container?.children;
        if (!Array.isArray(children)) return;
        for (let index = 0; index < children.length; index++) {
            const node = children[index];
            const next = children[index + 1];
            if (
                node?.type === 'leafDirective' &&
                node.name === 'cute-table' &&
                next?.type === 'table'
            ) {
                const variantClasses =
                    node.attributes?.tuack !== undefined
                        ? ['cute-table']
                        : node.attributes?.three !== undefined
                          ? ['cute-table', 'cute-table-three']
                          : null;
                if (variantClasses) {
                    next.data ||= {};
                    next.data.hProperties ||= {};
                    const existing = next.data.hProperties.className || [];
                    const list = Array.isArray(existing) ? existing : [existing].filter(Boolean);
                    for (const cls of variantClasses) {
                        if (!list.includes(cls)) list.push(cls);
                    }
                    next.data.hProperties.className = list;
                    children.splice(index, 1);
                    index--;
                    continue;
                }
            }
            applyCuteTableDirectives(node);
        }
    };

    function remarkCustomTransforms() {
        return (tree: any, file: VFile) => {
            // Strip recognized ::cute-table{tuack|three} markers before generic directives are stringified.
            applyCuteTableDirectives(tree);

            const source = String(file.value || '');
            // 2. Single fused MDAST walk for directives, table merge markers, images, and code meta.
            visit(tree, (node: any) => {
                if (node.type === 'textDirective' || node.type === 'leafDirective') {
                    node.type = 'text';
                    node.value = stringifyDirective(node);
                    delete node.name;
                    delete node.attributes;
                    delete node.children;
                    delete node.data;
                    return;
                }

                if (node.type === 'containerDirective') {
                    const data = node.data || (node.data = {});
                    const attributes = node.attributes || {};
                    const name = node.name;

                    if (name === 'align') {
                        const rawAlign = attributes.class || Object.keys(attributes)[0] || 'center';
                        const align = ['left', 'center', 'right'].includes(rawAlign)
                            ? rawAlign
                            : 'center';
                        data.hName = 'div';
                        data.hProperties = { className: [`md-align-${align}`] };
                    } else if (name === 'epigraph') {
                        const label = node.children?.[0]?.data?.directiveLabel
                            ? node.children.shift()
                            : null;
                        const authorChildren = attributes.author
                            ? [{ type: 'text', value: attributes.author }]
                            : label?.children || [];
                        const authorText = authorChildren.map(inlineText).join('');
                        if (authorText.trim()) {
                            if (!authorText.trimStart().startsWith('——')) {
                                authorChildren.unshift({ type: 'text', value: '——' });
                            }
                            node.children.push({
                                type: 'paragraph',
                                data: {
                                    hName: 'span',
                                    hProperties: { className: ['epigraph-author'] }
                                },
                                children: authorChildren
                            });
                        }
                        data.hName = 'div';
                        data.hProperties = { className: ['md-epigraph'] };
                    } else if (CALLOUT_TYPES.has(name)) {
                        const hasLabel = Boolean(
                            !attributes.title && node.children?.[0]?.data?.directiveLabel
                        );
                        const title = attributes.title || (hasLabel ? '' : name.toUpperCase());
                        const open = attributes.open !== undefined;
                        data.hName = 'div';
                        data.hProperties = {
                            className: hasLabel
                                ? ['md-block', name, 'has-title-children']
                                : ['md-block', name],
                            'data-title': title,
                            'data-open': open.toString()
                        };
                    }
                    return;
                }

                if (node.type === 'table') {
                    const rows: any[][] = (node.children || []).map(
                        (row: any) => row.children || []
                    );
                    rows.forEach((row, rowIndex) => {
                        row.forEach((cell, cellIndex) => {
                            if (!cell?.children || cell.children.length !== 1) return;
                            const child = cell.children[0];
                            if (child.type !== 'text') return;
                            const start = child.position?.start?.offset;
                            const end = child.position?.end?.offset;
                            const raw =
                                typeof start === 'number' && typeof end === 'number'
                                    ? source.slice(start, end)
                                    : child.value;

                            if (ESCAPED_TABLE_MARKERS[raw]) {
                                child.value = ESCAPED_TABLE_MARKERS[raw];
                                return;
                            }
                            const dir = TABLE_MERGE_DIRS[raw];
                            if (!dir || child.value !== raw) return;
                            if (!rows[rowIndex + dir.dRow]?.[cellIndex + dir.dCol]) return;

                            cell.data ||= {};
                            cell.data.hProperties ||= {};
                            cell.data.hProperties['data-merge-marker'] = raw;
                        });
                    });
                    return;
                }

                if (node.type === 'image') {
                    if (node.url.includes(luoguCaptchaUrlFragment)) {
                        node.type = 'text';
                        node.value = '[LUOGU CAPTCHA]';
                        delete node.url;
                        delete node.alt;
                        delete node.title;
                        return;
                    }
                    if (node.url.startsWith('bilibili:')) {
                        const [rawVideoID, queryString] = node.url.substring(9).split('?');
                        const videoID = (rawVideoID || '').trim();
                        let bvid = '';
                        let aid = '';
                        if (/^BV[0-9A-Za-z]+$/.test(videoID)) bvid = videoID;
                        else if (/^av(\d+)$/i.test(videoID)) aid = videoID.substring(2);
                        else if (/^\d+$/.test(videoID)) aid = videoID;

                        if (!bvid && !aid) {
                            node.type = 'text';
                            node.value = node.alt || '';
                            delete node.url;
                            delete node.alt;
                            delete node.title;
                            return;
                        }

                        const params = new URLSearchParams(queryString || '');
                        const rawPage = (params.get('page') || '').trim();
                        const page = /^[1-9]\d*$/.test(rawPage) ? rawPage : '1';
                        const rawT = (params.get('t') || '').trim();
                        const t = /^\d+$/.test(rawT) && rawT !== '0' ? rawT : '';

                        // Emit a sanitized placeholder div; the iframe is created only after rehype-sanitize.
                        node.type = 'bilibiliEmbed';
                        node.children = [];
                        node.data = {
                            hName: 'div',
                            hProperties: {
                                className: ['bilibili-video-container'],
                                ...(bvid ? { 'data-bilibili-bvid': bvid } : {}),
                                ...(aid ? { 'data-bilibili-aid': aid } : {}),
                                'data-bilibili-page': page,
                                ...(t ? { 'data-bilibili-t': t } : {})
                            }
                        };
                        delete node.url;
                        delete node.alt;
                        delete node.title;
                    }
                    return;
                }

                if (node.type === 'code') {
                    let info = '';
                    if (typeof node.lang === 'string' && /^lines=/i.test(node.lang)) {
                        info = node.meta ? `${node.lang} ${node.meta}` : node.lang;
                        node.lang = null;
                    } else if (typeof node.meta === 'string') {
                        info = node.meta;
                    }
                    if (!info) return;
                    const spec = extractHighlightSpec(info);
                    if (!spec) return;
                    node.data ||= {};
                    node.data.hProperties = {
                        ...(node.data.hProperties || {}),
                        'data-highlight-lines': spec
                    };
                }
            });
        };
    }

    function rehypeApplyTableMerges() {
        const getMarker = (cell: any) =>
            cell.properties?.dataMergeMarker || cell.properties?.['data-merge-marker'];
        const deleteMarker = (cell: any) => {
            if (!cell.properties) return;
            delete cell.properties.dataMergeMarker;
            delete cell.properties['data-merge-marker'];
        };
        const addClass = (cell: any, classToAdd: string) => {
            cell.properties ||= {};
            const className = cell.properties.className || [];
            const classes = Array.isArray(className) ? className : [className].filter(Boolean);
            if (!classes.includes(classToAdd)) classes.push(classToAdd);
            cell.properties.className = classes;
        };
        const getSpan = (cell: any, property: 'rowSpan' | 'colSpan') =>
            Number(cell.properties?.[property] || cell.properties?.[property.toLowerCase()] || 1);
        const setSpan = (cell: any, property: 'rowSpan' | 'colSpan', value: number) => {
            cell.properties ||= {};
            cell.properties[property] = value;
        };

        return (tree: any) => {
            visit(tree, 'element', (table: any) => {
                if (table.tagName !== 'table') return;

                const rowNodes: any[] = [];
                visit(table, 'element', (row: any) => {
                    if (row.tagName === 'tr') rowNodes.push(row);
                });
                const rows = rowNodes.map(row =>
                    (row.children || []).filter(
                        (child: any) =>
                            child.type === 'element' &&
                            (child.tagName === 'td' || child.tagName === 'th')
                    )
                );
                const owners: any[][] = rows.map(row => row.map((cell: any) => cell));
                const removed = new WeakSet<object>();

                rows.forEach((row: any[], rowIndex: number) => {
                    row.forEach((cell: any, cellIndex: number) => {
                        if (removed.has(cell)) return;
                        const marker = getMarker(cell);
                        const dir = marker ? TABLE_MERGE_DIRS[marker] : undefined;
                        if (!dir) return;

                        const targetRow = rowIndex + dir.dRow;
                        const targetCol = cellIndex + dir.dCol;
                        const target = owners[targetRow]?.[targetCol];
                        if (!target || removed.has(target)) return;

                        if (dir.copyTarget) {
                            cell.tagName = target.tagName;
                            cell.properties = { ...(target.properties || {}) };
                            cell.children = target.children || [];
                            deleteMarker(cell);
                            addClass(cell, 'md-table-merged-cell');
                            setSpan(cell, dir.span, getSpan(cell, dir.span) + 1);
                            removed.add(target);
                            owners[rowIndex][cellIndex] = cell;
                            owners[targetRow][targetCol] = cell;
                        } else {
                            addClass(target, 'md-table-merged-cell');
                            setSpan(target, dir.span, getSpan(target, dir.span) + 1);
                            removed.add(cell);
                            owners[rowIndex][cellIndex] = target;
                        }
                    });
                });

                rows.flat().forEach(deleteMarker);
                rowNodes.forEach(row => {
                    row.children = (row.children || []).filter(
                        (child: any) => !(child.type === 'element' && removed.has(child))
                    );
                });
            });
        };
    }

    // Fused pre-KaTeX/pre-Shiki HAST pass: guarantees `node.properties`, hydrates Bilibili embeds,
    // transforms epigraph/callout containers, and wraps tables BEFORE KaTeX/Shiki expand the tree.
    function rehypePostSanitize() {
        return (tree: Root) => {
            visit(tree, 'element', (node, index, parent) => {
                node.properties ||= {};
                const classes = Array.isArray(node.properties.className)
                    ? (node.properties.className as string[])
                    : [];

                if (node.tagName === 'table' && parent && typeof index === 'number') {
                    const parentClasses =
                        parent.type === 'element' && Array.isArray(parent.properties?.className)
                            ? (parent.properties.className as string[])
                            : [];
                    if (!parentClasses.includes('table-container')) {
                        parent.children[index] = el('div', { className: ['table-container'] }, [
                            node
                        ]);
                    }
                    return;
                }

                if (node.tagName === 'div' && classes.includes('bilibili-video-container')) {
                    const rawBvid = node.properties.dataBilibiliBvid;
                    const rawAid = node.properties.dataBilibiliAid;
                    const rawPage = node.properties.dataBilibiliPage;
                    const rawT = node.properties.dataBilibiliT;

                    delete node.properties.dataBilibiliBvid;
                    delete node.properties.dataBilibiliAid;
                    delete node.properties.dataBilibiliPage;
                    delete node.properties.dataBilibiliT;

                    const bvid =
                        typeof rawBvid === 'string' && /^BV[0-9A-Za-z]+$/.test(rawBvid)
                            ? rawBvid
                            : '';
                    const aid = typeof rawAid === 'string' && /^\d+$/.test(rawAid) ? rawAid : '';
                    if (!bvid && !aid) return;

                    const page =
                        typeof rawPage === 'string' && /^[1-9]\d*$/.test(rawPage) ? rawPage : '1';
                    const t =
                        typeof rawT === 'string' && /^\d+$/.test(rawT) && rawT !== '0' ? rawT : '';

                    const params = new URLSearchParams();
                    if (bvid) params.set('bvid', bvid);
                    else params.set('aid', aid);
                    params.set('page', page);
                    if (t) params.set('t', t);
                    params.set('high_quality', '1');
                    params.set('autoplay', '0');

                    node.children = [
                        el('iframe', {
                            src: `https://player.bilibili.com/player.html?${params.toString()}`,
                            scrolling: 'no',
                            border: '0',
                            frameBorder: 'no',
                            framespacing: '0',
                            allowFullScreen: true,
                            width: '100%',
                            height: '500',
                            sandbox: 'allow-scripts allow-same-origin allow-presentation',
                            referrerPolicy: 'no-referrer'
                        })
                    ];
                    return;
                }

                if (classes.includes('md-epigraph')) {
                    const author = node.children.find(
                        child =>
                            child.type === 'element' &&
                            Array.isArray(child.properties?.className) &&
                            child.properties.className.includes('epigraph-author')
                    );
                    const body = el(
                        'div',
                        { className: ['epigraph-body'] },
                        node.children.filter(child => child !== author)
                    );
                    node.children = author ? [body, author] : [body];
                    return;
                }

                const typeClass = classes.find(className => CALLOUT_TYPES.has(className));
                if (typeClass && classes.includes('md-block')) {
                    const title = String(node.properties.dataTitle || typeClass.toUpperCase());
                    const useTitleChildren = classes.includes('has-title-children');
                    const open = node.properties.dataOpen === 'true';
                    node.properties.className = classes.filter(
                        className => className !== 'has-title-children'
                    );
                    delete node.properties.dataTitle;
                    delete node.properties.dataOpen;

                    const titleChildren: ElementContent[] = useTitleChildren
                        ? node.children
                              .splice(0, 1)
                              .flatMap(child =>
                                  child.type === 'element' && child.children
                                      ? child.children
                                      : [child]
                              )
                        : [{ type: 'text', value: title }];

                    node.children = [
                        el('div', { className: ['md-block-title'] }, [
                            el('span', {}, titleChildren),
                            el('i', {
                                className: [
                                    'toggle-btn',
                                    'fa',
                                    `fa-caret-${open ? 'down' : 'right'}`
                                ]
                            })
                        ]),
                        el(
                            'div',
                            {
                                className: ['md-block-body'],
                                style: open ? '' : 'display:none'
                            },
                            node.children
                        )
                    ];
                }
            });
        };
    }

    cachedProcessor = unified()
        .use(remarkParse)
        .use(remarkGfm)
        .use(remarkMath)
        .use(remarkSmartypants)
        .use(remarkDirective)
        .use(remarkCustomTransforms)
        .use(remarkRehype, {
            allowDangerousHtml: true,
            footnoteLabel: '脚注',
            footnoteBackLabel: '回到正文'
        })
        .use(rehypeRaw)
        .use(rehypeApplyTableMerges)
        .use(rehypeSanitize, schema)
        .use(rehypePostSanitize)
        .use(rehypeSlug)
        .use(rehypeAutolinkHeadings, {
            behavior: 'prepend',
            content: headingAnchorIcon,
            properties: {
                className: ['heading-anchor'],
                ariaHidden: 'true',
                tabIndex: -1
            },
            test(node) {
                return !(
                    Array.isArray(node.properties?.className) &&
                    node.properties.className.includes('sr-only')
                );
            }
        })
        .use(rehypeSafeKatex, { strict: 'ignore', output: 'html' })
        .use(rehypeLazyShiki)
        .use(rehypeStringify);

    return cachedProcessor;
}

export default async function renderMarkdown(src: string, options?: RenderMarkdownOptions) {
    if (!src) return '';
    // Strip leading UTF-8 BOM so AST source offsets stay aligned with `source.slice(...)`.
    const input = src.charCodeAt(0) === 0xfeff ? src.slice(1) : src;
    if (!input) return '';

    const processor = getProcessor();
    const { file, tree } = parseMarkdown(processor, input);
    file.data = {
        ...(file.data || {}),
        codeThemes: {
            light: normalizeShikiTheme(options?.codeThemes?.light, DEFAULT_LIGHT_SHIKI_THEME),
            dark: normalizeShikiTheme(options?.codeThemes?.dark, DEFAULT_DARK_SHIKI_THEME)
        }
    };
    const transformedTree = await processor.run(tree, file);
    return processor.stringify(transformedTree, file);
}

export { renderMarkdown };
