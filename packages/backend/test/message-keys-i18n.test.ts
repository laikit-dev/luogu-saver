import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BACKEND_MESSAGES } from '../src/shared/message-keys';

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

function readLocaleBackendJson(locale: 'zh-CN' | 'en-US'): Record<string, string> {
    const filePath = resolve(__dirname, `../../frontend/src/locales/${locale}/backend.json`);
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    return flattenNestedJson(parsed);
}

describe('backend messageKey i18n parity', () => {
    const backendKeys = Object.keys(BACKEND_MESSAGES).sort();
    const zhCN = readLocaleBackendJson('zh-CN');
    const enUS = readLocaleBackendJson('en-US');

    it('matches BACKEND_MESSAGES key set in zh-CN/backend.json and en-US/backend.json', () => {
        expect(Object.keys(zhCN).sort()).toEqual(backendKeys);
        expect(Object.keys(enUS).sort()).toEqual(backendKeys);
    });

    it('preserves identical placeholder tokens across backend, zh-CN, and en-US', () => {
        for (const key of backendKeys) {
            const sourceTokens = extractPlaceholders(
                BACKEND_MESSAGES[key as keyof typeof BACKEND_MESSAGES]
            );
            expect(extractPlaceholders(zhCN[key] ?? ''), `zh-CN placeholders for ${key}`).toEqual(
                sourceTokens
            );
            expect(extractPlaceholders(enUS[key] ?? ''), `en-US placeholders for ${key}`).toEqual(
                sourceTokens
            );
        }
    });
});
