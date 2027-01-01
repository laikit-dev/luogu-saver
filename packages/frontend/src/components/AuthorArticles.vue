<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { isCancel } from 'axios';
import { NAlert, NButton, NEmpty, NSelect, NSpin } from 'naive-ui';
import {
    getAuthorArticles,
    type ArchiveArticleSummary,
    type AuthorArticlesQuery
} from '@/api/archive.ts';
import { ARTICLE_CATEGORIES } from '@/utils/article-categories.ts';
import { getCategoryLabel } from '@/utils/article.ts';
import { formatDate } from '@/utils/render.ts';
import { requestErrorMessage, resolveBackendMessage } from '@/utils/request.ts';

const props = defineProps<{ uid: number; refreshKey?: number }>();
const { t } = useI18n();
const category = ref<number | null>(null);
const sort = ref<'archived' | 'published'>('archived');
const items = ref<ArchiveArticleSummary[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
let requestId = 0;
let activeController: AbortController | null = null;

const categoryOptions = computed(() =>
    Object.keys(ARTICLE_CATEGORIES).map(value => ({
        value: Number(value),
        label: getCategoryLabel(Number(value))
    }))
);
const sortOptions = computed(() => [
    { value: 'archived', label: t('user.authorArticles.sortArchived') },
    { value: 'published', label: t('user.authorArticles.sortPublished') }
]);

async function loadPage(append = false) {
    if (loading.value || (append && !nextCursor.value)) return;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    const id = ++requestId;
    const requestedUid = props.uid;
    const query: AuthorArticlesQuery = {
        category: category.value ?? undefined,
        sort: sort.value,
        cursor: append ? (nextCursor.value ?? undefined) : undefined,
        limit: 20
    };
    loading.value = true;
    error.value = null;
    try {
        const response = await getAuthorArticles(requestedUid, query, controller.signal);
        if (id !== requestId) return;
        if (response.code !== 200) {
            error.value = resolveBackendMessage(response, t('user.authorArticles.loadFailed'));
            return;
        }
        if (append) {
            const existing = new Set(items.value.map(item => item.id));
            items.value.push(...response.data.items.filter(item => !existing.has(item.id)));
        } else {
            items.value = response.data.items;
        }
        nextCursor.value = response.data.nextCursor;
    } catch (failure) {
        if (id === requestId && !isCancel(failure)) {
            error.value = requestErrorMessage(failure, t('user.authorArticles.loadFailed'));
        }
    } finally {
        if (id === requestId) loading.value = false;
    }
}

watch(
    () => [props.uid, props.refreshKey, category.value, sort.value],
    () => {
        activeController?.abort();
        requestId++;
        items.value = [];
        nextCursor.value = null;
        error.value = null;
        loading.value = false;
        void loadPage();
    },
    { immediate: true, flush: 'sync' }
);
onUnmounted(() => {
    activeController?.abort();
    requestId++;
});
</script>

<template>
    <div class="archive-author-articles">
        <div class="archive-filters">
            <label class="archive-filter">
                <span>{{ t('user.authorArticles.categoryLabel') }}</span>
                <n-select
                    v-model:value="category"
                    :options="categoryOptions"
                    clearable
                    :placeholder="t('user.authorArticles.categoryAll')"
                    :input-props="{ 'aria-label': t('user.authorArticles.categoryAria') }"
                />
            </label>
            <label class="archive-filter">
                <span>{{ t('user.authorArticles.sortLabel') }}</span>
                <n-select
                    v-model:value="sort"
                    :options="sortOptions"
                    :input-props="{ 'aria-label': t('user.authorArticles.sortAria') }"
                />
            </label>
        </div>
        <n-alert v-if="error" type="error">
            {{ error }}
            <div class="archive-state-actions">
                <n-button :disabled="loading" @click="loadPage(items.length > 0)">{{
                    t('common.actions.retry')
                }}</n-button>
            </div>
        </n-alert>
        <n-spin :show="loading" :aria-label="t('user.authorArticles.loadingAria')">
            <n-empty
                v-if="!loading && !error && !items.length"
                :description="t('user.authorArticles.empty')"
            />
            <ul v-if="items.length" class="archive-articles">
                <li v-for="item in items" :key="item.id" class="archive-article">
                    <RouterLink class="archive-article-title" :to="`/article/${item.id}`">{{
                        item.title
                    }}</RouterLink>
                    <p v-if="item.summary" class="archive-summary">{{ item.summary }}</p>
                    <div class="archive-meta">
                        <span>{{ getCategoryLabel(item.category) }}</span>
                        <span
                            >{{ t('user.authorArticles.archivedAt') }}
                            <time :datetime="item.createdAt">{{
                                formatDate(item.createdAt)
                            }}</time></span
                        >
                        <span
                            >{{ t('user.authorArticles.publishedAt') }}
                            <time v-if="item.publishedAt" :datetime="item.publishedAt">{{
                                formatDate(item.publishedAt)
                            }}</time
                            ><template v-else>{{
                                t('user.authorArticles.unknown')
                            }}</template></span
                        >
                    </div>
                </li>
            </ul>
            <p v-if="loading && !items.length" class="archive-description" role="status">
                {{ t('common.status.loading') }}
            </p>
        </n-spin>
        <div v-if="nextCursor" class="archive-load-more">
            <n-button :loading="loading" :disabled="loading" @click="loadPage(true)">{{
                t('plaza.loadMore')
            }}</n-button>
        </div>
        <p v-else-if="items.length && !loading && !error" class="archive-description archive-end">
            {{ t('user.authorArticles.allLoaded') }}
        </p>
    </div>
</template>

<style scoped>
.archive-author-articles {
    min-width: 0;
}
.archive-description {
    margin: 0 0 var(--ui-space-4);
    color: var(--ui-secondary-text-color);
    overflow-wrap: anywhere;
}
.archive-filters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr);
    gap: var(--ui-control-gap);
    margin-bottom: var(--ui-space-4);
}
.archive-filter {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-2);
    min-width: 0;
}
.archive-articles {
    list-style: none;
    margin: 0;
    padding: 0;
}
.archive-article {
    padding: var(--ui-space-4) 0;
    border-bottom: 1px solid var(--ui-border-color);
    min-width: 0;
    overflow-wrap: anywhere;
}
.archive-article-title {
    color: var(--ui-link-color);
    font-weight: 600;
}
.archive-summary {
    margin: var(--ui-space-2) 0;
    color: var(--ui-secondary-text-color);
    white-space: pre-wrap;
}
.archive-meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ui-inline-gap) var(--ui-space-4);
    margin-top: var(--ui-space-2);
    color: var(--ui-muted-text-color);
    font-variant-numeric: tabular-nums;
}
.archive-state-actions {
    margin-top: var(--ui-space-3);
}
.archive-load-more {
    display: flex;
    justify-content: center;
    margin-top: var(--ui-space-4);
}
.archive-end {
    text-align: center;
    margin-top: var(--ui-space-4);
    margin-bottom: 0;
}
a:focus-visible {
    outline: 2px solid var(--ui-primary-color);
    outline-offset: 3px;
}
@media (max-width: 768px) {
    .archive-filters {
        grid-template-columns: minmax(0, 1fr);
    }
    .archive-meta {
        flex-direction: column;
        gap: var(--ui-space-1);
    }
}
</style>
