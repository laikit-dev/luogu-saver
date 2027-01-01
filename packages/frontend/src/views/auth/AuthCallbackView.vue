<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { NButton, NIcon, NSpin } from 'naive-ui';
import { AlertCircle, ExternalLink, LogIn, RotateCcw } from 'lucide-vue-next';
import Card from '@/components/Card.vue';
import { exchangeCpOAuthCode } from '@/api/auth.ts';
import { setAuthToken, setCurrentAuth, startCpOAuthLogin } from '@/utils/auth.ts';

const CP_OAUTH_BINDINGS_URL = 'https://www.cpoauth.com/profile?tab=bindings';

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const errorTitle = ref('');
const errorMessage = ref('');
const showBindLuoguAction = ref(false);

type CallbackErrorCopy = { title: string; message: string };

const getDefaultCallbackError = (): CallbackErrorCopy => ({
    title: t('user.auth.callback.failedTitle'),
    message: t('user.auth.callback.failedDesc')
});
const getUnlinkedLuoguError = (): CallbackErrorCopy => ({
    title: t('user.auth.callback.unlinkedTitle'),
    message: t('user.auth.callback.unlinkedDesc')
});
const getAlreadyBoundLuoguError = (): CallbackErrorCopy => ({
    title: t('user.auth.callback.alreadyBoundTitle'),
    message: t('user.auth.callback.alreadyBoundDesc')
});

function resolveCallbackError(error: string, rawMessage: unknown): CallbackErrorCopy {
    const message = typeof rawMessage === 'string' ? rawMessage : '';
    const isUnlinkedLuogu =
        error === 'luogu_account_not_linked' ||
        message === 'CP OAuth account has no linked Luogu account' ||
        message.includes('尚未绑定洛谷账号');
    if (isUnlinkedLuogu) {
        showBindLuoguAction.value = true;
        return getUnlinkedLuoguError();
    }

    const isAlreadyBound =
        error === 'luogu_account_already_bound' ||
        message === 'Luogu account is already bound to another CP OAuth account';
    if (isAlreadyBound) {
        return getAlreadyBoundLuoguError();
    }

    if (error === 'access_denied') {
        return {
            title: t('user.auth.callback.cancelledTitle'),
            message: t('user.auth.callback.cancelledDesc')
        };
    }
    if (error === 'invalid_request') {
        return {
            title: t('user.auth.callback.failedTitle'),
            message: t('user.auth.callback.invalidParamsDesc')
        };
    }
    return getDefaultCallbackError();
}

onMounted(async () => {
    const error = route.query.error as string | undefined;
    if (error) {
        const resolved = resolveCallbackError(error, route.query.message);
        errorTitle.value = resolved.title;
        errorMessage.value = resolved.message;
        return;
    }

    const code = route.query.code as string | undefined;
    if (!code) {
        errorTitle.value = t('user.auth.callback.failedTitle');
        errorMessage.value = t('user.auth.callback.missingCodeDesc');
        return;
    }

    try {
        const response = await exchangeCpOAuthCode(code);
        if (response.code !== 200 || !response.data?.token) {
            errorTitle.value = t('user.auth.callback.failedTitle');
            errorMessage.value = t('user.auth.callback.invalidCodeDesc');
            return;
        }
        setAuthToken(response.data.token);
        setCurrentAuth({
            uid: response.data.uid,
            role: response.data.role,
            registeredUser: response.data.registeredUser
        });
        const redirect = (route.query.redirect as string | undefined) || '/';
        await router.replace(
            redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/'
        );
    } catch {
        errorTitle.value = t('user.auth.callback.failedTitle');
        errorMessage.value = t('user.auth.callback.failedDesc');
    }
});
</script>

<template>
    <div class="auth-callback">
        <Card class="auth-card">
            <div v-if="errorMessage" class="auth-state" role="alert">
                <div class="auth-badge is-error" aria-hidden="true">
                    <n-icon :component="AlertCircle" :size="24" />
                </div>
                <h1 class="auth-title">{{ errorTitle }}</h1>
                <p class="auth-desc">{{ errorMessage }}</p>
                <div class="auth-actions">
                    <n-button
                        v-if="showBindLuoguAction"
                        tag="a"
                        type="primary"
                        :href="CP_OAUTH_BINDINGS_URL"
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        <template #icon>
                            <n-icon :component="ExternalLink" />
                        </template>
                        {{ t('user.auth.callback.goBindBtn') }}
                    </n-button>
                    <n-button
                        :type="showBindLuoguAction ? 'default' : 'primary'"
                        :secondary="showBindLuoguAction"
                        @click="startCpOAuthLogin('/')"
                    >
                        <template #icon>
                            <n-icon :component="RotateCcw" />
                        </template>
                        {{ t('user.auth.callback.reloginBtn') }}
                    </n-button>
                    <n-button secondary @click="router.replace('/')">{{
                        t('home.notFound.backHome')
                    }}</n-button>
                </div>
            </div>

            <div v-else class="auth-state" role="status" aria-live="polite">
                <div class="auth-badge" aria-hidden="true">
                    <n-icon :component="LogIn" :size="24" />
                </div>
                <h1 class="auth-title">{{ t('user.auth.callback.verifyingTitle') }}</h1>
                <p class="auth-desc">{{ t('user.auth.callback.verifyingDesc') }}</p>
                <div class="auth-spinner">
                    <n-spin size="medium" />
                </div>
            </div>
        </Card>
    </div>
</template>

<style scoped>
.auth-callback {
    box-sizing: border-box;
    width: 100%;
    max-width: 480px;
    margin: clamp(32px, 10vh, 96px) auto;
}

.auth-card {
    width: 100%;
}

.auth-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: var(--ui-space-4) var(--ui-space-2);
}

.auth-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    height: 48px;
    margin-bottom: var(--ui-space-4);
    border-radius: 14px;
    background: var(--ui-panel-color);
    color: var(--ui-primary-color);
}

.auth-badge.is-error {
    background: var(--ui-alert-error-background-color);
    color: var(--ui-error-color);
}

.auth-title {
    margin: 0;
    color: var(--ui-card-title-color);
    font-size: 18px;
    font-weight: 600;
    line-height: 1.4;
}

.auth-desc {
    margin: var(--ui-space-2) 0 0;
    max-width: 360px;
    color: var(--ui-secondary-text-color);
    font-size: 14px;
    line-height: 1.6;
}

.auth-spinner {
    margin-top: var(--ui-space-5);
}

.auth-actions {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: var(--ui-space-2);
    margin-top: var(--ui-space-5);
}
</style>
