import type { JudgementItem } from '@/api/judgement.ts';
import { isSuspendedUsername, SUSPENDED_USERNAME_LABEL } from '@/utils/user.ts';
import { i18n } from '@/i18n';

export function isJudgementSuspendedName(name: string): boolean {
    return isSuspendedUsername(name) || name.trim() === SUSPENDED_USERNAME_LABEL;
}

const judgementTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
});

export function formatJudgementTime(unixSeconds: number): string {
    return judgementTimeFormatter.format(unixSeconds * 1000);
}

export function groupJudgementsForCards(items: JudgementItem[]): JudgementItem[][] {
    const groups: JudgementItem[][] = [];
    for (const item of items) {
        const group = groups[groups.length - 1];
        const first = group?.[0];
        if (
            group &&
            first &&
            first.card_group_id === item.card_group_id &&
            first.revoked_permission === item.revoked_permission &&
            first.added_permission === item.added_permission &&
            first.reason === item.reason
        ) {
            group.push(item);
        } else {
            groups.push([item]);
        }
    }
    return groups;
}

export const judgementPermissions: Readonly<Record<number, string>> = {
    1: '登录鉴权',
    2: '进入主站',
    4: '进入后台',
    8: '题目管理',
    16: '团队管理',
    32: '比赛管理',
    64: '秩序管理',
    128: '未知权限 #128',
    256: '用户管理',
    512: '专栏管理',
    32768: '自由发言',
    65536: '发送私信',
    131072: '使用专栏',
    262144: '未知权限 #262144',
    524288: '使用图床',
    2097152: '题库志愿者',
    4194304: '专栏志愿者',
    1073741824: '超级用户'
};

export function getJudgementPermissionNames(value: number): string[] {
    if (!value) return [];
    const names = Object.keys(judgementPermissions)
        .map(permission => Number(permission))
        .filter(permission => (value & permission) === permission)
        .map(permission => String(i18n.global.t(`judgement.permissions.${permission}`)));
    return names.length > 0
        ? names
        : [String(i18n.global.t('judgement.permissions.unknown', { value }))];
}

export interface JudgementDisplayOptions {
    avatar: boolean;
    reason: boolean;
    time: boolean;
    badge: boolean;
    ccf: boolean;
    xcpc: boolean;
    layout?: 'card' | 'table';
}

export const judgementUserColors: Readonly<Record<string, string>> = {
    red: '#FE4C61',
    orange: '#F39C11',
    green: '#52C41A',
    blue: '#3498DB',
    purple: '#9D3DCF',
    gray: '#BFBFBF',
    cheater: '#AD8B00'
};
