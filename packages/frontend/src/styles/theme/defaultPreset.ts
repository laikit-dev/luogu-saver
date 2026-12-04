import type {
    UiThemeColorScheme,
    UiThemeMode,
    UiThemePresetName,
    UiThemeVars
} from '@/styles/theme/themeKeys.ts';

export type PresetPreviewFont = 'sans' | 'serif' | 'kai';

export interface UiThemePreset {
    name: UiThemePresetName;
    label: string;
    tag: string;
    description: string;
    previewFont: PresetPreviewFont;
    light: UiThemeVars;
    dark: UiThemeVars;
}

const VALID_THEME_PRESET_NAMES = new Set<UiThemePresetName>([
    'default',
    'modern',
    'recall',
    'archive',
    'paper',
    'forest',
    'sakura',
    'nord'
]);

export const DEFAULT_THEME_PRESET: UiThemePreset = {
    name: 'default',
    label: '默认',
    tag: '综合',
    description: '清透学院蓝与低对比护眼暗夜',
    previewFont: 'sans',
    light: {
        bodyColor: '#f6f8fb',
        bodyGradientStart: '#f8fafc',
        bodyGradientEnd: '#f3f6fa',
        primaryColor: '#2f6db5',
        primaryColorHover: '#3d7cc4',
        primaryColorPressed: '#1f4f8f',
        primaryColorSuppl: '#8ab7dd',
        cardColor: '#ffffff',
        translucentCardColor: 'rgba(255, 255, 255, 0.78)',
        cardTitleColor: '#10233f',
        textColor: '#10233f',
        secondaryTextColor: '#475569',
        mutedTextColor: '#64748b',
        borderColor: 'rgba(15, 23, 42, 0.08)',
        panelColor: 'rgba(47, 109, 181, 0.07)',
        controlColor: '#ffffff',
        controlColorFocus: '#ffffff',
        controlColorDisabled: '#f1f5f9',
        controlTextColor: '#10233f',
        controlPlaceholderColor: '#94a3b8',
        controlBorderColor: 'rgba(15, 23, 42, 0.14)',
        controlBorderHoverColor: 'rgba(47, 109, 181, 0.42)',
        controlBorderFocusColor: '#2f6db5',
        controlTagColor: 'rgba(47, 109, 181, 0.1)',
        controlTagTextColor: '#10233f',
        sliderRailColor: 'rgba(47, 109, 181, 0.12)',
        sliderRailHoverColor: 'rgba(47, 109, 181, 0.18)',
        sliderFillColor: '#2f6db5',
        sliderFillHoverColor: '#4b83c2',
        sliderHandleColor: '#ffffff',
        backTopColor: 'rgba(255, 255, 255, 0.9)',
        backTopHoverColor: '#ffffff',
        backTopIconColor: '#2f6db5',
        backTopIconHoverColor: '#4b83c2',
        codeBackgroundColor: '#f1f5f9',
        codeTextColor: '#be123c',
        codeTheme: 'light',
        inlineCodeBackgroundColor: '#f1f5f9',
        inlineCodeTextColor: '#be123c',
        markBackgroundColor: 'rgba(47, 109, 181, 0.14)',
        tableHeaderColor: '#f4f7fb',
        scrollbarTrackColor: '#f1f5f9',
        scrollbarThumbColor: '#94a3b8',
        copyButtonBackgroundColor: 'rgba(255, 255, 255, 0.78)',
        copyButtonTextColor: '#10233f',
        footerTextColor: '#10233f',
        linkColor: '#2f6db5',
        linkHoverColor: '#4b83c2',
        infoColor: '#2563eb',
        successColor: '#15803d',
        warningColor: '#b45309',
        errorColor: '#dc2626',
        alertInfoBackgroundColor: 'rgba(37, 99, 235, 0.1)',
        alertSuccessBackgroundColor: 'rgba(21, 128, 61, 0.1)',
        alertWarningBackgroundColor: 'rgba(180, 83, 9, 0.11)',
        alertErrorBackgroundColor: 'rgba(220, 38, 38, 0.1)',
        orangeColor: '#ea580c',
        cyanColor: '#0284c7',
        mutedAccentColor: '#94a3b8',
        cardShadow: '0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.03)',
        elevatedShadow: '0 4px 16px rgba(15, 23, 42, 0.1), 0 1px 3px rgba(15, 23, 42, 0.06)',
        focusRingShadow: '0 0 0 3px rgba(47, 109, 181, 0.18)',
        cardRadius: '10px',
        pillRadius: '999px',
        iconColor: '#2f6db5',
        userRedColor: '#e74c3c',
        userOrangeColor: '#e67e22',
        userPurpleColor: '#8e44ad',
        userGreenColor: '#5eb95e',
        userBlueColor: '#0e90d2',
        userGrayColor: '#bbbbbb',
        userCheaterColor: '#996600',
        prizeGreenColor: '#52c41a',
        prizeBlueColor: '#3498db',
        prizeGoldColor: '#ffc116',
        categoryPersonalColor: '#667eea',
        categorySolutionColor: '#f39c12',
        categoryTechColor: '#e74c3c',
        categoryAlgorithmColor: '#3498db',
        categoryLifeColor: '#2ecc71',
        categoryStudyColor: '#9b59b6',
        categoryFunColor: '#1abc9c',
        categoryChatColor: '#34495e',
        categoryUnknownColor: '#95a5a6'
    },
    dark: {
        bodyColor: '#0f141b',
        bodyGradientStart: '#10161e',
        bodyGradientEnd: '#0d1218',
        primaryColor: '#5b9cf5',
        primaryColorHover: '#74adf7',
        primaryColorPressed: '#4083e2',
        primaryColorSuppl: '#3b73c2',
        cardColor: '#161d26',
        translucentCardColor: 'rgba(22, 29, 38, 0.88)',
        cardTitleColor: '#e6edf5',
        textColor: '#d5dee8',
        secondaryTextColor: '#9fb0c4',
        mutedTextColor: '#7b8da3',
        borderColor: 'rgba(148, 163, 184, 0.16)',
        panelColor: 'rgba(91, 156, 245, 0.12)',
        controlColor: '#1b2430',
        controlColorFocus: '#202b39',
        controlColorDisabled: '#131922',
        controlTextColor: '#e2e8f0',
        controlPlaceholderColor: '#6b7e94',
        controlBorderColor: 'rgba(148, 163, 184, 0.22)',
        controlBorderHoverColor: 'rgba(148, 163, 184, 0.38)',
        controlBorderFocusColor: '#5b9cf5',
        controlTagColor: 'rgba(148, 163, 184, 0.14)',
        controlTagTextColor: '#dbe4ef',
        sliderRailColor: 'rgba(148, 163, 184, 0.2)',
        sliderRailHoverColor: 'rgba(148, 163, 184, 0.3)',
        sliderFillColor: '#5b9cf5',
        sliderFillHoverColor: '#74adf7',
        sliderHandleColor: '#e6edf5',
        backTopColor: 'rgba(22, 29, 38, 0.92)',
        backTopHoverColor: '#1e2835',
        backTopIconColor: '#6ea8fa',
        backTopIconHoverColor: '#93c0fc',
        codeBackgroundColor: '#10161e',
        codeTextColor: '#f472b6',
        codeTheme: 'dark',
        inlineCodeBackgroundColor: 'rgba(148, 163, 184, 0.16)',
        inlineCodeTextColor: '#f472b6',
        markBackgroundColor: 'rgba(91, 156, 245, 0.22)',
        tableHeaderColor: '#1b2430',
        scrollbarTrackColor: '#131922',
        scrollbarThumbColor: '#364659',
        copyButtonBackgroundColor: 'rgba(22, 29, 38, 0.88)',
        copyButtonTextColor: '#d5dee8',
        footerTextColor: '#8ea0b5',
        linkColor: '#6ea8fa',
        linkHoverColor: '#93c0fc',
        infoColor: '#60a5fa',
        successColor: '#4ade80',
        warningColor: '#fbbf24',
        errorColor: '#f87171',
        alertInfoBackgroundColor: 'rgba(96, 165, 250, 0.14)',
        alertSuccessBackgroundColor: 'rgba(74, 222, 128, 0.14)',
        alertWarningBackgroundColor: 'rgba(251, 191, 36, 0.15)',
        alertErrorBackgroundColor: 'rgba(248, 113, 113, 0.14)',
        orangeColor: '#fb923c',
        cyanColor: '#38bdf8',
        mutedAccentColor: '#64748b',
        cardShadow: '0 1px 2px rgba(0, 0, 0, 0.28), 0 4px 12px rgba(0, 0, 0, 0.2)',
        elevatedShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
        focusRingShadow: '0 0 0 3px rgba(91, 156, 245, 0.28)',
        cardRadius: '10px',
        pillRadius: '999px',
        iconColor: '#6ea8fa',
        userRedColor: '#e74c3c',
        userOrangeColor: '#e67e22',
        userPurpleColor: '#8e44ad',
        userGreenColor: '#5eb95e',
        userBlueColor: '#0e90d2',
        userGrayColor: '#bbbbbb',
        userCheaterColor: '#996600',
        prizeGreenColor: '#52c41a',
        prizeBlueColor: '#3498db',
        prizeGoldColor: '#ffc116',
        categoryPersonalColor: '#818cf8',
        categorySolutionColor: '#fbbf24',
        categoryTechColor: '#f87171',
        categoryAlgorithmColor: '#60a5fa',
        categoryLifeColor: '#4ade80',
        categoryStudyColor: '#c084fc',
        categoryFunColor: '#2dd4bf',
        categoryChatColor: '#94a3b8',
        categoryUnknownColor: '#94a3b8'
    }
};

export const THEME_MODE_OPTIONS: ReadonlyArray<{ label: string; value: UiThemeMode }> = [
    { label: '跟随系统', value: 'auto' },
    { label: '浅色', value: 'light' },
    { label: '深色', value: 'dark' }
];

export function normalizeThemePresetName(raw: unknown): UiThemePresetName {
    if (typeof raw === 'string' && VALID_THEME_PRESET_NAMES.has(raw as UiThemePresetName)) {
        return raw as UiThemePresetName;
    }
    return 'default';
}

export function normalizeThemeMode(raw: unknown): UiThemeMode {
    if (raw === 'auto' || raw === 'light' || raw === 'dark') {
        return raw;
    }
    if (raw === 'manual') return 'light';
    if (raw === 'system') return 'auto';
    return 'auto';
}

/**
 * Resolves persisted preset and mode values into their canonical independent pair.
 * Legacy merged preset values ('system' | 'light' | 'dark') take precedence over stale mode values
 * because the single-selector release wrote only `ui_theme_preset`.
 */
export function resolveStoredThemeSelection(
    rawPreset: unknown,
    rawMode: unknown
): { preset: UiThemePresetName; mode: UiThemeMode } {
    if (rawPreset === 'light') {
        return { preset: 'default', mode: 'light' };
    }
    if (rawPreset === 'dark') {
        return { preset: 'default', mode: 'dark' };
    }
    if (rawPreset === 'system') {
        return { preset: 'default', mode: 'auto' };
    }
    return {
        preset: normalizeThemePresetName(rawPreset),
        mode: normalizeThemeMode(rawMode)
    };
}

/**
 * Prior releases only shipped light palettes for `modern`, `recall`, and `archive`.
 * When upgrading into an effective dark scheme without a stored `ui_theme_mode`, any existing
 * `ui_theme` overrides were authored against the old light palette and must be discarded once.
 */
export function shouldClearLegacyThemeOverrides(
    rawPreset: unknown,
    hasStoredMode: boolean,
    effectiveScheme: UiThemeColorScheme
): boolean {
    if (hasStoredMode || effectiveScheme !== 'dark') {
        return false;
    }
    return rawPreset === 'modern' || rawPreset === 'recall' || rawPreset === 'archive';
}

export function resolveEffectiveColorScheme(
    mode: UiThemeMode,
    prefersDark: boolean
): UiThemeColorScheme {
    if (mode === 'auto') {
        return prefersDark ? 'dark' : 'light';
    }
    return mode;
}

export function resolveDefaultThemeVars(mode: UiThemeMode, prefersDark: boolean): UiThemeVars {
    const scheme = resolveEffectiveColorScheme(mode, prefersDark);
    return { ...DEFAULT_THEME_PRESET[scheme] };
}
