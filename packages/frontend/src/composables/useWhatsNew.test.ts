import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_WHATS_NEW_RELEASE } from '@/config/whats-new.ts';
import { reloadWhatsNewStateForTesting, useWhatsNew } from './useWhatsNew.ts';
import { THEME_MODE_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '@/utils/constants.ts';

function createMemoryStorage(): Storage {
    const store = new Map<string, string>();
    return {
        get length() {
            return store.size;
        },
        clear() {
            store.clear();
        },
        getItem(key: string) {
            return store.get(key) ?? null;
        },
        key(index: number) {
            return [...store.keys()][index] ?? null;
        },
        removeItem(key: string) {
            store.delete(key);
        },
        setItem(key: string, value: string) {
            store.set(key, value);
        }
    };
}

describe('useWhatsNew', () => {
    const activeTimeMs = Date.parse('2026-12-01T00:00:00.000Z');
    const expiredTimeMs = Date.parse('2027-02-01T00:00:00.000Z');

    beforeEach(() => {
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: createMemoryStorage()
        });
    });

    afterEach(() => {
        localStorage.clear();
        reloadWhatsNewStateForTesting(null);
    });

    it('keeps brand-new visitors silent with no entry button, badges, or corner prompt', () => {
        reloadWhatsNewStateForTesting(activeTimeMs);
        const whatsNew = useWhatsNew();

        expect(whatsNew.isReleaseActive.value).toBe(true);
        expect(whatsNew.isEntryVisible.value).toBe(false);
        expect(whatsNew.hasUnreadRelease.value).toBe(false);
        expect(whatsNew.canShowCornerPill.value).toBe(false);
        expect(whatsNew.hasUnreadAreaEntry('theme')).toBe(false);
        expect(whatsNew.hasUnreadAreaEntry('settings')).toBe(false);
        expect(whatsNew.isFeatureNew('flat-surface')).toBe(false);
        expect(whatsNew.isFeatureNew('low-saturation-mode')).toBe(false);
        expect(whatsNew.isFeatureNew('auto-pangu')).toBe(false);
    });

    it('shows entry button, unread dots, inline tags, and corner pill to returning users', () => {
        localStorage.setItem(THEME_MODE_STORAGE_KEY, JSON.stringify('dark'));
        reloadWhatsNewStateForTesting(activeTimeMs);
        const whatsNew = useWhatsNew();

        expect(whatsNew.isEntryVisible.value).toBe(true);
        expect(whatsNew.hasUnreadRelease.value).toBe(true);
        expect(whatsNew.canShowCornerPill.value).toBe(true);
        expect(whatsNew.hasUnreadAreaEntry('theme')).toBe(true);
        expect(whatsNew.hasUnreadAreaEntry('settings')).toBe(true);
        expect(whatsNew.isFeatureNew('flat-surface')).toBe(true);
        expect(whatsNew.isFeatureNew('low-saturation-mode')).toBe(true);
        expect(whatsNew.isFeatureNew('auto-pangu')).toBe(true);
    });

    it('clears entry dot on 1st panel open and inline tags on 2nd panel open', () => {
        localStorage.setItem(THEME_MODE_STORAGE_KEY, JSON.stringify('light'));
        reloadWhatsNewStateForTesting(activeTimeMs);
        const whatsNew = useWhatsNew();

        whatsNew.recordAreaOpened('theme');
        expect(whatsNew.hasUnreadAreaEntry('theme')).toBe(false);
        expect(whatsNew.isFeatureNew('flat-surface')).toBe(true);
        expect(whatsNew.isFeatureNew('low-saturation-mode')).toBe(true);
        expect(whatsNew.hasUnreadAreaEntry('settings')).toBe(true);

        whatsNew.recordAreaOpened('theme');
        expect(whatsNew.isFeatureNew('flat-surface')).toBe(false);
        expect(whatsNew.isFeatureNew('low-saturation-mode')).toBe(false);
        expect(whatsNew.isFeatureNew('auto-pangu')).toBe(true);
    });

    it('clears individual feature badge when interacted with and keeps sidebar entry visible after reading', () => {
        localStorage.setItem(THEME_MODE_STORAGE_KEY, JSON.stringify('auto'));
        reloadWhatsNewStateForTesting(activeTimeMs);
        const whatsNew = useWhatsNew();

        whatsNew.markFeatureSeen('flat-surface');
        expect(whatsNew.isFeatureNew('flat-surface')).toBe(false);
        expect(whatsNew.isFeatureNew('low-saturation-mode')).toBe(true);

        whatsNew.dismissCornerPill();
        expect(whatsNew.canShowCornerPill.value).toBe(false);
        expect(whatsNew.hasUnreadRelease.value).toBe(true);

        whatsNew.markReleaseSeen();
        expect(whatsNew.hasUnreadRelease.value).toBe(false);
        expect(whatsNew.isEntryVisible.value).toBe(true);
    });

    it('hides entry button locally and via optional remote callback until the next release', () => {
        localStorage.setItem(THEME_MODE_STORAGE_KEY, JSON.stringify('dark'));
        reloadWhatsNewStateForTesting(activeTimeMs);
        const whatsNew = useWhatsNew();
        const persistRemote = vi.fn().mockResolvedValue(undefined);

        whatsNew.dismissEntryForCurrentRelease({ persistRemote });

        expect(persistRemote).toHaveBeenCalledWith(CURRENT_WHATS_NEW_RELEASE.id);
        expect(whatsNew.isEntryVisible.value).toBe(false);
        expect(whatsNew.hasUnreadRelease.value).toBe(false);
        expect(whatsNew.canShowCornerPill.value).toBe(false);
        expect(whatsNew.hasUnreadAreaEntry('theme')).toBe(false);
        expect(whatsNew.isFeatureNew('flat-surface')).toBe(false);
    });

    it('hides entry button when remote account already dismissed the current release', () => {
        localStorage.setItem(THEME_MODE_STORAGE_KEY, JSON.stringify('dark'));
        reloadWhatsNewStateForTesting(activeTimeMs);
        const whatsNew = useWhatsNew();

        whatsNew.syncRemoteDismissedReleaseId(CURRENT_WHATS_NEW_RELEASE.id);
        expect(whatsNew.isEntryVisible.value).toBe(false);
        expect(whatsNew.canShowCornerPill.value).toBe(false);

        whatsNew.syncRemoteDismissedReleaseId('2026-10-previous');
        expect(whatsNew.isEntryVisible.value).toBe(true);
    });

    it('resets tracking and reappears when a newer release id ships', () => {
        localStorage.setItem(
            WHATS_NEW_STORAGE_KEY,
            JSON.stringify({
                releaseId: '2026-10-previous',
                seenReleaseId: '2026-10-previous',
                dismissedCornerReleaseId: '2026-10-previous',
                dismissedEntryReleaseId: '2026-10-previous',
                seenFeatureIds: ['flat-surface'],
                panelOpenCounts: { theme: 2, settings: 2 }
            })
        );
        reloadWhatsNewStateForTesting(activeTimeMs);
        const whatsNew = useWhatsNew();

        expect(whatsNew.isEntryVisible.value).toBe(true);
        expect(whatsNew.hasUnreadRelease.value).toBe(true);
        expect(whatsNew.canShowCornerPill.value).toBe(true);
        expect(whatsNew.hasUnreadAreaEntry('theme')).toBe(true);
        expect(whatsNew.isFeatureNew(CURRENT_WHATS_NEW_RELEASE.features[0]!.id)).toBe(true);
    });

    it('auto-expires entry button and all indicators once past release expiresAt', () => {
        localStorage.setItem(THEME_MODE_STORAGE_KEY, JSON.stringify('dark'));
        reloadWhatsNewStateForTesting(expiredTimeMs);
        const whatsNew = useWhatsNew();

        expect(whatsNew.isReleaseActive.value).toBe(false);
        expect(whatsNew.isEntryVisible.value).toBe(false);
        expect(whatsNew.hasUnreadRelease.value).toBe(false);
        expect(whatsNew.canShowCornerPill.value).toBe(false);
        expect(whatsNew.hasUnreadAreaEntry('theme')).toBe(false);
        expect(whatsNew.isFeatureNew('flat-surface')).toBe(false);
    });
});
