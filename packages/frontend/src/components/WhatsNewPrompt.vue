<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { NButton, NIcon } from 'naive-ui';
import { Sparkles, X } from 'lucide-vue-next';
import { useWhatsNew } from '@/composables/useWhatsNew.ts';
import { WHATS_NEW_STORAGE_KEY } from '@/utils/constants.ts';

const props = withDefaults(
    defineProps<{
        blocked?: boolean;
    }>(),
    {
        blocked: false
    }
);

const emit = defineEmits<{
    open: [];
    'update:visible': [visible: boolean];
}>();

const { t } = useI18n();
const { release, canShowCornerPill, dismissCornerPill, markReleaseSeen, syncStoredState } =
    useWhatsNew();
const show = ref(false);
let showTimer: number | null = null;

function clearShowTimer() {
    if (showTimer === null) return;
    window.clearTimeout(showTimer);
    showTimer = null;
}

function schedulePrompt() {
    clearShowTimer();

    if (!canShowCornerPill.value || props.blocked || document.visibilityState !== 'visible') {
        show.value = false;
        return;
    }

    showTimer = window.setTimeout(() => {
        showTimer = null;
        if (canShowCornerPill.value && !props.blocked && document.visibilityState === 'visible') {
            show.value = true;
        }
    }, 3200);
}

function handleOpen() {
    markReleaseSeen();
    show.value = false;
    emit('open');
}

function handleDismiss() {
    dismissCornerPill();
    show.value = false;
}

function handleVisibilityChange() {
    schedulePrompt();
}

function handleStorageChange(event: StorageEvent) {
    if (event.key === WHATS_NEW_STORAGE_KEY) {
        syncStoredState(event.newValue);
    }
}

watch(show, visible => {
    emit('update:visible', visible);
});

watch([canShowCornerPill, () => props.blocked], schedulePrompt, { immediate: true });

onMounted(() => {
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('storage', handleStorageChange);
});

onUnmounted(() => {
    clearShowTimer();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('storage', handleStorageChange);
});
</script>

<template>
    <div class="whats-new-prompt-region" aria-live="polite" aria-atomic="true">
        <Transition name="ui-float-up">
            <aside v-if="show" class="whats-new-pill" :aria-label="t('common.whatsNew.pillAria')">
                <n-icon :size="15" :component="Sparkles" class="pill-icon" />
                <span class="pill-text">{{ release.cornerSummary }}</span>
                <n-button
                    type="primary"
                    size="tiny"
                    round
                    class="pill-action-btn"
                    @click="handleOpen"
                >
                    {{ t('common.whatsNew.pillAction') }}
                </n-button>
                <button
                    type="button"
                    class="pill-dismiss-btn"
                    :aria-label="t('common.whatsNew.pillDismissAria')"
                    @click="handleDismiss"
                >
                    <n-icon :size="14" :component="X" />
                </button>
            </aside>
        </Transition>
    </div>
</template>

<style scoped>
.whats-new-pill {
    position: fixed;
    right: var(--ui-space-6);
    bottom: calc(var(--ui-space-6) + env(safe-area-inset-bottom, 0px));
    z-index: 1090;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: min(460px, calc(100vw - 48px));
    padding: 7px 10px 7px 12px;
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-pill-radius);
    background: var(--ui-translucent-card-color);
    color: var(--ui-text-color);
    box-shadow: var(--ui-elevated-shadow);
    backdrop-filter: blur(14px);
}

.pill-icon {
    flex-shrink: 0;
    color: var(--ui-primary-color);
}

.pill-text {
    font-size: 13px;
    font-weight: 500;
    line-height: 1.4;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.pill-action-btn {
    flex-shrink: 0;
}

.pill-dismiss-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--ui-muted-text-color);
    cursor: pointer;
    transition:
        background-color var(--ui-motion-fast) var(--ui-motion-ease),
        color var(--ui-motion-fast) var(--ui-motion-ease);
}

@media (hover: hover) {
    .pill-dismiss-btn:hover {
        background: var(--ui-panel-color);
        color: var(--ui-text-color);
    }
}

@media (max-width: 768px) {
    .whats-new-pill {
        display: none;
    }
}
</style>
