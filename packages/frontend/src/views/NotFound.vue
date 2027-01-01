<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { NButton, NIcon } from 'naive-ui';
import { House, MapPinOff } from 'lucide-vue-next';
import Card from '@/components/Card.vue';
import CardTitle from '@/components/CardTitle.vue';

const { t } = useI18n();
</script>

<template>
    <div class="not-found-page">
        <CardTitle :title="t('home.notFound.title')" :icon="MapPinOff" />

        <Card>
            <p class="not-found-text">{{ t('home.notFound.desc') }}</p>
            <RouterLink v-slot="{ href, navigate }" to="/" custom>
                <n-button tag="a" type="primary" :href="href" @click="navigate">
                    <template #icon>
                        <n-icon :component="House" />
                    </template>
                    {{ t('home.notFound.backHome') }}
                </n-button>
            </RouterLink>
        </Card>
    </div>
</template>

<style scoped>
.not-found-page {
    display: flex;
    flex-direction: column;
    gap: var(--ui-section-gap);
    max-width: 1220px;
    margin: 0 auto;
}

.not-found-text {
    margin: 0 0 var(--ui-space-4);
    color: var(--ui-secondary-text-color);
    line-height: 1.6;
}
</style>
