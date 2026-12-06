import { describe, expect, it } from 'vitest';
import { darkTheme } from 'naive-ui';
import { appDarkTheme } from './darkTheme.ts';

const COMPONENT_TO_THEME_KEY: Record<string, string | null> = {
    NCheckboxGroup: 'Checkbox',
    NCollapseItem: 'Collapse',
    NConfigProvider: null,
    NDialogProvider: 'Dialog',
    NDrawerContent: 'Drawer',
    NFormItem: 'Form',
    NGi: null,
    NGrid: null,
    NLayoutContent: 'Layout',
    NLayoutFooter: 'Layout',
    NMessageProvider: 'Message',
    NRadioButton: 'Radio',
    NRadioGroup: 'Radio',
    NTabPane: 'Tabs',
    NText: 'Typography',
    NTimelineItem: 'Timeline'
};

const SOURCE_FILES = import.meta.glob(['../../**/*.ts', '../../**/*.vue', '!../../**/*.test.ts'], {
    query: '?raw',
    import: 'default',
    eager: true
}) as Record<string, string>;

describe('appDarkTheme', () => {
    it('matches Naive UI darkTheme entries for every registered key', () => {
        expect(appDarkTheme.name).toBe(darkTheme.name);
        expect(appDarkTheme.common).toEqual(darkTheme.common);

        const missingPeers: string[] = [];
        for (const [key, value] of Object.entries(appDarkTheme)) {
            if (key === 'name' || key === 'common') continue;
            const official = (darkTheme as Record<string, any>)[key];
            expect(official, `theme key ${key} must exist in naive-ui darkTheme`).toBeDefined();
            const current = value as Record<string, any>;
            expect(current.name, `theme key ${key} name mismatch`).toBe(official.name);
            expect(current.common, `theme key ${key} common mismatch`).toEqual(official.common);
            if (typeof official.self === 'function') {
                expect(current.self(darkTheme.common), `theme key ${key} tokens mismatch`).toEqual(
                    official.self(darkTheme.common)
                );
            }
            if (official.peers) {
                for (const peerKey of Object.keys(official.peers)) {
                    if (peerKey in darkTheme && !(peerKey in appDarkTheme)) {
                        missingPeers.push(`${key} -> ${peerKey}`);
                    }
                }
            }
        }
        expect(missingPeers).toEqual([]);
    });

    it('registers dark styles for every Naive UI component imported in frontend src', () => {
        const importedComponents = new Set<string>();
        for (const content of Object.values(SOURCE_FILES)) {
            for (const match of content.matchAll(
                /import\s*\{([^}]+)\}\s*from\s*['"]naive-ui['"]/g
            )) {
                const body = match[1];
                if (!body) continue;
                for (const part of body.split(',')) {
                    const cleaned = (
                        part
                            .replace(/\btype\b/, '')
                            .trim()
                            .split(/\s+as\s+/)[0] ?? ''
                    ).trim();
                    if (/^N[A-Z]/.test(cleaned)) {
                        importedComponents.add(cleaned);
                    }
                }
            }
        }

        expect(importedComponents.size).toBeGreaterThan(20);
        const missing: string[] = [];
        for (const component of importedComponents) {
            const mapped = Object.prototype.hasOwnProperty.call(COMPONENT_TO_THEME_KEY, component)
                ? COMPONENT_TO_THEME_KEY[component]
                : component.slice(1);
            if (!mapped) continue;
            if (!(mapped in darkTheme)) continue;
            if (!(mapped in appDarkTheme)) {
                missing.push(`${component} -> ${mapped}`);
            }
        }

        expect(missing).toEqual([]);
    });
});
