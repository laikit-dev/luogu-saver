<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import MarkedText from '@/components/MarkedText.vue';
import { isJudgementSuspendedName } from '@/utils/judgement.ts';
import { markMatchingText } from '@/utils/render.ts';

const props = defineProps<{
    record: { name: string; current_name?: string; previous_recorded_names?: string[] };
    searchName?: string;
}>();

const { t } = useI18n();

const matchingName = computed(() => {
    const term = props.searchName?.trim();
    if (!term) return undefined;
    return props.record.previous_recorded_names?.find(
        name =>
            name !== props.record.name &&
            name !== props.record.current_name &&
            !isJudgementSuspendedName(name) &&
            markMatchingText(name, term).some(segment => segment.marked)
    );
});
</script>

<template>
    <div v-if="matchingName" class="judgement-recorded-name">
        {{ t('judgement.formerNamePrefix')
        }}<MarkedText :text="matchingName" :keyword="searchName" />
    </div>
</template>

<style scoped>
.judgement-recorded-name {
    margin-top: var(--ui-space-1);
    color: var(--ui-secondary-text-color);
    font-size: 0.875em;
    overflow-wrap: anywhere;
}
</style>
