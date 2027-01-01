import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createSSRApp, h, ref } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { setup as setupCssSsr } from '@css-render/vue3-ssr';
import JudgementCard from './JudgementCard.vue';
import JudgementTable from './JudgementTable.vue';
import type { JudgementItem } from '@/api/judgement.ts';
import { presets } from '@/styles/theme/presets.ts';
import { i18n } from '@/i18n';
import { uiThemeKey } from '@/styles/theme/themeKeys.ts';
import {
    formatJudgementTime,
    groupJudgementsForCards,
    type JudgementDisplayOptions
} from '@/utils/judgement.ts';

const item: JudgementItem = {
    id: 1,
    uid: 1234,
    name: 'ArchivedUser',
    reason: '学术不端处理',
    revoked_permission: 0,
    added_permission: 0,
    time: Date.parse('2026-11-07T20:36:17Z') / 1000,
    user: {},
    fetch_log_id: 1,
    log_fetched_at: null,
    created_at: '2026-11-07T20:37:00Z'
};

async function renderItem(
    record: JudgementItem,
    groupItems?: JudgementItem[],
    options?: Partial<JudgementDisplayOptions>,
    keywords?: { nameKeyword?: string; reasonKeyword?: string }
) {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/user/:uid', component: { render: () => null } },
            { path: '/judgement', name: 'judgement', component: { render: () => null } }
        ]
    });
    await router.push('/judgement?name=AAA&reason=example&page=2&limit=20&view=table');
    const displayOptions: JudgementDisplayOptions = {
        avatar: true,
        reason: true,
        time: true,
        badge: false,
        ccf: true,
        xcpc: true,
        ...options
    };
    const search = { ...keywords, nameSearch: keywords?.nameKeyword };
    const app = createSSRApp({
        render: () =>
            displayOptions.layout === 'table'
                ? h(JudgementTable, { items: [record], displayOptions, ...search })
                : h(JudgementCard, { item: record, groupItems, displayOptions, ...search })
    });
    app.use(i18n);
    app.use(router);
    app.provide(uiThemeKey, ref(presets.default.light));
    setupCssSsr(app);
    return renderToString(app);
}

beforeAll(() => {
    vi.stubGlobal('localStorage', { getItem: () => null });
});

afterAll(() => {
    vi.unstubAllGlobals();
});

describe('JudgementCard permission changes', () => {
    it('links the table UID to its full judgement history', async () => {
        const table = await renderItem(item, undefined, { layout: 'table' });
        expect(table).toContain('href="/judgement?uid=1234&amp;limit=20&amp;view=table"');
        expect(table).toContain('title="查看此用户名下所有记录"');
        const card = await renderItem(item);
        expect(card).not.toContain('judgement-uid-link');
    });
    it('groups only consecutive records with matching reasons and masks', () => {
        const records = [
            item,
            { ...item, id: 2, reason: 'Other reason' },
            { ...item, id: 3, uid: 5678 },
            { ...item, id: 4, revoked_permission: 65536 },
            { ...item, id: 5, added_permission: 65536 },
            { ...item, id: 6 },
            { ...item, id: 7, uid: 5678 }
        ];

        expect(
            groupJudgementsForCards(records).map(group => group.map(record => record.id))
        ).toEqual([[1], [2], [3], [4], [5], [6, 7]]);
        expect(groupJudgementsForCards([])).toEqual([]);
    });

    it('preserves API group boundaries when filters hide the intervening records', () => {
        const records = [
            { ...item, card_group_id: 1 },
            { ...item, id: 2, card_group_id: 3 },
            { ...item, id: 3, card_group_id: 3 }
        ];
        expect(groupJudgementsForCards(records).map(group => group.map(row => row.id))).toEqual([
            [1],
            [2, 3]
        ]);
    });

    it('renders grouped users with their own colors and a shared reason and time range', async () => {
        const second = {
            ...item,
            id: 2,
            uid: 5678,
            name: 'SecondUser',
            time: item.time + 60,
            user: { color: 'blue' }
        };
        const markup = await renderItem(item, [item, second]);

        expect(markup).toContain('/user/1234');
        expect(markup).toContain('/user/5678');
        expect(markup).toContain('SecondUser');
        expect(markup).toContain('color:#3498DB');
        expect(markup.split(item.reason!).length - 1).toBe(1);
        expect(markup).toContain(formatJudgementTime(item.time));
        expect(markup).toContain(`～ ${formatJudgementTime(second.time)}`);
    });

    it.each(['card', 'table'] as const)(
        'displays time to the minute in %s layout',
        async layout => {
            const markup = await renderItem(item, undefined, { layout });
            expect(markup).toMatch(/>\s*2026\/11\/\d{1,2} \d{2}:\d{2}\s*</);
        }
    );

    it('displays a single time when all grouped records are in the same minute', async () => {
        const sameMinute = { ...item, id: 2, time: item.time + 20 };
        const markup = await renderItem(item, [item, sameMinute]);
        expect(markup).not.toContain('～');
    });

    it.each(['card', 'table'] as const)(
        'highlights literal username and reason matches in %s layout',
        async layout => {
            const record = { ...item, reason: '违规头像 [A] 与 [a] <mark>备注</mark>' };
            const markup = await renderItem(
                record,
                undefined,
                { layout },
                {
                    nameKeyword: 'USER',
                    reasonKeyword: ' [a] '
                }
            );

            expect(markup).toMatch(/Archived<mark[^>]*class="search-match"[^>]*>User<\/mark>/);
            expect(markup).toMatch(/违规头像 <mark[^>]*>\[A\]<\/mark> 与 <mark[^>]*>\[a\]<\/mark>/);
            expect(markup).toContain('&lt;mark&gt;备注&lt;/mark&gt;');
            expect(markup.match(/<mark[\s>]/g)).toHaveLength(3);

            const unfiltered = await renderItem(record, undefined, { layout });
            expect(unfiltered).not.toMatch(/<mark[\s>]/);
        }
    );

    it.each(['card', 'table'] as const)(
        'uses the recorded name as the search result link in %s layout',
        async layout => {
            const record = { ...item, name: 'OldAAA', current_name: 'BBB' };
            const markup = await renderItem(record, undefined, { layout }, { nameKeyword: 'aaa' });
            expect(markup).toMatch(/Old<mark[^>]*>AAA<\/mark><\/span><\/a>/);
            expect(markup).not.toContain('BBB');
            expect(markup).not.toContain('用户名记录');
            expect(markup).not.toContain('记录产生时用户名');
            const latest = await renderItem(
                { ...record, name: 'BBB', previous_recorded_names: ['OldAAA'] },
                undefined,
                { layout },
                { nameKeyword: 'AAA' }
            );
            expect(latest).not.toContain('记录产生时用户名');
            expect(latest).toMatch(/曾用名：<span[^>]*>Old<mark[^>]*>AAA<\/mark>/);
        }
    );

    it('shows each distinct recorded name for a user on a grouped card', async () => {
        const latest = { ...item, name: 'DDD', current_name: 'DDD' };
        const records = [
            latest,
            { ...latest, id: 2, name: 'CCC' },
            { ...latest, id: 3, name: 'BBB' },
            { ...latest, id: 4, name: 'BBB' }
        ];
        const markup = await renderItem(latest, records);
        expect(markup).not.toContain('记录产生时用户名');
        expect(markup.match(/class="user-avatar-link"/g)).toHaveLength(1);
        expect(markup.match(/class="user-name"/g)).toHaveLength(3);
        expect(markup).toContain('>CCC</span></a>');
        expect(markup).toContain('>BBB</span></a>');
        const search = await renderItem(latest, records, undefined, { nameKeyword: 'DDD' });
        expect(search).not.toContain('记录产生时用户名');
        expect(search.match(/class="user-name"/g)).toHaveLength(3);
        expect(search).toContain('>CCC</span></a>');
        expect(search).toContain('>BBB</span></a>');
    });

    it.each(['card', 'table'] as const)(
        'shows only the first matching former name in %s layout',
        async layout => {
            const record = {
                ...item,
                name: 'CCC',
                current_name: 'DDD',
                previous_recorded_names: ['BBB', 'AAA', 'EarlierAAA']
            };
            const markup = await renderItem(record, undefined, { layout }, { nameKeyword: 'AAA' });
            expect(markup).toContain('>CCC</span></a>');
            expect(markup).not.toContain('记录产生时用户名');
            expect(markup).toMatch(/曾用名：<span[^>]*><mark[^>]*>AAA<\/mark><\/span>/);
            expect(markup).not.toContain('EarlierAAA');
            const other = await renderItem(record, undefined, { layout }, { nameKeyword: 'BBB' });
            expect(other).toMatch(/曾用名：<span[^>]*><mark[^>]*>BBB<\/mark><\/span>/);
            const unfiltered = await renderItem(record, undefined, { layout });
            expect(unfiltered).toContain('>CCC</span></a>');
            expect(unfiltered).not.toContain('曾用名');
            expect(unfiltered).not.toContain('用户名记录');
        }
    );

    it('shows matching former names directly in table rows and omits suspension placeholders', async () => {
        const record = {
            ...item,
            name: ' #SUSPENDED# ',
            current_name: 'BBB',
            previous_recorded_names: ['BBB', '封禁用户', 'AAA']
        };
        const options = { layout: 'table' } as const;
        const table = await renderItem(record, undefined, options, { nameKeyword: 'AAA' });
        expect(table).not.toContain('用户名记录');
        expect(table).not.toContain('记录产生时用户名');
        expect(table).toContain('>封禁用户</span></a>');
        expect(table).toMatch(/曾用名：<span[^>]*><mark[^>]*>AAA<\/mark><\/span>/);
        const suspended = await renderItem(record, undefined, options, { nameKeyword: '封禁' });
        expect(suspended).not.toContain('曾用名');
    });

    it('always displays the Luogu name color', async () => {
        const markup = await renderItem({ ...item, user: { color: 'RED' } });

        expect(markup).toContain('color:#FE4C61');
    });

    it.each(['card', 'table'] as const)(
        'renders the badge after the icons in %s layout',
        async layout => {
            const record = {
                ...item,
                user: { color: 'purple', ccfLevel: 6, xcpcLevel: 8, badge: 'Aya' }
            };
            const markup = await renderItem(record, undefined, { layout, badge: true });

            expect(markup).toMatch(
                /ArchivedUser[\s\S]*aria-label="OI 等级 6"[\s\S]*aria-label="ICPC\/CCPC 等级 8"[\s\S]*>Aya</
            );

            const hidden = await renderItem(record, undefined, { layout, ccf: false });
            expect(hidden).not.toContain('OI 等级 6');
            expect(hidden).toContain('ICPC/CCPC 等级 8');
            expect(hidden).not.toContain('Aya');
        }
    );

    it('labels a zero-mask event as a cheating penalty without a no-change line', async () => {
        const markup = await renderItem(item);

        expect(markup).toContain('作弊惩罚');
        expect(markup).not.toContain('无权限变更');
        const table = await renderItem(item, undefined, { layout: 'table' });
        expect(table).toContain('—');
    });
});
