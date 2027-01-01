<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { NCard, NSpace, NButton, NText, NIcon } from 'naive-ui';
import { ChartNoAxesCombined } from 'lucide-vue-next';
import { trackingConsent } from '@/utils/tracking-consent.ts';

const { t } = useI18n();
const show = ref(false);
const emit = defineEmits<{
    'update:blocking': [blocking: boolean];
}>();
let showTimer: number | null = null;

onMounted(() => {
    const consent = trackingConsent.value;
    emit('update:blocking', consent === 'unset');
    if (consent === 'unset') {
        showTimer = window.setTimeout(() => {
            showTimer = null;
            show.value = true;
        }, 500);
    }
});

onUnmounted(() => {
    if (showTimer !== null) window.clearTimeout(showTimer);
});

const handleAccept = () => {
    trackingConsent.value = 'allowed';
    show.value = false;
    emit('update:blocking', false);
};

const handleReject = () => {
    trackingConsent.value = 'denied';
    show.value = false;
    emit('update:blocking', false);
};
</script>

<template>
    <Transition name="slide-up">
        <div v-if="show" class="consent-banner">
            <n-card content-style="padding: 16px;" :bordered="false" class="consent-card">
                <div class="content-wrapper">
                    <div class="text-section">
                        <div class="icon-wrapper">
                            <n-icon size="24" color="var(--ui-primary-color)">
                                <ChartNoAxesCombined />
                            </n-icon>
                        </div>
                        <div class="text-content">
                            <n-text strong>{{ t('common.trackingConsent.title') }}</n-text>
                            <n-text depth="3" class="description">
                                {{ t('common.trackingConsent.descPrefix') }}
                                <router-link to="/privacy" class="policy-link">
                                    {{ t('common.trackingConsent.privacyLink') }}
                                </router-link>
                            </n-text>
                        </div>
                    </div>

                    <n-space class="action-section">
                        <n-button secondary @click="handleReject">
                            {{ t('common.trackingConsent.reject') }}
                        </n-button>
                        <n-button type="primary" @click="handleAccept">
                            {{ t('common.trackingConsent.accept') }}
                        </n-button>
                    </n-space>
                </div>
            </n-card>
        </div>
    </Transition>
</template>

<style scoped>
.consent-banner {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    width: 90%;
    max-width: 800px;
    z-index: 9999;
}

.consent-card {
    box-shadow: var(--ui-elevated-shadow);
    border-radius: var(--ui-card-radius);
    background-color: var(--ui-translucent-card-color);
    backdrop-filter: blur(10px);
    border: 1px solid var(--ui-border-color);
}

.content-wrapper {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
}

.text-section {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    flex: 1;
}

.description {
    display: block;
    margin-top: 2px;
    line-height: 1.5;
}

.policy-link {
    color: var(--ui-link-color);
    text-decoration: none;
}

.policy-link:hover,
.policy-link:focus-visible {
    color: var(--ui-link-hover-color);
    text-decoration: underline;
}

.action-section {
    flex-shrink: 0;
}

@media (max-width: 600px) {
    .consent-banner {
        bottom: 0;
        left: 0;
        width: 100%;
        transform: none;
        border-radius: var(--ui-card-radius) var(--ui-card-radius) 0 0;
    }

    .consent-card {
        border-radius: var(--ui-card-radius) var(--ui-card-radius) 0 0;
    }

    .content-wrapper {
        flex-direction: column;
        align-items: flex-start;
    }

    .action-section {
        width: 100%;
        justify-content: flex-end;
        margin-top: 12px;
    }
}

.slide-up-enter-active {
    transition:
        opacity var(--ui-motion-normal) var(--ui-motion-ease-out),
        transform var(--ui-motion-normal) var(--ui-motion-ease-out);
}

.slide-up-leave-active {
    transition:
        opacity var(--ui-motion-fast) var(--ui-motion-ease-in),
        transform var(--ui-motion-fast) var(--ui-motion-ease-in);
}

.slide-up-enter-from,
.slide-up-leave-to {
    transform: translate(-50%, 16px);
    opacity: 0;
}

@media (max-width: 600px) {
    .slide-up-enter-from,
    .slide-up-leave-to {
        transform: translateY(16px);
    }
}
</style>
