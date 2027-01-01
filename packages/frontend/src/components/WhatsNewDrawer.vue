<script setup lang="ts">
import { computed, inject, nextTick, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { NButton, NDrawer, NDrawerContent, NIcon } from 'naive-ui';
import { Palette, Settings, Sparkles } from 'lucide-vue-next';
import { dismissWhatsNewRelease } from '@/api/auth.ts';
import { type WhatsNewFeatureItem } from '@/config/whats-new.ts';
import { useAutoPangu } from '@/composables/useAutoPangu.ts';
import { useGrayscaleMode } from '@/composables/useGrayscaleMode.ts';
import { useSurfaceStyle } from '@/composables/useSurfaceStyle.ts';
import { useWhatsNew } from '@/composables/useWhatsNew.ts';
import { uiThemeKey } from '@/styles/theme/themeKeys.ts';
import { currentAuth, isAuthenticated } from '@/utils/auth.ts';

const emit = defineEmits<{
    'open-theme': [];
}>();

const showDrawer = defineModel<boolean>('show', { default: false });
const drawerReady = ref(false);
// Gate initial reveal until NDrawer finishes mounting so lazy first-open plays its slide transition.
const drawerShow = computed({
    get: () => drawerReady.value && showDrawer.value,
    set: value => {
        showDrawer.value = value;
    }
});

const { t } = useI18n();
const uiTheme = inject(uiThemeKey);
const router = useRouter();
const { surfaceStyle } = useSurfaceStyle();
const isFlat = computed(() => surfaceStyle.value === 'flat');
const { grayscaleEnabled } = useGrayscaleMode();
const { autoPanguEnabled } = useAutoPangu();
const { release, markReleaseSeen, markFeatureSeen, dismissEntryForCurrentRelease } = useWhatsNew();

onMounted(() => {
    void nextTick(() => {
        drawerReady.value = true;
    });
});

watch(
    showDrawer,
    visible => {
        if (visible) {
            markReleaseSeen();
        }
    },
    { immediate: true }
);

function isFeatureActive(item: WhatsNewFeatureItem): boolean {
    switch (item.actionType) {
        case 'toggle-surface-flat':
            return surfaceStyle.value === 'flat';
        case 'toggle-grayscale':
            return grayscaleEnabled.value;
        case 'toggle-auto-pangu':
            return autoPanguEnabled.value;
    }
}

function getActionLabel(item: WhatsNewFeatureItem): string {
    const active = isFeatureActive(item);
    switch (item.actionType) {
        case 'toggle-surface-flat':
            return active ? t('common.whatsNew.enabledTurnOffFlat') : t('common.whatsNew.tryNow');
        case 'toggle-grayscale':
            return active ? t('common.whatsNew.enabledTurnOff') : t('common.whatsNew.tryNow');
        case 'toggle-auto-pangu':
            return active ? t('common.whatsNew.enabled') : t('common.whatsNew.enableNow');
    }
}

function handleFeatureAction(item: WhatsNewFeatureItem) {
    markFeatureSeen(item.id);
    switch (item.actionType) {
        case 'toggle-surface-flat':
            surfaceStyle.value = surfaceStyle.value === 'flat' ? 'card' : 'flat';
            break;
        case 'toggle-grayscale':
            grayscaleEnabled.value = !grayscaleEnabled.value;
            break;
        case 'toggle-auto-pangu':
            autoPanguEnabled.value = !autoPanguEnabled.value;
            break;
    }
}

function handleOpenThemeEditor() {
    showDrawer.value = false;
    emit('open-theme');
}

function handleOpenSettings() {
    showDrawer.value = false;
    void router.push('/settings');
}

function handleDismissEntry() {
    dismissEntryForCurrentRelease(
        isAuthenticated.value
            ? {
                  persistRemote: async releaseId => {
                      const res = await dismissWhatsNewRelease(releaseId);
                      if (res.code === 200 && currentAuth.value?.registeredUser) {
                          currentAuth.value.registeredUser.dismissedWhatsNewReleaseId = releaseId;
                      }
                  }
              }
            : undefined
    );
    showDrawer.value = false;
}
</script>

<template>
    <n-drawer
        v-model:show="drawerShow"
        placement="right"
        :width="'min(420px, 92vw)'"
        :auto-focus="true"
    >
        <n-drawer-content
            :title="t('common.whatsNew.title')"
            closable
            :style="{ '--n-color': uiTheme?.cardColor }"
        >
            <div class="whats-new-body" :class="{ 'is-flat': isFlat }">
                <header class="release-header">
                    <div class="release-meta">
                        <span class="release-badge">
                            <n-icon :size="13" :component="Sparkles" />
                            {{ t('common.whatsNew.badge') }}
                        </span>
                        <time class="release-date" :datetime="release.publishedAt">
                            {{ release.publishedAt }}
                        </time>
                    </div>
                    <h3 class="release-headline">{{ release.headline }}</h3>
                    <p class="release-hint">
                        {{ t('common.whatsNew.hint') }}
                    </p>
                </header>

                <ul class="feature-list">
                    <li v-for="item in release.features" :key="item.id" class="feature-item">
                        <div class="feature-copy">
                            <div class="feature-title-row">
                                <strong class="feature-title">{{ item.title }}</strong>
                            </div>
                            <p class="feature-summary">{{ item.summary }}</p>
                        </div>
                        <div class="feature-actions">
                            <n-button
                                size="small"
                                :type="isFeatureActive(item) ? 'default' : 'primary'"
                                :secondary="isFeatureActive(item)"
                                @click="handleFeatureAction(item)"
                            >
                                {{ getActionLabel(item) }}
                            </n-button>
                        </div>
                    </li>
                </ul>

                <div class="quick-links">
                    <n-button size="small" secondary block @click="handleOpenThemeEditor">
                        <template #icon>
                            <n-icon :component="Palette" />
                        </template>
                        {{ t('common.whatsNew.openTheme') }}
                    </n-button>
                    <n-button size="small" secondary block @click="handleOpenSettings">
                        <template #icon>
                            <n-icon :component="Settings" />
                        </template>
                        {{ t('common.whatsNew.openSettings') }}
                    </n-button>
                </div>
            </div>

            <template #footer>
                <div class="drawer-footer-actions">
                    <n-button size="small" quaternary @click="handleDismissEntry">
                        {{ t('common.whatsNew.dismissRelease') }}
                    </n-button>
                    <n-button size="small" type="primary" @click="showDrawer = false">
                        {{ t('common.whatsNew.gotIt') }}
                    </n-button>
                </div>
            </template>
        </n-drawer-content>
    </n-drawer>
</template>

<style scoped>
.whats-new-body {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-4);
}

.release-header {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.release-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-2);
}

.release-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: var(--ui-pill-radius);
    background: var(--ui-panel-color);
    border: 1px solid var(--ui-border-color);
    color: var(--ui-primary-color);
    font-size: 12px;
    font-weight: 600;
}

.release-date {
    color: var(--ui-muted-text-color);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
}

.release-headline {
    margin: 2px 0 0;
    color: var(--ui-card-title-color);
    font-size: 16px;
    font-weight: 700;
    line-height: 1.4;
}

.release-hint {
    margin: 0;
    color: var(--ui-muted-text-color);
    font-size: 13px;
    line-height: 1.55;
}

.feature-list {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-3);
    margin: 0;
    padding: 0;
    list-style: none;
}

.feature-item {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: var(--ui-space-3);
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius);
    background: var(--ui-panel-color);
}

.feature-copy {
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.feature-title-row {
    display: flex;
    align-items: center;
    gap: 6px;
}

.feature-title {
    color: var(--ui-card-title-color);
    font-size: 14px;
    font-weight: 600;
    line-height: 1.4;
}

.feature-summary {
    margin: 0;
    color: var(--ui-secondary-text-color);
    font-size: 13px;
    line-height: 1.55;
}

.feature-actions {
    display: flex;
    justify-content: flex-end;
}

.quick-links {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--ui-space-2);
    padding-top: var(--ui-space-2);
    border-top: 1px solid var(--ui-border-color);
}

.drawer-footer-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    gap: var(--ui-space-2);
}

.whats-new-body.is-flat .feature-list {
    gap: 0;
}

.whats-new-body.is-flat .feature-item {
    padding: var(--ui-space-3) 0;
    border: 0;
    border-bottom: 1px solid var(--ui-border-color);
    border-radius: 0;
    background: transparent;
}

.whats-new-body.is-flat .feature-item:last-child {
    border-bottom: 0;
}

.whats-new-body.is-flat .quick-links {
    padding-top: var(--ui-space-3);
}
</style>
