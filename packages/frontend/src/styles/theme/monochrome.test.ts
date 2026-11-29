import { describe, expect, it } from 'vitest';
import {
    MONOCHROME_DARK_VARS,
    MONOCHROME_LIGHT_VARS,
    resolveMonochromeThemeVars
} from '@/styles/theme/monochrome.ts';
import { presets } from '@/styles/theme/presets.ts';
import type { UiThemeVars } from '@/styles/theme/themeKeys.ts';

const USER_AND_PRIZE_EXEMPT_KEYS = [
    'userRedColor',
    'userOrangeColor',
    'userPurpleColor',
    'userGreenColor',
    'userBlueColor',
    'userGrayColor',
    'userCheaterColor',
    'prizeGreenColor',
    'prizeBlueColor',
    'prizeGoldColor'
] as const;

const MUTED_STATUS_KEYS = [
    'infoColor',
    'successColor',
    'warningColor',
    'errorColor',
    'alertInfoBackgroundColor',
    'alertSuccessBackgroundColor',
    'alertWarningBackgroundColor',
    'alertErrorBackgroundColor'
] as const;

const EXEMPT_KEY_SET = new Set<string>([...USER_AND_PRIZE_EXEMPT_KEYS, ...MUTED_STATUS_KEYS]);

function parseRgb(color: string): [number, number, number] {
    const hexMatch = color.match(/^#([0-9a-fA-F]{6})$/);
    if (hexMatch?.[1]) {
        const hex = hexMatch[1];
        return [
            Number.parseInt(hex.slice(0, 2), 16),
            Number.parseInt(hex.slice(2, 4), 16),
            Number.parseInt(hex.slice(4, 6), 16)
        ];
    }
    throw new Error(`Expected 6-digit hex color, got ${color}`);
}

function chromaSpread(hex: string): number {
    const [r, g, b] = parseRgb(hex);
    return Math.max(r, g, b) - Math.min(r, g, b);
}

function assertAchromaticPalette(palette: UiThemeVars) {
    const hexPattern = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
    const rgbPattern = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g;

    for (const [key, value] of Object.entries(palette) as Array<[string, string]>) {
        if (EXEMPT_KEY_SET.has(key)) continue;

        for (const match of value.matchAll(hexPattern)) {
            const raw = match[1];
            if (!raw) continue;
            const hex =
                raw.length === 3
                    ? raw
                          .split('')
                          .map(c => c + c)
                          .join('')
                    : raw;
            const r = Number.parseInt(hex.slice(0, 2), 16);
            const g = Number.parseInt(hex.slice(2, 4), 16);
            const b = Number.parseInt(hex.slice(4, 6), 16);
            expect(r, `${key} hex ${match[0]} R===G`).toBe(g);
            expect(g, `${key} hex ${match[0]} G===B`).toBe(b);
        }

        for (const match of value.matchAll(rgbPattern)) {
            const [, r, g, b] = match;
            expect(r, `${key} rgb ${match[0]} R===G`).toBe(g);
            expect(g, `${key} rgb ${match[0]} G===B`).toBe(b);
        }
    }
}

describe('monochrome theme override', () => {
    it('keeps chrome black/white/gray, preserves Luogu user & badge colors, and softens semantic status colors', () => {
        const expectedKeys = Object.keys(presets.default.light).sort();
        expect(Object.keys(MONOCHROME_LIGHT_VARS).sort()).toEqual(expectedKeys);
        expect(Object.keys(MONOCHROME_DARK_VARS).sort()).toEqual(expectedKeys);

        assertAchromaticPalette(MONOCHROME_LIGHT_VARS);
        assertAchromaticPalette(MONOCHROME_DARK_VARS);

        for (const palette of [MONOCHROME_LIGHT_VARS, MONOCHROME_DARK_VARS]) {
            for (const key of USER_AND_PRIZE_EXEMPT_KEYS) {
                expect(palette[key]).toBe(presets.default.light[key]);
            }
        }

        const lightStatuses = [
            MONOCHROME_LIGHT_VARS.infoColor,
            MONOCHROME_LIGHT_VARS.successColor,
            MONOCHROME_LIGHT_VARS.warningColor,
            MONOCHROME_LIGHT_VARS.errorColor
        ];
        expect(new Set(lightStatuses).size).toBe(4);
        for (const [idx, key] of (
            ['infoColor', 'successColor', 'warningColor', 'errorColor'] as const
        ).entries()) {
            expect(chromaSpread(lightStatuses[idx]!)).toBeGreaterThan(0);
            expect(chromaSpread(lightStatuses[idx]!)).toBeLessThan(
                chromaSpread(presets.default.light[key])
            );
        }

        const darkStatuses = [
            MONOCHROME_DARK_VARS.infoColor,
            MONOCHROME_DARK_VARS.successColor,
            MONOCHROME_DARK_VARS.warningColor,
            MONOCHROME_DARK_VARS.errorColor
        ];
        expect(new Set(darkStatuses).size).toBe(4);
        for (const [idx, key] of (
            ['infoColor', 'successColor', 'warningColor', 'errorColor'] as const
        ).entries()) {
            expect(chromaSpread(darkStatuses[idx]!)).toBeGreaterThan(0);
            expect(chromaSpread(darkStatuses[idx]!)).toBeLessThan(
                chromaSpread(presets.default.dark[key])
            );
        }
    });

    it('applies preset surface colors while blocking custom user colors and keeping non-color settings', () => {
        const userWithColorAndShapeOverrides: UiThemeVars = {
            ...presets.paper.light,
            bodyColor: '#123456',
            primaryColor: '#ff00aa',
            codeTheme: 'dark',
            cardShadow: '0 8px 20px rgba(0, 0, 0, 0.2)',
            cardRadius: '14px',
            pillRadius: '12px'
        };

        const lightPaper = resolveMonochromeThemeVars(
            'light',
            presets.paper.light,
            userWithColorAndShapeOverrides
        );
        expect(lightPaper.bodyColor).toBe(presets.paper.light.bodyColor);
        expect(lightPaper.cardColor).toBe(presets.paper.light.cardColor);
        expect(lightPaper.primaryColor).toBe(MONOCHROME_LIGHT_VARS.primaryColor);
        expect(lightPaper.textColor).toBe(MONOCHROME_LIGHT_VARS.textColor);
        expect(lightPaper.infoColor).toBe(MONOCHROME_LIGHT_VARS.infoColor);
        expect(lightPaper.bodyColor).not.toBe('#123456');
        expect(lightPaper.primaryColor).not.toBe('#ff00aa');
        expect(lightPaper.codeTheme).toBe('dark');
        expect(lightPaper.cardShadow).toBe('0 8px 20px rgba(0, 0, 0, 0.2)');
        expect(lightPaper.cardRadius).toBe('14px');
        expect(lightPaper.pillRadius).toBe('12px');

        const darkPaper = resolveMonochromeThemeVars('dark', presets.paper.dark, {
            ...presets.paper.dark,
            cardRadius: '14px',
            pillRadius: '12px'
        });
        expect(darkPaper.bodyColor).toBe(presets.paper.dark.bodyColor);
        expect(darkPaper.cardColor).toBe(presets.paper.dark.cardColor);
        expect(darkPaper.primaryColor).toBe(MONOCHROME_DARK_VARS.primaryColor);
        expect(darkPaper.codeTheme).toBe('dark');
        expect(darkPaper.cardRadius).toBe('14px');
        expect(darkPaper.pillRadius).toBe('12px');
    });
});
