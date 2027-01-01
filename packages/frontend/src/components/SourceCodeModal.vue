<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { NButton, NCard, NModal, useMessage } from 'naive-ui';

const props = defineProps<{ show: boolean; source: string }>();
const emit = defineEmits<{ 'update:show': [value: boolean] }>();
const message = useMessage();
const { t } = useI18n();
const modalReady = ref(false);
const copying = ref(false);

onMounted(() => {
    void nextTick(() => {
        modalReady.value = true;
    });
});

async function copyAll() {
    copying.value = true;
    try {
        await navigator.clipboard.writeText(props.source);
        message.success(t('article.sourceModal.copied'));
    } catch {
        message.error(t('article.sourceModal.copyFailed'));
    } finally {
        copying.value = false;
    }
}
</script>

<template>
    <n-modal :show="modalReady && show" @update:show="value => emit('update:show', value)">
        <n-card
            :title="t('article.sourceModal.title')"
            class="source-modal"
            :bordered="false"
            role="dialog"
            aria-modal="true"
            :aria-label="t('article.sourceModal.title')"
        >
            <pre
                class="source-code"
                tabindex="0"
                :aria-label="t('article.sourceModal.contentAria')"
            ><code class="language-markdown">{{ source }}</code></pre>
            <template #footer>
                <div class="source-actions">
                    <n-button @click="emit('update:show', false)">{{
                        t('common.actions.close')
                    }}</n-button>
                    <n-button type="primary" :loading="copying" @click="copyAll">{{
                        t('article.sourceModal.copyAll')
                    }}</n-button>
                </div>
            </template>
        </n-card>
    </n-modal>
</template>

<style scoped>
.source-modal {
    width: min(960px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
}
.source-code {
    box-sizing: border-box;
    max-height: max(120px, calc(100dvh - 260px));
    overflow: auto;
    margin: 0;
    padding: var(--ui-space-4);
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius);
    background: var(--ui-panel-color);
    color: var(--ui-text-color);
    font-family: var(--ui-font-family-mono);
    font-size: 14px;
    line-height: 1.7;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    -webkit-user-select: text;
    user-select: text;
}
.source-code code {
    font: inherit;
}
.source-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--ui-space-2);
}
</style>
