import { beforeEach, describe, expect, it } from 'vitest';
import { ensureLocaleMessagesLoaded, i18n } from './index';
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
    locale: 'zh-CN' | 'en-US',
    moduleName: string
): Record<string, string> {
    const key = `../locales/${locale}/${moduleName}.json`;
    const parsed = files[key];
    expect(parsed, `Missing locale file: ${key}`).toBeDefined();
    return flattenNestedJson(parsed!);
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
