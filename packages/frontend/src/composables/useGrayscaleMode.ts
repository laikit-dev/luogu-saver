import { computed, effectScope, watch, type Ref } from 'vue';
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
const syncScope = effectScope(true);

function normalizeGrayscale(value: unknown): boolean {
    return value === true;
}

function applyGrayscaleToDocument(enabled: boolean) {
    if (typeof document !== 'undefined') {
        document.documentElement.dataset.uiGrayscale = enabled ? 'on' : 'off';
    }
}

function getGrayscaleStorage(): Ref<boolean | null> {
    grayscaleStorage ??= useLocalStorage<boolean>(GRAYSCALE_MODE_STORAGE_KEY, false);
    return grayscaleStorage;
}

/**
 * Initializes reactive synchronization between the persisted grayscale preference
 * and `html[data-ui-grayscale]` before initial app mount.
 */
export function initGrayscaleMode() {
    const storage = getGrayscaleStorage();
    if (initialized) return;
    initialized = true;

    syncScope.run(() => {
        watch(
            storage,
            value => {
                applyGrayscaleToDocument(normalizeGrayscale(value));
            },
            { immediate: true, flush: 'sync' }
        );
    });
}

/**
 * Returns the reactive site-wide monochrome (black/white/gray) override state.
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
