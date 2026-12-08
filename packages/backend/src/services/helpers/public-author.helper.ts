import type { User } from '@/entities/user';
import type { UserColor } from '@/shared/user';

export const PUBLIC_AUTHOR_SELECT = {
    id: true,
    name: true,
    color: true,
    ccfLevel: true,
    xcpcLevel: true,
    badge: true,
    createdAt: true,
    updatedAt: true
} as const;

export const PUBLIC_AUTHOR_COLUMNS = [
    'author.id',
    'author.name',
    'author.color',
    'author.ccfLevel',
    'author.xcpcLevel',
    'author.badge',
    'author.createdAt',
    'author.updatedAt'
] as const;

export const PUBLIC_AUTHOR_RAW_SELECT = `u.id AS u_id,
    u.name AS u_name,
    u.color AS u_color,
    u.ccf_level AS u_ccf_level,
    u.xcpc_level AS u_xcpc_level,
    u.badge AS u_badge,
    u.created_at AS u_created_at,
    u.updated_at AS u_updated_at`;

export interface PublicAuthorRawRow {
    u_id: number | string | null;
    u_name: string | null;
    u_color: string | null;
    u_ccf_level: number | string | null;
    u_xcpc_level: number | string | null;
    u_badge: string | null;
    u_created_at: Date | string | null;
    u_updated_at: Date | string | null;
}

export function toDateOrNull(value: Date | string | null | undefined): Date | null {
    if (value == null) return null;
    return value instanceof Date ? value : new Date(value);
}

export function toRequiredDate(value: Date | string): Date {
    return value instanceof Date ? value : new Date(value);
}

export function parseJsonStringArray(raw: unknown): string[] {
    if (Array.isArray(raw)) return raw as string[];
    if (typeof raw === 'string' && raw.length > 0) {
        try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? (parsed as string[]) : [];
        } catch {
            return [];
        }
    }
    return [];
}

export function mapPublicAuthorFromRawRow(row: PublicAuthorRawRow): User | undefined {
    if (row.u_id == null || row.u_name == null) return undefined;
    return {
        id: Number(row.u_id),
        name: row.u_name,
        color: row.u_color as UserColor,
        ccfLevel: Number(row.u_ccf_level ?? 0),
        xcpcLevel: Number(row.u_xcpc_level ?? 0),
        badge: row.u_badge ?? null,
        createdAt: toDateOrNull(row.u_created_at) as unknown as number,
        updatedAt: toDateOrNull(row.u_updated_at) as unknown as number
    } as User;
}
