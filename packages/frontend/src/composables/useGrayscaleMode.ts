import { computed, type Ref } from 'vue';
import { useLocalStorage } from '@/composables/useLocalStorage.ts';
import { GRAYSCALE_MODE_STORAGE_KEY } from '@/utils/constants.ts';

export type UiGrayscaleMode = 'off' | 'on';

export interface UiGrayscaleModeOption {
    label: string;
    value: UiGrayscaleMode;
}

export const GRAYSCALE_MODE_OPTIONS: readonly UiGrayscaleModeOption[] = [
    { label: '关闭', value: 'off' },
    { label: '开启', value: 'on' }
];

let grayscaleStorage: Ref<boolean | null> | null = null;
let initialized = false;

function normalizeGrayscale(value: unknown): boolean {
    return value === true;
}

/**
 * Applies the active grayscale state to `html[data-ui-grayscale]`.
 */
export function applyGrayscaleToDocument(enabled: boolean) {
    if (typeof document !== 'undefined') {
        document.documentElement.dataset.uiGrayscale = enabled ? 'on' : 'off';
    }
}

function getGrayscaleStorage(): Ref<boolean | null> {
    grayscaleStorage ??= useLocalStorage<boolean>(GRAYSCALE_MODE_STORAGE_KEY, false);
    return grayscaleStorage;
}

/**
 * Synchronizes the persisted grayscale preference to `html[data-ui-grayscale]` before mount.
 */
export function initGrayscaleMode() {
    const storage = getGrayscaleStorage();
    if (initialized) return;
    initialized = true;
    applyGrayscaleToDocument(normalizeGrayscale(storage.value));
}

/**
 * Returns the reactive site-wide low-saturation (black/white/gray chrome) override state.
 */
export function useGrayscaleMode() {
    initGrayscaleMode();
    const storage = getGrayscaleStorage();

    const grayscaleEnabled = computed<boolean>({
        get: () => normalizeGrayscale(storage.value),
        set: next => {
            storage.value = Boolean(next);
        }
    });

    const grayscaleMode = computed<UiGrayscaleMode>({
        get: () => (grayscaleEnabled.value ? 'on' : 'off'),
        set: next => {
            grayscaleEnabled.value = next === 'on';
        }
    });

    return {
        grayscaleEnabled,
        grayscaleMode,
        grayscaleModeOptions: GRAYSCALE_MODE_OPTIONS
    };
}
