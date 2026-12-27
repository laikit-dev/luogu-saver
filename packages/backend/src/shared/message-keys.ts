export const BACKEND_MESSAGES = {
    'common.unknownError': 'Unknown error',
    'common.notFound': 'Not Found',
    'common.internalServerError': 'Internal Server Error',
    'rateLimit.exceeded': 'Too Many Requests',

    'auth.unauthorized': 'Unauthorized',
    'auth.banned': 'You have been banned',
    'auth.permissionDenied': 'Permission denied',
    'auth.invalidFrontendOrigin': 'Invalid or disallowed frontend origin',
    'auth.startLoginFailed': 'Failed to start CP OAuth login',
    'auth.missingOAuthState': 'Missing or invalid OAuth state',
    'auth.invalidOAuthState': 'Invalid or expired OAuth state',
    'auth.completeLoginFailed': 'Failed to complete CP OAuth login',
    'auth.missingExchangeCode': 'Missing or invalid exchange code',
    'auth.invalidExchangeCode': 'Invalid or expired exchange code',
    'auth.originMismatch': 'Origin mismatch',
    'auth.invalidReleaseId': 'Invalid releaseId',

    'admin.validUidRequired': 'Valid uid is required',
    'admin.validRoleRequired': 'Valid role is required',
    'admin.cannotChangeOwnRole': 'Cannot change your own role',
    'admin.registeredUserNotFound': 'Registered user not found',
    'admin.validIdRequired': 'Valid id is required',

    'token.uidRequired': 'UID is required',
    'token.movedToOAuth': 'Token creation has moved to CP OAuth login',
    'token.validUidAndRoleRequired': 'Valid uid and role are required',

    'article.notFound': 'Article not found',
    'article.deleted': 'Article has been deleted',
    'article.invalidId': 'Invalid article ID',
    'article.retrieveFailed': 'Failed to retrieve article',
    'article.relevantRetrieveFailed': 'Failed to retrieve relevant articles',
    'article.historyRetrieveFailed': 'Failed to retrieve article history',
    'article.recentRetrieveFailed': 'Failed to retrieve recent articles',
    'article.countRetrieveFailed': 'Failed to retrieve article count',
    'article.commentsRetrieveFailed': 'Failed to retrieve comments',
    'article.commentsRefreshFailed': 'Failed to dispatch comments refresh',

    'paste.notFound': 'Paste not found',
    'paste.deleted': 'Paste has been deleted',
    'paste.retrieveFailed': 'Failed to retrieve paste',
    'paste.countRetrieveFailed': 'Failed to retrieve paste count',

    'user.invalidId': 'Invalid user ID',
    'user.notFound': 'User not found',
    'user.retrieveFailed': 'Failed to retrieve user',
    'user.profileRefreshFailed': 'Failed to dispatch profile refresh',
    'user.historySettingsRetrieveFailed': 'Failed to retrieve profile history settings',
    'user.historySettingsUpdateFailed': 'Failed to update profile history settings',
    'user.recordingEnabledMustBeBoolean': 'recordingEnabled must be a boolean',
    'user.historyRetrieveFailed': 'Failed to retrieve profile history',
    'user.invalidIdOrVersion': 'Invalid user ID or profile version',
    'user.profileVersionNotFound': 'Profile version not found',
    'user.profileVersionRetrieveFailed': 'Failed to retrieve profile version',

    'archive.timelineRetrieveFailed': 'Failed to retrieve archive timeline',
    'archive.statsRetrieveFailed': 'Failed to retrieve archive statistics',
    'archive.articlesRetrieveFailed': 'Failed to retrieve author articles',
    'archive.resolveLinksFailed': 'Failed to resolve link metadata',

    'plaza.recommendationsRetrieveFailed': 'Failed to retrieve recommendations',
    'plaza.profileRetrieveFailed': 'Failed to retrieve interest profile',
    'plaza.profileClearFailed': 'Failed to clear interest profile',

    'search.articlesFailed': 'Failed to search articles',

    'censorship.notFound': 'Censorship not found',

    'notification.validIdRequired': 'Valid notificationId is required',

    'task.invalidRequestBody': 'Invalid request body',
    'task.typeAndPayloadRequired': 'Type and payload are required',
    'task.invalidType': 'Invalid task type',
    'task.createFailed': 'Failed to create task',
    'task.notFound': 'Task not found',
    'task.statusRetrieveFailed': 'Failed to get task status',

    'workflow.invalidTemplate': 'Invalid workflow template',
    'workflow.invalidFlowDefinition': 'Invalid flow definition.',
    'workflow.invalidParameters': 'Invalid parameters. Expected an object.',
    'workflow.templateNameRequired': 'Template name is required',
    'workflow.idRequired': 'Workflow ID is required',
    'workflow.notFound': 'Workflow not found',

    'luogu.articleNotFound': '文章不存在',
    'luogu.pasteNotFound': '剪贴板不存在',
    'luogu.articleUnauthorized': '文章未公开或无权访问',
    'luogu.pasteUnauthorized': '剪贴板未公开或无权访问',
    'luogu.accessDenied': '访问被拒绝',
    'luogu.rateLimited': '请求过于频繁，请稍后重试',
    'luogu.articleFetchFailed': '获取文章失败',
    'luogu.pasteFetchFailed': '获取剪贴板失败'
} as const;

export type BackendMessageKey = keyof typeof BACKEND_MESSAGES;
export type BackendMessageParams = Record<string, string | number>;

export interface BackendMessageSpec {
    key: BackendMessageKey;
    params?: BackendMessageParams;
    message?: string;
}

const REVERSE_MESSAGE_LOOKUP = new Map<string, BackendMessageKey>();
for (const [key, fallback] of Object.entries(BACKEND_MESSAGES) as Array<
    [BackendMessageKey, string]
>) {
    if (!REVERSE_MESSAGE_LOOKUP.has(fallback)) {
        REVERSE_MESSAGE_LOOKUP.set(fallback, key);
    }
}

export function backendMsg(
    key: BackendMessageKey,
    params?: BackendMessageParams
): BackendMessageSpec {
    return params && Object.keys(params).length > 0 ? { key, params } : { key };
}

export function isBackendMessageSpec(value: unknown): value is BackendMessageSpec {
    return (
        typeof value === 'object' &&
        value !== null &&
        'key' in value &&
        typeof (value as { key?: unknown }).key === 'string' &&
        Object.prototype.hasOwnProperty.call(BACKEND_MESSAGES, (value as { key: string }).key)
    );
}

export function resolveBackendMessageKey(
    rawText: string | null | undefined
): { key: BackendMessageKey; params?: BackendMessageParams } | null {
    if (!rawText) return null;
    const normalized = rawText.replace(/\s+/g, ' ').trim();
    if (!normalized) return null;
    const exactKey = REVERSE_MESSAGE_LOOKUP.get(normalized);
    if (exactKey) {
        return { key: exactKey };
    }
    return null;
}
