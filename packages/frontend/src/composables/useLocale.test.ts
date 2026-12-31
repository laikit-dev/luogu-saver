import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectBrowserLocale, normalizeLocalePreference } from './useLocale.ts';

describe('normalizeLocalePreference', () => {
    it('keeps auto and every supported locale, including manual-only joke locales', () => {
        expect(normalizeLocalePreference('auto')).toBe('auto');
        expect(normalizeLocalePreference('zh-CN')).toBe('zh-CN');
        expect(normalizeLocalePreference('en-US')).toBe('en-US');
        expect(normalizeLocalePreference('zh-meme')).toBe('zh-meme');
        expect(normalizeLocalePreference('zh-dragon')).toBe('zh-dragon');
    });

    it('resets unknown saved preferences to auto', () => {
        expect(normalizeLocalePreference('zh-TW')).toBe('auto');
        expect(normalizeLocalePreference('fr-FR')).toBe('auto');
        expect(normalizeLocalePreference(null)).toBe('auto');
    });
});

describe('detectBrowserLocale', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('maps Chinese and English browser languages to zh-CN and en-US', () => {
        vi.stubGlobal('navigator', { languages: ['zh-Hans-CN'], language: 'zh-Hans-CN' });
        expect(detectBrowserLocale()).toBe('zh-CN');

        vi.stubGlobal('navigator', { languages: ['en-GB'], language: 'en-GB' });
        expect(detectBrowserLocale()).toBe('en-US');
    });

    it('never auto-selects joke locales from the browser language list', () => {
        vi.stubGlobal('navigator', {
            languages: ['zh-meme', 'zh-dragon', 'zh-CN'],
            language: 'zh-meme'
        });
        expect(detectBrowserLocale()).toBe('zh-CN');
    });
});
