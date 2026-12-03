import { FindOptionsWhere, In } from 'typeorm';
import {
    DeletionRequest,
    type DeletionRequestHandlerKind,
    type DeletionRequestStatus,
    type DeletionRequestTargetType
} from '@/entities/deletion-request';
import { Article } from '@/entities/article';
import { Paste } from '@/entities/paste';
import { RegisteredUser } from '@/entities/registered-user';
import { ArticleService } from '@/services/article.service';
import { PasteService } from '@/services/paste.service';
import { UserNotificationService } from '@/services/user-notification.service';
import { SearchService } from '@/services/search.service';
import { EmbeddingService } from '@/services/embedding.service';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import { httpError } from '@/utils/http-error';
import { clampInt } from '@/utils/number';

const TARGET_DELETE_REASON = '应用户申请删除';
const AUTOMATIC_APPROVAL_COMMENT = '自动通过';
const VALID_STATUS_FILTERS = new Set(['pending', 'approved', 'rejected', 'all']);

type CreateRequestInput = {
    targetType?: unknown;
    targetId?: unknown;
    reason?: unknown;
};

type DeletionRequestItem = {
    id: number;
    targetType: DeletionRequestTargetType;
    targetId: string;
    reason: string;
    status: DeletionRequestStatus;
    resolutionComment: string | null;
    createdAt: Date;
    handledAt: Date | null;
};

type AdminDeletionRequestItem = DeletionRequestItem & {
    requester: { id: number; name: string; luoguUid: number; avatarUrl: string | null } | null;
    handler: { id: number | null; name: string } | null;
    target: { exists: boolean; deleted: boolean; title: string | null };
    requesterIsAuthor: boolean;
};

type TargetMeta = {
    id: string;
    deleted: boolean;
    authorId: number;
    title?: string | null;
};

type TargetStrategy = {
    label: string;
    invalidIdMsg: string;
    notFoundMsg: string;
    findMeta: (id: string) => Promise<TargetMeta | null>;
    setDeletion: (
        id: string,
        deleted: boolean,
        reason: string | null | undefined,
        authorId?: number
    ) => Promise<void>;
    restoreReason: null | undefined;
    afterDeletionChange: (id: string, deleted: boolean) => Promise<void>;
};

const TARGET_STRATEGIES: Record<DeletionRequestTargetType, TargetStrategy> = {
    article: {
        label: '文章',
        invalidIdMsg: 'Valid article id is required',
        notFoundMsg: 'Article not found',
        findMeta: id =>
            getServiceRepository<Article>(Article).findOne({
                where: { id },
                select: ['id', 'deleted', 'authorId', 'title']
            }),
        setDeletion: (id, deleted, reason, authorId) =>
            ArticleService.setDeletionState(id, deleted, reason, authorId),
        restoreReason: null,
        afterDeletionChange: async (id, deleted) => {
            await Promise.all([
                SearchService.upsertArticleById(id),
                EmbeddingService.updateArticleDeletionState(id, deleted)
            ]);
        }
    },
    paste: {
        label: '剪贴板',
        invalidIdMsg: 'Valid paste id is required',
        notFoundMsg: 'Paste not found',
        findMeta: id =>
            getServiceRepository<Paste>(Paste).findOne({
                where: { id },
                select: ['id', 'deleted', 'authorId']
            }),
        setDeletion: (id, deleted, reason) => PasteService.setDeletionState(id, deleted, reason),
        // Restoration must leave paste.delete_reason untouched per deletion-request-system.spec.md §3.7.
        restoreReason: undefined,
        afterDeletionChange: async () => {}
    }
};

export class DeletionRequestService {
    static async createRequest(
        requesterId: number,
        input: CreateRequestInput
    ): Promise<DeletionRequestItem> {
        const targetType = input.targetType;
        if (targetType !== 'article' && targetType !== 'paste') {
            throw httpError(400, 'Invalid target type');
        }

        const targetId = String(input.targetId ?? '').trim();
        if (!targetId || targetId.length > 8) {
            throw httpError(400, 'Valid targetId is required');
        }

        const reason = String(input.reason ?? '').trim();
        if (!reason) throw httpError(400, 'Reason is required');
        if (reason.length > 500) throw httpError(400, 'Reason is too long (max 500 chars)');

        const target = await TARGET_STRATEGIES[targetType].findMeta(targetId);
        if (!target) throw httpError(404, 'Target content not found');
        if (target.deleted) throw httpError(400, 'Target content already deleted');

        const repository = getServiceRepository<DeletionRequest>(DeletionRequest);
        const pendingDuplicate = await repository.findOne({
            where: { targetType, targetId, requesterId, status: 'pending' }
        });
        if (pendingDuplicate) throw httpError(409, 'A pending deletion request already exists');

        const requester = await getServiceRepository<RegisteredUser>(RegisteredUser).findOne({
            where: { id: requesterId },
            select: ['id', 'luoguUid']
        });
        const request = await repository.save(
            repository.create({
                targetType,
                targetId,
                requesterId,
                reason,
                status: 'pending' as DeletionRequestStatus,
                resolutionComment: null,
                handlerId: null,
                handlerKind: null,
                handledAt: null
            })
        );

        if (requester?.luoguUid === target.authorId) {
            await this.approveTargetAndFinalize(
                request,
                target,
                null,
                'system',
                AUTOMATIC_APPROVAL_COMMENT
            );
        }

        return this.toItem(request);
    }

    static async listMyRequests(
        requesterId: number,
        page?: unknown,
        pageSize?: unknown
    ): Promise<{
        requests: DeletionRequestItem[];
        total: number;
        page: number;
        pageSize: number;
    }> {
        return this.paginateRequests({ requesterId }, page, pageSize, async rows =>
            rows.map(row => this.toItem(row))
        );
    }

    static async listAdminRequests(
        status: unknown,
        page?: unknown,
        pageSize?: unknown
    ): Promise<{
        requests: AdminDeletionRequestItem[];
        total: number;
        page: number;
        pageSize: number;
    }> {
        const statusFilter = String(status ?? 'pending');
        if (!VALID_STATUS_FILTERS.has(statusFilter)) {
            throw httpError(400, 'Invalid status filter');
        }
        const where: FindOptionsWhere<DeletionRequest> =
            statusFilter === 'all' ? {} : { status: statusFilter as DeletionRequestStatus };
        return this.paginateRequests(where, page, pageSize, rows => this.buildAdminItems(rows));
    }

    static async approveRequest(
        requestId: number,
        handlerId: number,
        comment?: unknown
    ): Promise<AdminDeletionRequestItem> {
        const resolutionComment = this.normalizeComment(comment);
        const request = await this.findPendingRequest(requestId);
        const target = await TARGET_STRATEGIES[request.targetType].findMeta(request.targetId);
        if (!target) throw httpError(404, 'Target content not found');

        await this.approveTargetAndFinalize(request, target, handlerId, 'user', resolutionComment);
        return (await this.buildAdminItems([request]))[0];
    }

    static async restoreArticle(articleId: unknown): Promise<{ id: string; restored: boolean }> {
        return this.restoreTarget('article', articleId);
    }

    static async restorePaste(pasteId: unknown): Promise<{ id: string; restored: boolean }> {
        return this.restoreTarget('paste', pasteId);
    }

    static async rejectRequest(
        requestId: number,
        handlerId: number,
        comment?: unknown
    ): Promise<AdminDeletionRequestItem> {
        const resolutionComment = this.normalizeComment(comment);
        const request = await this.findPendingRequest(requestId);

        await this.finalizeRequest(request, 'rejected', handlerId, 'user', resolutionComment);
        return (await this.buildAdminItems([request]))[0];
    }

    private static async restoreTarget(
        type: DeletionRequestTargetType,
        rawId: unknown
    ): Promise<{ id: string; restored: boolean }> {
        const strategy = TARGET_STRATEGIES[type];
        const normalizedId = String(rawId ?? '').trim();
        if (!normalizedId || normalizedId.length > 8) {
            throw httpError(400, strategy.invalidIdMsg);
        }

        const target = await strategy.findMeta(normalizedId);
        if (!target) throw httpError(404, strategy.notFoundMsg);

        const restored = Boolean(target.deleted);
        if (restored) {
            await strategy.setDeletion(target.id, false, strategy.restoreReason, target.authorId);
        }
        await strategy.afterDeletionChange(target.id, false);
        return { id: target.id, restored };
    }

    private static async paginateRequests<T>(
        where: FindOptionsWhere<DeletionRequest>,
        page: unknown,
        pageSize: unknown,
        mapRows: (rows: DeletionRequest[]) => Promise<T[]>
    ): Promise<{ requests: T[]; total: number; page: number; pageSize: number }> {
        const normalizedPage = clampInt(page, 1, 1, Number.MAX_SAFE_INTEGER);
        const normalizedPageSize = clampInt(pageSize, 20, 1, 100);

        const [rows, total] = await getServiceRepository<DeletionRequest>(
            DeletionRequest
        ).findAndCount({
            where,
            order: { createdAt: 'DESC', id: 'DESC' },
            skip: (normalizedPage - 1) * normalizedPageSize,
            take: normalizedPageSize
        });

        return {
            requests: await mapRows(rows),
            total,
            page: normalizedPage,
            pageSize: normalizedPageSize
        };
    }

    private static async findPendingRequest(requestId: number): Promise<DeletionRequest> {
        const request = await getServiceRepository<DeletionRequest>(DeletionRequest).findOne({
            where: { id: requestId }
        });
        if (!request) throw httpError(404, 'Deletion request not found');
        if (request.status !== 'pending') throw httpError(409, 'Deletion request already handled');
        return request;
    }

    private static async finalizeRequest(
        request: DeletionRequest,
        outcome: 'approved' | 'rejected',
        handlerId: number | null,
        handlerKind: DeletionRequestHandlerKind,
        resolutionComment: string | null
    ): Promise<void> {
        await DeletionRequest.transaction(async manager => {
            request.status = outcome;
            request.handlerId = handlerId;
            request.handlerKind = handlerKind;
            request.handledAt = new Date();
            request.resolutionComment = resolutionComment;
            await getServiceRepository<DeletionRequest>(DeletionRequest, manager).save(request);

            await UserNotificationService.createNotification(
                {
                    recipientId: request.requesterId,
                    type: 'deletion_review',
                    title: outcome === 'approved' ? '删除申请已通过' : '删除申请未通过',
                    content: this.buildReviewContent(request, outcome),
                    metadata: {
                        deletionRequestId: request.id,
                        targetType: request.targetType,
                        targetId: request.targetId,
                        outcome
                    }
                },
                manager
            );
        });
    }

    private static async approveTargetAndFinalize(
        request: DeletionRequest,
        target: TargetMeta,
        handlerId: number | null,
        handlerKind: DeletionRequestHandlerKind,
        resolutionComment: string | null
    ): Promise<void> {
        const strategy = TARGET_STRATEGIES[request.targetType];
        // The soft delete runs outside the request transaction so owning-service cache eviction
        // completes before approval finalization; re-approving an already-deleted target is idempotent.
        if (!target.deleted) {
            await strategy.setDeletion(target.id, true, TARGET_DELETE_REASON, target.authorId);
        }
        await strategy.afterDeletionChange(target.id, true);
        await this.finalizeRequest(request, 'approved', handlerId, handlerKind, resolutionComment);
    }

    private static buildReviewContent(
        request: DeletionRequest,
        outcome: 'approved' | 'rejected'
    ): string {
        const targetLabel = `${TARGET_STRATEGIES[request.targetType].label} ${request.targetId}`;
        const body =
            outcome === 'approved'
                ? `您对${targetLabel}的删除申请已通过，相关内容已被删除。`
                : `您对${targetLabel}的删除申请未通过。`;
        return request.resolutionComment ? `${body}\n处理备注：${request.resolutionComment}` : body;
    }

    private static normalizeComment(comment: unknown): string | null {
        const normalized = String(comment ?? '').trim();
        if (normalized.length > 500) {
            throw httpError(400, 'Comment is too long (max 500 chars)');
        }
        return normalized || null;
    }

    private static async buildAdminItems(
        rows: DeletionRequest[]
    ): Promise<AdminDeletionRequestItem[]> {
        if (rows.length === 0) return [];
        const userIds = new Set<number>();
        const articleIdSet = new Set<string>();
        const pasteIdSet = new Set<string>();
        for (const row of rows) {
            userIds.add(row.requesterId);
            if (row.handlerId) userIds.add(row.handlerId);
            if (row.targetType === 'article') articleIdSet.add(row.targetId);
            else pasteIdSet.add(row.targetId);
        }

        const [users, articles, pastes] = await Promise.all([
            userIds.size
                ? getServiceRepository<RegisteredUser>(RegisteredUser).find({
                      select: ['id', 'name', 'luoguUid', 'avatarUrl'],
                      where: { id: In([...userIds]) }
                  })
                : Promise.resolve([]),
            articleIdSet.size
                ? getServiceRepository<Article>(Article).find({
                      select: ['id', 'deleted', 'title', 'authorId'],
                      where: { id: In([...articleIdSet]) }
                  })
                : Promise.resolve([]),
            pasteIdSet.size
                ? getServiceRepository<Paste>(Paste).find({
                      select: ['id', 'deleted', 'authorId'],
                      where: { id: In([...pasteIdSet]) }
                  })
                : Promise.resolve([])
        ]);

        const userById = new Map(users.map(user => [user.id, user]));
        const targetByKey = new Map<string, TargetMeta>();
        for (const article of articles) targetByKey.set(`article:${article.id}`, article);
        for (const paste of pastes) targetByKey.set(`paste:${paste.id}`, paste);

        return rows.map(row => {
            const requester = userById.get(row.requesterId) ?? null;
            const handler = row.handlerId ? (userById.get(row.handlerId) ?? null) : null;
            const target = targetByKey.get(`${row.targetType}:${row.targetId}`) ?? null;

            return {
                ...this.toItem(row),
                requester: requester
                    ? {
                          id: requester.id,
                          name: requester.name,
                          luoguUid: requester.luoguUid,
                          avatarUrl: requester.avatarUrl
                      }
                    : null,
                handler:
                    row.handlerKind === 'system'
                        ? { id: null, name: 'system' }
                        : handler
                          ? { id: handler.id, name: handler.name }
                          : null,
                target: {
                    exists: Boolean(target),
                    deleted: Boolean(target?.deleted),
                    title: row.targetType === 'article' && target ? (target.title ?? null) : null
                },
                requesterIsAuthor: Boolean(
                    requester && target && requester.luoguUid === target.authorId
                )
            };
        });
    }

    private static toItem(row: DeletionRequest): DeletionRequestItem {
        return {
            id: row.id,
            targetType: row.targetType,
            targetId: row.targetId,
            reason: row.reason,
            status: row.status,
            resolutionComment: row.resolutionComment ?? null,
            createdAt: row.createdAt,
            handledAt: row.handledAt ?? null
        };
    }
}
