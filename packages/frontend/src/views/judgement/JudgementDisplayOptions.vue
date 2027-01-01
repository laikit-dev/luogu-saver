<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { NCheckbox, NRadioButton, NRadioGroup } from 'naive-ui';
import type { JudgementDisplayOptions } from '@/utils/judgement.ts';

const { t } = useI18n();

defineProps<{
    layout: 'card' | 'table';
    options: JudgementDisplayOptions;
}>();

const emit = defineEmits<{
    'update:layout': [value: 'card' | 'table'];
    'update:option': [key: keyof JudgementDisplayOptions, value: boolean];
}>();
</script>

<template>
    <div class="display-option-panel">
        <div class="display-option-group">
            <strong>{{ t('judgement.display.layoutTitle') }}</strong>
            <n-radio-group
                :value="layout"
                :aria-label="t('judgement.display.layoutTitle')"
                @update:value="value => emit('update:layout', value)"
            >
                <n-radio-button value="card">{{ t('judgement.display.card') }}</n-radio-button>
                <n-radio-button value="table">{{ t('judgement.display.table') }}</n-radio-button>
            </n-radio-group>
        </div>
        <div class="display-option-group">
            <strong>{{ t('judgement.display.badgesTitle') }}</strong>
            <n-checkbox
                :checked="options.badge"
                label="Badge"
                @update:checked="val => emit('update:option', 'badge', val)"
            />
            <n-checkbox
                :checked="options.ccf"
                :label="t('judgement.display.oiCert')"
                @update:checked="val => emit('update:option', 'ccf', val)"
            />
            <n-checkbox
                :checked="options.xcpc"
                :label="t('judgement.display.xcpcCert')"
                @update:checked="val => emit('update:option', 'xcpc', val)"
            />
        </div>
        <div class="display-option-group">
            <strong>{{ t('judgement.display.contentTitle') }}</strong>
            <n-checkbox
                :checked="options.avatar"
                :label="t('judgement.display.avatar')"
                @update:checked="val => emit('update:option', 'avatar', val)"
            />
            <n-checkbox
                :checked="options.reason"
                :label="t('judgement.display.reason')"
                @update:checked="val => emit('update:option', 'reason', val)"
            />
            <n-checkbox
                :checked="options.time"
                :label="t('judgement.display.time')"
                @update:checked="val => emit('update:option', 'time', val)"
            />
        </div>
    </div>
</template>

<style scoped>
.display-option-panel {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-4);
}
.display-option-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ui-space-2) 14px;
}
.display-option-group strong {
    width: 100%;
}
</style>
