<script setup lang="ts">
import { computed } from 'vue';
import MarkedText from '@/components/MarkedText.vue';
import { isJudgementSuspendedName } from '@/utils/judgement.ts';

const props = defineProps<{
    records?: Array<{ name: string; current_name?: string; previous_recorded_names?: string[] }>;
    keyword?: string;
    collapsible?: boolean;
}>();

const searchTerm = computed(() => props.keyword?.trim().toLowerCase() ?? '');

const history = computed(() =>
    (props.records ?? [])
        .map(record => ({
            name: record.name,
            showRecordedName: Boolean(
                !props.keyword?.trim() &&
                record.current_name &&
                record.name !== record.current_name &&
                !isJudgementSuspendedName(record.name)
            ),
            previousNames: (record.previous_recorded_names ?? []).filter(
                name =>
                    name !== record.name &&
                    name !== record.current_name &&
                    !isJudgementSuspendedName(name) &&
                    (!searchTerm.value || name.toLowerCase().includes(searchTerm.value))
            )
        }))
        .filter(record => record.showRecordedName || record.previousNames.length)
);
</script>

<template>
    <component
        :is="collapsible ? 'details' : 'div'"
        v-if="history.length"
        class="judgement-name-history"
    >
        <summary v-if="collapsible" class="judgement-name-history-toggle">用户名记录</summary>
        <template v-for="record in history" :key="record.name">
            <div v-if="record.showRecordedName" class="judgement-recorded-name">
                记录产生时用户名：<MarkedText :text="record.name" :keyword="keyword ?? ''" />
            </div>
            <div v-if="record.previousNames.length" class="judgement-recorded-name">
                曾用名：<MarkedText
                    :text="record.previousNames.join('、')"
                    :keyword="keyword ?? ''"
                />
            </div>
        </template>
    </component>
</template>

<style scoped>
.judgement-name-history-toggle,
.judgement-recorded-name {
    margin-top: var(--ui-space-1);
    color: var(--ui-secondary-text-color);
    font-size: 0.875em;
    overflow-wrap: anywhere;
}
.judgement-name-history-toggle {
    width: fit-content;
    cursor: pointer;
}
.judgement-name-history-toggle:hover {
    color: var(--ui-primary-color);
}
.judgement-name-history-toggle:focus-visible {
    outline: 2px solid var(--ui-primary-color);
    outline-offset: 2px;
}
</style>
