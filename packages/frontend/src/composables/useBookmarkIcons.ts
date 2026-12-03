import { watch, onUnmounted, nextTick, type Ref } from 'vue';
import type { ViewMode } from '@/composables/useViewMode';
import type { Bookmark } from '@/composables/useBookmarks';
import { getHeadingTitle } from '@/utils/article';

// Star icon matching Lucide's Star component for consistency with TOC collect buttons
const STAR_OUTLINE_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
</svg>
`;

const STAR_FILLED_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
</svg>
`;

let starOutlineTemplate: HTMLTemplateElement | null = null;
let starFilledTemplate: HTMLTemplateElement | null = null;

function cloneStarIcon(filled: boolean): Node {
    if (filled) {
        if (!starFilledTemplate) {
            starFilledTemplate = document.createElement('template');
            starFilledTemplate.innerHTML = STAR_FILLED_SVG.trim();
        }
        return starFilledTemplate.content.cloneNode(true);
    }
    if (!starOutlineTemplate) {
        starOutlineTemplate = document.createElement('template');
        starOutlineTemplate.innerHTML = STAR_OUTLINE_SVG.trim();
    }
    return starOutlineTemplate.content.cloneNode(true);
}

export function useBookmarkIcons(
    contentContainerSelector: string,
    headingSelector: string,
    enabled: Ref<ViewMode | boolean>,
    bookmarks: Ref<Bookmark[]>,
    onToggleBookmark: (headingId: string, headingText: string) => void
) {
    let observer: MutationObserver | null = null;
    let justBookmarkedId: string | null = null;
    let mutationScheduled = false;
    let disposed = false;
    const isActive = () => !disposed && (enabled.value === true || enabled.value === 'focus');

    const syncButtonState = (btn: HTMLButtonElement, id: string, isBookmarked: boolean) => {
        const wasBookmarked = btn.classList.contains('is-bookmarked');
        const nextClass = isBookmarked
            ? id === justBookmarkedId
                ? 'bookmark-heading-btn is-bookmarked is-just-bookmarked'
                : 'bookmark-heading-btn is-bookmarked'
            : 'bookmark-heading-btn';
        if (btn.className !== nextClass) {
            btn.className = nextClass;
        }
        if (wasBookmarked !== isBookmarked || !btn.firstChild) {
            btn.setAttribute('aria-label', isBookmarked ? '已收藏' : '收藏段落');
            btn.title = isBookmarked ? '点击取消收藏' : '点击收藏段落';
            btn.replaceChildren(cloneStarIcon(isBookmarked));
        }
    };

    const attachIcons = () => {
        const container = document.querySelector(contentContainerSelector);
        if (!container) {
            setupObserver();
            return;
        }

        const headings = [...container.querySelectorAll<HTMLElement>(headingSelector)].filter(h =>
            Boolean(h.getAttribute('id'))
        );
        const bookmarkedIds = new Set(bookmarks.value.map(b => b.headingId));
        const validHeadingSet = new Set<Element>(headings);

        let mutated = false;
        container.querySelectorAll<HTMLButtonElement>('.bookmark-heading-btn').forEach(btn => {
            if (!btn.parentElement || !validHeadingSet.has(btn.parentElement)) {
                if (!mutated) {
                    observer?.disconnect();
                    mutated = true;
                }
                btn.remove();
            }
        });

        for (const heading of headings) {
            const id = heading.getAttribute('id')!;
            const isBookmarked = bookmarkedIds.has(id);
            const existingBtn = heading.querySelector<HTMLButtonElement>(
                ':scope > .bookmark-heading-btn'
            );

            if (existingBtn) {
                const needsClassUpdate =
                    existingBtn.classList.contains('is-bookmarked') !== isBookmarked ||
                    (id === justBookmarkedId &&
                        !existingBtn.classList.contains('is-just-bookmarked')) ||
                    (id !== justBookmarkedId &&
                        existingBtn.classList.contains('is-just-bookmarked'));
                if (needsClassUpdate) {
                    if (!mutated) {
                        observer?.disconnect();
                        mutated = true;
                    }
                    syncButtonState(existingBtn, id, isBookmarked);
                }
                continue;
            }

            if (!mutated) {
                observer?.disconnect();
                mutated = true;
            }

            const btn = document.createElement('button');
            btn.type = 'button';
            syncButtonState(btn, id, isBookmarked);
            btn.addEventListener('click', e => {
                e.stopPropagation();
                // Read parent heading dynamically in case MarkdownViewer replaces heading tags.
                const currentHeading = btn.parentElement;
                const currentId = currentHeading?.getAttribute('id');
                if (!currentHeading || !currentId) return;
                if (!btn.classList.contains('is-bookmarked')) {
                    justBookmarkedId = currentId;
                }
                onToggleBookmark(currentId, getHeadingTitle(currentHeading));
            });

            heading.style.position = 'relative';
            heading.style.paddingLeft = '24px';
            heading.insertBefore(btn, heading.firstChild);
        }

        justBookmarkedId = null;
        if (mutated) {
            observer = null;
        }
        setupObserver();
    };

    const isRelevantMutation = (records: MutationRecord[]) => {
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (
                    node.nodeType === 1 &&
                    !(node as Element).classList.contains('bookmark-heading-btn')
                ) {
                    return true;
                }
            }
            for (const node of record.removedNodes) {
                if (
                    node.nodeType === 1 &&
                    !(node as Element).classList.contains('bookmark-heading-btn')
                ) {
                    return true;
                }
            }
        }
        return false;
    };

    const setupObserver = () => {
        if (observer) return;

        observer = new MutationObserver(records => {
            if (!isActive() || mutationScheduled || !isRelevantMutation(records)) return;
            mutationScheduled = true;
            void nextTick(() => {
                mutationScheduled = false;
                if (isActive()) attachIcons();
            });
        });

        // Observe the App-level route container, which outlives the page: MarkdownViewer is
        // re-keyed per article version and replaces `.md-body` together with its own root, so an
        // observer attached inside the viewer would be detached with it.
        observer.observe(document.querySelector('.router-view') ?? document.body, {
            childList: true,
            subtree: true
        });
    };

    const cleanup = () => {
        mutationScheduled = false;
        observer?.disconnect();
        observer = null;
        const container = document.querySelector(contentContainerSelector);
        const headings = (container ?? document).querySelectorAll<HTMLElement>(headingSelector);
        headings.forEach(heading => {
            heading.style.removeProperty('position');
            heading.style.removeProperty('padding-left');
        });
        document.querySelectorAll('.bookmark-heading-btn').forEach(btn => btn.remove());
    };

    // Single watcher covers enabled state changes and all bookmark mutations (add/remove/rename)
    watch(
        [() => enabled.value, bookmarks],
        () => {
            nextTick(() => {
                if (disposed) return;
                if (isActive()) {
                    attachIcons();
                } else {
                    cleanup();
                }
            });
        },
        { deep: true, immediate: true }
    );

    onUnmounted(() => {
        disposed = true;
        cleanup();
    });

    return {};
}
