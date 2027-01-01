<script setup lang="ts">
import { ref, onMounted, onUnmounted, nextTick, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { NAlert, useMessage } from 'naive-ui';
import '@/styles/markdown.css';
import { renderMarkdown } from '@/lib/markdown-renderer';
import { resolveLinksBatch } from '@/api/links';
import { useCodeTheme } from '@/composables/useCodeTheme';
import type { TocItem } from '@/types/article';
import { extractTocFromElement } from '@/utils/article';
import {
    applyResolvedArticleLink,
    applyResolvedPasteLink,
    applyResolvedUserLink,
    scanAndApplyInitialLinkEnhancements,
    syncLuoguContentLinkTargets
} from '@/utils/enhanced-links-dom';
import { useReducedMotion } from '@/composables/useReducedMotion';
import { useAutoPangu } from '@/composables/useAutoPangu';
import { useLocale } from '@/composables/useLocale';
import {
    isPlainLeftClick,
    openLuoguContentLink,
    useLuoguLinkOpenPreference
} from '@/composables/useLuoguLinkOpenPreference';
import { handleInPageHashClick } from '@/utils/navigation-history';
import { applyPanguToElement } from '@/utils/pangu-dom';
import {
    extractLuoguArchivePath,
    rewriteLuoguImageUrl,
    scheduleLuoguImageArchive
} from '@/utils/media';

const props = defineProps<{
    content?: string;
    loading?: boolean;
    headingOffset?: number;
}>();

const emit = defineEmits<{
    rendered: [toc: TocItem[]];
}>();

const router = useRouter();
const message = useMessage();
const { t } = useI18n();
const reducedMotion = useReducedMotion();
const { autoPanguEnabled } = useAutoPangu();
const { effectiveLocale } = useLocale();
const { mode: luoguLinkOpenMode } = useLuoguLinkOpenPreference();
const { lightShikiTheme, darkShikiTheme } = useCodeTheme();
const contentRef = ref<HTMLElement | null>(null);
const renderedContent = ref('');
const renderFailed = ref(false);
const rendering = ref(Boolean(props.content));

// Lucide "chevron-right"; rotated by `.toggle-btn.expanded`.
const CHEVRON_RIGHT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>`;
const COPY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`;
const CHECK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;

let cachedTemplates: {
    chevron: Node;
    copy: Node;
    check: Node;
} | null = null;

function getSvgTemplates() {
    if (!cachedTemplates) {
        const parse = (markup: string) => {
            const tpl = document.createElement('template');
            tpl.innerHTML = markup;
            return tpl.content.firstElementChild!;
        };
        cachedTemplates = {
            chevron: parse(CHEVRON_RIGHT_SVG),
            copy: parse(COPY_SVG),
            check: parse(CHECK_SVG)
        };
    }
    return cachedTemplates;
}

const copyResetTimers = new WeakMap<HTMLButtonElement, number>();

const setMarkdownBlockExpanded = (title: HTMLElement, expanded: boolean) => {
    const body = title.nextElementSibling as HTMLElement | null;
    if (!body) return;
    body.style.display = expanded ? 'block' : 'none';
    title.querySelector('.toggle-btn')?.classList.toggle('expanded', expanded);
    title.setAttribute('aria-expanded', String(expanded));
};

const toggleMarkdownBlockElement = (title: HTMLElement, eventTarget: EventTarget | null) => {
    // Titles can contain links; activating a link (click, or Enter which fires a click) follows
    // it instead of toggling the block.
    const anchor = (eventTarget as Element | null)?.closest('a');
    if (anchor && title.contains(anchor)) {
        return;
    }
    const body = title.nextElementSibling as HTMLElement | null;
    if (!body) return;
    setMarkdownBlockExpanded(title, body.style.display === 'none');
};

const initMarkdownBlocks = (root: HTMLElement) => {
    const { chevron } = getSvgTemplates();
    root.querySelectorAll<HTMLElement>('.md-block .md-block-title').forEach(title => {
        const btn = title.querySelector('.toggle-btn');
        if (!btn) return;

        btn.className = 'toggle-btn';
        btn.replaceChildren(chevron.cloneNode(true));

        const body = title.nextElementSibling as HTMLElement | null;
        const expanded = Boolean(body && body.style.display !== 'none');
        btn.classList.toggle('expanded', expanded);
        title.setAttribute('role', 'button');
        title.setAttribute('tabindex', '0');
        title.setAttribute('aria-expanded', String(expanded));
    });
};

const addCopyButtons = (root: HTMLElement) => {
    const { copy } = getSvgTemplates();
    root.querySelectorAll('.copy-code-btn').forEach(btn => btn.remove());

    root.querySelectorAll('pre').forEach(pre => {
        let wrapper = pre.parentElement;
        if (!wrapper?.classList.contains('code-block-wrapper')) {
            wrapper = document.createElement('div');
            wrapper.className = 'code-block-wrapper';
            pre.before(wrapper);
            wrapper.appendChild(pre);
        }

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'copy-code-btn';
        button.appendChild(copy.cloneNode(true));
        button.title = t('article.viewer.copyCode');
        button.setAttribute('aria-label', t('article.viewer.copyCode'));
        wrapper.appendChild(button);
    });
};

const handleCopyCodeClick = async (button: HTMLButtonElement) => {
    const pre = button.closest('.code-block-wrapper')?.querySelector('pre');
    if (!pre) return;
    const codeElement = pre.querySelector('code');
    // Read textContent instead of innerText to avoid forcing synchronous style/layout recalc.
    const codeText = (codeElement ? codeElement.textContent : pre.textContent) ?? '';

    try {
        await navigator.clipboard.writeText(codeText);
        message.success(t('article.viewer.copiedCode'));
        const { copy, check } = getSvgTemplates();
        button.replaceChildren(check.cloneNode(true));
        button.classList.add('is-copied');
        const prevTimer = copyResetTimers.get(button);
        if (prevTimer !== undefined) window.clearTimeout(prevTimer);
        copyResetTimers.set(
            button,
            window.setTimeout(() => {
                button.replaceChildren(copy.cloneNode(true));
                button.classList.remove('is-copied');
                copyResetTimers.delete(button);
            }, 1500)
        );
    } catch (err) {
        console.error('Copy code failed:', err);
        message.error(t('article.viewer.copyFailed'));
    }
};

let renderVersion = 0;
let activeAbort: AbortController | null = null;
let rawRenderedHtml = '';

const postProcessDom = async (version: number) => {
    await nextTick();
    if (version !== renderVersion) return;

    const root = contentRef.value;
    if (!root) {
        emit('rendered', []);
        return;
    }

    // Reset from raw HTML before DOM mutations so cache hits returning identical HTML never
    // apply headingOffset or pangu transforms twice onto an already-mutated DOM.
    root.innerHTML = rawRenderedHtml;

    const headingOffset = Math.min(5, Math.max(0, Math.trunc(props.headingOffset ?? 0)));
    if (headingOffset > 0) {
        // Keep generated anchors while nesting archive headings beneath the page title.
        for (const heading of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
            const originalLevel = Number(heading.tagName[1]);
            const level = Math.min(6, originalLevel + headingOffset);
            if (level === originalLevel) continue;
            const nestedHeading = document.createElement(`h${level}`);
            for (const attribute of heading.attributes) {
                nestedHeading.setAttribute(attribute.name, attribute.value);
            }
            while (heading.firstChild) {
                nestedHeading.appendChild(heading.firstChild);
            }
            heading.replaceWith(nestedHeading);
        }
    }

    initMarkdownBlocks(root);
    addCopyButtons(root);

    const scanned = scanAndApplyInitialLinkEnhancements(root, luoguLinkOpenMode.value);
    const archivePaths: string[] = [];
    for (const img of root.querySelectorAll<HTMLImageElement>('img[src]')) {
        const originalSrc = img.getAttribute('src');
        if (!originalSrc) continue;
        const fallbackSrc = rewriteLuoguImageUrl(originalSrc);
        if (fallbackSrc === originalSrc) continue;
        img.addEventListener(
            'error',
            () => {
                img.src = fallbackSrc;
            },
            { once: true }
        );
        const archivePath = extractLuoguArchivePath(originalSrc);
        if (archivePath) {
            archivePaths.push(archivePath);
        }
    }
    if (archivePaths.length > 0) {
        scheduleLuoguImageArchive(archivePaths);
    }
    if (autoPanguEnabled.value && effectiveLocale.value.startsWith('zh')) {
        applyPanguToElement(root);
    }
    emit('rendered', extractTocFromElement(root));

    if (
        scanned.userIds.length > 0 ||
        scanned.articleIds.length > 0 ||
        scanned.pasteIds.length > 0
    ) {
        void resolveLinksBatch({
            userIds: scanned.userIds,
            articleIds: scanned.articleIds,
            pasteIds: scanned.pasteIds
        }).then(resolved => {
            if (version !== renderVersion) return;
            for (const item of scanned.items) {
                if (item.parsed.kind === 'user') {
                    const user = resolved.users[item.parsed.id];
                    if (user) applyResolvedUserLink(item, user);
                } else if (item.parsed.kind === 'article') {
                    const article = resolved.articles[item.parsed.id];
                    if (article) applyResolvedArticleLink(item, article);
                } else if (item.parsed.kind === 'paste') {
                    const paste = resolved.pastes[item.parsed.id];
                    if (paste) applyResolvedPasteLink(item, paste);
                }
            }
        });
    }
};

let katexCssPromise: Promise<unknown> | null = null;
function ensureKatexStyles(): Promise<unknown> {
    if (!katexCssPromise) {
        katexCssPromise = import('katex/dist/katex.min.css').catch(err => {
            katexCssPromise = null;
            throw err;
        });
    }
    return katexCssPromise;
}

const renderContent = async () => {
    activeAbort?.abort();
    const version = ++renderVersion;
    renderFailed.value = false;

    if (!props.content) {
        activeAbort = null;
        rawRenderedHtml = '';
        rendering.value = false;
        renderedContent.value = '';
        emit('rendered', []);
        return;
    }

    const controller = new AbortController();
    activeAbort = controller;
    rendering.value = true;
    if (props.content.includes('$')) {
        void ensureKatexStyles().catch(() => {});
    }
    try {
        const html = await renderMarkdown(
            props.content,
            {
                codeThemes: {
                    light: lightShikiTheme.value,
                    dark: darkShikiTheme.value
                }
            },
            controller.signal
        );
        if (version !== renderVersion) return;
        if (html.includes('katex')) {
            await ensureKatexStyles().catch(() => {});
        }
        if (version !== renderVersion) return;
        rawRenderedHtml = html;
        renderedContent.value = html;
    } catch (error) {
        if (version !== renderVersion) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.error('Markdown render failed:', error);
        rawRenderedHtml = '';
        renderedContent.value = '';
        renderFailed.value = true;
        return;
    } finally {
        if (version === renderVersion) rendering.value = false;
    }

    await postProcessDom(version);
};

// Re-apply DOM-only post-processing (pangu spacing, heading offset) without invoking the worker.
const reapplyDomPostProcessing = async () => {
    if (!rawRenderedHtml || renderFailed.value || rendering.value) return;
    const version = ++renderVersion;
    await postProcessDom(version);
};

watch([() => props.content, lightShikiTheme, darkShikiTheme], () => void renderContent());
watch(
    [() => props.headingOffset, autoPanguEnabled, effectiveLocale],
    () => void reapplyDomPostProcessing()
);
watch(luoguLinkOpenMode, nextMode => {
    if (contentRef.value) {
        syncLuoguContentLinkTargets(contentRef.value, nextMode);
    }
});

onMounted(() => void renderContent());

const handleBodyKeydown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target || !target.classList.contains('md-block-title')) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    toggleMarkdownBlockElement(target, event.target);
};

const handleBodyClick = (event: MouseEvent) => {
    const target = event.target as Element | null;

    const copyBtn = target?.closest<HTMLButtonElement>('.copy-code-btn');
    if (copyBtn && contentRef.value?.contains(copyBtn)) {
        event.stopPropagation();
        void handleCopyCodeClick(copyBtn);
        return;
    }

    const blockTitle = target?.closest<HTMLElement>('.md-block .md-block-title');
    if (blockTitle && contentRef.value?.contains(blockTitle)) {
        const innerAnchor = target?.closest('a');
        if (!innerAnchor || !blockTitle.contains(innerAnchor)) {
            toggleMarkdownBlockElement(blockTitle, target);
            return;
        }
    }

    if (handleInPageHashClick(event, reducedMotion.value)) return;
    if (!isPlainLeftClick(event)) {
        return;
    }
    const anchor = target?.closest('a[data-lgs-route]');
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const route = anchor.getAttribute('data-lgs-route');
    if (!route) return;
    const promptKind = anchor.dataset.lgsLuoguPrompt;
    if (promptKind === 'article' || promptKind === 'paste') {
        if (luoguLinkOpenMode.value === 'luogu') {
            return;
        }
        event.preventDefault();
        openLuoguContentLink(
            {
                kind: promptKind,
                id: anchor.dataset.lgsId || '',
                inSitePath: route,
                externalHref: anchor.dataset.lgsExternalHref || anchor.href,
                title: anchor.dataset.lgsResolvedTitle || undefined
            },
            router
        );
        return;
    }
    event.preventDefault();
    void router.push(route);
};

onUnmounted(() => {
    renderVersion++;
    activeAbort?.abort();
    activeAbort = null;
});
</script>

<template>
    <div class="md-container">
        <div
            v-if="loading || rendering"
            class="markdown-loading-state"
            role="status"
            aria-live="polite"
        >
            <span class="markdown-loading-spinner" aria-hidden="true" />
            <span>{{ rendering ? t('common.status.rendering') : t('common.status.loading') }}</span>
        </div>
        <n-alert
            v-else-if="renderFailed"
            type="error"
            :title="t('article.viewer.renderFailedTitle')"
        >
            {{ t('article.viewer.renderFailedDesc') }}
        </n-alert>
        <div v-else-if="!renderedContent" class="empty-tip">{{ t('common.status.empty') }}</div>
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div
            v-else
            ref="contentRef"
            class="md-body ui-content-reveal"
            @click="handleBodyClick"
            @keydown="handleBodyKeydown"
            v-html="renderedContent"
        ></div>
    </div>
</template>

<style scoped>
.markdown-loading-state {
    min-height: 120px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--ui-muted-text-color);
}
.markdown-loading-spinner {
    width: 24px;
    height: 24px;
    border: 3px solid var(--ui-panel-color);
    border-top-color: var(--ui-primary-color);
    border-radius: 50%;
    animation: markdown-loading-spin 0.8s linear infinite;
}

@keyframes markdown-loading-spin {
    to {
        transform: rotate(360deg);
    }
}

.md-body :deep(.code-block-wrapper) {
    position: relative;
}

.md-body :deep(.copy-code-btn) {
    position: absolute;
    top: var(--ui-space-2);
    right: var(--ui-space-2);
    padding: var(--ui-space-1) 6px;
    background: var(--ui-copy-button-background-color);
    backdrop-filter: blur(4px);
    border: none;
    border-radius: var(--ui-button-radius);
    cursor: pointer;
    opacity: 0;
    transition:
        opacity var(--ui-motion-fast) var(--ui-motion-ease),
        background-color var(--ui-motion-fast) var(--ui-motion-ease),
        color var(--ui-motion-fast) var(--ui-motion-ease),
        transform var(--ui-motion-instant) var(--ui-motion-ease-out);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ui-copy-button-text-color);
    box-shadow: var(--ui-elevated-shadow);
    z-index: 2;
}

.md-body :deep(.copy-code-btn:active) {
    transform: scale(0.92);
}

.md-body :deep(.copy-code-btn.is-copied) {
    opacity: 1;
    color: var(--ui-success-color);
}

.md-body :deep(.copy-code-btn.is-copied svg) {
    animation: ui-pop-in var(--ui-motion-fast) var(--ui-motion-ease-spring);
}

.md-body :deep(.code-block-wrapper:hover .copy-code-btn),
.md-body :deep(.code-block-wrapper:focus-within .copy-code-btn),
.md-body :deep(.copy-code-btn:focus-visible) {
    opacity: 1;
}

@media (hover: none) {
    .md-body :deep(.copy-code-btn) {
        opacity: 0.85;
    }
}
.md-body :deep(.copy-code-btn:focus-visible),
.md-body :deep(.md-block-title:focus-visible) {
    outline: 2px solid var(--ui-primary-color);
    outline-offset: 2px;
}

.md-body :deep(.copy-code-btn:hover) {
    background: var(--ui-copy-button-background-color);
    color: var(--ui-primary-color);
}

.md-body :deep(.copy-code-btn svg) {
    display: block;
}
</style>
