<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { NAlert, NButton, NCard, NInput, NModal, useMessage } from 'naive-ui';
import { createDeletionRequest, type DeletionRequestTargetType } from '@/api/deletion-request';
import { requestErrorMessage, resolveBackendMessage } from '@/utils/request';

const props = defineProps<{
    show: boolean;
    targetType: DeletionRequestTargetType;
    targetId: string;
}>();

const emit = defineEmits<{
    (e: 'update:show', value: boolean): void;
    (e: 'submitted'): void;
}>();

const message = useMessage();
const { t } = useI18n();
const modalReady = ref(false);
const reason = ref('');
const submitting = ref(false);

onMounted(() => {
    void nextTick(() => {
        modalReady.value = true;
    });
});

const targetLabel = () =>
    props.targetType === 'article'
        ? t('article.deletionModal.targetArticle')
        : t('article.deletionModal.targetPaste');

const close = () => {
    emit('update:show', false);
};

const handleSubmit = async () => {
    const trimmedReason = reason.value.trim();
    if (!trimmedReason) {
        message.warning(t('article.deletionModal.reasonRequired'));
        return;
    }

    submitting.value = true;
    try {
        const res = await createDeletionRequest(props.targetType, props.targetId, trimmedReason);
        if (res.code === 200) {
            message.success(t('article.deletionModal.submitted'));
            reason.value = '';
            emit('submitted');
            close();
            return;
        }
        if (res.code === 409) {
            message.warning(t('article.deletionModal.duplicate'));
            close();
            return;
        }
        message.error(resolveBackendMessage(res, t('article.deletionModal.submitFailed')));
    } catch (error) {
        message.error(requestErrorMessage(error, t('article.deletionModal.submitFailed')));
    } finally {
        submitting.value = false;
    }
};
</script>

<template>
    <n-modal :show="modalReady && show" @update:show="value => emit('update:show', value)">
        <n-card
            :bordered="false"
            role="dialog"
            aria-modal="true"
            :title="t('article.deletionModal.title', { target: targetLabel(), id: targetId })"
            :style="{ width: 'min(520px, calc(100vw - 32px))' }"
        >
            <n-alert type="info" :bordered="true" class="policy-alert">
                {{ t('article.deletionModal.policyPrefix') }}
                <router-link
                    to="/deletion"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="policy-link"
                >
                    {{ t('article.deletionModal.policyLink') }} </router-link
                >{{ t('article.deletionModal.policySuffix') }}
            </n-alert>

            <n-input
                v-model:value="reason"
                type="textarea"
                :placeholder="t('article.deletionModal.placeholder')"
                maxlength="500"
                show-count
                :autosize="{ minRows: 4, maxRows: 8 }"
            />

            <template #footer>
                <div class="modal-actions">
                    <n-button :disabled="submitting" @click="close">{{
                        t('common.actions.cancel')
                    }}</n-button>
                    <n-button type="error" :loading="submitting" @click="handleSubmit">
                        {{ t('article.deletionModal.submit') }}
                    </n-button>
                </div>
            </template>
        </n-card>
    </n-modal>
</template>

<style scoped>
.policy-alert {
    margin-bottom: var(--ui-space-4);
}

.policy-link {
    color: var(--ui-link-color);
    text-decoration: none;
}

.policy-link:hover {
    color: var(--ui-link-hover-color);
}

.modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--ui-space-3);
}
</style>
