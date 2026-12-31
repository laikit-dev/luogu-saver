import { computed, ref, shallowRef, type Ref } from 'vue';
import { dateZhCN, zhCN, type NDateLocale, type NLocale } from 'naive-ui';
import { useLocalStorage } from '@/composables/useLocalStorage.ts';
import { LOCALE_STORAGE_KEY } from '@/utils/constants.ts';
import {
    ensureLocaleMessagesLoaded,
    i18n,
    isSupportedLocale,
    SUPPORTED_LOCALES,
    type LocalePreference,
    type SupportedLocale
} from '@/i18n';

let localeStorage: Ref<LocalePreference | null> | null = null;
const naiveLocaleRef = shallowRef<NLocale>(zhCN);
const naiveDateLocaleRef = shallowRef<NDateLocale>(dateZhCN);
const activeLocaleRef = ref<SupportedLocale>('zh-CN');

function getLocaleStorage(): Ref<LocalePreference | null> {
    localeStorage ??= useLocalStorage<LocalePreference>(LOCALE_STORAGE_KEY, 'auto');
    return localeStorage;
}

export function normalizeLocalePreference(value: unknown): LocalePreference {
    if (value === 'auto' || isSupportedLocale(value)) {
        return value;
    }
    return 'auto';
}

export function detectBrowserLocale(): SupportedLocale {
    if (typeof navigator === 'undefined') return 'zh-CN';
    const candidates =
        Array.isArray(navigator.languages) && navigator.languages.length > 0
            ? navigator.languages
            : [navigator.language];
    for (const raw of candidates) {
        const lower = (raw || '').toLowerCase();
        // Joke locales stay manual-only even if a browser ever reports zh-meme / zh-dragon.
        if (lower.startsWith('zh')) return 'zh-CN';
        if (lower.startsWith('en')) return 'en-US';
    }
    return 'zh-CN';
}

function resolveEffectiveLocale(preference: LocalePreference): SupportedLocale {
    if (preference !== 'auto' && SUPPORTED_LOCALES.includes(preference)) {
        return preference;
    }
    return detectBrowserLocale();
}

async function applyLocale(locale: SupportedLocale): Promise<void> {
    await ensureLocaleMessagesLoaded(locale);
    i18n.global.locale.value = locale;
    activeLocaleRef.value = locale;
    if (typeof document !== 'undefined') {
        document.documentElement.lang = locale.startsWith('zh') ? 'zh-CN' : locale;
    }
    if (locale === 'en-US') {
        const { dateEnUS, enUS } = await import('naive-ui');
        // Guard against rapid locale switches resolving out of order.
        if (activeLocaleRef.value !== 'en-US') return;
        naiveLocaleRef.value = enUS;
        naiveDateLocaleRef.value = dateEnUS;
    } else {
        naiveLocaleRef.value = zhCN;
        naiveDateLocaleRef.value = dateZhCN;
    }
}

export function initLocale(): void {
    const preference = normalizeLocalePreference(getLocaleStorage().value);
    const target = resolveEffectiveLocale(preference);
    void applyLocale(target);
}

export function useLocale() {
    const storage = getLocaleStorage();

    const localePreference = computed<LocalePreference>({
        get: () => normalizeLocalePreference(storage.value),
        set: next => {
            const normalized = normalizeLocalePreference(next);
            storage.value = normalized;
            void applyLocale(resolveEffectiveLocale(normalized));
        }
    });

    const effectiveLocale = computed<SupportedLocale>(() => activeLocaleRef.value);

    return {
        localePreference,
        effectiveLocale,
        naiveLocale: naiveLocaleRef,
        naiveDateLocale: naiveDateLocaleRef
    };
}
