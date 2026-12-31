<script setup lang="ts">
import MarkedText from '@/components/MarkedText.vue';
import { formatLuoguUsername } from '@/utils/user.ts';

defineProps<{
    records?: Array<{ name: string; current_name?: string; previous_recorded_names?: string[] }>;
    keyword?: string;
}>();
</script>

<template>
    <template v-for="record in records" :key="record.name">
        <div
            v-if="record.current_name && record.name !== record.current_name"
            class="judgement-recorded-name"
        >
            记录产生时用户名：<MarkedText
                :text="formatLuoguUsername(record.name)"
                :keyword="keyword ?? ''"
            />
        </div>
        <div v-if="record.previous_recorded_names?.length" class="judgement-recorded-name">
            曾用名：<MarkedText
                :text="record.previous_recorded_names.join('、')"
                :keyword="keyword ?? ''"
            />
        </div>
    </template>
</template>

<style scoped>
.judgement-recorded-name {
    margin-top: var(--ui-space-1);
    color: var(--ui-secondary-text-color);
    font-size: 0.875em;
    overflow-wrap: anywhere;
}
</style>
