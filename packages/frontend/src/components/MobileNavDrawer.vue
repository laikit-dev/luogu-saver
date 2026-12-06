<script setup lang="ts">
import { NDrawer } from 'naive-ui';
import AppSidebarContent from '@/components/AppSidebarContent.vue';

defineProps<{
    show: boolean;
    activeKey: string;
    unreadNotificationCount?: number;
    canShowAdmin?: boolean;
    sidebarLogoNavEnabled?: boolean;
}>();

const emit = defineEmits<{
    'update:show': [show: boolean];
    openTheme: [];
    openWhatsNew: [];
    openBookmarks: [];
    openNotifications: [];
    openPaintboardDialog: [];
    navigate: [];
}>();
</script>

<template>
    <n-drawer
        :show="show"
        placement="left"
        width="min(84vw, 280px)"
        :auto-focus="true"
        class="mobile-nav-drawer"
        @update:show="emit('update:show', $event)"
    >
        <AppSidebarContent
            mode="mobile"
            :collapsed="false"
            :active-key="activeKey"
            :unread-notification-count="unreadNotificationCount"
            :can-show-admin="canShowAdmin"
            :sidebar-logo-nav-enabled="sidebarLogoNavEnabled"
            @close-mobile="emit('update:show', false)"
            @open-theme="emit('openTheme')"
            @open-whats-new="emit('openWhatsNew')"
            @open-bookmarks="emit('openBookmarks')"
            @open-notifications="emit('openNotifications')"
            @open-paintboard-dialog="emit('openPaintboardDialog')"
            @navigate="emit('navigate')"
        />
    </n-drawer>
</template>
