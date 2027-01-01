<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { NButton, NButtonGroup, NIcon, NTooltip, useMessage } from 'naive-ui';
import { LayoutGrid, Star } from 'lucide-vue-next';
import { canUseFocusView, type ViewMode } from '@/composables/useViewMode';

defineProps<{
    modelValue: ViewMode;
}>();

const emit = defineEmits<{
    'update:modelValue': [value: ViewMode];
}>();

const message = useMessage();
const { t } = useI18n();

const handleSwitch = (mode: ViewMode) => {
    if (mode === 'focus' && !canUseFocusView(window.innerWidth)) {
        message.warning(t('paste.viewMode.screenTooNarrow'));
        return;
    }
    emit('update:modelValue', mode);
};
</script>

<template>
    <n-button-group
        size="small"
        role="group"
        :aria-label="t('paste.viewMode.groupAria')"
        class="view-mode-switch"
    >
        <n-tooltip>
            <template #trigger>
                <n-button
                    :type="modelValue === 'default' ? 'primary' : 'default'"
                    :ghost="modelValue !== 'default'"
                    :aria-pressed="modelValue === 'default'"
                    class="view-mode-btn"
                    :class="{ 'is-active': modelValue === 'default' }"
                    @click="handleSwitch('default')"
                >
                    <template #icon>
                        <NIcon :component="LayoutGrid" />
                    </template>
                    {{ t('paste.viewMode.default') }}
                </n-button>
            </template>
            {{ t('paste.viewMode.defaultHint') }}
        </n-tooltip>
        <n-tooltip>
            <template #trigger>
                <n-button
                    :type="modelValue === 'focus' ? 'primary' : 'default'"
                    :ghost="modelValue !== 'focus'"
                    :aria-pressed="modelValue === 'focus'"
                    class="view-mode-btn"
                    :class="{ 'is-active': modelValue === 'focus' }"
                    @click="handleSwitch('focus')"
                >
                    <template #icon>
                        <NIcon :component="Star" />
                    </template>
                    {{ t('paste.viewMode.focus') }}
                </n-button>
            </template>
            {{ t('paste.viewMode.focusHint') }}
        </n-tooltip>
    </n-button-group>
</template>

<style scoped>
.view-mode-btn {
    transition: transform var(--ui-motion-instant) var(--ui-motion-ease-out);
}

.view-mode-btn:active {
    transform: scale(0.95);
}

.view-mode-btn :deep(.n-icon) {
    transition: transform var(--ui-motion-fast) var(--ui-motion-ease-spring);
}

.view-mode-btn.is-active :deep(.n-icon) {
    transform: scale(1.1);
}
</style>
