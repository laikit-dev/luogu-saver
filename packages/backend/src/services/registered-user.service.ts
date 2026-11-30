import { RegisteredUser } from '@/entities/registered-user';
import { Not } from 'typeorm';
import crypto from 'crypto';
import { normalizeUserRole, ROLE_DEFAULT, type UserRole } from '@/shared/permission';
import { redisClient } from '@/lib/redis';
import { logger } from '@/lib/logger';
import { evictCache } from '@/decorators/cache-evict';

const TOKEN_CACHE_TTL_SECONDS = 60;
const TOKEN_VERSION_TTL_SECONDS = 3600;
const TOKEN_REVOKED_SENTINEL = '__revoked__';
const SET_TOKEN_IF_VERSION_MATCHES_LUA = `
local cur = redis.call('GET', KEYS[2]) or '0'
if cur == ARGV[1] then
    redis.call('SET', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[3]), 'NX')
    return 1
end
return 0
`;
const INVALIDATE_TOKEN_LUA = `
redis.call('INCR', KEYS[2])
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[2]))
if ARGV[1] == '__revoked__' then
    redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[3]))
else
    redis.call('DEL', KEYS[1])
end
return 1
`;

function getTokenHash(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function getTokenCacheKeys(token: string): { cacheKey: string; versionKey: string } {
    const hash = getTokenHash(token);
    return {
        cacheKey: `auth:token:${hash}`,
        versionKey: `auth:token:ver:${hash}`
    };
}

function tokensMatchExact(storedToken: string, providedToken: string): boolean {
    const storedBytes = Buffer.from(storedToken, 'utf8');
    const providedBytes = Buffer.from(providedToken, 'utf8');
    return (
        storedBytes.length === providedBytes.length &&
        crypto.timingSafeEqual(storedBytes, providedBytes)
    );
}

export interface AuthenticatedUser {
    id: number;
    role: UserRole;
    luoguUid: number;
}

export interface PublicRegisteredUser {
    id: number;
    cpOAuthSub: string;
    luoguUid: number;
    name: string;
    avatarUrl: string | null;
    role: UserRole;
    dismissedWhatsNewReleaseId: string | null;
    createdAt: Date;
    updatedAt: Date;
}

type CpOAuthRegisteredUserData = {
    cpOAuthSub: string;
    luoguUid: number;
    name?: string;
    avatarUrl?: string;
};

export class RegisteredUserService {
    private static isDuplicateKeyError(error: unknown): boolean {
        return (
            typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            (error as { code?: string }).code === 'ER_DUP_ENTRY'
        );
    }

    static async upsertCpOAuthUser(data: CpOAuthRegisteredUserData): Promise<RegisteredUser> {
        if (!data.cpOAuthSub) throw new Error('CP OAuth sub is required');
        if (!Number.isInteger(data.luoguUid) || data.luoguUid <= 0) {
            throw new Error('Positive Luogu user ID is required');
        }

        const repository = RegisteredUser.getRepository();
        const duplicateLuoguUid = await repository.findOne({
            where: {
                luoguUid: data.luoguUid,
                cpOAuthSub: Not(data.cpOAuthSub)
            }
        });

        if (duplicateLuoguUid) {
            throw Object.assign(
                new Error('Luogu account is already bound to another CP OAuth account'),
                { callbackCode: 'luogu_account_already_bound' }
            );
        }

        const existing = await repository.findOne({ where: { cpOAuthSub: data.cpOAuthSub } });
        const registeredUser = repository.create({
            id: existing?.id,
            cpOAuthSub: data.cpOAuthSub,
            luoguUid: data.luoguUid,
            name: data.name || `User ${data.luoguUid}`,
            avatarUrl: data.avatarUrl || null,
            token: existing?.token || crypto.randomBytes(16).toString('hex'),
            role: existing?.role ?? ROLE_DEFAULT
        });

        try {
            await repository.upsert(registeredUser, ['cpOAuthSub']);
        } catch (error) {
            if (this.isDuplicateKeyError(error)) {
                throw Object.assign(
                    new Error('Luogu account is already bound to another CP OAuth account'),
                    { callbackCode: 'luogu_account_already_bound' }
                );
            }
            throw error;
        }

        const saved = await repository.findOneByOrFail({ cpOAuthSub: data.cpOAuthSub });
        if (existing?.token && existing.luoguUid !== data.luoguUid) {
            await this.invalidateTokenCache(existing.token, false);
        }
        return saved;
    }

    static async getById(id: number): Promise<RegisteredUser | null> {
        return RegisteredUser.findOne({ where: { id } });
    }

    static sanitizeForClient(user: RegisteredUser | null): PublicRegisteredUser | null {
        if (!user) return null;
        return {
            id: user.id,
            cpOAuthSub: user.cpOAuthSub,
            luoguUid: user.luoguUid,
            name: user.name,
            avatarUrl: user.avatarUrl,
            role: normalizeUserRole(user.role),
            dismissedWhatsNewReleaseId: user.dismissedWhatsNewReleaseId ?? null,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt
        };
    }

    static async validateBearerToken(token: string): Promise<AuthenticatedUser | null> {
        if (!token) return null;
        const { cacheKey, versionKey } = getTokenCacheKeys(token);
        let versionBefore = '0';
        let redisReadable = false;
        try {
            const [cached, version] = await redisClient.mget(cacheKey, versionKey);
            redisReadable = true;
            versionBefore = version ?? '0';
            if (cached === TOKEN_REVOKED_SENTINEL) return null;
            if (cached) {
                const parsed = JSON.parse(cached) as AuthenticatedUser;
                if (
                    parsed &&
                    typeof parsed.id === 'number' &&
                    typeof parsed.luoguUid === 'number'
                ) {
                    return {
                        id: parsed.id,
                        role: normalizeUserRole(parsed.role),
                        luoguUid: parsed.luoguUid
                    };
                }
            }
        } catch (error) {
            logger.error({ error }, 'Failed to read bearer token cache');
        }

        const registeredUser = await RegisteredUser.findOne({
            where: { token },
            select: ['id', 'role', 'luoguUid', 'token']
        });
        // Reject case or trailing-space variants matched by MariaDB collation so they cannot
        // authenticate or cache under a different hash key than the stored token.
        if (
            !registeredUser ||
            !registeredUser.token ||
            !tokensMatchExact(registeredUser.token, token)
        ) {
            return null;
        }

        const principal: AuthenticatedUser = {
            id: registeredUser.id,
            role: normalizeUserRole(registeredUser.role),
            luoguUid: registeredUser.luoguUid
        };
        if (redisReadable) {
            try {
                // Version-checked SET NX ensures an in-flight cache miss cannot backfill a stale
                // role, UID, or revoked token after a concurrent mutation.
                await redisClient.eval(
                    SET_TOKEN_IF_VERSION_MATCHES_LUA,
                    2,
                    cacheKey,
                    versionKey,
                    versionBefore,
                    JSON.stringify(principal),
                    String(TOKEN_CACHE_TTL_SECONDS)
                );
            } catch (error) {
                logger.error({ error }, 'Failed to write bearer token cache');
            }
        }
        return principal;
    }

    static async updateRole(id: number, role: number): Promise<RegisteredUser | null> {
        const registeredUser = await RegisteredUser.findOne({ where: { id } });
        if (!registeredUser) return null;
        registeredUser.role = role;
        const saved = await registeredUser.save();
        if (saved.token) {
            await this.invalidateTokenCache(saved.token, false);
        }
        return saved;
    }

    static async revokeToken(id: number): Promise<void> {
        const existing = await RegisteredUser.findOne({
            where: { id },
            select: ['id', 'token']
        });
        await RegisteredUser.update({ id }, { token: null });
        if (existing?.token) {
            await this.invalidateTokenCache(existing.token, true);
        }
    }

    private static async invalidateTokenCache(token: string, revoked: boolean): Promise<void> {
        const { cacheKey, versionKey } = getTokenCacheKeys(token);
        try {
            await redisClient.eval(
                INVALIDATE_TOKEN_LUA,
                2,
                cacheKey,
                versionKey,
                revoked ? TOKEN_REVOKED_SENTINEL : '',
                String(TOKEN_VERSION_TTL_SECONDS),
                String(TOKEN_CACHE_TTL_SECONDS)
            );
        } catch (error) {
            logger.error({ error, revoked }, 'Failed to invalidate bearer token cache');
            await evictCache(cacheKey);
        }
    }

    static async updateDismissedWhatsNewReleaseId(id: number, releaseId: string): Promise<void> {
        await RegisteredUser.update({ id }, { dismissedWhatsNewReleaseId: releaseId });
    }
}
