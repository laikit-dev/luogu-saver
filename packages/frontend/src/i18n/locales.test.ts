import { beforeEach, describe, expect, it } from 'vitest';
import {
    ensureLocaleMessagesLoaded,
    i18n,
    MANUAL_ONLY_LOCALES,
    mergeLocaleMessages,
    translateBackendKey
} from './index';
import { resolveBackendMessage } from '@/utils/request';

const LOCALE_MODULES = [
    'backend',
    'common',
    'nav',
    'home',
    'article',
    'paste',
    'plaza',
    'search',
    'user',
    'judgement',
    'settings'
] as const;

const zhCNFiles = import.meta.glob<Record<string, unknown>>('../locales/zh-CN/*.json', {
    eager: true,
    import: 'default'
});
const enUSFiles = import.meta.glob<Record<string, unknown>>('../locales/en-US/*.json', {
    eager: true,
    import: 'default'
});
const zhMemeFiles = import.meta.glob<Record<string, unknown>>('../locales/zh-meme/*.json', {
    eager: true,
    import: 'default'
});
const zhDragonFiles = import.meta.glob<Record<string, unknown>>('../locales/zh-dragon/*.json', {
    eager: true,
    import: 'default'
});

const PARTIAL_LOCALE_FILES = {
    'zh-meme': zhMemeFiles,
    'zh-dragon': zhDragonFiles
} as const;

type ManualOnlyLocale = keyof typeof PARTIAL_LOCALE_FILES;

interface LocaleKeySample {
    moduleName: (typeof LOCALE_MODULES)[number];
    key: string;
    fullKey: string;
    zhValue: string;
    localeValue: string;
}

function flattenNestedJson(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(obj)) {
        const fullKey = prefix ? `${prefix}.${key}` : key;
        if (typeof value === 'string') {
            out[fullKey] = value;
        } else if (value && typeof value === 'object' && !Array.isArray(value)) {
            Object.assign(out, flattenNestedJson(value as Record<string, unknown>, fullKey));
        } else {
            throw new Error(`Invalid locale value at key "${fullKey}"`);
        }
    }
    return out;
}

function extractPlaceholders(text: string): string[] {
    const matches = text.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
    return [...new Set(matches)].sort();
}

function readLocaleModule(
    files: Record<string, Record<string, unknown>>,
    locale: string,
    moduleName: string
): Record<string, string> {
    const key = `../locales/${locale}/${moduleName}.json`;
    const parsed = files[key];
    expect(parsed, `Missing locale file: ${key}`).toBeDefined();
    return flattenNestedJson(parsed!);
}

function hasPlaceholders(text: string): boolean {
    return extractPlaceholders(text).length > 0;
}

function collectJokeLocaleKeys(locale: ManualOnlyLocale): {
    missing: LocaleKeySample[];
    translated: LocaleKeySample[];
} {
    const files = PARTIAL_LOCALE_FILES[locale];
    const missing: LocaleKeySample[] = [];
    const translated: LocaleKeySample[] = [];

    for (const moduleName of LOCALE_MODULES) {
        const zhCN = readLocaleModule(zhCNFiles, 'zh-CN', moduleName);
        const partial = readLocaleModule(files, locale, moduleName);
        for (const [key, zhValue] of Object.entries(zhCN)) {
            const localeValue = partial[key] ?? '';
            const sample: LocaleKeySample = {
                moduleName,
                key,
                fullKey: `${moduleName}.${key}`,
                zhValue,
                localeValue
            };
            if (localeValue === '') missing.push(sample);
            else translated.push(sample);
        }
    }

    return { missing, translated };
}

function pickPlainSample(samples: LocaleKeySample[]): LocaleKeySample | undefined {
    return samples.find(
        sample => !hasPlaceholders(sample.zhValue) && !hasPlaceholders(sample.localeValue)
    );
}

async function readZhCNMessage(fullKey: string): Promise<string> {
    const previous = i18n.global.locale.value;
    i18n.global.locale.value = 'zh-CN';
    const value = String(i18n.global.t(fullKey));
    i18n.global.locale.value = previous;
    return value;
}

describe('frontend locale parity', () => {
    it.each(LOCALE_MODULES)('keeps exact key and placeholder parity for %s.json', moduleName => {
        const zhCN = readLocaleModule(zhCNFiles, 'zh-CN', moduleName);
        const enUS = readLocaleModule(enUSFiles, 'en-US', moduleName);
        const zhKeys = Object.keys(zhCN).sort();
        const enKeys = Object.keys(enUS).sort();

        expect(enKeys).toEqual(zhKeys);

        for (const key of zhKeys) {
            expect(
                extractPlaceholders(enUS[key] ?? ''),
                `Placeholder mismatch in ${moduleName}.json at ${key}`
            ).toEqual(extractPlaceholders(zhCN[key] ?? ''));
        }
    });

    it.each(MANUAL_ONLY_LOCALES)(
        'allows %s to be a partial subset of zh-CN with no unknown keys',
        locale => {
            const files = PARTIAL_LOCALE_FILES[locale as ManualOnlyLocale];
            for (const moduleName of LOCALE_MODULES) {
                const zhCN = readLocaleModule(zhCNFiles, 'zh-CN', moduleName);
                const partial = readLocaleModule(files, locale, moduleName);
                const zhKeys = new Set(Object.keys(zhCN));

                for (const [key, value] of Object.entries(partial)) {
                    expect(
                        zhKeys.has(key),
                        `Unknown key ${locale}/${moduleName}.json: ${key}`
                    ).toBe(true);
                    if (value === '') continue;
                    expect(
                        extractPlaceholders(value),
                        `Placeholder mismatch in ${locale}/${moduleName}.json at ${key}`
                    ).toEqual(extractPlaceholders(zhCN[key] ?? ''));
                }
            }
        }
    );
});

describe('joke locale fallback', () => {
    beforeEach(async () => {
        await ensureLocaleMessagesLoaded('en-US');
        i18n.global.locale.value = 'zh-CN';
    });

    it('merges empty Weblate placeholders onto zh-CN and skips empty strings', () => {
        expect(
            mergeLocaleMessages(
                { siteName: '洛谷保存站', nested: { title: '设置', hint: '原文提示' } },
                { siteName: '', nested: { title: '設定梗' } }
            )
        ).toEqual({
            siteName: '洛谷保存站',
            nested: { title: '設定梗', hint: '原文提示' }
        });
    });

    it('resolves synthetic merged messages for translated and fallback keys', async () => {
        await ensureLocaleMessagesLoaded('zh-meme');
        const originalMessages = structuredClone(i18n.global.getLocaleMessage('zh-meme'));
        const zhNotFound = await readZhCNMessage('backend.article.notFound');
        const zhSiteName = await readZhCNMessage('common.siteName');

        try {
            const merged = mergeLocaleMessages(i18n.global.getLocaleMessage('zh-CN'), {
                common: { siteName: 'SYNTHETIC_SITE' },
                backend: { article: { notFound: '' } }
            });
            i18n.global.setLocaleMessage('zh-meme', merged as typeof originalMessages);
            i18n.global.locale.value = 'zh-meme';

            expect(i18n.global.t('common.siteName')).toBe('SYNTHETIC_SITE');
            expect(i18n.global.t('common.siteName')).not.toBe(zhSiteName);
            expect(translateBackendKey('article.notFound')).toBe(zhNotFound);
            expect(
                resolveBackendMessage(
                    { message: 'Article not found', messageKey: 'article.notFound' },
                    'fallback'
                )
            ).toBe(zhNotFound);
        } finally {
            i18n.global.setLocaleMessage('zh-meme', originalMessages);
            i18n.global.locale.value = 'zh-CN';
        }
    });

    it.each(MANUAL_ONLY_LOCALES)(
        'falls back to zh-CN for keys missing or empty in %s',
        async locale => {
            const { missing } = collectJokeLocaleKeys(locale as ManualOnlyLocale);
            const sample = pickPlainSample(missing);
            if (!sample) return;

            await ensureLocaleMessagesLoaded(locale);
            const zhValue = await readZhCNMessage(sample.fullKey);
            i18n.global.locale.value = locale;
            expect(i18n.global.t(sample.fullKey)).toBe(zhValue);
        }
    );

    it.each(MANUAL_ONLY_LOCALES)('uses translated strings from %s when present', async locale => {
        const { translated } = collectJokeLocaleKeys(locale as ManualOnlyLocale);
        const sample = pickPlainSample(translated);
        if (!sample) return;

        await ensureLocaleMessagesLoaded(locale);
        i18n.global.locale.value = locale;
        expect(i18n.global.t(sample.fullKey)).toBe(sample.localeValue);
    });

    it.each(MANUAL_ONLY_LOCALES)(
        'resolves backend messages from %s using translation or zh-CN fallback',
        async locale => {
            const { missing, translated } = collectJokeLocaleKeys(locale as ManualOnlyLocale);
            const missingBackend = pickPlainSample(
                missing.filter(sample => sample.moduleName === 'backend')
            );
            const translatedBackend = pickPlainSample(
                translated.filter(sample => sample.moduleName === 'backend')
            );

            await ensureLocaleMessagesLoaded(locale);
            i18n.global.locale.value = locale;

            if (missingBackend) {
                const zhValue = await readZhCNMessage(missingBackend.fullKey);
                i18n.global.locale.value = locale;
                expect(translateBackendKey(missingBackend.key)).toBe(zhValue);
                expect(
                    resolveBackendMessage(
                        { message: 'Raw backend message', messageKey: missingBackend.key },
                        'fallback'
                    )
                ).toBe(zhValue);
            }

            if (translatedBackend) {
                expect(translateBackendKey(translatedBackend.key)).toBe(
                    translatedBackend.localeValue
                );
                expect(
                    resolveBackendMessage(
                        { message: 'Raw backend message', messageKey: translatedBackend.key },
                        'fallback'
                    )
                ).toBe(translatedBackend.localeValue);
            }
        }
    );

    it.each(MANUAL_ONLY_LOCALES)('keeps non-empty language option labels in %s', async locale => {
        await ensureLocaleMessagesLoaded(locale);
        i18n.global.locale.value = locale;

        expect(String(i18n.global.t('settings.language.options.zhMeme')).trim()).not.toBe('');
        expect(String(i18n.global.t('settings.language.options.zhDragon')).trim()).not.toBe('');
    });
});

describe('resolveBackendMessage', () => {
    beforeEach(async () => {
        await ensureLocaleMessagesLoaded('en-US');
        i18n.global.locale.value = 'zh-CN';
    });

    it('translates messageKey in zh-CN and en-US', () => {
        const payload = {
            message: 'Article not found',
            messageKey: 'article.notFound'
        };
        expect(resolveBackendMessage(payload, 'fallback')).toBe(
            i18n.global.t('backend.article.notFound')
        );

        i18n.global.locale.value = 'en-US';
        expect(resolveBackendMessage(payload, 'fallback')).toBe(
            i18n.global.t('backend.article.notFound')
        );
    });

    it('translates workflow infoKey and infoParams', () => {
        const payload = {
            info: 'Luogu API error',
            infoKey: 'luogu.articleNotFound'
        };
        const zhResult = resolveBackendMessage(payload, 'fallback');
        expect(zhResult).toBe(i18n.global.t('backend.luogu.articleNotFound'));

        i18n.global.locale.value = 'en-US';
        const enResult = resolveBackendMessage(payload, 'fallback');
        expect(enResult).toBe(i18n.global.t('backend.luogu.articleNotFound'));
        expect(enResult).not.toBe(zhResult);
    });

    it('falls back to raw message or info when key is missing or unknown', () => {
        expect(
            resolveBackendMessage(
                { messageKey: 'nonexistent.key', message: 'Raw backend message' },
                'fallback'
            )
        ).toBe('Raw backend message');
        expect(
            resolveBackendMessage({ infoKey: 'unknown.task', info: 'Raw task info' }, 'fallback')
        ).toBe('Raw task info');
    });

    it('falls back to fallback string when payload has no usable text', () => {
        expect(resolveBackendMessage({}, 'fallback')).toBe('fallback');
        expect(resolveBackendMessage(null, 'fallback')).toBe('fallback');
        expect(resolveBackendMessage({ message: '   ' }, 'fallback')).toBe('fallback');
    });
});
