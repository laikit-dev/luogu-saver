<script setup lang="ts">
import { onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { NAlert, NButton, NSpin } from 'naive-ui';
import { ensureCurrentAuth } from '@/api/auth.ts';
import { currentAuthState, isAuthenticated, startCpOAuthLogin } from '@/utils/auth.ts';

/**
 * Renders the default slot only for a logged-in account whose permissions were loaded and
 * `allowed` is true. Otherwise shows exactly one of: login required, checking permissions,
 * login expired (re-login), permission check failed (retry), or no permission.
 */
defineProps<{
    allowed: boolean;
    redirect: string;
}>();

const { t } = useI18n();

onMounted(() => {
    void ensureCurrentAuth();
});
</script>

<template>
    <n-alert v-if="!isAuthenticated" type="warning" :title="t('user.auth.loginRequiredTitle')">
        {{ t('user.auth.loginRequiredDesc') }}
        <div class="access-gate-actions">
            <n-button type="primary" @click="startCpOAuthLogin(redirect)">
                {{ t('settings.account.login') }}
            </n-button>
        </div>
    </n-alert>
    <div
        v-else-if="currentAuthState === 'idle' || currentAuthState === 'loading'"
        class="access-gate-loading"
        role="status"
    >
        <n-spin size="small" />
        <span>{{ t('user.auth.checking') }}</span>
    </div>
    <n-alert
        v-else-if="currentAuthState === 'expired'"
        type="warning"
        :title="t('user.auth.expiredTitle')"
    >
        {{ t('user.auth.expiredDesc') }}
        <div class="access-gate-actions">
            <n-button type="primary" @click="startCpOAuthLogin(redirect)">
                {{ t('settings.account.relogin') }}
            </n-button>
        </div>
    </n-alert>
    <n-alert
        v-else-if="currentAuthState === 'failed'"
        type="error"
        :title="t('user.auth.checkFailedTitle')"
    >
        {{ t('user.auth.checkFailedDesc') }}
        <div class="access-gate-actions">
            <n-button @click="ensureCurrentAuth({ force: true })">{{
                t('common.actions.retry')
            }}</n-button>
        </div>
    </n-alert>
    <n-alert v-else-if="!allowed" type="error" :title="t('user.auth.forbiddenTitle')">
        {{ t('user.auth.forbiddenDesc') }}
    </n-alert>
    <slot v-else />
</template>

<style scoped>
.access-gate-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ui-inline-gap);
    margin-top: var(--ui-space-3);
}

.access-gate-loading {
    display: flex;
    align-items: center;
    gap: var(--ui-inline-gap);
    color: var(--ui-secondary-text-color);
}
</style>
