import { computed, type Ref } from 'vue';
import { useLocalStorage } from '@/composables/useLocalStorage.ts';
import { AUTO_PANGU_STORAGE_KEY } from '@/utils/constants.ts';

let autoPanguStorage: Ref<boolean | null> | null = null;

function getAutoPanguStorage(): Ref<boolean | null> {
    autoPanguStorage ??= useLocalStorage<boolean>(AUTO_PANGU_STORAGE_KEY, true);
    return autoPanguStorage;
}

/**
 * Returns the reactive article auto-typography (CJK/Latin spacing via pangu.js) preference.
 */
export function useAutoPangu() {
    const storage = getAutoPanguStorage();

    const autoPanguEnabled = computed<boolean>({
        get: () => storage.value !== false,
        set: next => {
            storage.value = Boolean(next);
        }
    });

    return {
        autoPanguEnabled
    };
}
