<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { NButton, NIcon, useMessage } from 'naive-ui';
import { X, Zap } from 'lucide-vue-next';
import {
    dismissCdnSuggestion,
    evaluateCdnSwitchRecommendation,
    getCdnNodeShortLabel,
    probeCdnLatencies,
    readCdnProbeState,
    recordCdnProbeRun,
    shouldRunSilentCdnProbe,
    useCdnRegion,
    type CdnSwitchRecommendation
} from '@/composables/useCdnRegion.ts';
import { consumeCdnFallbackNotice } from '@/utils/cdn-fallback.ts';

const props = withDefaults(
    defineProps<{
        blocked?: boolean;
    }>(),
    {
        blocked: false
    }
);

const emit = defineEmits<{
    'update:visible': [visible: boolean];
}>();

const PROBE_DELAY_MS = 5000;

const { t } = useI18n();
const { cdnRegion, activeCdnNode, setCdnRegion } = useCdnRegion();
const message = useMessage();
const recommendation = ref<CdnSwitchRecommendation | null>(null);
const probeFinished = ref(false);
const visible = ref(false);

let delayTimer: number | null = null;
let idleHandle: number | null = null;
let probeInFlight = false;

const promptMessage = computed(() => {
    const rec = recommendation.value;
    if (!rec) return '';
    const targetName = getCdnNodeShortLabel(rec.recommended);
    if (rec.currentMs === null) {
        return t('common.cdnPrompt.timeoutMessage', {
            target: targetName,
            ms: rec.recommendedMs
        });
    }
    return t('common.cdnPrompt.fasterMessage', {
        target: targetName,
        recommendedMs: rec.recommendedMs,
        currentMs: rec.currentMs
    });
});

function clearTimers() {
    if (delayTimer !== null) {
        window.clearTimeout(delayTimer);
        delayTimer = null;
    }
    if (idleHandle !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
        idleHandle = null;
    }
}

function isDataSaverEnabled(): boolean {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    return conn?.saveData === true;
}

function updateVisibility() {
    if (!recommendation.value || props.blocked || cdnRegion.value !== 'auto') {
        visible.value = false;
        return;
    }
    visible.value = document.visibilityState === 'visible';
}

async function runSilentProbe() {
    if (probeFinished.value || probeInFlight) return;
    if (
        props.blocked ||
        cdnRegion.value !== 'auto' ||
        activeCdnNode.value === null ||
        document.visibilityState !== 'visible' ||
        isDataSaverEnabled() ||
        !shouldRunSilentCdnProbe(readCdnProbeState())
    ) {
        return;
    }

    probeInFlight = true;
    try {
        recordCdnProbeRun();
        const result = await probeCdnLatencies();
        probeFinished.value = true;
        const current = activeCdnNode.value;
        if (!current) return;
        recommendation.value = evaluateCdnSwitchRecommendation(current, result);
        updateVisibility();
    } finally {
        probeInFlight = false;
    }
}

function scheduleProbe() {
    clearTimers();
    if (probeFinished.value || probeInFlight) {
        updateVisibility();
        return;
    }
    if (
        props.blocked ||
        cdnRegion.value !== 'auto' ||
        activeCdnNode.value === null ||
        document.visibilityState !== 'visible' ||
        isDataSaverEnabled() ||
        !shouldRunSilentCdnProbe(readCdnProbeState())
    ) {
        return;
    }

    delayTimer = window.setTimeout(() => {
        delayTimer = null;
        if (typeof window.requestIdleCallback === 'function') {
            idleHandle = window.requestIdleCallback(
                () => {
                    idleHandle = null;
                    void runSilentProbe();
                },
                { timeout: 3000 }
            );
            return;
        }
        void runSilentProbe();
    }, PROBE_DELAY_MS);
}

function handleSwitch() {
    const rec = recommendation.value;
    if (!rec) return;
    setCdnRegion(rec.recommended);
    visible.value = false;
    window.location.reload();
}

function handleDismiss() {
    dismissCdnSuggestion();
    recommendation.value = null;
    visible.value = false;
}

function handleVisibilityChange() {
    scheduleProbe();
}

watch(visible, val => {
    emit('update:visible', val);
});

watch([() => props.blocked, cdnRegion], scheduleProbe, { immediate: true });

onMounted(() => {
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const notice = consumeCdnFallbackNotice();
    if (notice) {
        message.info(
            t('common.cdnPrompt.fallbackNotice', { target: getCdnNodeShortLabel(notice.to) })
        );
    }
});

onUnmounted(() => {
    clearTimers();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
});
</script>

<template>
    <div class="cdn-prompt-region" aria-live="polite" aria-atomic="true">
        <Transition name="ui-float-up">
            <aside v-if="visible" class="cdn-switch-pill" :aria-label="t('common.cdnPrompt.aria')">
                <n-icon :size="15" :component="Zap" class="pill-icon" />
                <span class="pill-text">{{ promptMessage }}</span>
                <n-button
                    type="primary"
                    size="tiny"
                    round
                    class="pill-action-btn"
                    @click="handleSwitch"
                >
                    {{ t('common.cdnPrompt.switchBtn') }}
                </n-button>
                <button
                    type="button"
                    class="pill-dismiss-btn"
                    :aria-label="t('common.cdnPrompt.dismissAria')"
                    @click="handleDismiss"
                >
                    <n-icon :size="14" :component="X" />
                </button>
            </aside>
        </Transition>
    </div>
</template>

<style scoped>
.cdn-switch-pill {
    position: fixed;
    right: var(--ui-space-6);
    bottom: calc(var(--ui-space-6) + env(safe-area-inset-bottom, 0px));
    z-index: 1085;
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
    .cdn-switch-pill {
        right: var(--ui-space-4);
        left: var(--ui-space-4);
        bottom: calc(var(--ui-space-4) + env(safe-area-inset-bottom, 0px));
        max-width: none;
    }

    .pill-text {
        flex: 1;
        min-width: 0;
    }
}
</style>
