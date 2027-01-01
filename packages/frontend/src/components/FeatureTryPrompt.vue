<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { NButton, NCard, NIcon, NTooltip, useMessage } from 'naive-ui';
import { Sparkles, X } from 'lucide-vue-next';
import { useSurfaceStyle } from '@/composables/useSurfaceStyle.ts';
import { useGrayscaleMode } from '@/composables/useGrayscaleMode.ts';
import { useWhatsNew } from '@/composables/useWhatsNew.ts';
import { FEATURE_TRY_PROMPT_STORAGE_KEY } from '@/utils/constants.ts';

type PromptState = 'pending' | 'applied' | 'dismissed';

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

const { t } = useI18n();
const message = useMessage();
const { surfaceStyle } = useSurfaceStyle();
const { grayscaleEnabled } = useGrayscaleMode();
const { markFeatureSeen } = useWhatsNew();

function readPromptState(raw: string | null = getStoredPromptValue()): PromptState {
    if (raw === 'applied' || raw === 'dismissed') return raw;
    return 'pending';
}

function getStoredPromptValue(): string | null {
    if (typeof localStorage === 'undefined') return null;
    try {
        return localStorage.getItem(FEATURE_TRY_PROMPT_STORAGE_KEY);
    } catch {
        return null;
    }
}

function writePromptState(next: Exclude<PromptState, 'pending'>) {
    storedState.value = next;
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem(FEATURE_TRY_PROMPT_STORAGE_KEY, next);
    } catch {
        // Ignore storage write errors (e.g. private browsing quota).
    }
}

const storedState = ref<PromptState>(readPromptState());
const show = ref(false);
let showTimer: number | null = null;

const alreadyUsingNewLook = computed(
    () => surfaceStyle.value === 'flat' && grayscaleEnabled.value === true
);

const isEligible = computed(() => storedState.value === 'pending' && !alreadyUsingNewLook.value);

function clearShowTimer() {
    if (showTimer === null) return;
    window.clearTimeout(showTimer);
    showTimer = null;
}

function schedulePrompt() {
    clearShowTimer();

    if (!isEligible.value || props.blocked || document.visibilityState !== 'visible') {
        show.value = false;
        return;
    }

    showTimer = window.setTimeout(() => {
        showTimer = null;
        if (isEligible.value && !props.blocked && document.visibilityState === 'visible') {
            show.value = true;
        }
    }, 2200);
}

function handleApply() {
    surfaceStyle.value = 'flat';
    grayscaleEnabled.value = true;
    markFeatureSeen('flat-surface');
    markFeatureSeen('low-saturation-mode');
    writePromptState('applied');
    show.value = false;
    message.success(t('common.featureTry.appliedNotice'));
}

function handleDismiss() {
    writePromptState('dismissed');
    show.value = false;
}

function handleVisibilityChange() {
    schedulePrompt();
}

function handleStorageChange(event: StorageEvent) {
    if (event.key === FEATURE_TRY_PROMPT_STORAGE_KEY) {
        storedState.value = readPromptState(event.newValue);
    }
}

watch(show, visible => {
    emit('update:visible', visible);
});

watch([isEligible, () => props.blocked], schedulePrompt, { immediate: true });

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
    <div class="feature-try-prompt-region" aria-live="polite" aria-atomic="true">
        <Transition name="ui-float-up">
            <aside v-if="show" class="feature-try-prompt" :aria-label="t('common.featureTry.aria')">
                <n-card
                    class="feature-try-prompt-card"
                    :bordered="false"
                    content-style="padding: 14px;"
                >
                    <div class="prompt-heading">
                        <div class="feature-icon" aria-hidden="true">
                            <n-icon :component="Sparkles" />
                        </div>

                        <div class="prompt-copy">
                            <strong>{{ t('common.featureTry.title') }}</strong>
                            <span>{{ t('common.featureTry.desc') }}</span>
                        </div>

                        <n-tooltip trigger="hover" placement="top">
                            <template #trigger>
                                <n-button
                                    class="dismiss-button"
                                    quaternary
                                    circle
                                    size="small"
                                    :aria-label="t('common.featureTry.dontShowAgain')"
                                    @click="handleDismiss"
                                >
                                    <template #icon>
                                        <n-icon :component="X" />
                                    </template>
                                </n-button>
                            </template>
                            {{ t('common.featureTry.dontShowAgain') }}
                        </n-tooltip>
                    </div>

                    <div class="prompt-actions">
                        <n-button
                            class="try-action"
                            type="primary"
                            size="small"
                            @click="handleApply"
                        >
                            <template #icon>
                                <n-icon :component="Sparkles" />
                            </template>
                            {{ t('common.featureTry.action') }}
                        </n-button>
                    </div>
                </n-card>
            </aside>
        </Transition>
    </div>
</template>

<style scoped>
.feature-try-prompt {
    position: fixed;
    right: var(--ui-space-6);
    bottom: calc(var(--ui-space-6) + env(safe-area-inset-bottom, 0px));
    z-index: 1100;
    width: min(360px, calc(100vw - 48px));
}

.feature-try-prompt-card {
    position: relative;
    overflow: hidden;
    color: var(--ui-text-color);
    background: var(--ui-translucent-card-color);
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius);
    box-shadow: var(--ui-elevated-shadow);
    backdrop-filter: blur(14px);
}

.feature-try-prompt-card::before {
    position: absolute;
    inset: 0 auto 0 0;
    width: 3px;
    content: '';
    background: var(--ui-primary-color);
}

.prompt-heading {
    display: grid;
    grid-template-columns: 38px minmax(0, 1fr) 28px;
    gap: 10px;
    align-items: start;
}

.feature-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 38px;
    height: 38px;
    color: var(--ui-primary-color);
    background: var(--ui-panel-color);
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius);
}

.feature-icon .n-icon {
    font-size: 20px;
}

.prompt-copy {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 3px;
    padding-top: 1px;
}

.prompt-copy strong {
    color: var(--ui-card-title-color);
    font-size: 14px;
    line-height: 1.4;
    letter-spacing: 0;
}

.prompt-copy span {
    color: var(--ui-muted-text-color);
    line-height: 1.5;
    overflow-wrap: anywhere;
}

.dismiss-button {
    width: 28px;
    height: 28px;
    min-width: 28px;
    color: var(--ui-muted-text-color);
}

.prompt-actions {
    display: flex;
    justify-content: flex-end;
    margin-top: var(--ui-space-3);
    margin-left: 48px;
}

.try-action {
    min-width: 144px;
}

@media (max-width: 600px) {
    .feature-try-prompt {
        right: 68px;
        bottom: calc(var(--ui-space-3) + env(safe-area-inset-bottom, 0px));
        left: var(--ui-space-3);
        width: auto;
    }

    .prompt-actions {
        margin-left: 48px;
    }

    .try-action {
        width: 100%;
    }
}

@media (max-width: 360px) {
    .feature-try-prompt {
        right: 60px;
        left: var(--ui-space-2);
    }

    .prompt-heading {
        grid-template-columns: minmax(0, 1fr) 28px;
    }

    .feature-icon {
        display: none;
    }

    .prompt-actions {
        margin-left: 0;
    }
}
</style>
