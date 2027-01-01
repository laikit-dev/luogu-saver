<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { NIcon } from 'naive-ui';
import { UserCog, UserMinus, UserPlus, UserRound } from 'lucide-vue-next';
import Card from '@/components/Card.vue';
import JudgementRecordedNames from '@/components/JudgementRecordedNames.vue';
import MarkedText from '@/components/MarkedText.vue';
import UserBadge from '@/components/UserBadge.vue';
import UserPrizeBadge from '@/components/UserPrizeBadge.vue';
import type { JudgementItem } from '@/api/judgement.ts';
import {
    formatJudgementTime,
    getJudgementPermissionNames,
    isJudgementSuspendedName,
    judgementUserColors,
    type JudgementDisplayOptions
} from '@/utils/judgement.ts';
import { useLuoguSource } from '@/utils/luogu-source.ts';
import { formatLuoguUsername } from '@/utils/user.ts';
import { getLuoguAvatarUrl, handleLuoguAvatarError } from '@/utils/media.ts';

const props = defineProps<{
    item: JudgementItem;
    groupItems?: JudgementItem[];
    displayOptions: JudgementDisplayOptions;
    nameKeyword?: string;
    nameSearch?: string;
    reasonKeyword?: string;
}>();

const { t } = useI18n();
const { buildLuoguUrl } = useLuoguSource();
const records = computed(() => (props.groupItems?.length ? props.groupItems : [props.item]));
const users = computed(() => {
    const usersByUid = new Map<number, Map<string, JudgementItem>>();
    for (const item of records.value) {
        const names = usersByUid.get(item.uid) ?? new Map<string, JudgementItem>();
        if (!names.has(item.name)) names.set(item.name, item);
        usersByUid.set(item.uid, names);
    }
    return [...usersByUid].map(([uid, names]) => ({
        uid,
        name: names.keys().next().value ?? String(uid),
        records: [...names.values()].map(item => ({
            ...item,
            color: judgementUserColors[item.user.color?.toLowerCase() ?? '']
        }))
    }));
});
const timeRange = computed(() => {
    const times = records.value.map(item => item.time);
    const start = Math.min(...times);
    return {
        datetime: new Date(start * 1000).toISOString(),
        start: formatJudgementTime(start),
        end: formatJudgementTime(Math.max(...times))
    };
});
const revokedPermissions = computed(() =>
    getJudgementPermissionNames(props.item.revoked_permission)
);
const addedPermissions = computed(() => getJudgementPermissionNames(props.item.added_permission));
const status = computed(() => {
    const { revoked_permission: revoked, added_permission: added } = props.item;
    if (!revoked && !added) {
        return {
            label: t('judgement.status.record'),
            icon: UserRound,
            color: 'var(--ui-secondary-text-color)'
        };
    }
    if (revoked && added) {
        return {
            label: t('judgement.status.change'),
            icon: UserCog,
            color: 'var(--ui-secondary-text-color)'
        };
    }
    if (revoked) {
        return {
            label: t('judgement.status.revoked'),
            icon: UserMinus,
            color: 'var(--ui-error-color)'
        };
    }
    return {
        label: t('judgement.status.added'),
        icon: UserPlus,
        color: 'var(--ui-success-color)'
    };
});
</script>

<template>
    <Card class="judgement-card" background-color="var(--ui-translucent-card-color)">
        <header class="judgement-event-header">
            <h2 class="judgement-event-title" :style="{ color: status.color }">
                <n-icon :component="status.icon" :size="20" aria-hidden="true" />
                {{ status.label }}
            </h2>
            <time v-if="displayOptions.time" class="judgement-time" :datetime="timeRange.datetime">
                {{ timeRange.start }}
                <template v-if="timeRange.start !== timeRange.end">
                    ～ {{ timeRange.end }}
                </template>
            </time>
        </header>

        <div class="judgement-users">
            <div v-for="user in users" :key="user.uid" class="judgement-user">
                <a
                    v-if="displayOptions.avatar"
                    class="user-avatar-link"
                    :href="buildLuoguUrl(`/user/${user.uid}`)"
                    target="_blank"
                    rel="noopener noreferrer"
                    :aria-label="t('judgement.viewUserOnLuogu', { name: user.name })"
                >
                    <span class="user-avatar-fallback" aria-hidden="true">
                        {{ (user.name || String(user.uid)).trim().slice(0, 1).toUpperCase() }}
                    </span>
                    <img
                        class="user-avatar"
                        :src="getLuoguAvatarUrl(user.uid)"
                        :alt="t('judgement.userAvatarAlt', { name: user.name })"
                        loading="lazy"
                        @error="handleLuoguAvatarError"
                    />
                </a>
                <div class="user-identity">
                    <div v-for="record in user.records" :key="record.name">
                        <div class="user-cell">
                            <RouterLink
                                class="user-name"
                                :class="{ 'is-suspended': isJudgementSuspendedName(record.name) }"
                                :to="`/user/${user.uid}`"
                                :style="{ color: record.color }"
                            >
                                <MarkedText
                                    :text="formatLuoguUsername(record.name, String(user.uid))"
                                    :keyword="nameKeyword ?? ''"
                                />
                            </RouterLink>
                            <UserPrizeBadge
                                v-if="
                                    (displayOptions.ccf && record.user.ccfLevel) ||
                                    (displayOptions.xcpc && record.user.xcpcLevel)
                                "
                                :ccf-level="displayOptions.ccf ? (record.user.ccfLevel ?? 0) : 0"
                                :xcpc-level="displayOptions.xcpc ? (record.user.xcpcLevel ?? 0) : 0"
                                :size="16"
                            />
                            <UserBadge
                                v-if="displayOptions.badge && record.user.badge"
                                :content="record.user.badge"
                                :color="record.color"
                            />
                        </div>
                        <JudgementRecordedNames :record="record" :search-name="nameSearch" />
                    </div>
                </div>
            </div>
        </div>

        <ul v-if="revokedPermissions.length || addedPermissions.length" class="permission-list">
            <li v-for="name in revokedPermissions" :key="`removed-${name}`">
                <span class="permission-removed">{{ t('judgement.permissionRemoved') }}</span>
                <span class="permission-name">{{ name }}</span>
                {{ t('judgement.permissionUnit') }}
            </li>
            <li v-for="name in addedPermissions" :key="`added-${name}`">
                <span class="permission-added">{{ t('judgement.permissionAdded') }}</span>
                <span class="permission-name">{{ name }}</span>
                {{ t('judgement.permissionUnit') }}
            </li>
        </ul>
        <p v-if="displayOptions.reason" class="judgement-reason">
            <MarkedText :text="item.reason || '—'" :keyword="reasonKeyword ?? ''" />
        </p>
    </Card>
</template>

<style scoped>
.judgement-card {
    min-width: 0;
}
.judgement-event-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-2) var(--ui-space-4);
    margin: calc(-1 * var(--ui-card-padding)) calc(-1 * var(--ui-card-padding)) var(--ui-space-4);
    padding: var(--ui-space-3) var(--ui-card-padding);
    border-bottom: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius) var(--ui-card-radius) 0 0;
    background: var(--ui-card-color);
}
.judgement-event-title {
    display: flex;
    align-items: center;
    min-width: 0;
    gap: var(--ui-space-1);
    margin: 0;
    font-size: inherit;
    font-weight: 700;
    line-height: 1.5;
}
.judgement-event-title .n-icon {
    flex-shrink: 0;
}
.judgement-time {
    color: var(--ui-secondary-text-color);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
.judgement-users {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ui-space-3) var(--ui-space-5);
}
.judgement-user {
    display: flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    gap: var(--ui-space-3);
}
.user-cell {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    min-width: 0;
    gap: var(--ui-space-1);
}
.user-identity {
    display: grid;
    gap: var(--ui-space-2);
    min-width: 0;
}
.user-name {
    min-width: 0;
    font-size: 16px;
    font-weight: 700;
    text-decoration: none;
    overflow-wrap: anywhere;
}
.user-name:hover {
    text-decoration: none;
}
.user-name.is-suspended,
.user-name.is-suspended:hover {
    text-decoration: line-through;
}
.user-avatar-link {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--ui-space-8);
    height: var(--ui-space-8);
    flex-shrink: 0;
    border-radius: 50%;
    overflow: hidden;
    background: var(--ui-panel-color);
    color: var(--ui-secondary-text-color);
    text-decoration: none;
}
.user-avatar-fallback {
    font-size: 13px;
    font-weight: 600;
    line-height: 1;
}
.user-avatar-link:focus-visible,
.user-name:focus-visible {
    outline: 2px solid var(--ui-primary-color);
    outline-offset: 2px;
}
.user-avatar {
    position: absolute;
    inset: 0;
    display: block;
    width: var(--ui-space-8);
    height: var(--ui-space-8);
    border-radius: 50%;
    object-fit: cover;
}
.permission-list {
    display: grid;
    gap: var(--ui-space-2);
    margin: var(--ui-space-4) 0;
    padding-left: var(--ui-space-6);
}
.permission-list li {
    padding-left: var(--ui-space-1);
    overflow-wrap: anywhere;
}
.permission-name {
    margin: 0 var(--ui-space-1);
    padding: 1px var(--ui-space-2);
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius);
    background: var(--ui-panel-color);
}
.permission-added {
    color: var(--ui-success-color);
}
.permission-removed {
    color: var(--ui-error-color);
}
.judgement-reason {
    margin: var(--ui-space-4) 0 0;
    line-height: 1.7;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
@media (max-width: 768px) {
    .judgement-event-header {
        align-items: flex-start;
        flex-direction: column;
        gap: var(--ui-space-1);
    }
}
</style>
