<script setup lang="ts">
withDefaults(
    defineProps<{
        content: string;
        color?: string;
        maxWidth?: number;
    }>(),
    {
        color: undefined,
        maxWidth: 120
    }
);
</script>

<template>
    <span
        class="user-badge"
        :title="content"
        :style="{
            backgroundColor: color || undefined,
            maxWidth: `${maxWidth}px`
        }"
    >
        {{ content }}
    </span>
</template>

<style scoped>
.user-badge {
    display: inline-block;
    overflow: hidden;
    color: #fff;
    font-size: 12px;
    line-height: 18px;
    padding: 0 5px;
    border-radius: var(--ui-tag-radius);
    text-overflow: ellipsis;
    white-space: nowrap;
    background: var(--luogu-user-color, var(--ui-primary-color));
    vertical-align: middle;
}
</style>
