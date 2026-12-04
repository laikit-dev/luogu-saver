import { computed, effectScope, watch, type Ref } from 'vue';
import type { ShikiThemeId } from '@luogu-saver-next/markdown-renderer';
import { useLocalStorage } from '@/composables/useLocalStorage.ts';
import { CODE_THEME_SETTINGS_STORAGE_KEY } from '@/utils/constants.ts';
import type { CodeThemePresetId } from '@/composables/codeThemePresets.ts';

export type {
    CodeThemePreset,
    CodeThemePresetId,
    CodeThemePreviewPalette,
    ShikiThemeSelectOption
} from '@/composables/codeThemePresets.ts';

export interface CodeThemeSettings {
    lightTheme: ShikiThemeId;
    darkTheme: ShikiThemeId;
    fontSize: number;
    lineHeight: number;
    showLineNumbers: boolean;
    wordWrap: boolean;
}

export const DEFAULT_CODE_THEME_SETTINGS: CodeThemeSettings = {
    lightTheme: 'github-light',
    darkTheme: 'github-dark',
    fontSize: 13.5,
    lineHeight: 1.6,
    showLineNumbers: true,
    wordWrap: false
};

const LIGHT_THEME_SET = new Set<ShikiThemeId>([
    'github-light',
    'one-light',
    'vitesse-light',
    'catppuccin-latte',
    'gruvbox-light-medium',
    'solarized-light'
]);

const DARK_THEME_SET = new Set<ShikiThemeId>([
    'github-dark',
    'one-dark-pro',
    'vitesse-dark',
    'catppuccin-mocha',
    'tokyo-night',
    'nord',
    'dracula',
    'gruvbox-dark-medium',
    'solarized-dark',
    'monokai'
]);

const CODE_THEME_PRESET_PAIRS: ReadonlyArray<{
    id: CodeThemePresetId;
    lightTheme: ShikiThemeId;
    darkTheme: ShikiThemeId;
}> = [
    { id: 'github', lightTheme: 'github-light', darkTheme: 'github-dark' },
    { id: 'one-dark', lightTheme: 'one-light', darkTheme: 'one-dark-pro' },
    { id: 'vitesse', lightTheme: 'vitesse-light', darkTheme: 'vitesse-dark' },
    { id: 'catppuccin', lightTheme: 'catppuccin-latte', darkTheme: 'catppuccin-mocha' },
    { id: 'tokyo-night', lightTheme: 'github-light', darkTheme: 'tokyo-night' },
    { id: 'gruvbox', lightTheme: 'gruvbox-light-medium', darkTheme: 'gruvbox-dark-medium' }
];

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, Math.round(value * 10) / 10));
}

function normalizeSettings(raw: unknown): CodeThemeSettings {
    const obj = raw && typeof raw === 'object' ? (raw as Partial<CodeThemeSettings>) : {};
    return {
        lightTheme:
            obj.lightTheme && LIGHT_THEME_SET.has(obj.lightTheme)
                ? obj.lightTheme
                : DEFAULT_CODE_THEME_SETTINGS.lightTheme,
        darkTheme:
            obj.darkTheme && DARK_THEME_SET.has(obj.darkTheme)
                ? obj.darkTheme
                : DEFAULT_CODE_THEME_SETTINGS.darkTheme,
        fontSize: clampNumber(obj.fontSize, 12, 18, DEFAULT_CODE_THEME_SETTINGS.fontSize),
        lineHeight: clampNumber(obj.lineHeight, 1.3, 2.0, DEFAULT_CODE_THEME_SETTINGS.lineHeight),
        showLineNumbers:
            typeof obj.showLineNumbers === 'boolean'
                ? obj.showLineNumbers
                : DEFAULT_CODE_THEME_SETTINGS.showLineNumbers,
        wordWrap:
            typeof obj.wordWrap === 'boolean' ? obj.wordWrap : DEFAULT_CODE_THEME_SETTINGS.wordWrap
    };
}

let settingsStorage: Ref<CodeThemeSettings | null> | null = null;
let initialized = false;
const syncScope = effectScope(true);

function getSettingsStorage(): Ref<CodeThemeSettings | null> {
    settingsStorage ??= useLocalStorage<CodeThemeSettings>(CODE_THEME_SETTINGS_STORAGE_KEY, {
        ...DEFAULT_CODE_THEME_SETTINGS
    });
    return settingsStorage;
}

function applyCodeThemeSettingsToDocument(settings: CodeThemeSettings) {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.style.setProperty('--ui-code-font-size', `${settings.fontSize}px`);
    root.style.setProperty('--ui-code-line-height', String(settings.lineHeight));
    root.dataset.uiCodeLineNumbers = settings.showLineNumbers ? 'on' : 'off';
    root.dataset.uiCodeWrap = settings.wordWrap ? 'on' : 'off';
}

export function initCodeTheme() {
    const storage = getSettingsStorage();
    if (initialized) return;
    initialized = true;

    syncScope.run(() => {
        watch(
            storage,
            raw => {
                applyCodeThemeSettingsToDocument(normalizeSettings(raw));
            },
            { immediate: true, flush: 'sync', deep: true }
        );
    });
}

export function useCodeTheme() {
    initCodeTheme();
    const storage = getSettingsStorage();

    const settings = computed<CodeThemeSettings>(() => normalizeSettings(storage.value));

    const updateSettings = (patch: Partial<CodeThemeSettings>) => {
        storage.value = normalizeSettings({ ...settings.value, ...patch });
    };

    const lightShikiTheme = computed<ShikiThemeId>({
        get: () => settings.value.lightTheme,
        set: value => updateSettings({ lightTheme: value })
    });

    const darkShikiTheme = computed<ShikiThemeId>({
        get: () => settings.value.darkTheme,
        set: value => updateSettings({ darkTheme: value })
    });

    const codeFontSize = computed<number>({
        get: () => settings.value.fontSize,
        set: value => updateSettings({ fontSize: value })
    });

    const codeLineHeight = computed<number>({
        get: () => settings.value.lineHeight,
        set: value => updateSettings({ lineHeight: value })
    });

    const codeShowLineNumbers = computed<boolean>({
        get: () => settings.value.showLineNumbers,
        set: value => updateSettings({ showLineNumbers: value })
    });

    const codeWordWrap = computed<boolean>({
        get: () => settings.value.wordWrap,
        set: value => updateSettings({ wordWrap: value })
    });

    const activeCodeThemePreset = computed<CodeThemePresetId | null>(() => {
        const matched = CODE_THEME_PRESET_PAIRS.find(
            item =>
                item.lightTheme === settings.value.lightTheme &&
                item.darkTheme === settings.value.darkTheme
        );
        return matched ? matched.id : null;
    });

    const selectCodeThemePreset = (presetId: CodeThemePresetId) => {
        const preset = CODE_THEME_PRESET_PAIRS.find(item => item.id === presetId);
        if (!preset) return;
        updateSettings({
            lightTheme: preset.lightTheme,
            darkTheme: preset.darkTheme
        });
    };

    const resetCodeThemeSettings = () => {
        storage.value = { ...DEFAULT_CODE_THEME_SETTINGS };
    };

    return {
        activeCodeThemePreset,
        lightShikiTheme,
        darkShikiTheme,
        codeFontSize,
        codeLineHeight,
        codeShowLineNumbers,
        codeWordWrap,
        selectCodeThemePreset,
        resetCodeThemeSettings
    };
}
