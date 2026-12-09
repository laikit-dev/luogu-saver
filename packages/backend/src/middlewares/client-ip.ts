import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { Context } from 'koa';

function secretsMatch(expected: string, provided: string): boolean {
    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (expectedBuf.length !== providedBuf.length) {
        return false;
    }
    return timingSafeEqual(expectedBuf, providedBuf);
}

function normalizeIpToken(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.toLowerCase().startsWith('::ffff:')) {
        const mapped = trimmed.slice(7);
        if (isIP(mapped) === 4) {
            return mapped;
        }
    }
    return isIP(trimmed) !== 0 ? trimmed : null;
}

function extractFirstValidIp(headerValue: string): string | null {
    if (!headerValue) return null;
    for (const part of headerValue.split(',')) {
        const ip = normalizeIpToken(part);
        if (ip) return ip;
    }
    return null;
}

export function getClientIp(ctx: Context): string {
    const secret = process.env.VERCEL_PROXY_SECRET?.trim();
    if (secret) {
        const provided = ctx.get('x-vercel-proxy-secret').trim();
        if (provided && secretsMatch(secret, provided)) {
            const forwarded =
                extractFirstValidIp(ctx.get('x-vercel-forwarded-for')) ??
                extractFirstValidIp(ctx.get('x-forwarded-for'));
            if (forwarded) {
                return forwarded;
            }
        }
    }
    return ctx.ip;
}
