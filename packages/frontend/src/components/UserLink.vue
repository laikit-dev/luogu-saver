<script setup lang="ts">
import { computed } from 'vue';
import { NAvatar } from 'naive-ui';
import type { UserIdentity } from '@/types/user';
import { formatLuoguUsername, isSuspendedUsername } from '@/utils/user';
import { getLuoguAvatarFallbackUrl, getLuoguAvatarUrl } from '@/utils/media';
import UserBadge from './UserBadge.vue';
import UserPrizeBadge from './UserPrizeBadge.vue';

const props = defineProps<{
    user?: UserIdentity;
    showAvatar?: boolean;
}>();

const suspended = computed(() => isSuspendedUsername(props.user?.name));
const displayName = computed(() => formatLuoguUsername(props.user?.name));
</script>

<template>
    <span class="user-link-container" :class="`user-${user?.color || 'Gray'}`">
        <n-avatar
            v-if="showAvatar"
            class="user-link-avatar"
            round
            size="small"
            :src="getLuoguAvatarUrl(user?.id)"
            :fallback-src="getLuoguAvatarFallbackUrl(user?.id)"
        />
        <router-link
            v-if="user?.id"
            :to="`/user/${user.id}`"
            class="user-name"
            :class="{ 'is-suspended': suspended }"
            @click.stop
        >
            <template v-if="suspended">{{ displayName }}</template>
            <slot v-else name="name">{{ displayName }}</slot>
        </router-link>
        <span v-else class="user-name" :class="{ 'is-suspended': suspended }">
            <template v-if="suspended">{{ displayName }}</template>
            <slot v-else name="name">{{ displayName }}</slot>
        </span>
        <UserPrizeBadge
            v-if="user && ((user.ccfLevel ?? 0) > 0 || (user.xcpcLevel ?? 0) > 0)"
            :ccf-level="user.ccfLevel ?? 0"
            :xcpc-level="user.xcpcLevel ?? 0"
            :size="showAvatar ? 16 : 14"
        />
        <UserBadge v-if="user?.badge" :content="user.badge" />
    </span>
</template>

<style scoped>
.user-link-container {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    max-width: 100%;
}
.user-link-avatar {
    flex: none;
    margin-right: var(--ui-inline-gap);
}
.user-name {
    color: inherit;
    overflow-wrap: anywhere;
    text-decoration: none;
    font-weight: 600;
    transition: opacity 0.2s;
}
.user-name.is-suspended {
    text-decoration: line-through;
}
.user-name:hover {
    opacity: 0.8;
}
</style>
