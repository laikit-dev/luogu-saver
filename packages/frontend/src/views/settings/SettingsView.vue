<script setup lang="ts">
import { computed, inject, onMounted, ref, watch, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
    NAlert,
    NButton,
    NIcon,
    NInput,
    NRadioButton,
    NRadioGroup,
    NSelect,
    NSpace,
    NSpin,
    NSwitch,
    NTag,
    useDialog,
    useMessage
} from 'naive-ui';
import {
    ChartNoAxesCombined,
    Cloud,
    KeyRound,
    Navigation,
    Palette,
    RefreshCw,
    Settings,
    Trash2
} from 'lucide-vue-next';
import Card from '@/components/Card.vue';
import CardTitle from '@/components/CardTitle.vue';
import LogoutButton from '@/components/LogoutButton.vue';
import ThemePresetGrid from '@/components/ThemePresetGrid.vue';
import TypographyPreviewCard from '@/components/TypographyPreviewCard.vue';
import {
    clearAuthToken,
    currentAuth,
    currentAuthState,
    isAuthenticated,
    startCpOAuthLogin
} from '@/utils/auth.ts';
import { ensureCurrentAuth, logoutCurrentSession } from '@/api/auth.ts';
import {
    CACHE_STORAGE_KEY,
    CONTENT_BOOKMARK_STORAGE_PREFIX,
    DEVICE_ID_STORAGE_KEY,
    JUDGEMENT_DISPLAY_OPTIONS_STORAGE_KEY
} from '@/utils/constants.ts';
import { useLocalStorage } from '@/composables/useLocalStorage.ts';
import { generateDeviceId } from '@/utils/device-id.ts';
import { API_BASE_URL } from '@/utils/api-base-url.ts';
import { formatDate } from '@/utils/render.ts';
import { useLuoguSource } from '@/utils/luogu-source.ts';
import { useLuoguLinkOpenPreference } from '@/composables/useLuoguLinkOpenPreference.ts';
import { trackingAllowed, trackingConsent } from '@/utils/tracking-consent.ts';
import { useCodeFont } from '@/composables/useCodeFont.ts';
import { useMotionPreference } from '@/composables/useMotionPreference.ts';
import { useReadingFont } from '@/composables/useReadingFont.ts';
import { useSurfaceStyle } from '@/composables/useSurfaceStyle.ts';
import { useGrayscaleMode } from '@/composables/useGrayscaleMode.ts';
import { useAutoPangu } from '@/composables/useAutoPangu.ts';
import { useLocale } from '@/composables/useLocale.ts';
import { useWhatsNew } from '@/composables/useWhatsNew.ts';
import {
    probeCdnLatencies,
    useCdnRegion,
    type CdnProbeLatencyResult,
    type CdnRegionPreference
} from '@/composables/useCdnRegion.ts';
import { uiThemeModeKey, uiThemePresetKey } from '@/styles/theme/themeKeys.ts';

const message = useMessage();
const dialog = useDialog();
const { t } = useI18n();
const { localePreference } = useLocale();
const localeOptions = computed(() => [
    { label: t('settings.language.options.auto'), value: 'auto' },
    { label: t('settings.language.options.zhCN'), value: 'zh-CN' },
    { label: t('settings.language.options.enUS'), value: 'en-US' },
    { label: t('settings.language.options.zhMeme'), value: 'zh-meme' },
    { label: t('settings.language.options.zhDragon'), value: 'zh-dragon' }
]);
const uiThemePreset = inject(uiThemePresetKey)!;
const uiThemeMode = inject(uiThemeModeKey)!;
const themeModeOptions = computed(() => [
    { label: t('settings.themeMode.auto'), value: 'auto' },
    { label: t('settings.themeMode.light'), value: 'light' },
    { label: t('settings.themeMode.dark'), value: 'dark' }
]);
const sidebarLogoNavEnabled = inject('sidebarLogoNavEnabled') as Ref<boolean | null>;
const logoNavEnabled = computed({
    get: () => sidebarLogoNavEnabled.value ?? true,
    set: val => {
        sidebarLogoNavEnabled.value = val;
    }
});
const { selectedSource, sourceBaseUrl, sourceOptions } = useLuoguSource();
const { mode: luoguLinkOpenMode, modeOptions: luoguLinkOpenModeOptions } =
    useLuoguLinkOpenPreference();
const { motionPreference, motionPreferenceOptions } = useMotionPreference();
const { surfaceStyle, surfaceStyleOptions } = useSurfaceStyle();
const { grayscaleEnabled, grayscaleMode, grayscaleModeOptions } = useGrayscaleMode();
const { autoPanguEnabled } = useAutoPangu();
const { isFeatureNew, markFeatureSeen, recordAreaOpened } = useWhatsNew();
const { cdnRegion, cdnRegionOptions, activeCdnLabel, setCdnRegion } = useCdnRegion();
const cdnProbing = ref(false);
const cdnProbeResult = ref<CdnProbeLatencyResult | null>(null);

const cdnProbeSummary = computed(() => {
    if (!cdnProbeResult.value) return '';
    const formatMs = (ms: number | null) =>
        ms === null ? t('settings.connection.probeTimeout') : `${ms}ms`;
    return t('settings.connection.probeSummary', {
        cn: formatMs(cdnProbeResult.value.cnMs),
        vercel: formatMs(cdnProbeResult.value.vercelMs),
        r2: formatMs(cdnProbeResult.value.r2Ms)
    });
});

function handleCdnRegionChange(next: CdnRegionPreference) {
    setCdnRegion(next);
    message.info(t('settings.connection.switchingCdn'));
    window.setTimeout(() => {
        window.location.reload();
    }, 150);
}

async function handleProbeCdn() {
    if (cdnProbing.value) return;
    cdnProbing.value = true;
    try {
        cdnProbeResult.value = await probeCdnLatencies();
    } finally {
        cdnProbing.value = false;
    }
}

watch(surfaceStyle, () => {
    markFeatureSeen('flat-surface');
});
watch(grayscaleMode, () => {
    markFeatureSeen('low-saturation-mode');
});
watch(autoPanguEnabled, () => {
    markFeatureSeen('auto-pangu');
});
const { readingFont, readingFontSelectOptions, readingFontLoading } = useReadingFont();
const { codeFont, customCodeFont, codeFontOptions } = useCodeFont();

const trackingEnabled = computed({
    get: () => trackingAllowed.value,
    set: value => {
        trackingConsent.value = value ? 'allowed' : 'denied';
        message.success(value ? t('settings.tracking.turnedOn') : t('settings.tracking.turnedOff'));
    }
});

const deviceId = useLocalStorage(DEVICE_ID_STORAGE_KEY, '');
const authStatus = computed(() =>
    isAuthenticated.value
        ? t('settings.account.statusLoggedIn')
        : t('settings.account.statusLoggedOut')
);
const authTagType = computed(() => (isAuthenticated.value ? 'success' : 'default'));
const registeredUser = computed(() => currentAuth.value?.registeredUser || null);
const accountLoadFailed = computed(
    () => currentAuthState.value === 'failed' || currentAuthState.value === 'expired'
);

function refreshAccount() {
    void ensureCurrentAuth({ force: true });
}

async function handleLogout() {
    try {
        await logoutCurrentSession();
    } catch {
        // Always clear local token even if server revocation fails.
    }
    clearAuthToken();
    message.success(t('settings.account.logoutSuccess'));
}

function resetDeviceId() {
    deviceId.value = null;
    if (trackingEnabled.value) deviceId.value = generateDeviceId();
    message.success(t('settings.tracking.resetSuccess'));
}

// Removes through the shared `useLocalStorage` refs so views opened later in this session do not
// keep (and re-persist) the in-memory copies of the removed values.
function removeStoredKeys(matches: (key: string) => boolean): number {
    const keys = Object.keys(localStorage).filter(matches);
    for (const key of keys) useLocalStorage<unknown>(key, null).value = null;
    return keys.length;
}

function clearSaveCache() {
    const count = removeStoredKeys(key => key.startsWith(CACHE_STORAGE_KEY));
    message.success(
        count ? t('settings.localData.cacheCleared', { count }) : t('settings.localData.noCache')
    );
}

function clearContentBookmarks() {
    dialog.warning({
        title: t('settings.localData.bookmarksDialogTitle'),
        content: t('settings.localData.bookmarksDialogContent'),
        positiveText: t('common.actions.delete'),
        negativeText: t('common.actions.cancel'),
        onPositiveClick: () => {
            const count = removeStoredKeys(key => key.startsWith(CONTENT_BOOKMARK_STORAGE_PREFIX));
            message.success(
                count
                    ? t('settings.localData.bookmarksCleared', { count })
                    : t('settings.localData.noBookmarks')
            );
        }
    });
}

function clearJudgementDisplayOptions() {
    const count = removeStoredKeys(key => key === JUDGEMENT_DISPLAY_OPTIONS_STORAGE_KEY);
    message.success(
        count
            ? t('settings.localData.judgementPrefCleared')
            : t('settings.localData.noJudgementPref')
    );
}

async function copyText(text: string, successText: string) {
    try {
        await navigator.clipboard.writeText(text);
        message.success(successText);
    } catch {
        message.error(t('settings.tracking.copyFailed'));
    }
}

onMounted(() => {
    recordAreaOpened('settings');
    void ensureCurrentAuth();
});
</script>

<template>
    <div class="settings-page">
        <CardTitle :title="t('settings.title')" :icon="Settings" />

        <div class="settings-grid">
            <Card :title="t('settings.account.title')" :icon="KeyRound" class="settings-card">
                <n-space vertical size="large">
                    <template v-if="!isAuthenticated">
                        <div class="account-meta">{{ t('settings.account.loginHint') }}</div>
                        <n-button type="primary" @click="startCpOAuthLogin('/settings')">
                            {{ t('settings.account.login') }}
                        </n-button>
                    </template>

                    <n-alert
                        v-else-if="accountLoadFailed"
                        type="error"
                        :title="t('settings.account.loadFailedTitle')"
                    >
                        {{
                            currentAuthState === 'expired'
                                ? t('settings.account.expiredDesc')
                                : t('settings.account.loadFailedDesc')
                        }}
                        <div class="alert-actions">
                            <n-button @click="refreshAccount">{{
                                t('common.actions.retry')
                            }}</n-button>
                            <n-button
                                v-if="currentAuthState === 'expired'"
                                type="primary"
                                @click="startCpOAuthLogin('/settings')"
                            >
                                {{ t('settings.account.relogin') }}
                            </n-button>
                            <LogoutButton @confirm="handleLogout" />
                        </div>
                    </n-alert>

                    <template v-else-if="currentAuthState === 'ready' && currentAuth">
                        <div class="account-row">
                            <div>
                                <div class="account-name">
                                    {{
                                        registeredUser?.name ||
                                        t('settings.account.userFallback', { uid: currentAuth.uid })
                                    }}
                                </div>
                                <div class="account-meta">
                                    {{
                                        t('settings.account.luoguUid', {
                                            uid: registeredUser?.luoguUid || '-'
                                        })
                                    }}
                                </div>
                            </div>
                            <n-tag :type="authTagType">{{ authStatus }}</n-tag>
                        </div>

                        <div class="detail-list">
                            <div class="detail-row">
                                <span class="detail-label">{{ t('settings.account.role') }}</span>
                                <span class="detail-value">{{ currentAuth.role }}</span>
                            </div>
                            <div class="detail-row">
                                <span class="detail-label">{{
                                    t('settings.account.boundAt')
                                }}</span>
                                <span class="detail-value">
                                    {{
                                        registeredUser?.createdAt
                                            ? formatDate(registeredUser.createdAt)
                                            : '-'
                                    }}
                                </span>
                            </div>
                        </div>

                        <n-space>
                            <n-button secondary @click="refreshAccount">
                                <template #icon>
                                    <n-icon :component="RefreshCw" />
                                </template>
                                {{ t('settings.account.refresh') }}
                            </n-button>
                            <LogoutButton @confirm="handleLogout" />
                        </n-space>
                    </template>

                    <div v-else class="loading-state" role="status">
                        <n-spin size="small" />
                        <span>{{ t('settings.account.loading') }}</span>
                    </div>
                </n-space>
            </Card>

            <Card
                :title="t('settings.tracking.title')"
                :icon="ChartNoAxesCombined"
                class="settings-card"
            >
                <n-space vertical size="large">
                    <div class="setting-row">
                        <div>
                            <div id="tracking-setting-title" class="setting-title">
                                {{ t('settings.tracking.allowTitle') }}
                            </div>
                            <div id="tracking-setting-desc" class="setting-desc">
                                {{ t('settings.tracking.allowDesc') }}
                            </div>
                        </div>
                        <n-switch
                            v-model:value="trackingEnabled"
                            aria-labelledby="tracking-setting-title"
                            aria-describedby="tracking-setting-desc"
                        />
                    </div>

                    <div class="detail-list">
                        <div class="detail-row">
                            <span class="detail-label">{{ t('settings.tracking.status') }}</span>
                            <span class="detail-value">
                                <n-tag :type="trackingEnabled ? 'success' : 'default'">
                                    {{
                                        trackingEnabled
                                            ? t('settings.tracking.enabled')
                                            : t('settings.tracking.disabled')
                                    }}
                                </n-tag>
                            </span>
                        </div>
                        <div class="detail-row">
                            <span class="detail-label">{{ t('settings.tracking.deviceId') }}</span>
                            <span class="detail-value mono-text">{{
                                deviceId || t('settings.tracking.notGenerated')
                            }}</span>
                        </div>
                    </div>

                    <n-space>
                        <n-button secondary @click="resetDeviceId">{{
                            t('settings.tracking.resetDeviceId')
                        }}</n-button>
                        <n-button
                            secondary
                            :disabled="!deviceId"
                            @click="copyText(deviceId!, t('settings.tracking.copied'))"
                        >
                            {{ t('settings.tracking.copyDeviceId') }}
                        </n-button>
                    </n-space>
                </n-space>
            </Card>

            <Card :title="t('settings.localData.title')" :icon="Trash2" class="settings-card">
                <div class="setting-list">
                    <div class="setting-row">
                        <div>
                            <div class="setting-title">
                                {{ t('settings.localData.saveCacheTitle') }}
                            </div>
                            <div class="setting-desc">
                                {{ t('settings.localData.saveCacheDesc') }}
                            </div>
                        </div>
                        <n-button secondary type="warning" @click="clearSaveCache">
                            {{ t('settings.localData.clearCacheBtn') }}
                        </n-button>
                    </div>

                    <div class="setting-row">
                        <div>
                            <div class="setting-title">
                                {{ t('settings.localData.bookmarksTitle') }}
                            </div>
                            <div class="setting-desc">
                                {{ t('settings.localData.bookmarksDesc') }}
                            </div>
                        </div>
                        <n-button secondary type="warning" @click="clearContentBookmarks">
                            {{ t('settings.localData.clearBookmarksBtn') }}
                        </n-button>
                    </div>

                    <div class="setting-row">
                        <div>
                            <div class="setting-title">
                                {{ t('settings.localData.judgementPrefTitle') }}
                            </div>
                            <div class="setting-desc">
                                {{ t('settings.localData.judgementPrefDesc') }}
                            </div>
                        </div>
                        <n-button secondary type="warning" @click="clearJudgementDisplayOptions">
                            {{ t('settings.localData.clearJudgementPrefBtn') }}
                        </n-button>
                    </div>
                </div>
            </Card>

            <Card :title="t('settings.navigation.title')" :icon="Navigation" class="settings-card">
                <div class="setting-list">
                    <div class="setting-row">
                        <div>
                            <div id="logo-nav-setting-title" class="setting-title">
                                {{ t('settings.navigation.logoNavTitle') }}
                            </div>
                            <div id="logo-nav-setting-desc" class="setting-desc">
                                {{ t('settings.navigation.logoNavDesc') }}
                            </div>
                        </div>
                        <n-switch
                            v-model:value="logoNavEnabled"
                            aria-labelledby="logo-nav-setting-title"
                            aria-describedby="logo-nav-setting-desc"
                        />
                    </div>

                    <div class="setting-row">
                        <div>
                            <div id="luogu-link-open-mode-title" class="setting-title">
                                {{ t('settings.navigation.linkOpenTitle') }}
                            </div>
                            <div id="luogu-link-open-mode-desc" class="setting-desc">
                                {{ t('settings.navigation.linkOpenDesc') }}
                            </div>
                        </div>
                        <n-select
                            v-model:value="luoguLinkOpenMode"
                            :options="luoguLinkOpenModeOptions"
                            class="source-select"
                            aria-labelledby="luogu-link-open-mode-title"
                            aria-describedby="luogu-link-open-mode-desc"
                        />
                    </div>
                </div>
            </Card>

            <Card :title="t('settings.appearance.title')" :icon="Palette" class="settings-card">
                <div class="setting-list">
                    <div class="setting-row">
                        <div>
                            <div id="language-setting-title" class="setting-title">
                                {{ t('settings.language.title') }}
                            </div>
                            <div id="language-setting-desc" class="setting-desc">
                                {{ t('settings.language.desc') }}
                            </div>
                        </div>
                        <n-select
                            v-model:value="localePreference"
                            :options="localeOptions"
                            class="source-select"
                            aria-labelledby="language-setting-title"
                            aria-describedby="language-setting-desc"
                        />
                    </div>

                    <div class="setting-block">
                        <div>
                            <div id="theme-preset-setting-title" class="setting-title">
                                {{ t('settings.appearance.themePresetTitle') }}
                            </div>
                            <div id="theme-preset-setting-desc" class="setting-desc">
                                {{ t('settings.appearance.themePresetDesc') }}
                            </div>
                        </div>
                        <n-alert
                            v-if="grayscaleEnabled"
                            type="info"
                            :bordered="false"
                            class="grayscale-override-alert"
                        >
                            {{ t('settings.appearance.grayscalePresetNote') }}
                        </n-alert>
                        <ThemePresetGrid
                            v-model="uiThemePreset"
                            :mode="uiThemeMode"
                            layout="wide"
                            aria-labelledby="theme-preset-setting-title"
                            aria-describedby="theme-preset-setting-desc"
                        />
                    </div>

                    <div class="setting-row">
                        <div>
                            <div id="theme-mode-setting-title" class="setting-title">
                                {{ t('settings.appearance.themeModeTitle') }}
                            </div>
                            <div id="theme-mode-setting-desc" class="setting-desc">
                                {{ t('settings.appearance.themeModeDesc') }}
                            </div>
                        </div>
                        <n-select
                            v-model:value="uiThemeMode"
                            :options="themeModeOptions"
                            class="source-select"
                            aria-labelledby="theme-mode-setting-title"
                            aria-describedby="theme-mode-setting-desc"
                        />
                    </div>

                    <div class="setting-row">
                        <div>
                            <div
                                id="surface-style-setting-title"
                                class="setting-title setting-title-with-badge"
                            >
                                <span>{{ t('settings.appearance.surfaceStyleTitle') }}</span>
                                <span v-if="isFeatureNew('flat-surface')" class="feature-new-tag">
                                    {{ t('settings.newBadge') }}
                                </span>
                            </div>
                            <div id="surface-style-setting-desc" class="setting-desc">
                                {{ t('settings.appearance.surfaceStyleDesc') }}
                            </div>
                        </div>
                        <n-radio-group
                            v-model:value="surfaceStyle"
                            aria-labelledby="surface-style-setting-title"
                            aria-describedby="surface-style-setting-desc"
                        >
                            <n-radio-button
                                v-for="option in surfaceStyleOptions"
                                :key="option.value"
                                :value="option.value"
                            >
                                {{ option.label }}
                            </n-radio-button>
                        </n-radio-group>
                    </div>

                    <div class="setting-row">
                        <div>
                            <div
                                id="grayscale-mode-setting-title"
                                class="setting-title setting-title-with-badge"
                            >
                                <span>{{ t('settings.appearance.grayscaleTitle') }}</span>
                                <span
                                    v-if="isFeatureNew('low-saturation-mode')"
                                    class="feature-new-tag"
                                >
                                    {{ t('settings.newBadge') }}
                                </span>
                            </div>
                            <div id="grayscale-mode-setting-desc" class="setting-desc">
                                {{ t('settings.appearance.grayscaleDesc') }}
                            </div>
                        </div>
                        <n-radio-group
                            v-model:value="grayscaleMode"
                            aria-labelledby="grayscale-mode-setting-title"
                            aria-describedby="grayscale-mode-setting-desc"
                        >
                            <n-radio-button
                                v-for="option in grayscaleModeOptions"
                                :key="option.value"
                                :value="option.value"
                            >
                                {{ option.label }}
                            </n-radio-button>
                        </n-radio-group>
                    </div>

                    <div class="setting-row">
                        <div>
                            <div id="reading-font-setting-title" class="setting-title">
                                {{ t('settings.appearance.readingFontTitle') }}
                            </div>
                            <div id="reading-font-setting-desc" class="setting-desc">
                                {{ t('settings.appearance.readingFontDesc') }}
                            </div>
                        </div>
                        <n-select
                            v-model:value="readingFont"
                            :options="readingFontSelectOptions"
                            :loading="readingFontLoading"
                            class="source-select"
                            aria-labelledby="reading-font-setting-title"
                            aria-describedby="reading-font-setting-desc"
                        />
                    </div>

                    <div class="setting-row">
                        <div>
                            <div
                                id="auto-pangu-setting-title"
                                class="setting-title setting-title-with-badge"
                            >
                                <span>{{ t('settings.autoPangu.title') }}</span>
                                <span v-if="isFeatureNew('auto-pangu')" class="feature-new-tag">
                                    {{ t('settings.newBadge') }}
                                </span>
                            </div>
                            <div id="auto-pangu-setting-desc" class="setting-desc">
                                {{ t('settings.autoPangu.desc') }}
                            </div>
                        </div>
                        <n-switch
                            v-model:value="autoPanguEnabled"
                            aria-labelledby="auto-pangu-setting-title"
                            aria-describedby="auto-pangu-setting-desc"
                        />
                    </div>

                    <div class="setting-row">
                        <div>
                            <div id="code-font-setting-title" class="setting-title">
                                {{ t('settings.appearance.codeFontTitle') }}
                            </div>
                            <div id="code-font-setting-desc" class="setting-desc">
                                {{ t('settings.appearance.codeFontDesc') }}
                            </div>
                        </div>
                        <n-select
                            v-model:value="codeFont"
                            :options="codeFontOptions"
                            class="source-select"
                            aria-labelledby="code-font-setting-title"
                            aria-describedby="code-font-setting-desc"
                        />
                    </div>

                    <div v-if="codeFont === 'custom'" class="setting-row">
                        <div>
                            <div id="custom-code-font-setting-title" class="setting-title">
                                {{ t('settings.appearance.customCodeFontTitle') }}
                            </div>
                            <div id="custom-code-font-setting-desc" class="setting-desc">
                                {{ t('settings.appearance.customCodeFontDesc') }}
                            </div>
                        </div>
                        <n-input
                            v-model:value="customCodeFont"
                            :placeholder="t('settings.appearance.customCodeFontPlaceholder')"
                            clearable
                            class="source-select"
                            aria-labelledby="custom-code-font-setting-title"
                            aria-describedby="custom-code-font-setting-desc"
                        />
                    </div>

                    <div class="setting-block">
                        <TypographyPreviewCard />
                    </div>

                    <div class="setting-row">
                        <div>
                            <div id="motion-preference-setting-title" class="setting-title">
                                {{ t('settings.appearance.motionTitle') }}
                            </div>
                            <div id="motion-preference-setting-desc" class="setting-desc">
                                {{ t('settings.appearance.motionDesc') }}
                            </div>
                        </div>
                        <n-select
                            v-model:value="motionPreference"
                            :options="motionPreferenceOptions"
                            class="source-select"
                            aria-labelledby="motion-preference-setting-title"
                            aria-describedby="motion-preference-setting-desc"
                        />
                    </div>
                </div>
            </Card>

            <Card :title="t('settings.connection.title')" :icon="Cloud" class="settings-card">
                <n-space vertical size="large">
                    <div class="setting-row">
                        <div>
                            <div class="setting-title">
                                {{ t('settings.connection.sourceTitle') }}
                            </div>
                            <div class="setting-desc">
                                {{ t('settings.connection.sourceDesc') }}
                            </div>
                        </div>
                        <n-select
                            v-model:value="selectedSource"
                            :options="sourceOptions"
                            class="source-select"
                        />
                    </div>

                    <div class="setting-row">
                        <div>
                            <div id="cdn-region-setting-title" class="setting-title">
                                {{ t('settings.connection.cdnTitle') }}
                            </div>
                            <div id="cdn-region-setting-desc" class="setting-desc">
                                {{ t('settings.connection.cdnDesc') }}
                            </div>
                        </div>
                        <n-select
                            :value="cdnRegion"
                            :options="cdnRegionOptions"
                            class="source-select"
                            aria-labelledby="cdn-region-setting-title"
                            aria-describedby="cdn-region-setting-desc"
                            @update:value="handleCdnRegionChange"
                        />
                    </div>

                    <div class="detail-list">
                        <div class="detail-row">
                            <span class="detail-label">{{
                                t('settings.connection.sourceTitle')
                            }}</span>
                            <span class="detail-value mono-text">{{ sourceBaseUrl }}</span>
                        </div>
                        <div class="detail-row">
                            <span class="detail-label">{{
                                t('settings.connection.activeCdnLabel')
                            }}</span>
                            <span class="detail-value">{{ activeCdnLabel }}</span>
                        </div>
                        <div v-if="cdnProbeSummary" class="detail-row">
                            <span class="detail-label">{{
                                t('settings.connection.probeResultLabel')
                            }}</span>
                            <span class="detail-value mono-text">{{ cdnProbeSummary }}</span>
                        </div>
                        <div class="detail-row">
                            <span class="detail-label">{{
                                t('settings.connection.apiUrlLabel')
                            }}</span>
                            <span class="detail-value mono-text">{{ API_BASE_URL }}</span>
                        </div>
                    </div>

                    <n-space>
                        <n-button secondary :loading="cdnProbing" @click="handleProbeCdn">
                            {{ t('settings.connection.probeBtn') }}
                        </n-button>
                    </n-space>
                </n-space>
            </Card>
        </div>
    </div>
</template>

<style scoped>
.settings-page {
    box-sizing: border-box;
    max-width: 780px;
    margin: 0 auto;
    width: 100%;
    min-width: 0;
}

.settings-grid {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-4);
    margin-top: var(--ui-space-2);
}

.settings-card {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    overflow: hidden;
}

.settings-card :deep(.n-space),
.settings-card :deep(.n-space > div) {
    min-width: 0;
    max-width: 100%;
}

.setting-list {
    display: flex;
    flex-direction: column;
}

.setting-list > .setting-row {
    align-items: center;
    padding: var(--ui-space-3) 0;
}

.setting-block {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-3);
    min-width: 0;
    max-width: 100%;
    padding: var(--ui-space-3) 0;
}

.setting-list > :first-child {
    padding-top: 0;
}

.setting-list > :last-child {
    padding-bottom: 0;
}

.setting-list > :is(.setting-row, .setting-block) + :is(.setting-row, .setting-block) {
    border-top: 1px solid var(--ui-border-color);
}
.loading-state,
.account-row,
.setting-row {
    display: flex;
    align-items: center;
    gap: var(--ui-space-3);
}

.loading-state {
    color: var(--ui-secondary-text-color);
}

.alert-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ui-control-gap);
    margin-top: var(--ui-space-3);
}

.account-row,
.setting-row {
    justify-content: space-between;
}

.account-row,
.setting-row {
    align-items: flex-start;
}

.detail-list {
    display: grid;
    grid-template-columns: minmax(86px, max-content) minmax(0, 1fr);
    column-gap: var(--ui-space-4);
    row-gap: var(--ui-space-2);
    align-items: start;
    min-width: 0;
}

.detail-row {
    display: contents;
}

.detail-label {
    color: var(--ui-muted-text-color);
    white-space: nowrap;
}

.detail-value {
    min-width: 0;
    color: var(--ui-secondary-text-color);
    word-break: break-word;
}

.account-name,
.setting-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--ui-card-title-color);
}

.setting-title-with-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
}

.feature-new-tag {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 18px;
    padding: 0 6px;
    border-radius: var(--ui-pill-radius);
    background: var(--ui-panel-color);
    border: 1px solid var(--ui-border-color);
    color: var(--ui-primary-color);
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
}

.account-meta,
.setting-desc {
    margin-top: 2px;
    color: var(--ui-muted-text-color);
    font-size: 13px;
    line-height: 1.55;
}
.mono-text {
    display: inline-block;
    max-width: 100%;
    font-family: var(--ui-font-family-mono);
    color: var(--ui-secondary-text-color);
    overflow-wrap: anywhere;
}

.source-select {
    min-width: 180px;
    width: auto;
    max-width: 280px;
    flex: 0 0 auto;
}

@media (max-width: 768px) {
    .settings-grid {
        flex-direction: column;
    }

    .settings-card {
        flex-basis: auto;
    }

    .setting-list > .setting-row,
    .setting-row,
    .account-row {
        align-items: flex-start;
        flex-direction: column;
    }

    .setting-row > :first-child {
        width: 100%;
        min-width: 0;
    }

    .source-select {
        width: 100%;
    }
}

@media (max-width: 520px) {
    .detail-list {
        display: flex;
        flex-direction: column;
        gap: var(--ui-space-2);
    }

    .detail-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--ui-space-1);
    }
}
</style>
