import { RegisteredUser } from '@/entities/registered-user';
import { Not } from 'typeorm';
import crypto from 'crypto';
import { normalizeUserRole, ROLE_DEFAULT, type UserRole } from '@/shared/permission';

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
        const registeredUser = await RegisteredUser.findOne({
            where: { token },
            select: ['id', 'role', 'luoguUid']
        });
        return registeredUser
            ? {
                  id: registeredUser.id,
                  role: normalizeUserRole(registeredUser.role),
                  luoguUid: registeredUser.luoguUid
              }
            : null;
    }

    static async updateRole(id: number, role: number): Promise<RegisteredUser | null> {
        const registeredUser = await RegisteredUser.findOne({ where: { id } });
        if (!registeredUser) return null;
        registeredUser.role = role;
        return registeredUser.save();
    }

    static async revokeToken(id: number): Promise<void> {
        await RegisteredUser.update({ id }, { token: null });
    }

    static async updateDismissedWhatsNewReleaseId(id: number, releaseId: string): Promise<void> {
        await RegisteredUser.update({ id }, { dismissedWhatsNewReleaseId: releaseId });
    }
}
