import { describe, expect, it } from 'vitest';
import { UserRole } from '@/utils/permissions.ts';
import { shouldAttachAuthHeader } from '@/utils/request.ts';

describe('shouldAttachAuthHeader', () => {
    it('omits Authorization on strictly public GET endpoints regardless of role or auth state', () => {
        const publicUrls = [
            '/announcement/current',
            '/advertisement/current',
            '/article/count',
            '/paste/count',
            '/stats/overview',
            '/stats/queues',
            '/article/recent?limit=10',
            '/article/comments/abc123?page=1',
            '/search/articles?q=dp',
            '/judgement?page=1&limit=50',
            '/judgement/stats',
            '/judgement/logs',
            '/archive/user/549357/stats',
            '/archive/user/549357/articles?page=1',
            '/user/query/549357',
            '/user/history/549357',
            '/user/history/549357/2',
            '/theme-presets',
            'https://api.luogu.me/announcement/current'
        ];

        for (const url of publicUrls) {
            expect(shouldAttachAuthHeader('get', url, 'idle', null)).toBe(false);
            expect(shouldAttachAuthHeader('GET', url, 'ready', UserRole.USER)).toBe(false);
            expect(shouldAttachAuthHeader('GET', url, 'ready', UserRole.MODERATOR)).toBe(false);
            expect(shouldAttachAuthHeader('GET', url, 'ready', UserRole.ADMIN)).toBe(false);
        }
    });

    it('omits Authorization on article/paste reads only after hydration confirms non-moderator', () => {
        const readUrls = [
            '/article/query/n5epgpxr',
            '/article/relevant/n5epgpxr?limit=5',
            '/article/history/n5epgpxr',
            '/paste/query/abcd1234'
        ];

        for (const url of readUrls) {
            expect(shouldAttachAuthHeader('GET', url, 'ready', UserRole.USER)).toBe(false);
            expect(shouldAttachAuthHeader('GET', url, 'ready', UserRole.BANNED)).toBe(false);

            // Cold loads before /auth/me resolves must keep Authorization so moderators never miss deleted content.
            expect(shouldAttachAuthHeader('GET', url, 'idle', null)).toBe(true);
            expect(shouldAttachAuthHeader('GET', url, 'loading', null)).toBe(true);
            expect(shouldAttachAuthHeader('GET', url, 'failed', null)).toBe(true);

            // Moderators and admins must keep Authorization to bypass edge cache and see deleted items.
            expect(shouldAttachAuthHeader('GET', url, 'ready', UserRole.MODERATOR)).toBe(true);
            expect(shouldAttachAuthHeader('GET', url, 'ready', UserRole.ADMIN)).toBe(true);
        }
    });

    it('always attaches Authorization on private GET routes and non-GET requests', () => {
        expect(shouldAttachAuthHeader('GET', '/auth/me', 'ready', UserRole.USER)).toBe(true);
        expect(shouldAttachAuthHeader('GET', '/notification/current', 'ready', UserRole.USER)).toBe(
            true
        );
        expect(
            shouldAttachAuthHeader('GET', '/user/history/549357/settings', 'ready', UserRole.USER)
        ).toBe(true);
        expect(shouldAttachAuthHeader('GET', '/user-notification', 'ready', UserRole.USER)).toBe(
            true
        );
        expect(shouldAttachAuthHeader('GET', '/admin/stats', 'ready', UserRole.ADMIN)).toBe(true);
        expect(shouldAttachAuthHeader('GET', '/judgement/list', 'ready', UserRole.USER)).toBe(true);
        expect(
            shouldAttachAuthHeader('POST', '/article/query/n5epgpxr', 'ready', UserRole.USER)
        ).toBe(true);
        expect(
            shouldAttachAuthHeader('DELETE', '/announcement/current', 'ready', UserRole.USER)
        ).toBe(true);
    });
});
