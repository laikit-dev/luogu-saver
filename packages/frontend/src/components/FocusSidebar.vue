<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { NButton, NIcon, NInput, NPopover, NTimeline, NTimelineItem, useMessage } from 'naive-ui';
import { Star, Clock3, Trash2, Settings, GitCompareArrows } from 'lucide-vue-next';
import SidebarWidget from '@/components/SidebarWidget.vue';
import TableOfContents from '@/components/TableOfContents.vue';
import type { TocItem } from '@/types/article';
import type { Bookmark } from '@/composables/useBookmarks';
import { formatDate } from '@/utils/render';
import { useReducedMotion } from '@/composables/useReducedMotion';

interface VersionItem {
    version: number;
    createdAt: string;
    title?: string;
}

defineProps<{
    tocItems: TocItem[];
    bookmarks: Bookmark[];
    versionHistory: VersionItem[];
    selectedVersion: number | null;
}>();

const emit = defineEmits<{
    'remove-bookmark': [bookmarkId: string];
    'rename-bookmark': [bookmarkId: string, newName: string];
    'select-version': [version: number];
    'compare-versions': [];
}>();

const message = useMessage();
const { t } = useI18n();
const reducedMotion = useReducedMotion();
const versionPopoverVisible = ref(false);

const editingBookmarkId = ref<string | null>(null);
const editingBookmarkName = ref('');

const startRename = (bookmark: Bookmark) => {
    editingBookmarkId.value = bookmark.id;
    editingBookmarkName.value = bookmark.name;
};

const confirmRename = (bookmarkId: string) => {
    const name = editingBookmarkName.value.trim();
    if (!name) {
        message.warning(t('paste.focusSidebar.bookmarkNameRequired'));
        return;
    }
    emit('rename-bookmark', bookmarkId, name);
    editingBookmarkId.value = null;
};

const cancelRename = () => {
    editingBookmarkId.value = null;
};

const handleScrollTo = (headingId: string) => {
    const el = document.getElementById(headingId);
    if (el) {
        el.scrollIntoView({
            behavior: reducedMotion.value ? 'instant' : 'smooth',
            block: 'start'
        });
    }
};
</script>

<template>
    <div class="focus-sidebar">
        <SidebarWidget
            v-if="versionHistory.length > 0"
            :title="t('article.history')"
            :icon="Clock3"
            class="version-card"
        >
            <template #header-extra>
                <n-button
                    v-if="versionHistory.length >= 2"
                    size="tiny"
                    quaternary
                    @click="emit('compare-versions')"
                >
                    <template #icon>
                        <NIcon :component="GitCompareArrows" />
                    </template>
                    {{ t('article.compareBtn') }}
                </n-button>
            </template>
            <n-popover
                v-model:show="versionPopoverVisible"
                trigger="click"
                placement="bottom-end"
                :width="320"
            >
                <template #trigger>
                    <n-button size="small" secondary block>
                        <template #icon>
                            <NIcon :component="Clock3" />
                        </template>
                        {{
                            selectedVersion
                                ? t('article.versionLabel', { version: selectedVersion })
                                : t('paste.focusSidebar.selectVersion')
                        }}
                    </n-button>
                </template>
                <n-timeline class="version-timeline-popover">
                    <n-timeline-item
                        v-for="ver in versionHistory"
                        :key="ver.version"
                        :time="formatDate(ver.createdAt)"
                        :type="selectedVersion === ver.version ? 'success' : 'default'"
                    >
                        <template #header>
                            <button
                                type="button"
                                class="version-timeline-button"
                                :aria-current="selectedVersion === ver.version ? 'true' : undefined"
                                @click="
                                    emit('select-version', ver.version);
                                    versionPopoverVisible = false;
                                "
                            >
                                {{ t('article.versionLabel', { version: ver.version }) }}
                            </button>
                        </template>
                        {{ ver.title }}
                    </n-timeline-item>
                </n-timeline>
            </n-popover>
        </SidebarWidget>

        <TableOfContents :items="tocItems" max-height="32vh" />

        <SidebarWidget
            :title="t('paste.focusSidebar.bookmarksTitle')"
            :icon="Star"
            class="bookmarks-card"
        >
            <div v-if="bookmarks.length === 0" class="bookmarks-empty">
                {{ t('paste.focusSidebar.bookmarksEmpty') }}
            </div>

            <div v-else class="bookmarks-list">
                <div v-for="bm in bookmarks" :key="bm.id" class="bookmark-item">
                    <div v-if="editingBookmarkId !== bm.id" class="bookmark-row">
                        <button class="bookmark-link" @click="handleScrollTo(bm.headingId)">
                            {{ bm.name }}
                        </button>
                        <div class="bookmark-actions">
                            <n-button
                                text
                                size="small"
                                :aria-label="t('paste.focusSidebar.renameAria', { name: bm.name })"
                                @click.stop="startRename(bm)"
                            >
                                <template #icon>
                                    <NIcon :component="Settings" />
                                </template>
                            </n-button>
                            <n-button
                                text
                                size="small"
                                type="error"
                                :aria-label="t('paste.focusSidebar.deleteAria', { name: bm.name })"
                                @click.stop="emit('remove-bookmark', bm.id)"
                            >
                                <template #icon>
                                    <NIcon :component="Trash2" />
                                </template>
                            </n-button>
                        </div>
                    </div>
                    <div v-else class="bookmark-edit-row">
                        <n-input
                            v-model:value="editingBookmarkName"
                            size="small"
                            autofocus
                            :aria-label="t('paste.focusSidebar.bookmarkNameAria')"
                            @keyup.enter="confirmRename(bm.id)"
                            @keyup.escape="cancelRename"
                        />
                        <n-button size="small" type="primary" @click="confirmRename(bm.id)">
                            {{ t('common.actions.confirm') }}
                        </n-button>
                        <n-button size="small" @click="cancelRename">
                            {{ t('common.actions.cancel') }}
                        </n-button>
                    </div>
                </div>
            </div>
        </SidebarWidget>
    </div>
</template>

<style scoped>
.focus-sidebar {
    display: flex;
    flex-direction: column;
    gap: 0;
    max-height: calc(100vh - var(--ui-space-6));
    overflow: hidden;
}

.version-card {
    margin-top: 0;
}

.bookmarks-card {
    margin-top: 0;
    box-sizing: border-box;
    height: 32vh;
    max-height: 32vh;
    flex: 0 0 32vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

.bookmarks-card :deep(.widget-content) {
    flex: 1 1 auto;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-gutter: stable;
}

.bookmarks-empty {
    color: var(--ui-muted-text-color);
    line-height: 1.6;
}

.bookmarks-list {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-1);
}

.bookmark-item {
    border-radius: var(--ui-card-radius);
    transition: background-color 0.15s ease;
}

.bookmark-item:hover {
    background: var(--ui-panel-color);
}

.bookmark-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--ui-space-1) 6px;
}

.bookmark-link {
    background: none;
    border: none;
    padding: 0;
    color: var(--ui-text-color);
    font-size: inherit;
    cursor: pointer;
    text-align: left;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 1.5;
}

.bookmark-link:hover,
.bookmark-link:focus-visible {
    color: var(--ui-primary-color);
}

.bookmark-link:focus-visible,
.version-timeline-button:focus-visible {
    outline: 2px solid var(--ui-primary-color);
    outline-offset: 2px;
    border-radius: var(--ui-card-radius);
}

.bookmark-actions {
    display: flex;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.15s ease;
    flex-shrink: 0;
}

.bookmark-item:hover .bookmark-actions,
.bookmark-item:focus-within .bookmark-actions {
    opacity: 1;
}

.bookmark-edit-row {
    display: flex;
    gap: var(--ui-space-1);
    align-items: center;
    padding: var(--ui-space-1) 6px;
}

.bookmark-edit-row :deep(.n-input) {
    flex: 1;
}

.version-timeline-popover {
    max-height: 360px;
    overflow-y: auto;
    padding: var(--ui-space-1);
}

.version-timeline-button {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
}

.version-timeline-button:hover {
    color: var(--ui-primary-color);
}

@media (max-width: 1200px) {
    .focus-sidebar {
        max-height: none;
        overflow: visible;
    }

    .bookmarks-card {
        height: auto;
        max-height: none;
        flex-basis: auto;
    }

    .bookmarks-card :deep(.widget-content),
    .bookmarks-list {
        overflow: visible;
    }
}
</style>
