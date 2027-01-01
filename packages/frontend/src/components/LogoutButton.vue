<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { NButton, NPopconfirm } from 'naive-ui';

const emit = defineEmits<{ confirm: [] }>();
const { t } = useI18n();
</script>

<template>
    <n-popconfirm
        :positive-text="t('user.auth.continue')"
        :negative-text="t('common.actions.cancel')"
        :positive-button-props="{ type: 'error' }"
        @positive-click="emit('confirm')"
    >
        <template #trigger>
            <n-button secondary type="error">{{ t('user.auth.logout') }}</n-button>
        </template>
        {{ t('user.auth.logoutConfirm') }}
    </n-popconfirm>
</template>
