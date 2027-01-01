<script setup lang="ts">
import {
    computed,
    defineAsyncComponent,
    ref,
    shallowRef,
    watch,
    onMounted,
    onUnmounted
} from 'vue';
import { NSpin, NDivider, NButton, NIcon, NEmpty, NTag, NAlert, NTooltip } from 'naive-ui';
import {
    Newspaper,
    ArrowRight,
    Sparkles,
    Globe2,
    Flame,
    CalendarDays,
    ChevronRight
} from 'lucide-vue-next';
import { RouterLink, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';

import {
    getInterestProfile,
    getRecommendations,
    type InterestProfileSummary,
    type PersonaTagTone
} from '@/api/recommendation';
import type { PlazaArticle } from '@/types/article';

import Card from '@/components/Card.vue';
import CardTitle from '@/components/CardTitle.vue';
import UserLink from '@/components/UserLink.vue';
import { navigateWithArticleCurtain } from '@/composables/useArticleTransition';

const InterestProfileDrawer = defineAsyncComponent(() => import('./InterestProfileDrawer.vue'));
import { useReducedMotion } from '@/composables/useReducedMotion';
import { useSurfaceStyle } from '@/composables/useSurfaceStyle';
import {
    getArticleTagLabel,
    getCategoryIcon,
    getCategoryLabel,
    getCategoryTagStyle,
    getTagStyle
} from '@/utils/article.ts';
import { formatDate } from '@/utils/render.ts';
import { requestErrorMessage, resolveBackendMessage } from '@/utils/request.ts';
import { trackingAllowed } from '@/utils/tracking-consent.ts';

const router = useRouter();
const { t, locale } = useI18n();
const reducedMotion = useReducedMotion();
const { surfaceStyle } = useSurfaceStyle();
const isFlat = computed(() => surfaceStyle.value === 'flat');

function getHotTooltipText(article: PlazaArticle): string {
    return article.viewCount && article.viewCount > 0
        ? t('plaza.hotTooltip', {
              count: article.viewCount.toLocaleString(locale.value === 'en-US' ? 'en-US' : 'zh-CN')
          })
        : t('plaza.hotTooltipPlain');
}

function getHotFlatText(article: PlazaArticle): string {
    return article.viewCount && article.viewCount > 0
        ? t('plaza.hotFlat', {
              count: article.viewCount.toLocaleString(locale.value === 'en-US' ? 'en-US' : 'zh-CN')
          })
        : t('plaza.hot');
}

function getVectorReasonText(article: PlazaArticle): string {
    return article.reasonSource
        ? t('plaza.vectorReasonWithTitle', { title: article.reasonSource.title })
        : t('plaza.vectorReasonFallback');
}

const MAX_EXCLUDED_ARTICLES = 200;
const PERSONA_TONE_COLORS: Record<PersonaTagTone, string> = {
    primary: 'var(--ui-primary-color)',
    info: 'var(--ui-cyan-color)',
    success: 'var(--ui-success-color)',
    warning: 'var(--ui-orange-color)',
    purple: 'var(--ui-category-study-color)'
};

const articles = shallowRef<PlazaArticle[]>([]);
const seenArticleIds = new Set<string>();
const loading = ref(false);
const error = ref<string | null>(null);
const noMore = ref(false);
let requestId = 0;

const profileDrawerMounted = ref(false);
const profileDrawerOpen = ref(false);
const profileLoading = ref(false);
const profileError = ref<string | null>(null);
const profile = ref<InterestProfileSummary | null>(null);
let profileRequestId = 0;

const hasProfilePreview = computed(
    () =>
        trackingAllowed.value &&
        profile.value !== null &&
        profile.value.viewedCount > 0 &&
        (profile.value.personaTags.length > 0 || profile.value.topicTags.length > 0)
);
const loadTrigger = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;

const connectObserver = () => {
    if (observer) observer.disconnect();
    observer = new IntersectionObserver(
        entries => {
            // A failed load waits for the retry button instead of re-firing on every scroll.
            if (entries[0]?.isIntersecting && !loading.value && !error.value) {
                loadMore();
            }
        },
        {
            rootMargin: '200px',
            threshold: 0.1
        }
    );
    if (loadTrigger.value) {
        observer.observe(loadTrigger.value);
    }
};

const loadMore = async () => {
    if (loading.value || noMore.value) return;

    const id = ++requestId;
    loading.value = true;
    error.value = null;

    try {
        const excludedArticleIds = articles.value
            .slice(-MAX_EXCLUDED_ARTICLES)
            .map(article => article.id);
        const response = await getRecommendations(excludedArticleIds);
        if (id !== requestId) return;
        if (response.code !== 200) {
            error.value = resolveBackendMessage(response, t('plaza.loadFailed'));
            return;
        }

        const newArticles = response.data || [];
        const uniqueArticles: PlazaArticle[] = [];
        for (const item of newArticles) {
            if (!seenArticleIds.has(item.id)) {
                seenArticleIds.add(item.id);
                uniqueArticles.push(item);
            }
        }
        if (uniqueArticles.length > 0) {
            articles.value = [...articles.value, ...uniqueArticles];
        } else {
            noMore.value = true;
            if (observer) {
                observer.disconnect();
                observer = null;
            }
        }
    } catch (failure) {
        if (id !== requestId) return;
        error.value = requestErrorMessage(failure, t('plaza.loadFailed'));
    } finally {
        if (id === requestId) loading.value = false;
    }
};

const fetchInterestProfile = async () => {
    if (!trackingAllowed.value) {
        profile.value = null;
        profileError.value = null;
        return;
    }
    const id = ++profileRequestId;
    profileLoading.value = true;
    profileError.value = null;
    try {
        const response = await getInterestProfile();
        if (id !== profileRequestId) return;
        if (response.code !== 200) {
            profileError.value = resolveBackendMessage(response, t('plaza.profileLoadFailed'));
            return;
        }
        profile.value = response.data;
    } catch (failure) {
        if (id !== profileRequestId) return;
        profileError.value = requestErrorMessage(failure, t('plaza.profileLoadFailed'));
    } finally {
        if (id === profileRequestId) profileLoading.value = false;
    }
};

const openProfileDrawer = () => {
    profileDrawerMounted.value = true;
    profileDrawerOpen.value = true;
    if (trackingAllowed.value && !profileLoading.value) {
        void fetchInterestProfile();
    }
};

const handleReadMoreClick = (
    event: MouseEvent,
    article: PlazaArticle,
    navigate: (e?: MouseEvent) => Promise<void | unknown>
) => {
    const isUnmodifiedPrimary =
        event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    if (!isUnmodifiedPrimary) {
        return;
    }

    event.preventDefault();
    const cardEl = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>('.saver-card');
    if (cardEl) {
        void navigateWithArticleCurtain(
            router,
            `/article/${article.id}`,
            cardEl,
            {
                title: article.title,
                author: article.author ?? undefined,
                category: getCategoryLabel(article.category),
                updatedAt: article.updatedAt ? formatDate(article.updatedAt) : undefined
            },
            reducedMotion.value
        );
        return;
    }

    void navigate(event);
};

const handleProfileCleared = () => {
    void fetchInterestProfile();
    resetAndReload();
};

const resetAndReload = () => {
    requestId++;
    loading.value = false;
    seenArticleIds.clear();
    articles.value = [];
    error.value = null;
    noMore.value = false;
    connectObserver();
    void loadMore();
};

watch(trackingAllowed, () => {
    void fetchInterestProfile();
    resetAndReload();
});

onMounted(() => {
    connectObserver();
    void loadMore();
    void fetchInterestProfile();
});

onUnmounted(() => {
    requestId++;
    profileRequestId++;
    if (observer) observer.disconnect();
});
</script>

<template>
    <div class="plaza-page" :class="{ 'is-flat': isFlat }">
        <CardTitle :title="t('plaza.title')" :icon="Globe2" class="feed-header">
            <template #extra>
                <n-button size="small" secondary @click="openProfileDrawer">
                    <template #icon>
                        <n-icon :component="Sparkles" />
                    </template>
                    {{ t('plaza.interestProfile') }}
                </n-button>
            </template>
        </CardTitle>

        <Transition name="ui-float-up">
            <Card v-if="hasProfilePreview && profile" class="profile-strip">
                <div class="profile-strip-body">
                    <div class="profile-strip-tags">
                        <span class="profile-strip-label">
                            <n-icon :component="Sparkles" size="14" />
                            {{ t('plaza.yourTags') }}
                        </span>
                        <n-tooltip
                            v-for="tag in profile.personaTags.slice(0, 3)"
                            :key="tag.id"
                            :delay="150"
                        >
                            <template #trigger>
                                <n-tag
                                    class="persona-tag"
                                    size="small"
                                    :style="getTagStyle(PERSONA_TONE_COLORS[tag.tone])"
                                >
                                    {{ tag.label }}
                                </n-tag>
                            </template>
                            {{ tag.description }}
                        </n-tooltip>
                        <RouterLink
                            v-for="topic in profile.topicTags.slice(0, 4)"
                            :key="topic.tag"
                            :to="{ path: '/search', query: { q: topic.tag } }"
                            class="strip-topic-link"
                        >
                            #{{ getArticleTagLabel(topic.tag) }}
                        </RouterLink>
                    </div>
                    <n-button text size="small" type="primary" @click="openProfileDrawer">
                        {{ t('plaza.fullProfile') }}
                        <n-icon :component="ChevronRight" size="14" />
                    </n-button>
                </div>
            </Card>
        </Transition>
        <div class="feed-shell">
            <div class="article-list">
                <div
                    v-for="(article, index) in articles"
                    :key="article.id"
                    class="article-item ui-stagger-item"
                    :style="{ '--stagger-index': index % 8 }"
                >
                    <Card
                        :title="article.title"
                        :icon="Newspaper"
                        :to="`/article/${article.id}`"
                        :transition-meta="{
                            title: article.title,
                            author: article.author ?? undefined,
                            category: getCategoryLabel(article.category),
                            updatedAt: article.updatedAt ? formatDate(article.updatedAt) : undefined
                        }"
                        class="clickable-card"
                        hoverable
                    >
                        <template #title-extra>
                            <n-tooltip
                                v-if="article.reason === 'hot'"
                                :delay="120"
                                :disabled="isFlat"
                            >
                                <template #trigger>
                                    <n-tag
                                        class="article-color-tag reason-tag"
                                        :style="getTagStyle('var(--ui-orange-color)')"
                                        size="small"
                                    >
                                        <template #icon>
                                            <n-icon :component="Flame" />
                                        </template>
                                        {{ isFlat ? getHotFlatText(article) : t('plaza.hot') }}
                                    </n-tag>
                                </template>
                                {{ getHotTooltipText(article) }}
                            </n-tooltip>
                            <n-tooltip
                                v-else-if="article.reason === 'vector'"
                                :delay="120"
                                :disabled="isFlat && !article.reasonSource"
                            >
                                <template #trigger>
                                    <n-tag
                                        class="article-color-tag reason-tag"
                                        :style="getTagStyle('var(--ui-cyan-color)')"
                                        size="small"
                                    >
                                        <template #icon>
                                            <n-icon :component="Sparkles" />
                                        </template>
                                        {{
                                            isFlat
                                                ? getVectorReasonText(article)
                                                : t('plaza.vectorBadge')
                                        }}
                                    </n-tag>
                                </template>
                                {{ getVectorReasonText(article) }}
                            </n-tooltip>
                        </template>
                        <div class="article-card-body">
                            <div class="article-summary" :class="{ 'is-empty': !article.summary }">
                                {{ article.summary || t('article.noSummary') }}
                            </div>

                            <div class="article-meta-wrap">
                                <n-divider style="margin: var(--ui-space-3) 0" />

                                <div class="article-meta">
                                    <div class="left">
                                        <UserLink :user="article.author" show-avatar />
                                        <n-tag
                                            class="article-color-tag category-tag"
                                            :style="getCategoryTagStyle(article.category)"
                                            size="small"
                                        >
                                            <template #icon>
                                                <n-icon
                                                    :component="getCategoryIcon(article.category)"
                                                />
                                            </template>
                                            {{ getCategoryLabel(article.category) }}
                                        </n-tag>
                                        <span v-if="article.updatedAt" class="meta-item">
                                            <n-icon :component="CalendarDays" />
                                            {{ formatDate(article.updatedAt) }}
                                        </span>
                                    </div>
                                    <div class="right">
                                        <RouterLink
                                            v-slot="{ href, navigate }"
                                            :to="`/article/${article.id}`"
                                            custom
                                        >
                                            <n-button
                                                tag="a"
                                                text
                                                size="small"
                                                type="primary"
                                                class="read-more"
                                                :href="href"
                                                @click="
                                                    handleReadMoreClick($event, article, navigate)
                                                "
                                            >
                                                {{ t('plaza.readMore') }}
                                                <n-icon
                                                    :component="ArrowRight"
                                                    class="read-more-icon"
                                                />
                                            </n-button>
                                        </RouterLink>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </Card>
                </div>
            </div>
        </div>

        <div ref="loadTrigger" class="load-trigger">
            <div v-if="loading" class="loading-state" role="status">
                <n-spin size="small" />
                <span class="loading-text">{{ t('plaza.loadingMore') }}</span>
            </div>

            <n-alert v-else-if="error" type="error" class="error-state">
                {{ error }}
                <div class="error-actions">
                    <n-button @click="loadMore">{{ t('common.actions.retry') }}</n-button>
                </div>
            </n-alert>

            <n-empty v-else-if="noMore && articles.length" :description="t('plaza.endReached')" />
            <n-empty v-else-if="noMore" :description="t('plaza.empty')" />
        </div>

        <InterestProfileDrawer
            v-if="profileDrawerMounted"
            v-model:show="profileDrawerOpen"
            :loading="profileLoading"
            :error="profileError"
            :profile="profile"
            @refresh="fetchInterestProfile"
            @cleared="handleProfileCleared"
        />
    </div>
</template>

<style scoped>
.plaza-page {
    max-width: 1220px;
    margin: 0 auto;
}

.feed-header {
    margin-bottom: var(--ui-section-gap);
}

.profile-strip {
    margin-bottom: var(--ui-space-4);
}

.profile-strip-body {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-3);
    flex-wrap: wrap;
}

.profile-strip-tags {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--ui-space-2);
    min-width: 0;
}

.profile-strip-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ui-secondary-text-color);
}

.strip-topic-link {
    font-size: 12px;
    color: var(--ui-muted-text-color);
    text-decoration: none;
    padding: 2px 8px;
    border-radius: var(--ui-tag-radius);
    background: var(--ui-panel-color);
    transition:
        color var(--ui-motion-fast) var(--ui-motion-ease),
        background-color var(--ui-motion-fast) var(--ui-motion-ease),
        transform var(--ui-motion-instant) var(--ui-motion-ease-out);
}

.strip-topic-link:hover {
    color: var(--ui-link-color);
}

.strip-topic-link:active {
    transform: scale(0.95);
}

.feed-shell {
    width: 100%;
}

.article-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--ui-space-4);
    align-items: stretch;
}

.article-item {
    min-width: 0;
    display: flex;
}

.article-item :deep(.saver-card) {
    width: 100%;
    min-width: 0;
}

.article-item :deep(.card-content) {
    display: flex;
    flex: 1;
    min-width: 0;
}

.article-item :deep(.card-header),
.article-item :deep(.card-title-wrapper) {
    min-width: 0;
}

.article-item :deep(.card-title) {
    overflow: hidden;
    text-overflow: ellipsis;
    overflow-wrap: anywhere;
}

.article-card-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
}

.article-meta-wrap {
    margin-top: auto;
}

/* Stretch the title link over the card; author and read-more links stay above it. */
.clickable-card {
    position: relative;
    cursor: pointer;
    content-visibility: auto;
    contain-intrinsic-block-size: auto 180px;
}

@media (max-width: 768px) {
    .plaza-page.is-flat .clickable-card {
        content-visibility: visible;
    }
}

.clickable-card :deep(.card-title-link)::after {
    content: '';
    position: absolute;
    inset: 0;
}

.article-meta :deep(.user-link-container),
.read-more,
.reason-tag {
    position: relative;
    z-index: 1;
}

.read-more-icon {
    margin-left: var(--ui-space-1);
    transition: transform var(--ui-motion-fast) var(--ui-motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
    .clickable-card:hover .read-more-icon {
        transform: translateX(3px);
    }
}

.article-summary {
    display: -webkit-box;
    overflow: hidden;
    color: var(--ui-secondary-text-color);
    font-size: 14px;
    -webkit-line-clamp: 4;
    -webkit-box-orient: vertical;
    line-height: 1.65;
    margin-bottom: 6px;
    overflow-wrap: anywhere;
    word-break: break-word;
}

.article-summary.is-empty {
    color: var(--ui-muted-text-color);
    font-size: 13px;
    opacity: 0.78;
}

.article-meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 14px;
    gap: var(--ui-space-3);
}

.article-meta .left {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--ui-space-2);
}

.meta-item {
    display: inline-flex;
    align-items: center;
    gap: var(--ui-space-1);
    color: var(--ui-muted-text-color);
}

.load-trigger {
    padding: var(--ui-space-5) 0;
    display: flex;
    justify-content: center;
    align-items: center;
    min-height: 50px;
}

.loading-state {
    display: flex;
    align-items: center;
    gap: var(--ui-space-2);
    color: var(--ui-muted-text-color);
}

.error-state {
    width: 100%;
}

.error-actions {
    margin-top: var(--ui-space-3);
}

.plaza-page.is-flat .article-item :deep(.card-title-wrapper) {
    flex-wrap: wrap;
}

.plaza-page.is-flat .reason-tag {
    max-width: min(320px, 100%);
    min-width: 0;
}

.plaza-page.is-flat .reason-tag :deep(.n-tag__content) {
    min-width: 0;
    line-height: 1.45;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

@media (max-width: 900px) {
    .article-list {
        grid-template-columns: 1fr;
    }
}

@media (max-width: 560px) {
    .article-meta {
        align-items: flex-start;
        flex-direction: column;
    }
}
</style>
