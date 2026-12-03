import type { ShikiThemeId } from '@luogu-saver-next/markdown-renderer';

export type CodeThemePresetId =
    | 'github'
    | 'one-dark'
    | 'vitesse'
    | 'catppuccin'
    | 'tokyo-night'
    | 'gruvbox';

export type CodeThemePreviewPalette = {
    bg: string;
    border: string;
    keyword: string;
    fn: string;
    string: string;
    number: string;
    comment: string;
    text: string;
};

export type CodeThemePreset = {
    id: CodeThemePresetId;
    label: string;
    tag: string;
    lightTheme: ShikiThemeId;
    darkTheme: ShikiThemeId;
    preview: {
        light: CodeThemePreviewPalette;
        dark: CodeThemePreviewPalette;
    };
};

export type ShikiThemeSelectOption = {
    label: string;
    value: ShikiThemeId;
};

export const LIGHT_SHIKI_THEME_OPTIONS: ShikiThemeSelectOption[] = [
    { label: 'GitHub Light', value: 'github-light' },
    { label: 'One Light', value: 'one-light' },
    { label: 'Vitesse Light', value: 'vitesse-light' },
    { label: 'Catppuccin Latte', value: 'catppuccin-latte' },
    { label: 'Gruvbox Light', value: 'gruvbox-light-medium' },
    { label: 'Solarized Light', value: 'solarized-light' }
];

export const DARK_SHIKI_THEME_OPTIONS: ShikiThemeSelectOption[] = [
    { label: 'GitHub Dark', value: 'github-dark' },
    { label: 'One Dark Pro', value: 'one-dark-pro' },
    { label: 'Vitesse Dark', value: 'vitesse-dark' },
    { label: 'Catppuccin Mocha', value: 'catppuccin-mocha' },
    { label: 'Tokyo Night', value: 'tokyo-night' },
    { label: 'Nord', value: 'nord' },
    { label: 'Dracula', value: 'dracula' },
    { label: 'Gruvbox Dark', value: 'gruvbox-dark-medium' },
    { label: 'Solarized Dark', value: 'solarized-dark' },
    { label: 'Monokai', value: 'monokai' }
];

export const CODE_THEME_PRESETS: ReadonlyArray<CodeThemePreset> = [
    {
        id: 'github',
        label: 'GitHub',
        tag: '默认',
        lightTheme: 'github-light',
        darkTheme: 'github-dark',
        preview: {
            light: {
                bg: '#f6f8fa',
                border: 'rgba(27, 31, 36, 0.12)',
                keyword: '#cf222e',
                fn: '#8250df',
                string: '#0a3069',
                number: '#0550ae',
                comment: '#6e7781',
                text: '#24292f'
            },
            dark: {
                bg: '#161b22',
                border: 'rgba(240, 246, 252, 0.14)',
                keyword: '#ff7b72',
                fn: '#d2a8ff',
                string: '#a5d6ff',
                number: '#79c0ff',
                comment: '#8b949e',
                text: '#e6edf3'
            }
        }
    },
    {
        id: 'one-dark',
        label: 'One Dark',
        tag: '经典',
        lightTheme: 'one-light',
        darkTheme: 'one-dark-pro',
        preview: {
            light: {
                bg: '#fafafa',
                border: 'rgba(56, 58, 66, 0.12)',
                keyword: '#a626a4',
                fn: '#4078f2',
                string: '#50a14f',
                number: '#986801',
                comment: '#a0a1a7',
                text: '#383a42'
            },
            dark: {
                bg: '#282c34',
                border: 'rgba(171, 178, 191, 0.16)',
                keyword: '#c678dd',
                fn: '#61afef',
                string: '#98c379',
                number: '#d19a66',
                comment: '#5c6370',
                text: '#abb2bf'
            }
        }
    },
    {
        id: 'vitesse',
        label: 'Vitesse',
        tag: '现代',
        lightTheme: 'vitesse-light',
        darkTheme: 'vitesse-dark',
        preview: {
            light: {
                bg: '#fafafa',
                border: 'rgba(57, 58, 52, 0.12)',
                keyword: '#1e754f',
                fn: '#59873a',
                string: '#b56959',
                number: '#2f798a',
                comment: '#a0ada0',
                text: '#393a34'
            },
            dark: {
                bg: '#121212',
                border: 'rgba(219, 215, 202, 0.15)',
                keyword: '#4d9375',
                fn: '#80a665',
                string: '#c98a7d',
                number: '#4c9a91',
                comment: '#758575',
                text: '#dbd7ca'
            }
        }
    },
    {
        id: 'catppuccin',
        label: 'Catppuccin',
        tag: '柔和',
        lightTheme: 'catppuccin-latte',
        darkTheme: 'catppuccin-mocha',
        preview: {
            light: {
                bg: '#eff1f5',
                border: 'rgba(76, 79, 105, 0.14)',
                keyword: '#8839ef',
                fn: '#1e66f5',
                string: '#40a02b',
                number: '#fe640b',
                comment: '#9ca0b0',
                text: '#4c4f69'
            },
            dark: {
                bg: '#1e1e2e',
                border: 'rgba(205, 214, 244, 0.16)',
                keyword: '#cba6f7',
                fn: '#89b4fa',
                string: '#a6e3a1',
                number: '#fab387',
                comment: '#6c7086',
                text: '#cdd6f4'
            }
        }
    },
    {
        id: 'tokyo-night',
        label: 'Tokyo Night',
        tag: '暗夜',
        lightTheme: 'github-light',
        darkTheme: 'tokyo-night',
        preview: {
            light: {
                bg: '#f6f8fa',
                border: 'rgba(27, 31, 36, 0.12)',
                keyword: '#cf222e',
                fn: '#8250df',
                string: '#0a3069',
                number: '#0550ae',
                comment: '#6e7781',
                text: '#24292f'
            },
            dark: {
                bg: '#1a1b26',
                border: 'rgba(169, 177, 214, 0.18)',
                keyword: '#bb9af7',
                fn: '#7aa2f7',
                string: '#9ece6a',
                number: '#ff9e64',
                comment: '#565f89',
                text: '#c0caf5'
            }
        }
    },
    {
        id: 'gruvbox',
        label: 'Gruvbox',
        tag: '暖纸',
        lightTheme: 'gruvbox-light-medium',
        darkTheme: 'gruvbox-dark-medium',
        preview: {
            light: {
                bg: '#fbf1c7',
                border: 'rgba(60, 56, 54, 0.16)',
                keyword: '#9d0006',
                fn: '#79740e',
                string: '#427b58',
                number: '#8f3f71',
                comment: '#928374',
                text: '#3c3836'
            },
            dark: {
                bg: '#282828',
                border: 'rgba(235, 219, 178, 0.16)',
                keyword: '#fb4934',
                fn: '#b8bb26',
                string: '#8ec07c',
                number: '#d3869b',
                comment: '#928374',
                text: '#ebdbb2'
            }
        }
    }
];
