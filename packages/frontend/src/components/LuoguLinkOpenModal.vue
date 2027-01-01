<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { NButton, NCheckbox, NModal, NSpace } from 'naive-ui';
import {
    isPlainLeftClick,
    useLuoguLinkOpenPreference
} from '@/composables/useLuoguLinkOpenPreference';

const { t } = useI18n();
const router = useRouter();
const { mode, pendingPrompt, closePrompt } = useLuoguLinkOpenPreference();
const modalReady = ref(false);
const rememberChoice = ref(false);

onMounted(() => {
    void nextTick(() => {
        modalReady.value = true;
    });
});

watch(pendingPrompt, next => {
    if (next) {
        rememberChoice.value = false;
    }
});

const modalTitle = computed(() =>
    pendingPrompt.value?.kind === 'paste'
        ? t('common.luoguLinkModal.pasteTitle')
        : t('common.luoguLinkModal.articleTitle')
);

const saverHref = computed(() =>
    pendingPrompt.value ? router.resolve(pendingPrompt.value.inSitePath).href : undefined
);

function handleShowUpdate(show: boolean) {
    if (!show) {
        closePrompt();
    }
}

function handleOpenInSaver(event: MouseEvent) {
    const prompt = pendingPrompt.value;
    if (!prompt) return;
    if (rememberChoice.value) {
        mode.value = 'saver';
    }
    const { inSitePath } = prompt;
    closePrompt();

    if (isPlainLeftClick(event)) {
        event.preventDefault();
        void router.push(inSitePath);
    }
}

function handleOpenInSaverAux(event: MouseEvent) {
    if (event.button !== 1 || !pendingPrompt.value) return;
    if (rememberChoice.value) {
        mode.value = 'saver';
    }
    closePrompt();
}

function handleOpenLuoguOriginal(event: MouseEvent) {
    if (event.defaultPrevented || !pendingPrompt.value) return;
    if (rememberChoice.value) {
        mode.value = 'luogu';
    }
    closePrompt();
}

function handleOpenLuoguOriginalAux(event: MouseEvent) {
    if (event.button !== 1 || !pendingPrompt.value) return;
    if (rememberChoice.value) {
        mode.value = 'luogu';
    }
    closePrompt();
}
</script>

<template>
    <n-modal
        :show="modalReady && Boolean(pendingPrompt)"
        preset="card"
        :bordered="false"
        :title="modalTitle"
        style="width: min(420px, calc(100vw - 24px))"
        @update:show="handleShowUpdate"
    >
        <div v-if="pendingPrompt" class="luogu-link-prompt">
            <p class="prompt-desc">{{ t('common.luoguLinkModal.desc') }}</p>
            <p v-if="pendingPrompt.title" class="prompt-title">{{ pendingPrompt.title }}</p>
            <div class="prompt-url">{{ pendingPrompt.externalHref }}</div>
            <div class="prompt-remember">
                <n-checkbox v-model:checked="rememberChoice">{{
                    t('common.luoguLinkModal.remember')
                }}</n-checkbox>
                <div class="prompt-hint">{{ t('common.luoguLinkModal.hint') }}</div>
            </div>
            <n-space justify="end" class="prompt-actions">
                <n-button
                    tag="a"
                    secondary
                    :href="pendingPrompt.externalHref"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="prompt-action-link"
                    @click="handleOpenLuoguOriginal"
                    @auxclick="handleOpenLuoguOriginalAux"
                >
                    {{ t('common.luoguLinkModal.openOriginal') }}
                </n-button>
                <n-button
                    tag="a"
                    type="primary"
                    :href="saverHref"
                    class="prompt-action-link"
                    @click="handleOpenInSaver"
                    @auxclick="handleOpenInSaverAux"
                >
                    {{ t('common.luoguLinkModal.openSaver') }}
                </n-button>
            </n-space>
        </div>
    </n-modal>
</template>

<style scoped>
.luogu-link-prompt {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-3);
}
.prompt-desc {
    margin: 0;
    color: var(--ui-text-color);
    line-height: 1.55;
}
.prompt-title {
    margin: 0;
    font-weight: 600;
    color: var(--ui-card-title-color);
    overflow-wrap: anywhere;
}
.prompt-url {
    padding: var(--ui-space-2) var(--ui-space-3);
    border-radius: var(--ui-button-radius);
    background: var(--ui-panel-color);
    color: var(--ui-muted-text-color);
    font-family: var(--ui-font-family-mono);
    font-size: 12px;
    line-height: 1.5;
    overflow-wrap: anywhere;
}
.prompt-remember {
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.prompt-hint {
    color: var(--ui-muted-text-color);
    font-size: 12px;
    padding-left: 24px;
}
.prompt-actions {
    margin-top: var(--ui-space-1);
}
.prompt-action-link {
    text-decoration: none;
}
</style>
