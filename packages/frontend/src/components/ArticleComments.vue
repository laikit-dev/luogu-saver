<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { isCancel } from 'axios';
import { NAlert, NSkeleton, NSpace, NEmpty, NButton, NIcon, useMessage } from 'naive-ui';
import { MessagesSquare, RefreshCw } from 'lucide-vue-next';

import { getArticleComments, refreshArticleComments } from '@/api/comment';
import {
    resolveLinksBatch,
    type ResolvedLinkArticle,
    type ResolvedLinkPaste,
    type ResolvedLinkUser
} from '@/api/links';
import {
    isPlainLeftClick,
    openLuoguContentLink,
    useLuoguLinkOpenPreference
} from '@/composables/useLuoguLinkOpenPreference';
import socket from '@/utils/websocket';
import { formatDate } from '@/utils/render';
import { requestErrorMessage, resolveBackendMessage } from '@/utils/request';
import {
    splitTextWithEnhancedLinks,
    type ParsedEnhancedLink,
    type TextLinkSegment
} from '@/utils/enhanced-links';
import type { ArticleComment } from '@/types/comment';

import Card from '@/components/Card.vue';
import LinkIcon from '@/components/LinkIcon.vue';
import UserLink from '@/components/UserLink.vue';

const props = defineProps<{
    articleId: string;
}>();

const COMMENTS_PAGE_LIMIT = 20;

const message = useMessage();
const router = useRouter();
const { t } = useI18n();
const LOAD_ERROR_MESSAGE = computed(() => t('article.commentsSection.loadFailed'));
const REFRESH_ERROR_MESSAGE = computed(() => t('article.commentsSection.refreshFailed'));
const { mode: luoguLinkOpenMode } = useLuoguLinkOpenPreference();

const loading = ref(true);
const loadingMore = ref(false);
const loadError = ref('');
const loadMoreError = ref('');
const refreshing = ref(false);
const remoteRefreshing = ref(false);
const isRefreshing = computed(() => refreshing.value || remoteRefreshing.value);
const comments = shallowRef<ArticleComment[]>([]);
const nextCursor = ref<string | null>(null);
const fetchedAt = ref<string | null>(null);

const resolvedUsers = ref<Record<string, ResolvedLinkUser>>({});
const resolvedArticles = ref<Record<string, ResolvedLinkArticle>>({});
const resolvedPastes = ref<Record<string, ResolvedLinkPaste>>({});

const commentSegmentsCache = new WeakMap<ArticleComment, TextLinkSegment[]>();

function getCommentSegments(comment: ArticleComment): TextLinkSegment[] {
    let segments = commentSegmentsCache.get(comment);
    if (!segments) {
        segments = splitTextWithEnhancedLinks(comment.content);
        commentSegmentsCache.set(comment, segments);
    }
    return segments;
}

const parsedComments = computed(() =>
    comments.value.map(comment => ({
        comment,
        segments: getCommentSegments(comment)
    }))
);

function getResolvedUser(seg: TextLinkSegment): ResolvedLinkUser | undefined {
    if (seg.type !== 'link' || seg.parsed?.kind !== 'user') return undefined;
    return resolvedUsers.value[seg.parsed.id];
}

function inSiteLinkLabel(seg: Extract<TextLinkSegment, { type: 'link' }>): string {
    const parsed = seg.parsed;
    if (!parsed) return seg.rawUrl;
    if (parsed.kind === 'article') {
        return resolvedArticles.value[parsed.id]?.title || seg.rawUrl;
    }
    if (parsed.kind === 'paste') {
        const paste = resolvedPastes.value[parsed.id];
        if (paste) {
            return paste.authorName
                ? t('article.commentsSection.pasteBy', { author: paste.authorName })
                : t('article.commentsSection.pasteId', { id: paste.id });
        }
        return seg.rawUrl;
    }
    return seg.rawUrl;
}

function isLuoguContentPrompt(parsed: ParsedEnhancedLink | null): boolean {
    return Boolean(
        parsed &&
        parsed.source === 'luogu' &&
        (parsed.kind === 'article' || parsed.kind === 'paste') &&
        parsed.inSitePath
    );
}

function resolvePromptTitle(parsed: ParsedEnhancedLink): string | undefined {
    if (parsed.kind === 'article') {
        return resolvedArticles.value[parsed.id]?.title || undefined;
    }
    if (parsed.kind === 'paste') {
        const paste = resolvedPastes.value[parsed.id];
        if (!paste) return undefined;
        return paste.authorName
            ? t('article.commentsSection.pasteBy', { author: paste.authorName })
            : t('article.commentsSection.pasteId', { id: paste.id });
    }
    return undefined;
}

function luoguContentHref(parsed: ParsedEnhancedLink): string {
    return luoguLinkOpenMode.value === 'saver' && parsed.inSitePath
        ? parsed.inSitePath
        : parsed.externalHref || parsed.canonicalHref;
}

function handleLuoguContentClick(event: MouseEvent, parsed: ParsedEnhancedLink) {
    if (luoguLinkOpenMode.value === 'luogu') return;
    if (!isPlainLeftClick(event)) {
        return;
    }
    if ((parsed.kind !== 'article' && parsed.kind !== 'paste') || !parsed.inSitePath) return;
    event.preventDefault();
    openLuoguContentLink(
        {
            kind: parsed.kind,
            id: parsed.id,
            inSitePath: parsed.inSitePath,
            externalHref: parsed.externalHref || parsed.canonicalHref,
            title: resolvePromptTitle(parsed)
        },
        router
    );
}

function linkTooltip(parsed: ParsedEnhancedLink): string {
    if (parsed.kind === 'article') {
        const article = resolvedArticles.value[parsed.id];
        if (article) {
            return article.authorName ? `${article.title} · ${article.authorName}` : article.title;
        }
    }
    if (parsed.kind === 'paste') {
        const paste = resolvedPastes.value[parsed.id];
        if (paste) {
            const meta = paste.authorName
                ? paste.authorName
                : t('article.commentsSection.pasteId', { id: paste.id });
            return paste.preview
                ? t('article.commentsSection.pastePreview', {
                      id: paste.id,
                      meta,
                      preview: paste.preview
                  })
                : meta;
        }
    }
    if (isLuoguContentPrompt(parsed)) {
        return luoguLinkOpenMode.value === 'saver'
            ? t('article.commentsSection.openInSite')
            : parsed.externalHref || parsed.canonicalHref;
    }
    return parsed.inSitePath ? t('article.commentsSection.openInSite') : parsed.canonicalHref;
}

async function resolveCommentLinks(list: ArticleComment[]) {
    const userIds = new Set<number>();
    const articleIds = new Set<string>();
    const pasteIds = new Set<string>();

    for (const c of list) {
        for (const seg of getCommentSegments(c)) {
            if (seg.type !== 'link' || !seg.parsed) continue;
            if (seg.parsed.kind === 'user' && seg.parsed.numericId)
                userIds.add(seg.parsed.numericId);
            else if (seg.parsed.kind === 'article') articleIds.add(seg.parsed.id);
            else if (seg.parsed.kind === 'paste') pasteIds.add(seg.parsed.id);
        }
    }

    if (userIds.size === 0 && articleIds.size === 0 && pasteIds.size === 0) return;

    const currentArticleId = props.articleId;
    const resolved = await resolveLinksBatch({
        userIds: [...userIds],
        articleIds: [...articleIds],
        pasteIds: [...pasteIds]
    });
    if (disposed || props.articleId !== currentArticleId) return;

    if (Object.keys(resolved.users).length > 0) {
        resolvedUsers.value = { ...resolvedUsers.value, ...resolved.users };
    }
    if (Object.keys(resolved.articles).length > 0) {
        resolvedArticles.value = { ...resolvedArticles.value, ...resolved.articles };
    }
    if (Object.keys(resolved.pastes).length > 0) {
        resolvedPastes.value = { ...resolvedPastes.value, ...resolved.pastes };
    }
}

let disposed = false;
let loadRequest = 0;
let activeController: AbortController | null = null;

// Remember what was subscribed so detaching after an articleId change leaves the old room.
let attached: { room: string; event: string; refreshStateEvent: string } | null = null;

function onCommentsUpdated() {
    remoteRefreshing.value = false;
    void load(false, /* silent */ true, /* fresh */ true);
}

function onCommentsRefreshState(payload?: { refreshing?: boolean }) {
    remoteRefreshing.value = Boolean(payload?.refreshing);
}

function attachSocket() {
    if (attached || disposed) return;
    const room = `article_${props.articleId}`;
    const event = `article:${props.articleId}:comments-updated`;
    const refreshStateEvent = `article:${props.articleId}:comments-refresh-state`;
    socket.getInstance().on(event, onCommentsUpdated);
    socket.getInstance().on(refreshStateEvent, onCommentsRefreshState);
    socket.joinRoom(room, true);
    attached = { room, event, refreshStateEvent };
}

function detachSocket() {
    if (!attached) return;
    socket.getInstance().off(attached.event, onCommentsUpdated);
    socket.getInstance().off(attached.refreshStateEvent, onCommentsRefreshState);
    remoteRefreshing.value = false;
    socket.leaveRoom(attached.room);
    attached = null;
}

async function load(append = false, silent = false, fresh = false) {
    if (append && (loadingMore.value || loading.value || !nextCursor.value)) return;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    const request = ++loadRequest;
    const requestedCursor = append ? (nextCursor.value ?? undefined) : undefined;

    if (append) {
        loadingMore.value = true;
        loadMoreError.value = '';
    } else if (!silent) {
        loading.value = true;
        loadingMore.value = false;
        loadError.value = '';
        loadMoreError.value = '';
    }

    try {
        const res = await getArticleComments(
            props.articleId,
            { cursor: requestedCursor, limit: COMMENTS_PAGE_LIMIT },
            controller.signal,
            fresh
        );
        if (disposed || request !== loadRequest) return;
        if (res.code !== 200 || !res.data) {
            const msg = resolveBackendMessage(res, LOAD_ERROR_MESSAGE.value);
            if (append) loadMoreError.value = msg;
            else if (loading.value) loadError.value = msg;
            return;
        }
        const incoming = res.data.comments || [];
        if (append) {
            const existing = new Set(comments.value.map(item => item.id));
            const added = incoming.filter(item => !existing.has(item.id));
            if (added.length > 0) {
                comments.value = [...comments.value, ...added];
            }
            loadMoreError.value = '';
            void resolveCommentLinks(added);
        } else {
            comments.value = incoming;
            loadError.value = '';
            loadMoreError.value = '';
            void resolveCommentLinks(incoming);
        }
        nextCursor.value = res.data.nextCursor ?? null;
        fetchedAt.value = res.data.commentsFetchedAt;
    } catch (error) {
        if (disposed || request !== loadRequest || isCancel(error)) return;
        const msg = requestErrorMessage(error, LOAD_ERROR_MESSAGE.value);
        if (append) loadMoreError.value = msg;
        else if (loading.value) loadError.value = msg;
    } finally {
        if (!disposed && request === loadRequest) {
            if (append) loadingMore.value = false;
            else loading.value = false;
        }
    }
}

async function handleRefresh() {
    if (isRefreshing.value) return;
    refreshing.value = true;
    try {
        const res = await refreshArticleComments(props.articleId);
        if (disposed) return;
        if (res.code !== 200) {
            message.error(resolveBackendMessage(res, REFRESH_ERROR_MESSAGE.value));
            return;
        }
        message.info(t('article.commentsSection.refreshRequested'));
    } catch (error) {
        if (!disposed) message.error(requestErrorMessage(error, REFRESH_ERROR_MESSAGE.value));
    } finally {
        refreshing.value = false;
    }
}

watch(
    () => props.articleId,
    async () => {
        activeController?.abort();
        loadRequest++;
        detachSocket();
        comments.value = [];
        nextCursor.value = null;
        fetchedAt.value = null;
        loadingMore.value = false;
        loadMoreError.value = '';
        await load();
        attachSocket();
    }
);

onMounted(async () => {
    await load();
    attachSocket();
});

onUnmounted(() => {
    disposed = true;
    activeController?.abort();
    loadRequest++;
    detachSocket();
});
</script>

<template>
    <Card :icon="MessagesSquare" :title="t('article.comments')">
        <template #header-extra>
            <n-button
                size="small"
                secondary
                :loading="isRefreshing"
                :disabled="isRefreshing"
                @click="handleRefresh"
            >
                <template #icon>
                    <n-icon><RefreshCw /></n-icon>
                </template>
                {{
                    isRefreshing
                        ? t('article.commentsSection.refreshing')
                        : t('common.actions.refresh')
                }}
            </n-button>
        </template>

        <n-space v-if="loading" vertical>
            <n-skeleton text :repeat="3" />
            <n-skeleton text style="width: 60%" />
        </n-space>

        <n-alert v-else-if="loadError" type="error">
            {{ loadError }}
            <div class="comments-state-actions">
                <n-button @click="load()">{{ t('common.actions.retry') }}</n-button>
            </div>
        </n-alert>

        <div v-else-if="comments.length === 0" class="comments-empty">
            <n-empty :description="t('article.commentsSection.empty')" />
        </div>

        <template v-else>
            <ul class="comment-list">
                <li
                    v-for="{ comment, segments } in parsedComments"
                    :key="comment.id"
                    class="comment-item"
                >
                    <div class="comment-head">
                        <UserLink :user="comment.author" :show-avatar="true" />
                        <span class="comment-time">{{ formatDate(comment.time * 1000) }}</span>
                    </div>
                    <div class="comment-content">
                        <template v-for="(seg, idx) in segments" :key="idx">
                            <template v-if="seg.type === 'text'">{{ seg.text }}</template>
                            <template v-else>
                                <UserLink
                                    v-if="getResolvedUser(seg)"
                                    :user="getResolvedUser(seg)"
                                />
                                <a
                                    v-else-if="seg.parsed && isLuoguContentPrompt(seg.parsed)"
                                    :href="luoguContentHref(seg.parsed)"
                                    :target="luoguLinkOpenMode === 'saver' ? undefined : '_blank'"
                                    :rel="
                                        luoguLinkOpenMode === 'saver'
                                            ? undefined
                                            : 'noopener noreferrer'
                                    "
                                    class="lgs-link"
                                    :title="linkTooltip(seg.parsed)"
                                    @click="handleLuoguContentClick($event, seg.parsed)"
                                >
                                    <LinkIcon :group="seg.parsed.iconGroup" />{{
                                        inSiteLinkLabel(seg)
                                    }}
                                </a>
                                <router-link
                                    v-else-if="seg.parsed?.inSitePath"
                                    :to="seg.parsed.inSitePath"
                                    class="lgs-link"
                                    :title="linkTooltip(seg.parsed)"
                                >
                                    <LinkIcon :group="seg.parsed.iconGroup" />{{
                                        inSiteLinkLabel(seg)
                                    }}
                                </router-link>
                                <a
                                    v-else-if="seg.parsed"
                                    :href="seg.parsed.canonicalHref"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="lgs-link"
                                    :title="seg.parsed.canonicalHref"
                                >
                                    <LinkIcon :group="seg.parsed.iconGroup" />{{
                                        seg.parsed.parsedLabel || seg.rawUrl
                                    }}
                                </a>
                                <a
                                    v-else
                                    :href="seg.rawUrl"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="lgs-link"
                                >
                                    <LinkIcon group="external" />{{ seg.rawUrl }} </a
                                >{{ seg.trailing }}
                            </template>
                        </template>
                    </div>
                </li>
            </ul>

            <n-alert v-if="loadMoreError" type="error" class="comments-load-more-error">
                {{ loadMoreError }}
                <div class="comments-state-actions">
                    <n-button :disabled="loadingMore" @click="load(true)">{{
                        t('common.actions.retry')
                    }}</n-button>
                </div>
            </n-alert>

            <div v-if="nextCursor" class="comments-load-more">
                <n-button :loading="loadingMore" :disabled="loadingMore" @click="load(true)">{{
                    t('article.commentsSection.loadMore')
                }}</n-button>
            </div>
            <p v-else-if="!loadMoreError" class="comments-end">
                {{ t('article.commentsSection.allLoaded') }}
            </p>
        </template>

        <p v-if="!loading && !loadError && fetchedAt && comments.length > 0" class="comment-source">
            {{ t('article.commentsSection.sourceFooter', { date: formatDate(fetchedAt) }) }}
        </p>
    </Card>
</template>

<style scoped>
.comment-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-4);
}
.comment-item {
    border-bottom: 1px solid var(--ui-border-color);
    padding-bottom: var(--ui-space-4);
}
.comment-item:last-child {
    border-bottom: none;
    padding-bottom: 0;
}
.comment-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-3);
    flex-wrap: wrap;
}
.comment-time {
    color: var(--ui-muted-text-color);
    flex-shrink: 0;
}
.comment-content {
    margin-top: 6px;
    font-size: 14px;
    line-height: 1.7;
    color: var(--ui-text-color);
    /* preserve newlines from plain-text comments; wrap long content */
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
}
.comments-empty {
    padding: var(--ui-space-3) 0;
}
.comments-state-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ui-control-gap);
    margin-top: var(--ui-space-3);
}
.comments-load-more-error {
    margin-top: var(--ui-space-4);
}
.comments-load-more {
    display: flex;
    justify-content: center;
    margin-top: var(--ui-space-4);
}
.comments-end {
    margin: var(--ui-space-4) 0 0;
    color: var(--ui-secondary-text-color);
    text-align: center;
}
.comment-source {
    margin: var(--ui-space-4) 0 0;
    color: var(--ui-muted-text-color);
    text-align: right;
}
</style>
