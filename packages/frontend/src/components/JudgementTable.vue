<script setup lang="ts">
import { computed, h } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, useRoute } from 'vue-router';
import { NDataTable, type DataTableColumns } from 'naive-ui';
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
import { JUDGEMENT_UID_HISTORY_STATE } from '@/views/judgement/judgementRouteQuery.ts';
import { saveJudgementScroll } from '@/views/judgement/judgementScroll.ts';

const props = defineProps<{
    items: JudgementItem[];
    displayOptions: JudgementDisplayOptions;
    nameKeyword?: string;
    nameSearch?: string;
    reasonKeyword?: string;
}>();
const { t } = useI18n();
const { buildLuoguUrl } = useLuoguSource();
const route = useRoute();

function renderUser(row: JudgementItem) {
    const color = judgementUserColors[row.user.color?.toLowerCase() ?? ''];
    const name = row.name;
    const suspended = isJudgementSuspendedName(name);
    const children = [
        h(
            RouterLink,
            {
                class: suspended ? 'user-name is-suspended' : 'user-name',
                to: `/user/${row.uid}`,
                style: suspended ? { color, textDecoration: 'line-through' } : { color }
            },
            {
                default: () =>
                    h(MarkedText, {
                        text: formatLuoguUsername(name, String(row.uid)),
                        keyword: props.nameKeyword ?? ''
                    })
            }
        )
    ];
    if (
        (props.displayOptions.ccf && row.user.ccfLevel) ||
        (props.displayOptions.xcpc && row.user.xcpcLevel)
    ) {
        children.push(
            h(UserPrizeBadge, {
                ccfLevel: props.displayOptions.ccf ? (row.user.ccfLevel ?? 0) : 0,
                xcpcLevel: props.displayOptions.xcpc ? (row.user.xcpcLevel ?? 0) : 0,
                size: 16
            })
        );
    }
    if (props.displayOptions.badge && row.user.badge) {
        children.push(h(UserBadge, { content: row.user.badge, color }));
    }
    return h('div', [
        h('div', { class: 'user-cell' }, children),
        h(JudgementRecordedNames, {
            record: row,
            searchName: props.nameSearch
        })
    ]);
}

function renderPermissionChanges(row: JudgementItem) {
    const changes = [
        ...getJudgementPermissionNames(row.revoked_permission).map(name =>
            h('span', { class: 'permission-removed' }, name)
        ),
        ...getJudgementPermissionNames(row.added_permission).map(name =>
            h('span', { class: 'permission-added' }, name)
        )
    ];
    return changes.length === 0 ? '—' : h('div', { class: 'permission-list' }, changes);
}

const columns = computed<DataTableColumns<JudgementItem>>(() => {
    const result: DataTableColumns<JudgementItem> = [
        {
            title: 'UID',
            key: 'uid',
            width: 120,
            render: ({ uid }) =>
                h(
                    RouterLink,
                    {
                        class: 'judgement-uid-link',
                        onClickCapture: (event: MouseEvent) =>
                            saveJudgementScroll(event, route.fullPath),
                        to: {
                            name: 'judgement',
                            query: {
                                uid: String(uid),
                                limit: route.query.limit,
                                view: route.query.view === 'table' ? 'table' : undefined
                            },
                            hash: route.hash,
                            state: { [JUDGEMENT_UID_HISTORY_STATE]: true }
                        },
                        'aria-label': t('judgement.viewAllForUid', { uid }),
                        title: t('judgement.viewAllForUserTitle')
                    },
                    { default: () => String(uid) }
                )
        }
    ];
    if (props.displayOptions.avatar) {
        result.push({
            title: t('judgement.table.avatar'),
            key: 'avatar',
            width: 64,
            render: row =>
                h(
                    'a',
                    {
                        class: 'user-avatar-link',
                        href: buildLuoguUrl(`/user/${row.uid}`),
                        target: '_blank',
                        rel: 'noopener noreferrer',
                        'aria-label': t('judgement.viewUserOnLuogu', { name: row.name })
                    },
                    [
                        h(
                            'span',
                            { class: 'user-avatar-fallback', 'aria-hidden': 'true' },
                            (row.name || String(row.uid)).trim().slice(0, 1).toUpperCase()
                        ),
                        h('img', {
                            class: 'user-avatar',
                            src: getLuoguAvatarUrl(row.uid),
                            alt: t('judgement.userAvatarAlt', { name: row.name }),
                            loading: 'lazy',
                            onError: handleLuoguAvatarError
                        })
                    ]
                )
        });
    }
    result.push(
        { title: t('judgement.table.user'), key: 'name', minWidth: 210, render: renderUser },
        {
            title: t('judgement.table.permissions'),
            key: 'permissions',
            minWidth: 190,
            render: renderPermissionChanges
        }
    );
    if (props.displayOptions.reason) {
        result.push({
            title: t('judgement.table.reason'),
            key: 'reason',
            minWidth: 300,
            render: row =>
                h(MarkedText, { text: row.reason || '—', keyword: props.reasonKeyword ?? '' })
        });
    }
    if (props.displayOptions.time) {
        result.push({
            title: t('judgement.table.time'),
            key: 'time',
            width: 180,
            render: row => formatJudgementTime(row.time)
        });
    }
    return result;
});
</script>

<template>
    <Card class="judgement-table">
        <n-data-table
            :columns="columns"
            :data="items"
            :row-key="(row: JudgementItem) => row.id"
            :scroll-x="1064"
            :bordered="false"
        />
    </Card>
</template>

<style scoped>
.judgement-table {
    min-width: 0;
}
:deep(.user-cell),
:deep(.permission-list) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
}
:deep(.user-cell) {
    gap: var(--ui-space-1);
}
:deep(.permission-list) {
    gap: var(--ui-space-1) var(--ui-space-2);
}
:deep(.user-name) {
    font-weight: 600;
    text-decoration: none;
    overflow-wrap: anywhere;
}
:deep(.judgement-uid-link) {
    color: inherit;
    text-decoration: none;
    white-space: nowrap;
}
:deep(.judgement-uid-link:focus-visible) {
    outline: 2px solid var(--ui-primary-color);
    outline-offset: 2px;
}
:deep(.user-avatar-link) {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    overflow: hidden;
    background: var(--ui-panel-color);
    color: var(--ui-secondary-text-color);
    text-decoration: none;
    flex-shrink: 0;
}
:deep(.user-avatar-fallback) {
    font-size: 13px;
    font-weight: 600;
    line-height: 1;
}
:deep(.user-avatar-link:focus-visible) {
    outline: 2px solid var(--ui-primary-color);
    outline-offset: 2px;
}
:deep(.user-avatar) {
    position: absolute;
    inset: 0;
    display: block;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    object-fit: cover;
}
:deep(.permission-added) {
    color: var(--ui-success-color);
}
:deep(.permission-removed) {
    color: var(--ui-error-color);
}
:deep(.n-data-table-td) {
    padding-top: var(--ui-space-2);
    padding-bottom: var(--ui-space-2);
    overflow-wrap: anywhere;
}
</style>
