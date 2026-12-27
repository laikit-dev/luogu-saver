import { createI18n } from 'vue-i18n';
import zhCNCommon from '@/locales/zh-CN/common.json';
import zhCNNav from '@/locales/zh-CN/nav.json';
import zhCNHome from '@/locales/zh-CN/home.json';
import zhCNArticle from '@/locales/zh-CN/article.json';
import zhCNPaste from '@/locales/zh-CN/paste.json';
import zhCNPlaza from '@/locales/zh-CN/plaza.json';
import zhCNSearch from '@/locales/zh-CN/search.json';
import zhCNUser from '@/locales/zh-CN/user.json';
import zhCNJudgement from '@/locales/zh-CN/judgement.json';
import zhCNSettings from '@/locales/zh-CN/settings.json';
import zhCNBackend from '@/locales/zh-CN/backend.json';

export type SupportedLocale = 'zh-CN' | 'en-US';
export type LocalePreference = 'auto' | SupportedLocale;

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = ['zh-CN', 'en-US'];

const zhCNMessages = {
    common: zhCNCommon,
    nav: zhCNNav,
    home: zhCNHome,
    article: zhCNArticle,
    paste: zhCNPaste,
    plaza: zhCNPlaza,
    search: zhCNSearch,
    user: zhCNUser,
    judgement: zhCNJudgement,
    settings: zhCNSettings,
    backend: zhCNBackend
};

export type MessageSchema = typeof zhCNMessages;

// Type all supported locales while keeping non-default bundles lazy-loaded at runtime.
const initialMessages = {
    'zh-CN': zhCNMessages
} as Record<SupportedLocale, MessageSchema>;

export const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN' as SupportedLocale,
    fallbackLocale: 'zh-CN',
    messages: initialMessages
});

const loadedLocales = new Set<SupportedLocale>(['zh-CN']);

async function loadEnUSMessages(): Promise<MessageSchema> {
    const [common, nav, home, article, paste, plaza, search, user, judgement, settings, backend] =
        await Promise.all([
            import('@/locales/en-US/common.json'),
            import('@/locales/en-US/nav.json'),
            import('@/locales/en-US/home.json'),
            import('@/locales/en-US/article.json'),
            import('@/locales/en-US/paste.json'),
            import('@/locales/en-US/plaza.json'),
            import('@/locales/en-US/search.json'),
            import('@/locales/en-US/user.json'),
            import('@/locales/en-US/judgement.json'),
            import('@/locales/en-US/settings.json'),
            import('@/locales/en-US/backend.json')
        ]);

    return {
        common: common.default,
        nav: nav.default,
        home: home.default,
        article: article.default,
        paste: paste.default,
        plaza: plaza.default,
        search: search.default,
        user: user.default,
        judgement: judgement.default,
        settings: settings.default,
        backend: backend.default
    };
}

export async function ensureLocaleMessagesLoaded(locale: SupportedLocale): Promise<void> {
    if (loadedLocales.has(locale)) return;
    if (locale === 'en-US') {
        const messages = await loadEnUSMessages();
        i18n.global.setLocaleMessage('en-US', messages);
        loadedLocales.add('en-US');
    }
}

export function translateBackendKey(
    messageKey: string | null | undefined,
    messageParams?: Record<string, string | number>
): string | null {
    if (!messageKey) return null;
    const fullKey = `backend.${messageKey}`;
    if (i18n.global.te(fullKey)) {
        return String(i18n.global.t(fullKey, messageParams ?? {}));
    }
    return null;
}
