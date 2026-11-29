import { describe, expect, it } from 'vitest';
import {
    formatLuoguUsername,
    isSuspendedUsername,
    SUSPENDED_USERNAME_LABEL,
    SUSPENDED_USERNAME_TOKEN
} from '@/utils/user.ts';

describe('Luogu username formatting', () => {
    it('detects #SUSPENDED# regardless of outer whitespace', () => {
        expect(isSuspendedUsername(SUSPENDED_USERNAME_TOKEN)).toBe(true);
        expect(isSuspendedUsername('  #SUSPENDED#  ')).toBe(true);
        expect(isSuspendedUsername('#suspended#')).toBe(false);
        expect(isSuspendedUsername('Federico2903')).toBe(false);
        expect(isSuspendedUsername('')).toBe(false);
        expect(isSuspendedUsername(null)).toBe(false);
        expect(isSuspendedUsername(undefined)).toBe(false);
    });

    it('maps #SUSPENDED# to 封禁用户 while preserving normal names and fallback', () => {
        expect(formatLuoguUsername('#SUSPENDED#')).toBe(SUSPENDED_USERNAME_LABEL);
        expect(formatLuoguUsername(' #SUSPENDED# ')).toBe(SUSPENDED_USERNAME_LABEL);
        expect(formatLuoguUsername('  kkksc03  ')).toBe('kkksc03');
        expect(formatLuoguUsername('')).toBe('未知用户');
        expect(formatLuoguUsername(null, '1234')).toBe('1234');
        expect(formatLuoguUsername('#SUSPENDED#', '1234')).toBe('封禁用户');
    });
});
