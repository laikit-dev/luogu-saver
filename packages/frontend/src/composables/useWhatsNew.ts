import { computed, readonly, ref } from 'vue';
import {
    CURRENT_WHATS_NEW_RELEASE,
    type WhatsNewArea,
    type WhatsNewRelease
} from '@/config/whats-new.ts';
import {
    AUTH_TOKEN_STORAGE_KEY,
    AUTO_PANGU_STORAGE_KEY,
    CONSENT_TRACKING_STORAGE_KEY,
    DEVICE_ID_STORAGE_KEY,
    GRAYSCALE_MODE_STORAGE_KEY,
    NOTIFICATION_READ_STORAGE_KEY,
    SIDEBAR_COLLAPSED_STORAGE_KEY,
    SURFACE_STYLE_STORAGE_KEY,
    THEME_MODE_STORAGE_KEY,
    THEME_PRESET_STORAGE_KEY,
    THEME_STORAGE_KEY,
    WHATS_NEW_STORAGE_KEY
} from '@/utils/constants.ts';

export interface WhatsNewPersistedState {
    releaseId: string;
    seenReleaseId: string | null;
    dismissedCornerReleaseId: string | null;
    dismissedEntryReleaseId: string | null;
    seenFeatureIds: string[];
    panelOpenCounts: Partial<Record<WhatsNewArea, number>>;
}

const RETURNING_VISITOR_STORAGE_KEYS = [
    CONSENT_TRACKING_STORAGE_KEY,
    DEVICE_ID_STORAGE_KEY,
    AUTH_TOKEN_STORAGE_KEY,
    THEME_MODE_STORAGE_KEY,
    THEME_PRESET_STORAGE_KEY,
    THEME_STORAGE_KEY,
    SIDEBAR_COLLAPSED_STORAGE_KEY,
    SURFACE_STYLE_STORAGE_KEY,
    GRAYSCALE_MODE_STORAGE_KEY,
    AUTO_PANGU_STORAGE_KEY,
    NOTIFICATION_READ_STORAGE_KEY
] as const;

function hasExistingAppFootprint(): boolean {
    if (typeof localStorage === 'undefined') return false;
    try {
        return RETURNING_VISITOR_STORAGE_KEYS.some(key => localStorage.getItem(key) !== null);
    } catch {
        return false;
    }
}

function createInitialStateForVisitor(release: WhatsNewRelease): WhatsNewPersistedState {
    if (!hasExistingAppFootprint()) {
        // Brand-new visitors already land on these features as baseline, so keep discovery silent.
        return {
            releaseId: release.id,
            seenReleaseId: release.id,
            dismissedCornerReleaseId: release.id,
            dismissedEntryReleaseId: release.id,
            seenFeatureIds: release.features.map(feature => feature.id),
            panelOpenCounts: {}
        };
    }

    return {
        releaseId: release.id,
        seenReleaseId: null,
        dismissedCornerReleaseId: null,
        dismissedEntryReleaseId: null,
        seenFeatureIds: [],
        panelOpenCounts: {}
    };
}

function normalizeOpenCounts(input: unknown): Partial<Record<WhatsNewArea, number>> {
    if (!input || typeof input !== 'object') return {};
    const record = input as Record<string, unknown>;
    const normalized: Partial<Record<WhatsNewArea, number>> = {};
    for (const area of ['theme', 'settings'] as const) {
        const count = record[area];
        if (typeof count === 'number' && Number.isFinite(count) && count >= 0) {
            normalized[area] = Math.floor(count);
        }
    }
    return normalized;
}

function parsePersistedState(
    raw: string | null,
    release: WhatsNewRelease
): WhatsNewPersistedState | null {
    if (!raw) return null;
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        const candidate = parsed as Record<string, unknown>;
        const seenReleaseId =
            typeof candidate.seenReleaseId === 'string' ? candidate.seenReleaseId : null;
        const dismissedCornerReleaseId =
            typeof candidate.dismissedCornerReleaseId === 'string'
                ? candidate.dismissedCornerReleaseId
                : null;
        const dismissedEntryReleaseId =
            typeof candidate.dismissedEntryReleaseId === 'string'
                ? candidate.dismissedEntryReleaseId
                : null;

        // Feature-level tracking resets whenever the current release manifest changes.
        if (candidate.releaseId !== release.id) {
            return {
                releaseId: release.id,
                seenReleaseId,
                dismissedCornerReleaseId,
                dismissedEntryReleaseId,
                seenFeatureIds: [],
                panelOpenCounts: {}
            };
        }

        const seenFeatureIds = Array.isArray(candidate.seenFeatureIds)
            ? candidate.seenFeatureIds.filter((item): item is string => typeof item === 'string')
            : [];

        return {
            releaseId: release.id,
            seenReleaseId,
            dismissedCornerReleaseId,
            dismissedEntryReleaseId,
            seenFeatureIds: [...new Set(seenFeatureIds)],
            panelOpenCounts: normalizeOpenCounts(candidate.panelOpenCounts)
        };
    } catch {
        return null;
    }
}

function writePersistedState(state: WhatsNewPersistedState) {
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem(WHATS_NEW_STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
        console.error(`Error saving to localStorage key "${WHATS_NEW_STORAGE_KEY}":`, error);
    }
}

function loadOrInitializeState(release: WhatsNewRelease): WhatsNewPersistedState {
    if (typeof localStorage === 'undefined') {
        return createInitialStateForVisitor(release);
    }

    let raw: string | null = null;
    try {
        raw = localStorage.getItem(WHATS_NEW_STORAGE_KEY);
    } catch (error) {
        console.error(`Error reading localStorage key "${WHATS_NEW_STORAGE_KEY}":`, error);
    }

    const parsed = parsePersistedState(raw, release);
    if (parsed) {
        if (raw === null || parsed.releaseId !== release.id) {
            writePersistedState(parsed);
        }
        return parsed;
    }

    const initial = createInitialStateForVisitor(release);
    writePersistedState(initial);
    return initial;
}

const persistedState = ref<WhatsNewPersistedState>(
    loadOrInitializeState(CURRENT_WHATS_NEW_RELEASE)
);
const remoteDismissedReleaseId = ref<string | null>(null);
const referenceNowMs = ref<number | null>(null);

export function isWhatsNewReleaseActive(
    release: WhatsNewRelease = CURRENT_WHATS_NEW_RELEASE,
    nowMs: number = referenceNowMs.value ?? Date.now()
): boolean {
    const expiresAtMs = Date.parse(release.expiresAt);
    if (Number.isNaN(expiresAtMs)) return false;
    return nowMs < expiresAtMs;
}

export function reloadWhatsNewStateForTesting(nowMs?: number | null) {
    referenceNowMs.value = nowMs ?? null;
    remoteDismissedReleaseId.value = null;
    persistedState.value = loadOrInitializeState(CURRENT_WHATS_NEW_RELEASE);
}

export function useWhatsNew(release: WhatsNewRelease = CURRENT_WHATS_NEW_RELEASE) {
    const isReleaseActive = computed(() => isWhatsNewReleaseActive(release));

    const isEntryVisible = computed(
        () =>
            isReleaseActive.value &&
            persistedState.value.dismissedEntryReleaseId !== release.id &&
            remoteDismissedReleaseId.value !== release.id
    );

    const hasUnreadRelease = computed(
        () => isEntryVisible.value && persistedState.value.seenReleaseId !== release.id
    );

    const canShowCornerPill = computed(
        () =>
            isEntryVisible.value &&
            persistedState.value.seenReleaseId !== release.id &&
            persistedState.value.dismissedCornerReleaseId !== release.id
    );

    const hasUnreadAreaEntry = (area: WhatsNewArea): boolean => {
        if (!isEntryVisible.value) return false;
        if ((persistedState.value.panelOpenCounts[area] ?? 0) > 0) return false;
        return release.features.some(
            feature =>
                feature.area === area && !persistedState.value.seenFeatureIds.includes(feature.id)
        );
    };

    const isFeatureNew = (featureId: string): boolean => {
        if (!isEntryVisible.value) return false;
        const feature = release.features.find(item => item.id === featureId);
        if (!feature) return false;
        if (persistedState.value.seenFeatureIds.includes(featureId)) return false;
        return (persistedState.value.panelOpenCounts[feature.area] ?? 0) < 2;
    };

    const updateState = (updater: (current: WhatsNewPersistedState) => WhatsNewPersistedState) => {
        const next = updater(persistedState.value);
        persistedState.value = next;
        writePersistedState(next);
    };

    const markReleaseSeen = () => {
        if (
            persistedState.value.seenReleaseId === release.id &&
            persistedState.value.dismissedCornerReleaseId === release.id
        ) {
            return;
        }
        updateState(current => ({
            ...current,
            releaseId: release.id,
            seenReleaseId: release.id,
            dismissedCornerReleaseId: release.id
        }));
    };

    const dismissCornerPill = () => {
        if (persistedState.value.dismissedCornerReleaseId === release.id) return;
        updateState(current => ({
            ...current,
            releaseId: release.id,
            dismissedCornerReleaseId: release.id
        }));
    };

    const dismissEntryForCurrentRelease = (options?: {
        persistRemote?: (releaseId: string) => Promise<unknown>;
    }) => {
        if (
            persistedState.value.dismissedEntryReleaseId !== release.id ||
            persistedState.value.seenReleaseId !== release.id ||
            persistedState.value.dismissedCornerReleaseId !== release.id
        ) {
            updateState(current => ({
                ...current,
                releaseId: release.id,
                seenReleaseId: release.id,
                dismissedCornerReleaseId: release.id,
                dismissedEntryReleaseId: release.id
            }));
        }

        if (options?.persistRemote) {
            remoteDismissedReleaseId.value = release.id;
            void options.persistRemote(release.id).catch(() => {
                // Local state already hides the entry; remote persistence is best-effort.
            });
        }
    };

    const syncRemoteDismissedReleaseId = (releaseId: string | null) => {
        remoteDismissedReleaseId.value = releaseId;
    };

    const markFeatureSeen = (featureId: string) => {
        if (persistedState.value.seenFeatureIds.includes(featureId)) return;
        updateState(current => ({
            ...current,
            releaseId: release.id,
            seenFeatureIds: [...current.seenFeatureIds, featureId]
        }));
    };

    const recordAreaOpened = (area: WhatsNewArea) => {
        const currentCount = persistedState.value.panelOpenCounts[area] ?? 0;
        if (currentCount >= 2) return;
        updateState(current => ({
            ...current,
            releaseId: release.id,
            panelOpenCounts: {
                ...current.panelOpenCounts,
                [area]: currentCount + 1
            }
        }));
    };

    const syncStoredState = (raw: string | null) => {
        const parsed = parsePersistedState(raw, release);
        if (parsed) {
            persistedState.value = parsed;
            return;
        }
        persistedState.value = loadOrInitializeState(release);
    };

    return {
        release,
        state: readonly(persistedState),
        isReleaseActive,
        isEntryVisible,
        hasUnreadRelease,
        canShowCornerPill,
        hasUnreadAreaEntry,
        isFeatureNew,
        markReleaseSeen,
        dismissCornerPill,
        dismissEntryForCurrentRelease,
        syncRemoteDismissedReleaseId,
        markFeatureSeen,
        recordAreaOpened,
        syncStoredState
    };
}
