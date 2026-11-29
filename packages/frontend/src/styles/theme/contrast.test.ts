import { darkTheme, lightTheme } from 'naive-ui';
import { describe, expect, it } from 'vitest';
import { mixThemeColor, parseCssColor } from '@/styles/theme/colorUtils.ts';
import { resolveMonochromeThemeVars } from '@/styles/theme/monochrome.ts';
import { presets } from '@/styles/theme/presets.ts';
import type {
    UiThemeColorScheme,
    UiThemePresetName,
    UiThemeVars
} from '@/styles/theme/themeKeys.ts';

interface Rgb {
    r: number;
    g: number;
    b: number;
    a: number;
}

function compositeOver(fg: Rgb, bg: Rgb): Rgb {
    const a = fg.a + bg.a * (1 - fg.a);
    if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
        r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
        g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
        b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
        a
    };
}

function linearChannel(channel255: number): number {
    const srgb = channel255 / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: Rgb): number {
    return (
        0.2126 * linearChannel(rgb.r) +
        0.7152 * linearChannel(rgb.g) +
        0.0722 * linearChannel(rgb.b)
    );
}

/**
 * Computes WCAG 2.1 contrast ratio of `fgCss` over `bgCss` (alpha-composited over `backdropCss`).
 */
export function contrastRatio(fgCss: string, bgCss: string, backdropCss: string): number {
    const backdrop = parseCssColor(backdropCss);
    const bgRaw = parseCssColor(bgCss);
    const bg = bgRaw.a < 1 ? compositeOver(bgRaw, backdrop) : bgRaw;
    const fgRaw = parseCssColor(fgCss);
    const fg = fgRaw.a < 1 ? compositeOver(fgRaw, bg) : fgRaw;
    const l1 = relativeLuminance(fg);
    const l2 = relativeLuminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const PRESET_NAMES = Object.keys(presets) as UiThemePresetName[];
const SCHEMES: readonly UiThemeColorScheme[] = ['light', 'dark'];

describe('WCAG 2.1 contrast across monochrome and preset themes', () => {
    it('meets contrast targets across all 8 preset surfaces in light and dark monochrome mode', () => {
        const failures: string[] = [];

        const check = (
            label: string,
            fg: string,
            bg: string,
            backdrop: string,
            minRatio: number
        ) => {
            const actual = contrastRatio(fg, bg, backdrop);
            if (actual < minRatio) {
                failures.push(`${label}: ${actual.toFixed(2)}:1 < ${minRatio}:1 (${fg} on ${bg})`);
            }
        };

        for (const presetName of PRESET_NAMES) {
            for (const scheme of SCHEMES) {
                const presetBase = presets[presetName][scheme];
                const vars: UiThemeVars = resolveMonochromeThemeVars(
                    scheme,
                    presetBase,
                    presetBase
                );
                const prefix = `monochrome/${scheme}/${presetName}`;

                check(
                    `${prefix} cardTitle on card`,
                    vars.cardTitleColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on card`,
                    vars.textColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on body`,
                    vars.textColor,
                    vars.bodyColor,
                    vars.bodyColor,
                    4.5
                );
                check(
                    `${prefix} secondaryText on card`,
                    vars.secondaryTextColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} secondaryText on body`,
                    vars.secondaryTextColor,
                    vars.bodyColor,
                    vars.bodyColor,
                    4.5
                );
                check(
                    `${prefix} secondaryText on panel`,
                    vars.secondaryTextColor,
                    vars.panelColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} mutedText on card`,
                    vars.mutedTextColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} mutedText on body`,
                    vars.mutedTextColor,
                    vars.bodyColor,
                    vars.bodyColor,
                    4.5
                );
                check(
                    `${prefix} link on card`,
                    vars.linkColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} linkHover on card`,
                    vars.linkHoverColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} controlText on control`,
                    vars.controlTextColor,
                    vars.controlColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} controlPlaceholder on control`,
                    vars.controlPlaceholderColor,
                    vars.controlColor,
                    vars.cardColor,
                    3.0
                );
                check(
                    `${prefix} controlTagText on controlTag`,
                    vars.controlTagTextColor,
                    vars.controlTagColor,
                    vars.controlColor,
                    4.5
                );
                check(
                    `${prefix} codeText on codeBg`,
                    vars.codeTextColor,
                    vars.codeBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} inlineCodeText on inlineCodeBg`,
                    vars.inlineCodeTextColor,
                    vars.inlineCodeBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} footerText on body`,
                    vars.footerTextColor,
                    vars.bodyColor,
                    vars.bodyColor,
                    4.5
                );

                check(
                    `${prefix} text on alertInfoBg`,
                    vars.textColor,
                    vars.alertInfoBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on alertSuccessBg`,
                    vars.textColor,
                    vars.alertSuccessBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on alertWarningBg`,
                    vars.textColor,
                    vars.alertWarningBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on alertErrorBg`,
                    vars.textColor,
                    vars.alertErrorBackgroundColor,
                    vars.cardColor,
                    4.5
                );

                check(
                    `${prefix} info on card`,
                    vars.infoColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} success on card`,
                    vars.successColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} warning on card`,
                    vars.warningColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} error on card`,
                    vars.errorColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );

                check(
                    `${prefix} info on alertInfoBg`,
                    vars.infoColor,
                    vars.alertInfoBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} success on alertSuccessBg`,
                    vars.successColor,
                    vars.alertSuccessBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} warning on alertWarningBg`,
                    vars.warningColor,
                    vars.alertWarningBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} error on alertErrorBg`,
                    vars.errorColor,
                    vars.alertErrorBackgroundColor,
                    vars.cardColor,
                    4.5
                );

                const primaryFg = scheme === 'dark' ? '#111111' : '#ffffff';
                check(
                    `${prefix} primaryFg on primaryColor`,
                    primaryFg,
                    vars.primaryColor,
                    vars.cardColor,
                    4.5
                );
            }
        }

        expect(failures).toEqual([]);
    });

    it('meets core text contrast across all 8 normal presets in light and dark mode', () => {
        const failures: string[] = [];

        const check = (
            label: string,
            fg: string,
            bg: string,
            backdrop: string,
            minRatio: number
        ) => {
            const actual = contrastRatio(fg, bg, backdrop);
            if (actual < minRatio) {
                failures.push(`${label}: ${actual.toFixed(2)}:1 < ${minRatio}:1 (${fg} on ${bg})`);
            }
        };

        for (const presetName of PRESET_NAMES) {
            for (const scheme of SCHEMES) {
                const vars = presets[presetName][scheme];
                const prefix = `normal/${scheme}/${presetName}`;

                check(
                    `${prefix} cardTitle on card`,
                    vars.cardTitleColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on card`,
                    vars.textColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on body`,
                    vars.textColor,
                    vars.bodyColor,
                    vars.bodyColor,
                    4.5
                );
                check(
                    `${prefix} secondaryText on card`,
                    vars.secondaryTextColor,
                    vars.cardColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} secondaryText on body`,
                    vars.secondaryTextColor,
                    vars.bodyColor,
                    vars.bodyColor,
                    4.5
                );
                check(
                    `${prefix} controlText on control`,
                    vars.controlTextColor,
                    vars.controlColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} codeText on codeBg`,
                    vars.codeTextColor,
                    vars.codeBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} inlineCodeText on inlineCodeBg`,
                    vars.inlineCodeTextColor,
                    vars.inlineCodeBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on alertInfoBg`,
                    vars.textColor,
                    vars.alertInfoBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on alertSuccessBg`,
                    vars.textColor,
                    vars.alertSuccessBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on alertWarningBg`,
                    vars.textColor,
                    vars.alertWarningBackgroundColor,
                    vars.cardColor,
                    4.5
                );
                check(
                    `${prefix} text on alertErrorBg`,
                    vars.textColor,
                    vars.alertErrorBackgroundColor,
                    vars.cardColor,
                    4.5
                );
            }
        }

        expect(failures).toEqual([]);
    });

    it('produces seemly-compatible colors from mixThemeColor for Naive UI Alert themes', () => {
        for (const presetName of PRESET_NAMES) {
            for (const scheme of SCHEMES) {
                const presetBase = presets[presetName][scheme];
                for (const vars of [
                    presetBase,
                    resolveMonochromeThemeVars(scheme, presetBase, presetBase)
                ]) {
                    const commonVars = {
                        ...(scheme === 'dark' ? darkTheme.common : lightTheme.common),
                        infoColor: vars.infoColor,
                        infoColorHover: mixThemeColor(vars.infoColor, 82, vars.cardColor),
                        infoColorPressed: mixThemeColor(vars.infoColor, 82, '#000000'),
                        infoColorSuppl: mixThemeColor(vars.infoColor, 35, vars.cardColor),
                        successColor: vars.successColor,
                        successColorHover: mixThemeColor(vars.successColor, 82, vars.cardColor),
                        successColorPressed: mixThemeColor(vars.successColor, 82, '#000000'),
                        successColorSuppl: mixThemeColor(vars.successColor, 35, vars.cardColor),
                        warningColor: vars.warningColor,
                        warningColorHover: mixThemeColor(vars.warningColor, 82, vars.cardColor),
                        warningColorPressed: mixThemeColor(vars.warningColor, 82, '#000000'),
                        warningColorSuppl: mixThemeColor(vars.warningColor, 35, vars.cardColor),
                        errorColor: vars.errorColor,
                        errorColorHover: mixThemeColor(vars.errorColor, 82, vars.cardColor),
                        errorColorPressed: mixThemeColor(vars.errorColor, 82, '#000000'),
                        errorColorSuppl: mixThemeColor(vars.errorColor, 35, vars.cardColor),
                        textColor1: vars.textColor,
                        textColor2: vars.secondaryTextColor,
                        textColor3: vars.mutedTextColor,
                        dividerColor: vars.borderColor,
                        borderColor: vars.controlBorderColor
                    };

                    const alertSelf =
                        scheme === 'dark'
                            ? darkTheme.Alert.self?.(commonVars)
                            : lightTheme.Alert.self?.(commonVars);
                    expect(alertSelf?.colorInfo).toBeTruthy();
                    expect(alertSelf?.titleTextColorInfo).toBeTruthy();
                    expect(mixThemeColor(vars.primaryColor, 34, 'transparent')).toMatch(
                        /^(#[0-9a-f]{6}|rgba\()/
                    );

                    const radioSelf =
                        scheme === 'dark'
                            ? darkTheme.Radio.self?.(commonVars)
                            : lightTheme.Radio.self?.(commonVars);
                    expect(radioSelf?.buttonColorActive).toBeTruthy();
                }
            }
        }
    });

    it('keeps Radio active button foreground >= 4.5:1 against primaryColor across monochrome schemes', () => {
        for (const presetName of PRESET_NAMES) {
            for (const scheme of SCHEMES) {
                const presetBase = presets[presetName][scheme];
                const vars = resolveMonochromeThemeVars(scheme, presetBase, presetBase);
                const primaryFg = scheme === 'dark' ? '#111111' : '#ffffff';
                expect(
                    contrastRatio(primaryFg, vars.primaryColor, vars.cardColor)
                ).toBeGreaterThanOrEqual(4.5);
                expect(
                    contrastRatio(vars.secondaryTextColor, vars.cardColor, vars.cardColor)
                ).toBeGreaterThanOrEqual(4.5);
            }
        }
    });
});
