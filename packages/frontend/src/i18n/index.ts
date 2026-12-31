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

export type SupportedLocale = 'zh-CN' | 'en-US' | 'zh-meme' | 'zh-dragon';
export type LocalePreference = 'auto' | SupportedLocale;

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = [
    'zh-CN',
    'en-US',
    'zh-meme',
    'zh-dragon'
];

/** Joke locales are selectable in settings but never chosen by browser auto-detection. */
export const MANUAL_ONLY_LOCALES: readonly SupportedLocale[] = ['zh-meme', 'zh-dragon'];

export const LOCALE_MODULE_NAMES = [
    'common',
    'nav',
    'home',
    'article',
    'paste',
    'plaza',
    'search',
    'user',
    'judgement',
    'settings',
    'backend'
] as const;

export type LocaleModuleName = (typeof LOCALE_MODULE_NAMES)[number];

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

const localeJsonModules = import.meta.glob('../locales/*/*.json');

export function isSupportedLocale(value: unknown): value is SupportedLocale {
    return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function isManualOnlyLocale(value: unknown): value is SupportedLocale {
    return typeof value === 'string' && (MANUAL_ONLY_LOCALES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Overlay translated strings onto the zh-CN bundle.
 * Missing keys and Weblate empty strings stay on the Chinese source text.
 */
export function mergeLocaleMessages(base: unknown, overlay: unknown): unknown {
    if (!isRecord(base)) {
        if (typeof overlay === 'string' && overlay !== '') return overlay;
        return base;
    }

    const overlayRecord = isRecord(overlay) ? overlay : {};
    const merged: Record<string, unknown> = {};
    for (const [key, baseValue] of Object.entries(base)) {
        merged[key] = mergeLocaleMessages(baseValue, overlayRecord[key]);
    }
    return merged;
}

async function loadLocaleModule(locale: SupportedLocale, moduleName: LocaleModuleName) {
    const path = `../locales/${locale}/${moduleName}.json`;
    const loader = localeJsonModules[path];
    if (!loader) {
        throw new Error(`Missing locale file: ${path}`);
    }
    const loaded = await loader();
    if (isRecord(loaded) && 'default' in loaded) {
        return loaded.default;
    }
    return loaded;
}

async function loadLazyLocaleMessages(locale: SupportedLocale): Promise<Record<string, unknown>> {
    const entries = await Promise.all(
        LOCALE_MODULE_NAMES.map(async moduleName => {
            const messages = await loadLocaleModule(locale, moduleName);
            return [moduleName, messages] as const;
        })
    );
    return Object.fromEntries(entries);
}

export async function ensureLocaleMessagesLoaded(locale: SupportedLocale): Promise<void> {
    if (loadedLocales.has(locale)) return;

    const loaded = await loadLazyLocaleMessages(locale);
    // Partial joke-locale files (and empty Weblate placeholders) inherit zh-CN for every missing key.
    const messages = isManualOnlyLocale(locale)
        ? (mergeLocaleMessages(zhCNMessages, loaded) as MessageSchema)
        : (loaded as unknown as MessageSchema);

    i18n.global.setLocaleMessage(locale, messages);
    loadedLocales.add(locale);
}

export function translateBackendKey(
    messageKey: string | null | undefined,
    messageParams?: Record<string, string | number>
): string | null {
    if (!messageKey) return null;
    const fullKey = `backend.${messageKey}`;
    if (i18n.global.te(fullKey) || i18n.global.te(fullKey, 'zh-CN')) {
        return String(i18n.global.t(fullKey, messageParams ?? {}));
    }
    return null;
}
