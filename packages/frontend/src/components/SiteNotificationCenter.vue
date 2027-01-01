<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { NAlert, NButton, NCard, NModal } from 'naive-ui';
import {
    getCurrentNotifications,
    markNotificationRead,
    type CurrentNotificationsResponse,
    type SiteNotificationItem
} from '@/api/notification';
import { authToken, isAuthenticated } from '@/utils/auth';
import { NOTIFICATION_READ_STORAGE_KEY } from '@/utils/constants';
import { sanitizeRichHtml } from '@/utils/html-sanitizer';
type LocalReadState = Record<string, string>;

const { t } = useI18n();
const notifications = ref<CurrentNotificationsResponse>({ banners: [], popups: [] });
const localReadState = ref<LocalReadState>(readLocalState());
const sanitizedHtmlCache = new Map<string, string>();
const popupVisible = ref(false);
const activePopupIndex = ref(0);
// Bumped whenever a load starts or the account changes; stale responses and syncs are discarded.
let loadRevision = 0;

function getSanitizedContent(item: SiteNotificationItem): string {
    const key = `${item.id}:${item.updatedAt}`;
    let html = sanitizedHtmlCache.get(key);
    if (html === undefined) {
        html = sanitizeRichHtml(item.content);
        sanitizedHtmlCache.set(key, html);
    }
    return html;
}

// Login-only items are re-checked at render time so a logout hides them before the reload lands.
function isVisible(item: SiteNotificationItem) {
    return !isRead(item) && (!item.loginOnly || isAuthenticated.value);
}

const visibleBanners = computed(() =>
    notifications.value.banners
        .filter(isVisible)
        .map(item => ({ item, html: getSanitizedContent(item) }))
);

const visiblePopups = computed(() => notifications.value.popups.filter(isVisible));

const visiblePopup = computed(() => {
    return visiblePopups.value[activePopupIndex.value] ?? visiblePopups.value[0] ?? null;
});

const visiblePopupHtml = computed(() =>
    visiblePopup.value ? getSanitizedContent(visiblePopup.value) : ''
);

const popupPositionText = computed(() => {
    if (visiblePopups.value.length <= 1) return '';
    return `${activePopupIndex.value + 1} / ${visiblePopups.value.length}`;
});

function readLocalState(): LocalReadState {
    try {
        const raw = localStorage.getItem(NOTIFICATION_READ_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

// Persisting the dismissal is best-effort: unavailable storage (private mode, quota) must not
// keep a notification on screen.
function markLocalReadBatch(items: SiteNotificationItem[]) {
    if (items.length === 0) return;
    const stored = readLocalState();
    const merged: LocalReadState = { ...localReadState.value, ...stored };
    for (const item of items) {
        merged[String(item.id)] = item.updatedAt;
    }
    const prev = localReadState.value;
    const prevKeys = Object.keys(prev);
    const mergedKeys = Object.keys(merged);
    const sameAsLocal =
        prevKeys.length === mergedKeys.length && mergedKeys.every(k => prev[k] === merged[k]);
    const sameAsStored =
        Object.keys(stored).length === mergedKeys.length &&
        mergedKeys.every(k => stored[k] === merged[k]);
    if (sameAsLocal && sameAsStored) return;
    localReadState.value = merged;
    try {
        localStorage.setItem(NOTIFICATION_READ_STORAGE_KEY, JSON.stringify(merged));
    } catch {
        // Ignored: the reactive read flag already hides the item for this session.
    }
}

function markLocalRead(item: SiteNotificationItem) {
    markLocalReadBatch([item]);
}

function handleStorageSync(event: StorageEvent) {
    if (event.key === NOTIFICATION_READ_STORAGE_KEY || event.key === null) {
        localReadState.value = readLocalState();
    }
}

function isLocalRead(item: SiteNotificationItem) {
    return localReadState.value[String(item.id)] === item.updatedAt;
}

function isRead(item: SiteNotificationItem) {
    return item.read || isLocalRead(item);
}

async function syncLocalAndRemoteReadState(revision: number) {
    const items = [...notifications.value.banners, ...notifications.value.popups];
    const alreadyRead: SiteNotificationItem[] = [];
    const pendingRemoteSync: SiteNotificationItem[] = [];

    for (const item of items) {
        if (item.read) {
            alreadyRead.push(item);
        } else if (isAuthenticated.value && isLocalRead(item)) {
            pendingRemoteSync.push(item);
        }
    }

    markLocalReadBatch(alreadyRead);
    if (pendingRemoteSync.length === 0) return;

    const syncedItems: SiteNotificationItem[] = [];
    await Promise.all(
        pendingRemoteSync.map(async item => {
            const response = await markNotificationRead(item.id, item.updatedAt).catch(() => null);
            if (revision !== loadRevision) return;
            if (response?.code === 200) {
                item.read = true;
                syncedItems.push(item);
            }
        })
    );
    if (revision !== loadRevision) return;
    markLocalReadBatch(syncedItems);
}

// Each call supersedes the previous one, so an auth change always reloads for the new session.
// Failures stay silent: site notifications are optional chrome, not page content.
async function loadNotifications() {
    const revision = ++loadRevision;
    try {
        const response = await getCurrentNotifications();
        if (revision !== loadRevision) return;
        if (response.code !== 200 || !response.data) return;
        const nextBanners = response.data.banners ?? [];
        const nextPopups = response.data.popups ?? [];
        notifications.value = {
            banners: nextBanners,
            popups: nextPopups
        };
        const activeKeys = new Set(
            [...nextBanners, ...nextPopups].map(item => `${item.id}:${item.updatedAt}`)
        );
        for (const key of sanitizedHtmlCache.keys()) {
            if (!activeKeys.has(key)) sanitizedHtmlCache.delete(key);
        }
        await syncLocalAndRemoteReadState(revision);
        if (revision !== loadRevision) return;
        clampActivePopupIndex();
        popupVisible.value = visiblePopups.value.length > 0;
    } catch {
        // Keep whatever is currently shown; the next auth change or page load retries.
    }
}

function clampActivePopupIndex() {
    activePopupIndex.value = Math.min(
        activePopupIndex.value,
        Math.max(visiblePopups.value.length - 1, 0)
    );
}

function showPreviousPopup() {
    if (activePopupIndex.value <= 0) return;
    activePopupIndex.value -= 1;
}

function showNextPopup() {
    if (activePopupIndex.value >= visiblePopups.value.length - 1) return;
    activePopupIndex.value += 1;
}

async function dismissNotification(item: SiteNotificationItem) {
    item.read = true;
    if (item.channel === 'popup') {
        clampActivePopupIndex();
        popupVisible.value = visiblePopups.value.length > 0;
    }
    markLocalRead(item);

    if (!isAuthenticated.value) return;

    const revision = loadRevision;
    const response = await markNotificationRead(item.id, item.updatedAt).catch(() => null);
    if (response?.code === 409 && revision === loadRevision) {
        await loadNotifications();
    }
}

function handlePopupShowChange(show: boolean) {
    if (show) {
        popupVisible.value = true;
        return;
    }

    const item = visiblePopup.value;
    if (!item) {
        popupVisible.value = false;
        return;
    }

    void dismissNotification(item);
}

watch(authToken, () => {
    void loadNotifications();
});

watch(visiblePopups, () => {
    clampActivePopupIndex();
    if (popupVisible.value && visiblePopups.value.length === 0) {
        popupVisible.value = false;
    }
});

onMounted(() => {
    window.addEventListener('storage', handleStorageSync);
    void loadNotifications();
});

onBeforeUnmount(() => {
    window.removeEventListener('storage', handleStorageSync);
    loadRevision++;
});
</script>

<template>
    <Transition name="ui-fade">
        <TransitionGroup
            v-if="visibleBanners.length > 0"
            name="ui-float-up"
            tag="div"
            class="site-notification-banners"
        >
            <n-alert
                v-for="entry in visibleBanners"
                :key="entry.item.id"
                type="info"
                :title="entry.item.title"
                :bordered="true"
                closable
                @close="dismissNotification(entry.item)"
            >
                <!-- Admin-managed HTML notification content, sanitized with DOMPurify. -->
                <!-- eslint-disable-next-line vue/no-v-html -->
                <div class="notification-html" v-html="entry.html"></div>
            </n-alert>
        </TransitionGroup>
    </Transition>

    <n-modal :show="popupVisible" @update:show="handlePopupShowChange">
        <n-card
            v-if="visiblePopup"
            :bordered="false"
            role="dialog"
            aria-modal="true"
            :title="visiblePopup.title"
            :style="{ width: 'min(560px, calc(100vw - 32px))' }"
        >
            <!-- Admin-managed HTML notification content, sanitized with DOMPurify. -->
            <!-- eslint-disable-next-line vue/no-v-html -->
            <div class="notification-html popup-content" v-html="visiblePopupHtml"></div>
            <template #footer>
                <div class="popup-actions">
                    <div v-if="visiblePopups.length > 1" class="popup-switcher">
                        <n-button
                            size="small"
                            :disabled="activePopupIndex === 0"
                            @click="showPreviousPopup"
                        >
                            {{ t('common.notifications.prev') }}
                        </n-button>
                        <span class="popup-index">{{ popupPositionText }}</span>
                        <n-button
                            size="small"
                            :disabled="activePopupIndex >= visiblePopups.length - 1"
                            @click="showNextPopup"
                        >
                            {{ t('common.notifications.next') }}
                        </n-button>
                    </div>
                    <n-button type="primary" @click="dismissNotification(visiblePopup)">
                        {{ t('common.notifications.gotIt') }}
                    </n-button>
                </div>
            </template>
        </n-card>
    </n-modal>
</template>

<style scoped>
.site-notification-banners {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-3);
    margin-bottom: var(--ui-section-gap);
    overflow-wrap: anywhere;
}

.notification-html {
    line-height: 1.7;
    color: var(--ui-text-color);
}

.notification-html :deep(p:first-child) {
    margin-top: 0;
}

.notification-html :deep(p:last-child) {
    margin-bottom: 0;
}

.notification-html :deep(a) {
    color: var(--ui-link-color);
    text-decoration: none;
}

.notification-html :deep(a:hover) {
    color: var(--ui-link-hover-color);
}

.popup-content {
    max-height: min(58vh, 520px);
    overflow: auto;
}

.popup-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-3);
}

.popup-switcher {
    display: flex;
    align-items: center;
    gap: var(--ui-space-2);
}

.popup-index {
    min-width: 48px;
    color: var(--ui-secondary-text-color);
    font-size: 14px;
    text-align: center;
    white-space: nowrap;
}
</style>
