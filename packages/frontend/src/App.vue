<template>
    <n-config-provider
        :theme="naiveTheme"
        :locale="zhCN"
        :date-locale="dateZhCN"
        :theme-overrides="themeOverrides"
    >
        <n-message-provider :theme-overrides="themeOverrides.Message">
            <n-dialog-provider :theme-overrides="themeOverrides.Dialog">
                <n-layout
                    class="app-shell"
                    :class="{ 'is-mobile-shell': isMobile }"
                    :data-ui-code-theme="effectiveThemeVars.codeTheme"
                >
                    <div
                        class="route-progress-bar"
                        :class="{
                            'is-visible': routeProgressVisible,
                            'is-finishing': routeProgressFinishing
                        }"
                        :style="{ transform: `scaleX(${routeProgress})` }"
                        aria-hidden="true"
                    />
                    <aside
                        v-if="!isMobile"
                        class="desktop-sider"
                        :class="{
                            'is-collapsed': effectiveDesktopCollapsed,
                            'is-overlay': isDesktopOverlayOpen
                        }"
                        aria-label="站点侧边栏"
                    >
                        <AppSidebarContent
                            mode="desktop"
                            :collapsed="effectiveDesktopCollapsed"
                            :active-key="activeKey"
                            :unread-notification-count="unreadNotificationCount"
                            :can-show-admin="canShowAdminMenu"
                            :sidebar-logo-nav-enabled="sidebarLogoNavEnabled"
                            @toggle-collapse="handleDesktopToggle"
                            @open-theme="openThemeEditor"
                            @open-whats-new="openWhatsNewDrawer"
                            @open-bookmarks="openBookmarksDrawer"
                            @open-notifications="openNotifications"
                            @open-paintboard-dialog="openPaintboardDialog"
                            @navigate="handleDesktopNavigate"
                        />
                    </aside>

                    <Transition name="sider-backdrop">
                        <button
                            v-if="isDesktopOverlayOpen"
                            type="button"
                            class="sider-overlay-backdrop"
                            aria-label="收起侧边栏"
                            @click="overlayExpanded = false"
                        ></button>
                    </Transition>

                    <template v-if="isMobile">
                        <MobileTopBar
                            :active-key="activeKey"
                            :drawer-open="mobileDrawerOpen"
                            :unread-notification-count="unreadNotificationCount"
                            :sidebar-logo-nav-enabled="sidebarLogoNavEnabled"
                            @open-drawer="mobileDrawerOpen = true"
                            @open-notifications="openNotifications"
                        />

                        <n-drawer
                            v-model:show="mobileDrawerOpen"
                            placement="left"
                            width="min(84vw, 280px)"
                            :auto-focus="true"
                            class="mobile-nav-drawer"
                        >
                            <AppSidebarContent
                                mode="mobile"
                                :collapsed="false"
                                :active-key="activeKey"
                                :unread-notification-count="unreadNotificationCount"
                                :can-show-admin="canShowAdminMenu"
                                :sidebar-logo-nav-enabled="sidebarLogoNavEnabled"
                                @close-mobile="mobileDrawerOpen = false"
                                @open-theme="openThemeEditor"
                                @open-whats-new="openWhatsNewDrawer"
                                @open-bookmarks="openBookmarksDrawer"
                                @open-notifications="openNotifications"
                                @open-paintboard-dialog="openPaintboardDialog"
                                @navigate="handleMobileNavigate"
                            />
                        </n-drawer>
                    </template>

                    <n-layout ref="appMainRef" class="app-main" :native-scrollbar="isMobile">
                        <n-layout-content
                            content-class="page-scroll-container"
                            content-style="padding: var(--ui-page-padding);"
                        >
                            <div class="router-view">
                                <SiteNotificationCenter />
                                <UserNotificationCenter
                                    v-if="isAuthenticated"
                                    ref="notificationCenterRef"
                                    @update:unread-count="unreadNotificationCount = $event"
                                />
                                <n-back-top
                                    class="app-floating-control back-top-action"
                                    aria-label="返回顶部"
                                    :listen-to="getPageScrollElement"
                                    @click.capture="handleBackTopClick"
                                />
                                <router-view :key="routeViewKey" class="route-page" />
                            </div>
                            <n-layout-footer bordered class="app-footer">
                                <n-grid class="footer-grid" cols="1 s:2" responsive="screen">
                                    <n-gi>
                                        <p class="footer-element">
                                            <a
                                                href="https://github.com/laikit-dev/luogu-saver"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                class="footer-link"
                                            >
                                                <Github :size="14" />
                                                <span> GitHub </span>
                                            </a>
                                            <a
                                                href="https://laikit.dev"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                class="footer-link"
                                            >
                                                <BookOpen :size="14" />
                                                <span> 帮助文档 </span>
                                            </a>
                                            <a
                                                href="https://github.com/laikit-dev/luogu-saver/graphs/contributors"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                class="footer-link"
                                            >
                                                <Users :size="14" />
                                                <span> 项目贡献者 </span>
                                            </a>
                                        </p>
                                    </n-gi>
                                    <n-gi>
                                        <p class="footer-element right-aligned">
                                            <a
                                                href="https://qm.qq.com/q/QVM9YFEb26"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                class="footer-link"
                                            >
                                                <MessagesSquare :size="14" />
                                                <span
                                                    >洛谷保存站用户群：1017248143（点击加入）</span
                                                >
                                            </a>
                                        </p>
                                    </n-gi>
                                    <n-gi>
                                        <p class="footer-element">
                                            <Clock3 :size="14" />
                                            <SiteUptime />
                                        </p>
                                    </n-gi>
                                    <n-gi>
                                        <p class="footer-element right-aligned">
                                            <a
                                                href="https://www.rainyun.com/federico_?s=saver"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                class="footer-link"
                                            >
                                                <Server :size="14" />
                                                <span>本站由雨云提供支持</span>
                                            </a>
                                        </p>
                                    </n-gi>
                                    <n-gi class="footer-copyright">
                                        <p class="footer-element">
                                            <Copyright :size="14" />
                                            <span> 2025-2026 洛谷保存站 </span>
                                        </p>
                                    </n-gi>
                                    <n-gi class="footer-legal">
                                        <p class="footer-element right-aligned">
                                            <router-link to="/privacy" class="footer-link">
                                                <ShieldUser :size="14" />
                                                <span>隐私协议</span>
                                            </router-link>
                                            <router-link to="/disclaimer" class="footer-link">
                                                <CircleAlert :size="14" />
                                                <span>免责声明</span>
                                            </router-link>
                                            <router-link to="/deletion" class="footer-link">
                                                <Trash2 :size="14" />
                                                <span>数据移除政策</span>
                                            </router-link>
                                        </p>
                                    </n-gi>
                                </n-grid>
                            </n-layout-footer>
                        </n-layout-content>
                    </n-layout>

                    <ThemeEditor v-if="themeEditorMounted" v-model:show="themeEditorOpen" />
                    <WhatsNewDrawer
                        v-if="whatsNewDrawerMounted"
                        v-model:show="whatsNewDrawerOpen"
                        @open-theme="openThemeEditor"
                    />
                    <BookmarkCenterDrawer
                        v-if="bookmarksDrawerMounted"
                        v-model:show="bookmarksDrawerOpen"
                    />
                    <WhatsNewPrompt
                        :blocked="whatsNewPromptBlocked"
                        @open="openWhatsNewDrawer"
                        @update:visible="whatsNewPromptVisible = $event"
                    />
                    <FeatureTryPrompt
                        :blocked="featureTryPromptBlocked"
                        @update:visible="featureTryPromptVisible = $event"
                    />
                    <CdnSwitchPrompt
                        :blocked="cdnSwitchPromptBlocked"
                        @update:visible="cdnSwitchPromptVisible = $event"
                    />
                    <StarPrompt :blocked="starPromptBlocked" />
                    <TrackingConsent
                        v-if="trackingConsentMounted"
                        @update:blocking="trackingConsentBlocking = $event"
                    />
                    <LuoguLinkOpenModal v-if="luoguLinkModalMounted" />
                </n-layout>
            </n-dialog-provider>
        </n-message-provider>
    </n-config-provider>
</template>

<script setup lang="ts">
import {
    computed,
    defineAsyncComponent,
    h,
    nextTick,
    onBeforeUnmount,
    provide,
    ref,
    shallowRef,
    watch
} from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useReducedMotion } from '@/composables/useReducedMotion';
import { useSurfaceStyle } from '@/composables/useSurfaceStyle';
import { applyGrayscaleToDocument, useGrayscaleMode } from '@/composables/useGrayscaleMode';
import { useWhatsNew } from '@/composables/useWhatsNew';
import { useLuoguLinkOpenPreference } from '@/composables/useLuoguLinkOpenPreference';
import {
    createDiscreteApi,
    darkTheme,
    dateZhCN,
    NBackTop,
    NConfigProvider,
    NDialogProvider,
    NDrawer,
    NGi,
    NGrid,
    NLayout,
    NLayoutContent,
    NLayoutFooter,
    NMessageProvider,
    zhCN,
    type GlobalThemeOverrides,
    type LayoutInst
} from 'naive-ui';

import {
    BookOpen,
    CircleAlert,
    Clock3,
    Copyright,
    Github,
    MessagesSquare,
    Server,
    ShieldUser,
    Trash2,
    Users
} from 'lucide-vue-next';

import {
    uiThemeKey,
    uiThemeRawKey,
    uiThemeModeKey,
    uiThemePresetKey,
    type UiThemeMode,
    type UiThemePresetName,
    type UiThemeVars
} from '@/styles/theme/themeKeys.ts';
import { mixThemeColor } from '@/styles/theme/colorUtils.ts';
import { resolveMonochromeThemeVars } from '@/styles/theme/monochrome.ts';
import {
    DEFAULT_THEME_PRESET,
    resolveEffectiveColorScheme,
    resolveStoredThemeSelection,
    shouldClearLegacyThemeOverrides,
    type UiThemePreset
} from '@/styles/theme/defaultPreset.ts';
import { PAINTBOARD_ANNOUNCEMENT_URL } from '@/config/navigation.ts';
import AppSidebarContent from '@/components/AppSidebarContent.vue';
import MobileTopBar from '@/components/MobileTopBar.vue';
import SiteUptime from '@/components/SiteUptime.vue';
import { authToken, currentAuth, currentRole, isAuthenticated } from '@/utils/auth.ts';
import { trackingConsent } from '@/utils/tracking-consent.ts';
import { hasRole, UserRole } from '@/utils/permissions.ts';
import { dismissWhatsNewRelease, ensureCurrentAuth } from '@/api/auth.ts';
import {
    SIDEBAR_COLLAPSED_STORAGE_KEY,
    SIDEBAR_LOGO_NAV_STORAGE_KEY,
    THEME_MODE_STORAGE_KEY,
    THEME_PRESET_STORAGE_KEY,
    THEME_STORAGE_KEY
} from '@/utils/constants.ts';
import { useLocalStorage } from '@/composables/useLocalStorage.ts';

const ThemeEditor = defineAsyncComponent(() => import('@/components/ThemeEditor.vue'));
const WhatsNewDrawer = defineAsyncComponent(() => import('@/components/WhatsNewDrawer.vue'));
const BookmarkCenterDrawer = defineAsyncComponent(
    () => import('@/components/BookmarkCenterDrawer.vue')
);
const TrackingConsent = defineAsyncComponent(() => import('@/components/TrackingConsent.vue'));
const StarPrompt = defineAsyncComponent(() => import('@/components/StarPrompt.vue'));
const WhatsNewPrompt = defineAsyncComponent(() => import('@/components/WhatsNewPrompt.vue'));
const FeatureTryPrompt = defineAsyncComponent(() => import('@/components/FeatureTryPrompt.vue'));
const CdnSwitchPrompt = defineAsyncComponent(() => import('@/components/CdnSwitchPrompt.vue'));
const LuoguLinkOpenModal = defineAsyncComponent(
    () => import('@/components/LuoguLinkOpenModal.vue')
);
const SiteNotificationCenter = defineAsyncComponent(
    () => import('@/components/SiteNotificationCenter.vue')
);
const UserNotificationCenter = defineAsyncComponent(
    () => import('@/components/UserNotificationCenter.vue')
);
const router = useRouter();
const route = useRoute();

// These views read their route id once during setup, so a new id needs a fresh instance.
const ID_KEYED_ROUTES = ['article-detail', 'paste-detail', 'workflow-tracker'];
const routeViewKey = computed(() =>
    ID_KEYED_ROUTES.includes(String(route.name))
        ? `${String(route.name)}:${String(route.params.id)}`
        : undefined
);

const activeKey = computed(() =>
    typeof route.meta.activeMenu === 'string'
        ? route.meta.activeMenu
        : (route.path as string).slice(1)
);

const mobileMedia = window.matchMedia('(max-width: 768px)');
const wideDesktopMedia = window.matchMedia('(min-width: 1280px)');
const colorSchemeMedia = window.matchMedia('(prefers-color-scheme: dark)');
const isMobile = ref(mobileMedia.matches);
const isWideDesktop = ref(wideDesktopMedia.matches);
const systemPrefersDark = ref(colorSchemeMedia.matches);
const sidebarCollapsedStorage = useLocalStorage<boolean>(SIDEBAR_COLLAPSED_STORAGE_KEY, false);
const sidebarCollapsed = computed({
    get: () => sidebarCollapsedStorage.value ?? false,
    set: value => {
        sidebarCollapsedStorage.value = value;
    }
});
const overlayExpanded = ref(false);
const mobileDrawerOpen = ref(false);
const appMainRef = ref<LayoutInst | null>(null);
const themeEditorMounted = ref(false);
const themeEditorOpen = ref(false);
const whatsNewDrawerMounted = ref(false);
const whatsNewDrawerOpen = ref(false);
const bookmarksDrawerMounted = ref(false);
const bookmarksDrawerOpen = ref(false);
const unreadNotificationCount = ref(0);
const notificationCenterRef = ref<{ openDrawer: () => void } | null>(null);
const pendingNotificationsOpen = ref(false);
const { pendingPrompt: pendingLuoguLinkPrompt } = useLuoguLinkOpenPreference();
const luoguLinkModalMounted = ref(false);
watch(
    pendingLuoguLinkPrompt,
    next => {
        if (next) luoguLinkModalMounted.value = true;
    },
    { immediate: true }
);
watch([notificationCenterRef, isAuthenticated], ([center, authed]) => {
    if (!authed) {
        unreadNotificationCount.value = 0;
        pendingNotificationsOpen.value = false;
        return;
    }
    if (pendingNotificationsOpen.value && center?.openDrawer) {
        pendingNotificationsOpen.value = false;
        center.openDrawer();
    }
});

const reducedMotion = useReducedMotion();
const routeProgress = ref(0);
const routeProgressVisible = ref(false);
const routeProgressFinishing = ref(false);
let routeProgressDelayTimer: number | null = null;
let routeProgressTrickleTimer: number | null = null;
let routeProgressHideTimer: number | null = null;

const clearRouteProgressTimers = () => {
    if (routeProgressDelayTimer !== null) {
        window.clearTimeout(routeProgressDelayTimer);
        routeProgressDelayTimer = null;
    }
    if (routeProgressTrickleTimer !== null) {
        window.clearInterval(routeProgressTrickleTimer);
        routeProgressTrickleTimer = null;
    }
    if (routeProgressHideTimer !== null) {
        window.clearTimeout(routeProgressHideTimer);
        routeProgressHideTimer = null;
    }
};

const startRouteProgress = () => {
    clearRouteProgressTimers();
    routeProgressFinishing.value = false;
    routeProgress.value = 0;
    // Delay showing so instant route transitions never flash a progress bar.
    routeProgressDelayTimer = window.setTimeout(() => {
        routeProgressDelayTimer = null;
        routeProgressVisible.value = true;
        routeProgress.value = 0.24;
        routeProgressTrickleTimer = window.setInterval(() => {
            if (routeProgress.value < 0.86) {
                routeProgress.value = Math.min(
                    0.86,
                    routeProgress.value + (0.86 - routeProgress.value) * 0.22
                );
            }
        }, 160);
    }, 120);
};

const finishRouteProgress = () => {
    if (routeProgressDelayTimer !== null) {
        clearRouteProgressTimers();
        routeProgressVisible.value = false;
        routeProgress.value = 0;
        return;
    }
    if (!routeProgressVisible.value) return;
    if (routeProgressTrickleTimer !== null) {
        window.clearInterval(routeProgressTrickleTimer);
        routeProgressTrickleTimer = null;
    }
    routeProgressFinishing.value = true;
    routeProgress.value = 1;
    routeProgressHideTimer = window.setTimeout(
        () => {
            routeProgressHideTimer = null;
            routeProgressVisible.value = false;
            routeProgressFinishing.value = false;
            routeProgress.value = 0;
        },
        reducedMotion.value ? 0 : 200
    );
};

const removeBeforeEachGuard = router.beforeEach((to, from) => {
    if (to.fullPath !== from.fullPath) startRouteProgress();
});
const removeAfterEachGuard = router.afterEach(() => {
    finishRouteProgress();
});
const removeErrorHandler = router.onError(() => {
    finishRouteProgress();
});
onBeforeUnmount(() => {
    clearRouteProgressTimers();
    removeBeforeEachGuard();
    removeAfterEachGuard();
    removeErrorHandler();
});
const trackingConsentMounted = ref(trackingConsent.value === 'unset');
const trackingConsentBlocking = ref(trackingConsent.value === 'unset');
watch(trackingConsent, value => {
    if (value === 'unset') {
        trackingConsentMounted.value = true;
    } else {
        trackingConsentBlocking.value = false;
    }
});
const {
    release: whatsNewRelease,
    state: whatsNewState,
    canShowCornerPill,
    syncRemoteDismissedReleaseId
} = useWhatsNew();
const whatsNewPromptVisible = ref(false);
const featureTryPromptVisible = ref(false);
const cdnSwitchPromptVisible = ref(false);
let syncingWhatsNewDismissal = false;
watch(
    [
        () => currentAuth.value?.registeredUser?.dismissedWhatsNewReleaseId ?? null,
        () => isAuthenticated.value
    ],
    ([remoteDismissedId, authed]) => {
        syncRemoteDismissedReleaseId(remoteDismissedId);
        if (
            authed &&
            !syncingWhatsNewDismissal &&
            whatsNewState.value.dismissedEntryReleaseId === whatsNewRelease.id &&
            remoteDismissedId !== whatsNewRelease.id &&
            currentAuth.value?.registeredUser
        ) {
            syncingWhatsNewDismissal = true;
            void dismissWhatsNewRelease(whatsNewRelease.id)
                .then(res => {
                    if (res.code === 200 && currentAuth.value?.registeredUser) {
                        currentAuth.value.registeredUser.dismissedWhatsNewReleaseId =
                            whatsNewRelease.id;
                        syncRemoteDismissedReleaseId(whatsNewRelease.id);
                    }
                })
                .catch(() => {})
                .finally(() => {
                    syncingWhatsNewDismissal = false;
                });
        }
    },
    { immediate: true }
);
const whatsNewPromptBlocked = computed(
    () =>
        trackingConsentBlocking.value ||
        isMobile.value ||
        themeEditorOpen.value ||
        whatsNewDrawerOpen.value
);
const featureTryPromptBlocked = computed(
    () =>
        trackingConsentBlocking.value ||
        whatsNewPromptVisible.value ||
        (canShowCornerPill.value && !whatsNewPromptBlocked.value) ||
        themeEditorOpen.value ||
        whatsNewDrawerOpen.value
);
const cdnSwitchPromptBlocked = computed(
    () =>
        trackingConsentBlocking.value ||
        whatsNewPromptVisible.value ||
        featureTryPromptVisible.value ||
        (canShowCornerPill.value && !whatsNewPromptBlocked.value) ||
        themeEditorOpen.value ||
        whatsNewDrawerOpen.value
);
const starPromptBlocked = computed(
    () =>
        trackingConsentBlocking.value ||
        whatsNewPromptVisible.value ||
        featureTryPromptVisible.value ||
        cdnSwitchPromptVisible.value ||
        (canShowCornerPill.value && !whatsNewPromptBlocked.value)
);
const sidebarLogoNavEnabledStorage = useLocalStorage<boolean>(SIDEBAR_LOGO_NAV_STORAGE_KEY, true);
const sidebarLogoNavEnabled = computed(() => sidebarLogoNavEnabledStorage.value ?? true);
provide('sidebarLogoNavEnabled', sidebarLogoNavEnabledStorage);

const isDesktopOverlayOpen = computed(
    () => !isMobile.value && !isWideDesktop.value && overlayExpanded.value
);
const effectiveDesktopCollapsed = computed(() =>
    isWideDesktop.value ? sidebarCollapsed.value : !overlayExpanded.value
);
const desktopReservedWidth = computed(() => {
    if (isMobile.value) return '0px';
    if (isWideDesktop.value) return sidebarCollapsed.value ? '64px' : '220px';
    return '64px';
});

const handleMediaChange = () => {
    const nextMobile = mobileMedia.matches;
    const nextWideDesktop = wideDesktopMedia.matches;
    isMobile.value = nextMobile;
    isWideDesktop.value = nextWideDesktop;
    if (nextMobile) {
        overlayExpanded.value = false;
    } else {
        mobileDrawerOpen.value = false;
    }
    if (nextWideDesktop) {
        overlayExpanded.value = false;
    }
};
const handleColorSchemeChange = (event: MediaQueryListEvent) => {
    systemPrefersDark.value = event.matches;
};

let lastPointerPoint: { x: number; y: number; time: number } | null = null;
const handlePointerDown = (event: PointerEvent) => {
    lastPointerPoint = {
        x: event.clientX,
        y: event.clientY,
        time: performance.now()
    };
};

mobileMedia.addEventListener('change', handleMediaChange);
wideDesktopMedia.addEventListener('change', handleMediaChange);
colorSchemeMedia.addEventListener('change', handleColorSchemeChange);
window.addEventListener('pointerdown', handlePointerDown, { passive: true });
onBeforeUnmount(() => {
    mobileMedia.removeEventListener('change', handleMediaChange);
    wideDesktopMedia.removeEventListener('change', handleMediaChange);
    colorSchemeMedia.removeEventListener('change', handleColorSchemeChange);
    window.removeEventListener('pointerdown', handlePointerDown);
    if (sidebarScrollResetTimer !== null) {
        window.clearTimeout(sidebarScrollResetTimer);
        sidebarScrollResetTimer = null;
    }
});

let pendingSidebarScrollTop = false;
let sidebarScrollResetTimer: number | null = null;

const clearPendingSidebarScrollTop = () => {
    pendingSidebarScrollTop = false;
    if (sidebarScrollResetTimer !== null) {
        window.clearTimeout(sidebarScrollResetTimer);
        sidebarScrollResetTimer = null;
    }
};

const scrollPageToTop = () => {
    appMainRef.value?.scrollTo({ top: 0, behavior: 'instant' });
    const containers = document.querySelectorAll<HTMLElement>(
        '.app-main .n-scrollbar-container, .app-main .n-layout-scroll-container, .page-scroll-container'
    );
    for (const container of containers) {
        if (container.scrollTop !== 0) {
            container.scrollTo({ top: 0, behavior: 'instant' });
        }
    }
    if (window.scrollY !== 0) {
        window.scrollTo({ top: 0, behavior: 'instant' });
    }
};

const markSidebarNavigate = () => {
    pendingSidebarScrollTop = true;
    if (sidebarScrollResetTimer !== null) {
        window.clearTimeout(sidebarScrollResetTimer);
    }
    sidebarScrollResetTimer = window.setTimeout(() => {
        sidebarScrollResetTimer = null;
        pendingSidebarScrollTop = false;
    }, 4000);
};

watch(
    () => route.fullPath,
    (newFullPath, oldFullPath) => {
        mobileDrawerOpen.value = false;
        overlayExpanded.value = false;
        if (pendingSidebarScrollTop) {
            clearPendingSidebarScrollTop();
            if (newFullPath !== oldFullPath) {
                void nextTick(() => {
                    scrollPageToTop();
                });
            }
        }
    }
);

const handleDesktopToggle = () => {
    if (isMobile.value) return;
    if (isWideDesktop.value) {
        sidebarCollapsed.value = !sidebarCollapsed.value;
    } else {
        overlayExpanded.value = !overlayExpanded.value;
    }
};

const handleDesktopNavigate = () => {
    if (overlayExpanded.value) overlayExpanded.value = false;
    markSidebarNavigate();
};

const handleMobileNavigate = () => {
    mobileDrawerOpen.value = false;
    markSidebarNavigate();
};

const openThemeEditor = () => {
    themeEditorMounted.value = true;
    themeEditorOpen.value = true;
};

const openWhatsNewDrawer = () => {
    whatsNewDrawerMounted.value = true;
    whatsNewDrawerOpen.value = true;
};

const openBookmarksDrawer = () => {
    bookmarksDrawerMounted.value = true;
    bookmarksDrawerOpen.value = true;
};

const openNotifications = () => {
    if (!isAuthenticated.value) return;
    if (notificationCenterRef.value?.openDrawer) {
        notificationCenterRef.value.openDrawer();
    } else {
        pendingNotificationsOpen.value = true;
    }
};

const getPageScrollElement = () =>
    document.querySelector<HTMLElement>(
        '.app-main .n-scrollbar-container, .app-main > .n-layout-scroll-container, .page-scroll-container'
    ) ?? document.documentElement;
const handleBackTopClick = (event: MouseEvent) => {
    if (!reducedMotion.value) return;
    // BackTop hardcodes smooth scrolling, so capture reduced-motion clicks before its handler.
    event.stopImmediatePropagation();
    getPageScrollElement().scrollTo({ top: 0, behavior: 'instant' });
};

const isEditableTarget = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    if (target.closest('.cm-editor')) return true;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
};

const focusOrNavigateSearch = () => {
    const existingInput = document.querySelector<HTMLInputElement>(
        '.search-stage input, .search-bar input, .search-input input, input[type="search"]'
    );
    if (existingInput && existingInput.offsetParent !== null) {
        existingInput.focus();
        existingInput.select();
        return;
    }
    void router.push('/search');
};

const handleGlobalKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
        if (mobileDrawerOpen.value) mobileDrawerOpen.value = false;
        if (overlayExpanded.value) overlayExpanded.value = false;
        return;
    }

    if (isEditableTarget(event.target)) return;

    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'b') {
        if (!isMobile.value) {
            event.preventDefault();
            handleDesktopToggle();
        }
        return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (event.key === '[' && !isMobile.value) {
        event.preventDefault();
        handleDesktopToggle();
    } else if (event.key === '/') {
        event.preventDefault();
        focusOrNavigateSearch();
    }
};
window.addEventListener('keydown', handleGlobalKeydown);
onBeforeUnmount(() => window.removeEventListener('keydown', handleGlobalKeydown));

const canShowAdminMenu = computed(() => hasRole(currentRole.value, UserRole.MODERATOR));
const loadedPresets = shallowRef<Record<UiThemePresetName, UiThemePreset> | null>(null);
let presetsLoadPromise: Promise<Record<UiThemePresetName, UiThemePreset>> | null = null;
const ensureAllPresetsLoaded = (): Promise<Record<UiThemePresetName, UiThemePreset>> => {
    if (loadedPresets.value) return Promise.resolve(loadedPresets.value);
    presetsLoadPromise ??= import('@/styles/theme/presets.ts')
        .then(mod => {
            loadedPresets.value = mod.presets;
            return mod.presets;
        })
        .catch(err => {
            presetsLoadPromise = null;
            throw err;
        });
    return presetsLoadPromise;
};
const resolveThemeBase = (presetName: UiThemePresetName, mode: UiThemeMode): UiThemeVars => {
    const scheme = resolveEffectiveColorScheme(mode, systemPrefersDark.value);
    if (presetName === 'default') {
        return { ...DEFAULT_THEME_PRESET[scheme] };
    }
    const allPresets = loadedPresets.value;
    if (allPresets) {
        return { ...allPresets[presetName][scheme] };
    }
    return { ...DEFAULT_THEME_PRESET[scheme] };
};

const applyUserOverrides = (base: UiThemeVars, stored: Partial<UiThemeVars> | null): UiThemeVars =>
    stored ? { ...base, ...stored } : base;

const themePresetStorage = useLocalStorage<string>(THEME_PRESET_STORAGE_KEY, 'default');
const themeModeStorage = useLocalStorage<string | null>(THEME_MODE_STORAGE_KEY, null);
const themeStorage = useLocalStorage<Partial<UiThemeVars> | null>(THEME_STORAGE_KEY, null);

const hadStoredThemeMode = themeModeStorage.value !== null;
const initialThemeSelection = resolveStoredThemeSelection(
    themePresetStorage.value,
    themeModeStorage.value
);
if (
    shouldClearLegacyThemeOverrides(
        themePresetStorage.value,
        hadStoredThemeMode,
        resolveEffectiveColorScheme(initialThemeSelection.mode, systemPrefersDark.value)
    )
) {
    themeStorage.value = null;
}
if (themePresetStorage.value !== initialThemeSelection.preset) {
    themePresetStorage.value = initialThemeSelection.preset;
}
if (themeModeStorage.value !== initialThemeSelection.mode) {
    themeModeStorage.value = initialThemeSelection.mode;
}
const uiThemePreset = ref<UiThemePresetName>(initialThemeSelection.preset);
const uiThemeMode = ref<UiThemeMode>(initialThemeSelection.mode);
const effectiveColorScheme = computed(() =>
    resolveEffectiveColorScheme(uiThemeMode.value, systemPrefersDark.value)
);
const uiThemeVars = ref<UiThemeVars>(
    applyUserOverrides(resolveThemeBase(uiThemePreset.value, uiThemeMode.value), themeStorage.value)
);
// Tracks user-initiated theme changes so async preset loads never overwrite newer edits.
let themeActionRevision = 0;
let initialThemeVarsModified = false;
if (uiThemePreset.value !== 'default') {
    const startRevision = themeActionRevision;
    void ensureAllPresetsLoaded()
        .then(() => {
            if (themeActionRevision !== startRevision || initialThemeVarsModified) return;
            uiThemeVars.value = applyUserOverrides(
                resolveThemeBase(uiThemePreset.value, uiThemeMode.value),
                themeStorage.value
            );
        })
        .catch(() => {});
}
const { surfaceStyle } = useSurfaceStyle();
const { grayscaleEnabled } = useGrayscaleMode();
const appliedPreset = ref<UiThemePresetName>(uiThemePreset.value);
const appliedGrayscale = ref(grayscaleEnabled.value);
const effectiveThemeVars = computed<UiThemeVars>(() => {
    const presetBase = resolveThemeBase(appliedPreset.value, uiThemeMode.value);
    const base = appliedGrayscale.value
        ? resolveMonochromeThemeVars(effectiveColorScheme.value, presetBase, uiThemeVars.value)
        : uiThemeVars.value;
    if (surfaceStyle.value !== 'flat') {
        return base;
    }

    return {
        ...base,
        bodyGradientStart: base.cardColor,
        bodyGradientEnd: base.cardColor,
        translucentCardColor: base.cardColor,
        cardShadow: 'none',
        elevatedShadow: appliedGrayscale.value
            ? '0 2px 8px rgba(0, 0, 0, 0.1)'
            : '0 2px 8px rgba(15, 23, 42, 0.08)',
        cardRadius: '6px'
    };
});
const isDarkTheme = computed(() => effectiveColorScheme.value === 'dark');
const primaryForeground = computed(() =>
    appliedGrayscale.value && isDarkTheme.value ? '#111111' : '#ffffff'
);
const naiveTheme = computed(() => (isDarkTheme.value ? darkTheme : null));
provide(uiThemeKey, effectiveThemeVars);
provide(uiThemeRawKey, uiThemeVars);
provide(uiThemeModeKey, uiThemeMode);
provide(uiThemePresetKey, uiThemePreset);
watch(authToken, () => void ensureCurrentAuth(), { immediate: true });

let themePersistTimer: number | null = null;

const persistThemeDiff = (newVal: UiThemeVars) => {
    if (uiThemePreset.value !== 'default' && !loadedPresets.value) {
        void ensureAllPresetsLoaded()
            .then(() => persistThemeDiff(uiThemeVars.value))
            .catch(() => {});
        return;
    }
    const base = resolveThemeBase(uiThemePreset.value, uiThemeMode.value);
    const diffs: Record<string, unknown> = {};
    for (const key of Object.keys(newVal) as Array<keyof UiThemeVars>) {
        if (newVal[key] !== base[key]) {
            diffs[key] = newVal[key];
        }
    }
    const keys = Object.keys(diffs);
    if (keys.length === 0) {
        themeStorage.value = null;
    } else {
        themeStorage.value = diffs as Partial<UiThemeVars>;
    }
};

watch(
    uiThemeVars,
    newVal => {
        initialThemeVarsModified = true;
        if (themePersistTimer !== null) {
            window.clearTimeout(themePersistTimer);
        }
        // Defer diff + localStorage serialization off the theme-transition snapshot frame.
        themePersistTimer = window.setTimeout(() => {
            themePersistTimer = null;
            persistThemeDiff(newVal);
        }, 120);
    },
    { deep: true }
);

onBeforeUnmount(() => {
    if (themePersistTimer !== null) {
        window.clearTimeout(themePersistTimer);
        themePersistTimer = null;
    }
});

interface ViewTransitionHandle {
    ready?: Promise<void>;
    finished?: Promise<void>;
}

const prefersLightweightThemeTransition = () =>
    window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 768;

const applyThemeWithTransition = (update: () => void) => {
    const startViewTransition = (
        document as Document & {
            startViewTransition?: (callback: () => void | Promise<void>) => ViewTransitionHandle;
        }
    ).startViewTransition;

    if (
        typeof startViewTransition !== 'function' ||
        reducedMotion.value ||
        document.visibilityState !== 'visible'
    ) {
        update();
        return;
    }

    const root = document.documentElement;
    const lightweight = prefersLightweightThemeTransition();
    const now = performance.now();
    const x =
        lastPointerPoint && now - lastPointerPoint.time <= 1200
            ? lastPointerPoint.x
            : window.innerWidth / 2;
    const y = lastPointerPoint && now - lastPointerPoint.time <= 1200 ? lastPointerPoint.y : 0;
    const endRadius = lightweight
        ? 0
        : Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

    try {
        root.classList.add('is-theme-transitioning');
        const transition = startViewTransition.call(document, async () => {
            update();
            await nextTick();
        });
        if (transition?.ready) {
            void transition.ready
                .then(() => {
                    if (lightweight) {
                        // Coarse/mobile GPUs rasterize full-screen clip-path masks poorly; use compositor opacity instead.
                        root.animate(
                            { opacity: [0, 1] },
                            {
                                duration: 340,
                                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                                pseudoElement: '::view-transition-new(root)'
                            }
                        );
                        return;
                    }
                    root.animate(
                        {
                            clipPath: [
                                `circle(0px at ${x}px ${y}px)`,
                                `circle(${endRadius}px at ${x}px ${y}px)`
                            ]
                        },
                        {
                            duration: 820,
                            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                            pseudoElement: '::view-transition-new(root)'
                        }
                    );
                })
                .catch(() => {});
        }
        if (transition?.finished) {
            void transition.finished.finally(() => {
                root.classList.remove('is-theme-transitioning');
            });
        } else {
            root.classList.remove('is-theme-transitioning');
        }
    } catch {
        root.classList.remove('is-theme-transitioning');
        update();
    }
};

let revertingPreset = false;
watch(uiThemePreset, async newPreset => {
    if (revertingPreset) {
        revertingPreset = false;
        return;
    }
    const revision = ++themeActionRevision;
    if (newPreset !== 'default' && !loadedPresets.value) {
        try {
            await ensureAllPresetsLoaded();
        } catch {
            if (uiThemePreset.value === newPreset && appliedPreset.value !== newPreset) {
                revertingPreset = true;
                uiThemePreset.value = appliedPreset.value;
            }
            return;
        }
        if (revision !== themeActionRevision || uiThemePreset.value !== newPreset) return;
    }
    applyThemeWithTransition(() => {
        appliedPreset.value = newPreset;
        themePresetStorage.value = newPreset;
        themeStorage.value = null;
        uiThemeVars.value = resolveThemeBase(newPreset, uiThemeMode.value);
    });
});

watch(uiThemeMode, async newMode => {
    const revision = ++themeActionRevision;
    if (uiThemePreset.value !== 'default' && !loadedPresets.value) {
        try {
            await ensureAllPresetsLoaded();
        } catch {
            // Fall through to resolveThemeBase (default preset fallback) so theme vars match the new scheme.
        }
        if (revision !== themeActionRevision || uiThemeMode.value !== newMode) return;
    }
    applyThemeWithTransition(() => {
        themeModeStorage.value = newMode;
        themeStorage.value = null;
        uiThemeVars.value = resolveThemeBase(uiThemePreset.value, newMode);
    });
});

watch(grayscaleEnabled, next => {
    applyThemeWithTransition(() => {
        appliedGrayscale.value = next;
        applyGrayscaleToDocument(next);
    });
});

watch(systemPrefersDark, async () => {
    if (uiThemeMode.value !== 'auto') return;
    const revision = ++themeActionRevision;
    if (uiThemePreset.value !== 'default' && !loadedPresets.value) {
        try {
            await ensureAllPresetsLoaded();
        } catch {
            // Fall through to resolveThemeBase (default preset fallback) so theme vars match the new scheme.
        }
        if (revision !== themeActionRevision || uiThemeMode.value !== 'auto') return;
    }
    applyThemeWithTransition(() => {
        themeStorage.value = null;
        uiThemeVars.value = resolveThemeBase(uiThemePreset.value, 'auto');
    });
});

const themeOverrides = computed<GlobalThemeOverrides>(() => {
    const vars = effectiveThemeVars.value;

    return {
        common: {
            fontFamily: 'var(--ui-font-family)',
            fontFamilyMono: 'var(--ui-font-family-mono)',
            borderRadius: vars.cardRadius,
            bodyColor: vars.bodyColor,
            primaryColor: vars.primaryColor,
            primaryColorHover: vars.primaryColorHover,
            primaryColorPressed: vars.primaryColorPressed,
            primaryColorSuppl: vars.primaryColorSuppl,
            infoColor: vars.infoColor,
            infoColorHover: mixThemeColor(vars.infoColor, 82, vars.cardColor),
            infoColorPressed: mixThemeColor(vars.infoColor, 82, '#000000'),
            infoColorSuppl: mixThemeColor(vars.infoColor, 35, vars.cardColor),
            successColor: vars.successColor,
            successColorHover: mixThemeColor(vars.successColor, 82, vars.cardColor),
            successColorPressed: mixThemeColor(vars.successColor, 82, '#000000'),
            successColorSuppl: mixThemeColor(vars.successColor, 35, vars.cardColor),
            warningColor: vars.warningColor,
            warningColorHover: mixThemeColor(vars.warningColor, 82, vars.cardColor),
            warningColorPressed: mixThemeColor(vars.warningColor, 82, '#000000'),
            warningColorSuppl: mixThemeColor(vars.warningColor, 35, vars.cardColor),
            errorColor: vars.errorColor,
            errorColorHover: mixThemeColor(vars.errorColor, 82, vars.cardColor),
            errorColorPressed: mixThemeColor(vars.errorColor, 82, '#000000'),
            errorColorSuppl: mixThemeColor(vars.errorColor, 35, vars.cardColor),
            cardColor: vars.cardColor,
            popoverColor: vars.cardColor,
            modalColor: vars.cardColor,
            textColor1: vars.textColor,
            textColor2: vars.secondaryTextColor,
            textColor3: vars.mutedTextColor,
            placeholderColor: vars.controlPlaceholderColor,
            dividerColor: vars.borderColor,
            borderColor: vars.controlBorderColor
        },
        Layout: {
            color: vars.bodyColor,
            siderColor: vars.cardColor
        },
        Card: {
            borderColor: surfaceStyle.value === 'flat' ? 'transparent' : vars.borderColor
        },
        Menu: {
            itemTextColorActive: vars.primaryColor,
            itemIconColorActive: vars.primaryColor,
            itemColorActive: vars.panelColor,
            itemColorActiveHover: vars.panelColor,
            itemColorHover: vars.panelColor,
            borderRadius: vars.cardRadius
        },
        Input: {
            color: vars.controlColor,
            colorFocus: vars.controlColorFocus,
            colorDisabled: vars.controlColorDisabled,
            textColor: vars.controlTextColor,
            textColorDisabled: vars.mutedTextColor,
            placeholderColor: vars.controlPlaceholderColor,
            placeholderColorDisabled: vars.mutedTextColor,
            border: `1px solid ${vars.controlBorderColor}`,
            borderHover: `1px solid ${vars.controlBorderHoverColor}`,
            borderFocus: `1px solid ${vars.controlBorderFocusColor}`,
            borderDisabled: `1px solid ${vars.borderColor}`,
            boxShadowFocus: vars.focusRingShadow,
            caretColor: vars.primaryColor,
            iconColor: vars.iconColor,
            iconColorHover: vars.primaryColorHover,
            iconColorPressed: vars.primaryColorPressed,
            suffixTextColor: vars.secondaryTextColor
        },
        InternalSelection: {
            color: vars.controlColor,
            colorActive: vars.controlColorFocus,
            colorDisabled: vars.controlColorDisabled,
            textColor: vars.controlTextColor,
            textColorDisabled: vars.mutedTextColor,
            placeholderColor: vars.controlPlaceholderColor,
            placeholderColorDisabled: vars.mutedTextColor,
            border: `1px solid ${vars.controlBorderColor}`,
            borderHover: `1px solid ${vars.controlBorderHoverColor}`,
            borderActive: `1px solid ${vars.controlBorderFocusColor}`,
            borderFocus: `1px solid ${vars.controlBorderFocusColor}`,
            boxShadowHover: 'none',
            boxShadowActive: vars.focusRingShadow,
            boxShadowFocus: vars.focusRingShadow,
            caretColor: vars.primaryColor,
            arrowColor: vars.iconColor,
            clearColor: vars.mutedTextColor,
            clearColorHover: vars.secondaryTextColor,
            clearColorPressed: vars.primaryColorPressed,
            peers: {
                Popover: {
                    color: vars.cardColor,
                    textColor: vars.textColor,
                    dividerColor: vars.borderColor,
                    boxShadow: vars.elevatedShadow
                }
            }
        },
        Select: {
            menuBoxShadow: vars.elevatedShadow,
            peers: {
                InternalSelection: {
                    color: vars.controlColor,
                    colorActive: vars.controlColorFocus,
                    textColor: vars.controlTextColor,
                    placeholderColor: vars.controlPlaceholderColor,
                    border: `1px solid ${vars.controlBorderColor}`,
                    borderHover: `1px solid ${vars.controlBorderHoverColor}`,
                    borderActive: `1px solid ${vars.controlBorderFocusColor}`,
                    borderFocus: `1px solid ${vars.controlBorderFocusColor}`,
                    boxShadowActive: vars.focusRingShadow,
                    boxShadowFocus: vars.focusRingShadow,
                    arrowColor: vars.iconColor
                },
                InternalSelectMenu: {
                    color: vars.cardColor,
                    optionTextColor: vars.textColor,
                    optionTextColorActive: vars.primaryColor,
                    optionColorPending: vars.panelColor,
                    optionColorActive: vars.panelColor,
                    optionColorActivePending: vars.panelColor,
                    actionDividerColor: vars.borderColor
                }
            }
        },
        Tag: {
            borderRadius: 'var(--ui-tag-radius)',
            closeBorderRadius: 'var(--ui-tag-radius)',
            border: `1px solid ${vars.borderColor}`,
            color: vars.controlTagColor,
            colorBordered: vars.controlTagColor,
            textColor: vars.controlTagTextColor,
            closeIconColor: vars.iconColor,
            closeIconColorHover: vars.primaryColorHover,
            closeIconColorPressed: vars.primaryColorPressed,
            borderPrimary: `1px solid ${mixThemeColor(vars.primaryColor, 34, 'transparent')}`,
            textColorPrimary: vars.primaryColor,
            colorPrimary: vars.panelColor,
            borderInfo: `1px solid ${mixThemeColor(vars.infoColor, 34, 'transparent')}`,
            textColorInfo: vars.infoColor,
            colorInfo: vars.alertInfoBackgroundColor,
            borderSuccess: `1px solid ${mixThemeColor(vars.successColor, 34, 'transparent')}`,
            textColorSuccess: vars.successColor,
            colorSuccess: vars.alertSuccessBackgroundColor,
            borderWarning: `1px solid ${mixThemeColor(vars.warningColor, 36, 'transparent')}`,
            textColorWarning: vars.warningColor,
            colorWarning: vars.alertWarningBackgroundColor,
            borderError: `1px solid ${mixThemeColor(vars.errorColor, 34, 'transparent')}`,
            textColorError: vars.errorColor,
            colorError: vars.alertErrorBackgroundColor
        },
        Button: {
            borderRadiusTiny: 'var(--ui-button-radius)',
            borderRadiusSmall: 'var(--ui-button-radius)',
            borderRadiusMedium: 'var(--ui-button-radius)',
            borderRadiusLarge: 'var(--ui-button-radius)',
            color: vars.controlColor,
            colorHover: vars.controlColorFocus,
            colorPressed: vars.panelColor,
            colorFocus: vars.controlColorFocus,
            colorDisabled: vars.controlColorDisabled,
            textColor: vars.controlTextColor,
            textColorHover: vars.primaryColorHover,
            textColorPressed: vars.primaryColorPressed,
            textColorFocus: vars.primaryColor,
            textColorDisabled: vars.mutedTextColor,
            border: `1px solid ${vars.controlBorderColor}`,
            borderHover: `1px solid ${vars.controlBorderHoverColor}`,
            borderPressed: `1px solid ${vars.controlBorderFocusColor}`,
            borderFocus: `1px solid ${vars.controlBorderFocusColor}`,
            borderDisabled: `1px solid ${vars.borderColor}`,
            rippleColor: vars.primaryColor,
            colorPrimary: vars.primaryColor,
            colorHoverPrimary: vars.primaryColorHover,
            colorPressedPrimary: vars.primaryColorPressed,
            colorFocusPrimary: vars.primaryColorHover,
            textColorPrimary: primaryForeground.value,
            textColorHoverPrimary: primaryForeground.value,
            textColorPressedPrimary: primaryForeground.value,
            textColorFocusPrimary: primaryForeground.value,
            borderPrimary: `1px solid ${vars.primaryColor}`,
            borderHoverPrimary: `1px solid ${vars.primaryColorHover}`,
            borderPressedPrimary: `1px solid ${vars.primaryColorPressed}`,
            borderFocusPrimary: `1px solid ${vars.primaryColorHover}`
        },
        BackTop: {
            color: vars.backTopColor,
            textColor: vars.backTopIconColor,
            iconColor: vars.backTopIconColor,
            iconColorHover: vars.backTopIconHoverColor,
            iconColorPressed: vars.primaryColorPressed,
            boxShadow: vars.elevatedShadow,
            boxShadowHover: vars.elevatedShadow,
            boxShadowPressed: vars.elevatedShadow,
            borderRadius: vars.pillRadius
        },
        Alert: {
            color: vars.panelColor,
            colorInfo: vars.alertInfoBackgroundColor,
            colorSuccess: vars.alertSuccessBackgroundColor,
            colorWarning: vars.alertWarningBackgroundColor,
            colorError: vars.alertErrorBackgroundColor,
            border: `1px solid ${vars.borderColor}`,
            borderInfo: `1px solid ${vars.infoColor}`,
            borderSuccess: `1px solid ${vars.successColor}`,
            borderWarning: `1px solid ${vars.warningColor}`,
            borderError: `1px solid ${vars.errorColor}`,
            titleTextColor: vars.cardTitleColor,
            titleTextColorInfo: vars.cardTitleColor,
            titleTextColorSuccess: vars.cardTitleColor,
            titleTextColorWarning: vars.cardTitleColor,
            titleTextColorError: vars.cardTitleColor,
            contentTextColor: vars.textColor,
            contentTextColorInfo: vars.textColor,
            contentTextColorSuccess: vars.textColor,
            contentTextColorWarning: vars.textColor,
            contentTextColorError: vars.textColor,
            closeIconColor: vars.iconColor,
            closeIconColorInfo: vars.iconColor,
            closeIconColorSuccess: vars.iconColor,
            closeIconColorWarning: vars.iconColor,
            closeIconColorError: vars.iconColor,
            iconColor: vars.primaryColor,
            iconColorInfo: vars.infoColor,
            iconColorSuccess: vars.successColor,
            iconColorWarning: vars.warningColor,
            iconColorError: vars.errorColor
        },
        Radio: {
            buttonTextColor: vars.secondaryTextColor,
            buttonTextColorHover: vars.textColor,
            buttonTextColorActive: primaryForeground.value,
            buttonColorActive: vars.primaryColor,
            buttonBorderColorActive: vars.primaryColor
        },
        Dialog: {
            color: vars.cardColor,
            textColor: vars.textColor,
            titleTextColor: vars.cardTitleColor,
            iconColor: vars.primaryColor,
            iconColorInfo: vars.infoColor,
            iconColorSuccess: vars.successColor,
            iconColorWarning: vars.warningColor,
            iconColorError: vars.errorColor,
            closeIconColor: vars.iconColor,
            closeIconColorHover: vars.primaryColorHover,
            closeIconColorPressed: vars.primaryColorPressed,
            boxShadow: vars.elevatedShadow,
            borderRadius: vars.cardRadius
        },
        Pagination: {
            itemColor: vars.controlColor,
            itemColorHover: vars.controlColorFocus,
            itemColorPressed: vars.panelColor,
            itemColorActive: vars.primaryColor,
            itemColorActiveHover: vars.primaryColorHover,
            itemColorDisabled: vars.controlColorDisabled,
            itemTextColor: vars.controlTextColor,
            itemTextColorHover: vars.primaryColorHover,
            itemTextColorPressed: vars.primaryColorPressed,
            itemTextColorActive: primaryForeground.value,
            itemTextColorDisabled: vars.mutedTextColor,
            itemBorder: `1px solid ${vars.controlBorderColor}`,
            itemBorderHover: `1px solid ${vars.controlBorderHoverColor}`,
            itemBorderPressed: `1px solid ${vars.controlBorderFocusColor}`,
            itemBorderActive: `1px solid ${vars.primaryColor}`,
            itemBorderDisabled: `1px solid ${vars.borderColor}`,
            buttonColorHover: vars.controlColorFocus,
            buttonColorPressed: vars.panelColor,
            buttonColorDisabled: vars.controlColorDisabled,
            buttonIconColor: vars.iconColor,
            buttonIconColorHover: vars.primaryColorHover,
            buttonIconColorPressed: vars.primaryColorPressed,
            buttonIconColorDisabled: vars.mutedTextColor
        },
        Slider: {
            railColor: vars.sliderRailColor,
            railColorHover: vars.sliderRailHoverColor,
            fillColor: vars.sliderFillColor,
            fillColorHover: vars.sliderFillHoverColor,
            handleColor: vars.sliderHandleColor,
            handleBoxShadow: `0 0 0 1px ${vars.controlBorderColor}`,
            handleBoxShadowHover: `0 0 0 1px ${vars.controlBorderHoverColor}`,
            handleBoxShadowActive: `0 0 0 1px ${vars.controlBorderFocusColor}`,
            handleBoxShadowFocus: vars.focusRingShadow,
            dotColor: vars.controlColor,
            dotColorModal: vars.controlColor,
            dotColorPopover: vars.controlColor,
            dotBorder: `1px solid ${vars.controlBorderColor}`,
            dotBorderActive: `1px solid ${vars.sliderFillColor}`,
            indicatorColor: vars.cardColor,
            indicatorTextColor: vars.textColor,
            indicatorBoxShadow: vars.elevatedShadow,
            indicatorBorderRadius: vars.cardRadius
        },
        Message: {
            color: vars.cardColor,
            colorInfo: vars.cardColor,
            colorSuccess: vars.cardColor,
            colorError: vars.cardColor,
            colorWarning: vars.cardColor,
            colorLoading: vars.cardColor,
            textColor: vars.textColor,
            textColorInfo: vars.textColor,
            textColorSuccess: vars.textColor,
            textColorError: vars.textColor,
            textColorWarning: vars.textColor,
            textColorLoading: vars.textColor,
            iconColor: vars.primaryColor,
            iconColorInfo: vars.infoColor,
            iconColorSuccess: vars.successColor,
            iconColorWarning: vars.warningColor,
            iconColorError: vars.errorColor,
            iconColorLoading: vars.primaryColor,
            loadingColor: vars.primaryColor,
            border: `1px solid ${vars.borderColor}`,
            boxShadow: vars.elevatedShadow,
            boxShadowInfo: vars.elevatedShadow,
            boxShadowSuccess: vars.elevatedShadow,
            boxShadowError: vars.elevatedShadow,
            boxShadowWarning: vars.elevatedShadow,
            boxShadowLoading: vars.elevatedShadow
        },
        Skeleton: {
            color: vars.panelColor,
            colorEnd: vars.controlColorDisabled,
            borderRadius: vars.cardRadius
        },
        Spin: {
            color: vars.primaryColor,
            textColor: vars.textColor
        },
        Space: {
            gapSmall: '8px 8px',
            gapMedium: '12px 12px',
            gapLarge: '16px 16px'
        },
        Statistic: {
            labelTextColor: vars.secondaryTextColor,
            valueTextColor: vars.textColor,
            valuePrefixTextColor: vars.textColor,
            valueSuffixTextColor: vars.secondaryTextColor
        },
        DataTable: {
            thColor: vars.tableHeaderColor,
            thTextColor: vars.secondaryTextColor,
            tdColor: vars.cardColor,
            tdColorHover: vars.panelColor,
            tdTextColor: vars.textColor,
            borderColor: vars.borderColor
        }
    };
});

const themeCssVars = computed(() => {
    const vars = effectiveThemeVars.value;
    return {
        '--ui-body-color': vars.bodyColor,
        '--ui-body-gradient-start': vars.bodyGradientStart,
        '--ui-body-gradient-end': vars.bodyGradientEnd,
        '--ui-primary-color': vars.primaryColor,
        '--ui-primary-color-hover': vars.primaryColorHover,
        '--ui-primary-color-pressed': vars.primaryColorPressed,
        '--ui-primary-color-suppl': vars.primaryColorSuppl,
        '--ui-primary-foreground': primaryForeground.value,
        '--ui-card-color': vars.cardColor,
        '--ui-translucent-card-color': vars.translucentCardColor,
        '--ui-card-title-color': vars.cardTitleColor,
        '--ui-text-color': vars.textColor,
        '--ui-secondary-text-color': vars.secondaryTextColor,
        '--ui-muted-text-color': vars.mutedTextColor,
        '--ui-border-color': vars.borderColor,
        '--ui-panel-color': vars.panelColor,
        '--ui-control-color': vars.controlColor,
        '--ui-control-color-focus': vars.controlColorFocus,
        '--ui-control-color-disabled': vars.controlColorDisabled,
        '--ui-control-text-color': vars.controlTextColor,
        '--ui-control-placeholder-color': vars.controlPlaceholderColor,
        '--ui-control-border-color': vars.controlBorderColor,
        '--ui-control-border-hover-color': vars.controlBorderHoverColor,
        '--ui-control-border-focus-color': vars.controlBorderFocusColor,
        '--ui-control-tag-color': vars.controlTagColor,
        '--ui-control-tag-text-color': vars.controlTagTextColor,
        '--ui-slider-rail-color': vars.sliderRailColor,
        '--ui-slider-rail-hover-color': vars.sliderRailHoverColor,
        '--ui-slider-fill-color': vars.sliderFillColor,
        '--ui-slider-fill-hover-color': vars.sliderFillHoverColor,
        '--ui-slider-handle-color': vars.sliderHandleColor,
        '--ui-back-top-color': vars.backTopColor,
        '--ui-back-top-hover-color': vars.backTopHoverColor,
        '--ui-back-top-icon-color': vars.backTopIconColor,
        '--ui-back-top-icon-hover-color': vars.backTopIconHoverColor,
        '--ui-code-background-color': vars.codeBackgroundColor,
        '--ui-code-text-color': vars.codeTextColor,
        '--ui-code-theme': vars.codeTheme,
        '--ui-inline-code-background-color': vars.inlineCodeBackgroundColor,
        '--ui-inline-code-text-color': vars.inlineCodeTextColor,
        '--ui-mark-background-color': vars.markBackgroundColor,
        '--ui-table-header-color': vars.tableHeaderColor,
        '--ui-scrollbar-track-color': vars.scrollbarTrackColor,
        '--ui-scrollbar-thumb-color': vars.scrollbarThumbColor,
        '--ui-copy-button-background-color': vars.copyButtonBackgroundColor,
        '--ui-copy-button-text-color': vars.copyButtonTextColor,
        '--ui-footer-text-color': vars.footerTextColor,
        '--ui-link-color': vars.linkColor,
        '--ui-link-hover-color': vars.linkHoverColor,
        '--ui-info-color': vars.infoColor,
        '--ui-success-color': vars.successColor,
        '--ui-warning-color': vars.warningColor,
        '--ui-error-color': vars.errorColor,
        '--ui-alert-info-background-color': vars.alertInfoBackgroundColor,
        '--ui-alert-success-background-color': vars.alertSuccessBackgroundColor,
        '--ui-alert-warning-background-color': vars.alertWarningBackgroundColor,
        '--ui-alert-error-background-color': vars.alertErrorBackgroundColor,
        '--ui-orange-color': vars.orangeColor,
        '--ui-cyan-color': vars.cyanColor,
        '--ui-muted-accent-color': vars.mutedAccentColor,
        '--ui-card-shadow': vars.cardShadow,
        '--ui-elevated-shadow': vars.elevatedShadow,
        '--ui-focus-ring-shadow': vars.focusRingShadow,
        '--ui-card-radius': vars.cardRadius,
        '--ui-pill-radius': vars.pillRadius,
        '--ui-icon-color': vars.iconColor,
        '--ui-user-red-color': vars.userRedColor,
        '--ui-user-orange-color': vars.userOrangeColor,
        '--ui-user-purple-color': vars.userPurpleColor,
        '--ui-user-green-color': vars.userGreenColor,
        '--ui-user-blue-color': vars.userBlueColor,
        '--ui-user-gray-color': vars.userGrayColor,
        '--ui-user-cheater-color': vars.userCheaterColor,
        '--ui-prize-green-color': vars.prizeGreenColor,
        '--ui-prize-blue-color': vars.prizeBlueColor,
        '--ui-prize-gold-color': vars.prizeGoldColor,
        '--ui-category-personal-color': vars.categoryPersonalColor,
        '--ui-category-solution-color': vars.categorySolutionColor,
        '--ui-category-tech-color': vars.categoryTechColor,
        '--ui-category-algorithm-color': vars.categoryAlgorithmColor,
        '--ui-category-life-color': vars.categoryLifeColor,
        '--ui-category-study-color': vars.categoryStudyColor,
        '--ui-category-fun-color': vars.categoryFunColor,
        '--ui-category-chat-color': vars.categoryChatColor,
        '--ui-category-unknown-color': vars.categoryUnknownColor
    };
});

watch(
    [themeCssVars, isDarkTheme],
    ([vars, dark]) => {
        Object.entries(vars).forEach(([key, value]) => {
            document.documentElement.style.setProperty(key, value);
        });
        document.documentElement.dataset.uiCodeTheme = effectiveThemeVars.value.codeTheme;
        document.documentElement.dataset.uiColorScheme = dark ? 'dark' : 'light';
        document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    },
    { immediate: true }
);

watch(
    desktopReservedWidth,
    width => {
        document.documentElement.style.setProperty('--ui-sider-current-width', width);
    },
    { immediate: true }
);

let sidebarDiscreteDialog: ReturnType<typeof createDiscreteApi<'dialog'>> | null = null;
const getSidebarDialog = () => {
    if (!sidebarDiscreteDialog) {
        sidebarDiscreteDialog = createDiscreteApi(['dialog'], {
            configProviderProps: computed(() => ({
                theme: naiveTheme.value,
                locale: zhCN,
                dateLocale: dateZhCN,
                themeOverrides: themeOverrides.value
            }))
        });
    }
    return sidebarDiscreteDialog.dialog;
};
onBeforeUnmount(() => {
    sidebarDiscreteDialog?.unmount();
    sidebarDiscreteDialog = null;
});

const openPaintboardDialog = () => {
    getSidebarDialog().info({
        title: '冬日绘板',
        content: () =>
            h('span', [
                '活动尚未开始，',
                h(
                    'a',
                    {
                        href: PAINTBOARD_ANNOUNCEMENT_URL,
                        target: '_blank',
                        rel: 'noopener noreferrer',
                        style: { color: 'var(--ui-link-color)' }
                    },
                    '有关公告'
                ),
                '请点击前往查看，敬请期待。'
            ]),
        positiveText: '查看公告',
        negativeText: '取消',
        onPositiveClick: () => {
            window.open(PAINTBOARD_ANNOUNCEMENT_URL, '_blank', 'noopener,noreferrer');
        }
    });
};
</script>

<style scoped>
.app-shell {
    position: relative;
    height: 100dvh;
    overflow: hidden;
    padding-left: var(--ui-sider-current-width, 220px);
    box-sizing: border-box;
    transition: padding-left var(--ui-motion-slow) var(--ui-motion-ease-out);
}

.app-shell > :deep(.n-layout-scroll-container) {
    height: 100%;
    overflow: hidden;
}

.route-progress-bar {
    position: fixed;
    inset: 0 0 auto 0;
    z-index: 2000;
    height: 2px;
    background: var(--ui-primary-color);
    transform-origin: left center;
    opacity: 0;
    pointer-events: none;
    transition:
        transform var(--ui-motion-normal) var(--ui-motion-ease-out),
        opacity var(--ui-motion-fast) var(--ui-motion-ease-out);
}

.route-progress-bar.is-visible {
    opacity: 1;
}

.route-progress-bar.is-finishing {
    opacity: 0;
    transition:
        transform var(--ui-motion-fast) var(--ui-motion-ease-out),
        opacity var(--ui-motion-normal) var(--ui-motion-ease-in) 80ms;
}

.app-main {
    height: 100%;
    background-color: var(--ui-body-color);
    background-image: linear-gradient(
        180deg,
        var(--ui-body-gradient-start),
        var(--ui-body-gradient-end)
    );
}

.app-main :deep(.n-layout-scroll-container),
.app-main :deep(.n-layout-content) {
    background: transparent;
}

.app-main :deep(.n-layout-content),
.app-main :deep(.n-layout-content > .n-layout-scroll-container) {
    height: auto;
    overflow: visible;
}

.desktop-sider {
    position: fixed;
    inset: 0 auto 0 0;
    z-index: 1100;
    width: 220px;
    height: 100dvh;
    overflow: hidden;
    background: var(--ui-card-color);
    border-right: 1px solid var(--ui-border-color);
    box-sizing: border-box;
    transition:
        width var(--ui-motion-slow) var(--ui-motion-ease-out),
        box-shadow var(--ui-motion-slow) var(--ui-motion-ease-out);
}

.desktop-sider.is-collapsed {
    width: 64px;
}

.desktop-sider.is-overlay {
    z-index: 1200;
    box-shadow: var(--ui-elevated-shadow);
}

.sider-overlay-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1190;
    padding: 0;
    border: 0;
    background: rgb(0 0 0 / 28%);
    cursor: default;
    transition: opacity var(--ui-motion-fast) var(--ui-motion-ease);
}

.sider-backdrop-enter-from,
.sider-backdrop-leave-to {
    opacity: 0;
}
.app-footer {
    margin: var(--ui-page-padding) calc(-1 * var(--ui-page-padding))
        calc(-1 * var(--ui-page-padding));
    padding: var(--ui-space-4) var(--ui-space-10);
    background: var(--ui-translucent-card-color);
    color: var(--ui-footer-text-color);
    backdrop-filter: blur(16px);
}

.footer-grid {
    /* Preserve the former paragraph spacing after moving each row into its own grid item. */
    row-gap: 1em !important;
    padding-block: 1em;
}

.footer-element {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    min-width: 0;
    margin: 0;
}
.footer-element.right-aligned {
    justify-content: flex-end;
}
.footer-element > :nth-child(2) {
    margin-left: 8px;
}
.footer-element > a > :nth-child(2) {
    margin-left: 8px;
}
.footer-link {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    min-width: 0;
}
.footer-element span,
.footer-link span {
    min-width: 0;
    overflow-wrap: anywhere;
}
.footer-link,
.footer-element a {
    color: var(--ui-footer-text-color);
    transition: color 0.2s;
    text-decoration: none;
}
.footer-link:hover,
.footer-element a:hover {
    color: var(--ui-link-hover-color) !important;
    text-decoration: underline;
}
.footer-link:not(:first-child) {
    margin-left: var(--ui-space-4);
}
.router-view {
    max-width: min(1680px, 100%);
    margin: 0 auto;
    min-height: calc(100dvh - var(--ui-page-padding) - var(--ui-page-padding));
}

:deep(.n-back-top:hover) {
    background-color: var(--ui-back-top-hover-color) !important;
}

:deep(.back-top-action) {
    border-radius: var(--ui-pill-radius) !important;
    color: var(--ui-back-top-icon-color) !important;
    background: var(--ui-back-top-color) !important;
}

@media (max-width: 768px) {
    .app-shell {
        padding-left: 0;
        padding-top: calc(52px + env(safe-area-inset-top, 0px));
        transition: none;
    }

    .app-main {
        width: 100%;
        height: 100%;
    }

    .router-view {
        min-height: calc(
            100dvh - 52px - env(safe-area-inset-top, 0px) - var(--ui-page-padding-mobile) -
                var(--ui-page-padding-mobile)
        );
    }

    .app-main :deep(.n-layout-scroll-container) {
        padding: var(--ui-page-padding-mobile) !important;
    }

    :deep(.n-layout-content) {
        padding: 0 !important;
    }

    .app-footer {
        padding: var(--ui-space-3) var(--ui-space-4);
        margin: var(--ui-page-padding-mobile) calc(-1 * var(--ui-page-padding-mobile))
            calc(-1 * var(--ui-page-padding-mobile));
        background: var(--ui-card-color);
        backdrop-filter: none;
    }
}

@media (max-width: 639px) {
    .footer-legal {
        order: 5;
    }

    .footer-copyright {
        order: 6;
    }

    .footer-element,
    .footer-element.right-aligned {
        justify-content: center;
        text-align: center;
    }

    .footer-link {
        justify-content: center;
    }
}
</style>
