import 'koa';
import type { AuthenticatedUser } from '@/services/registered-user.service';
import type { BackendMessageSpec } from '@/shared/message-keys';

declare module 'koa' {
    interface Context {
        success(data?: unknown, msg?: string): void;
        successJson(rawJson: string): void;
        fail(code: number, msg: string | BackendMessageSpec, data?: unknown): void;
        user: AuthenticatedUser;
        track(event: string, data: string): void;
    }
}
