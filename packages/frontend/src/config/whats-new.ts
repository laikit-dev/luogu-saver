export type WhatsNewArea = 'theme' | 'settings';

export type WhatsNewActionType = 'toggle-surface-flat' | 'toggle-grayscale' | 'toggle-auto-pangu';

export interface WhatsNewFeatureItem {
    id: string;
    area: WhatsNewArea;
    title: string;
    summary: string;
    actionType: WhatsNewActionType;
}

export interface WhatsNewRelease {
    id: string;
    publishedAt: string;
    expiresAt: string;
    headline: string;
    cornerSummary: string;
    features: readonly WhatsNewFeatureItem[];
}

export const CURRENT_WHATS_NEW_RELEASE: WhatsNewRelease = {
    id: '2026-11-flat-mono-pangu',
    publishedAt: '2026-11-29',
    expiresAt: '2027-01-15',
    headline: '外观与阅读体验升级',
    cornerSummary: '新增扁平式界面、低饱和度模式与文章自动排版',
    features: [
        {
            id: 'flat-surface',
            area: 'theme',
            title: '扁平式界面风格',
            summary: '去除卡片层叠阴影，用留白与细线呈现更清爽的编辑部阅读视图。',
            actionType: 'toggle-surface-flat'
        },
        {
            id: 'low-saturation-mode',
            area: 'theme',
            title: '低饱和度模式',
            summary: '低饱和度的主题提供更纯粹的阅读体验。',
            actionType: 'toggle-grayscale'
        },
        {
            id: 'auto-pangu',
            area: 'settings',
            title: '文章自动排版',
            summary: '阅读正文时自动为中英文、行内代码与公式补全间距。',
            actionType: 'toggle-auto-pangu'
        }
    ]
};
