export const SUSPENDED_USERNAME_TOKEN = '#SUSPENDED#';
export const SUSPENDED_USERNAME_LABEL = '封禁用户';

/**
 * Returns true when a Luogu username equals the suspended account placeholder.
 */
export function isSuspendedUsername(name?: string | null): boolean {
    return typeof name === 'string' && name.trim() === SUSPENDED_USERNAME_TOKEN;
}

/**
 * Formats a Luogu username for UI display, mapping `#SUSPENDED#` to `封禁用户`.
 */
export function formatLuoguUsername(name?: string | null, fallback = '未知用户'): string {
    if (isSuspendedUsername(name)) {
        return SUSPENDED_USERNAME_LABEL;
    }
    const trimmed = typeof name === 'string' ? name.trim() : '';
    return trimmed || fallback;
}
