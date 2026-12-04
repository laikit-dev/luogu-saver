<script setup lang="ts">
import { computed, watch } from 'vue';
import type { LinkIconGroup } from '@/utils/enhanced-links';
import { atcoderIconDef, LINK_ICON_DEFS, loadAtCoderIcon } from '@/utils/link-icons';

const props = defineProps<{
    group: LinkIconGroup;
}>();

watch(
    () => props.group,
    group => {
        if (group === 'atcoder' && !atcoderIconDef.value) {
            void loadAtCoderIcon().catch(() => {});
        }
    },
    { immediate: true }
);

const def = computed(() =>
    props.group === 'atcoder' && atcoderIconDef.value
        ? atcoderIconDef.value
        : LINK_ICON_DEFS[props.group]
);
</script>

<template>
    <span :class="['lgs-link-icon', `lgs-link-icon--${group}`]" aria-hidden="true">
        <svg
            xmlns="http://www.w3.org/2000/svg"
            :viewBox="def.viewBox"
            :fill="def.fill ? 'currentColor' : 'none'"
            :stroke="def.fill ? 'none' : 'currentColor'"
            :stroke-width="def.fill ? undefined : 2"
            :stroke-linecap="def.fill ? undefined : 'round'"
            :stroke-linejoin="def.fill ? undefined : 'round'"
        >
            <component
                :is="el.tag"
                v-for="(el, index) in def.elements"
                :key="index"
                v-bind="el.attrs"
            />
        </svg>
    </span>
</template>
