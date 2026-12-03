import { TaskDefinition, WorkflowDefinition } from '@/utils/flow-validator';
import { UserRole } from '@/shared/permission';
import { clampInt } from '@/utils/number';

export type WorkflowTemplateBuilder = (params: any) => WorkflowDefinition;

function requireTargetId(params: any, templateName: string): string {
    const targetId = params?.targetId;
    if (!targetId) {
        throw new Error(`targetId is required for ${templateName}`);
    }
    return targetId;
}

function taskDef(
    name: string,
    type: string,
    target: string,
    options: {
        targetId?: string;
        metadata?: Record<string, unknown>;
        fathers?: string[];
        track?: boolean;
        report?: boolean;
    } = {}
): TaskDefinition {
    const payload: Record<string, unknown> = {
        target,
        metadata: options.metadata ?? {}
    };
    if (options.targetId !== undefined) payload.targetId = options.targetId;
    return {
        name,
        ...(options.fathers ? { fathers: options.fathers } : {}),
        ...(options.track ? { track: true } : {}),
        ...(options.report ? { report: true } : {}),
        data: { type, payload }
    };
}

const TEMPLATE_REGISTRY: Record<
    string,
    { permission: UserRole | null; build: WorkflowTemplateBuilder }
> = {
    'article-save-pipeline': {
        permission: null,
        build: params => {
            const targetId = requireTargetId(params, 'article-save-pipeline');
            const forceUpdate = params?.forceUpdate === true;
            return {
                tasks: [
                    taskDef('save', 'save', 'article', {
                        targetId,
                        metadata: { forceUpdate },
                        track: true,
                        report: true
                    }),
                    taskDef('save-comment', 'save', 'comments', {
                        targetId,
                        metadata: { forceUpdate },
                        fathers: ['save']
                    }),
                    taskDef('summary', 'llm', 'summary', { fathers: ['save'], track: true }),
                    taskDef('embedding', 'llm', 'embedding', {
                        metadata: { mode: 'article_index' },
                        fathers: ['save', 'summary']
                    }),
                    taskDef('update-embedding', 'update', 'article_embedding', {
                        targetId,
                        fathers: ['embedding']
                    }),
                    taskDef('update-summary', 'update', 'article_summary', {
                        targetId,
                        fathers: ['summary']
                    }),
                    taskDef('update-search-index', 'update', 'search_index', {
                        targetId,
                        fathers: ['update-summary'],
                        track: true,
                        report: true
                    })
                ]
            };
        }
    },
    'paste-save-pipeline': {
        permission: null,
        build: params => {
            const targetId = requireTargetId(params, 'paste-save-pipeline');
            return {
                tasks: [
                    taskDef('save', 'save', 'paste', {
                        targetId,
                        metadata: { forceUpdate: params?.forceUpdate === true },
                        track: true,
                        report: true
                    })
                ]
            };
        }
    },
    'article-censor-pipeline': {
        permission: UserRole.MODERATOR,
        build: params => {
            const targetId = requireTargetId(params, 'article-censor-pipeline');
            return {
                tasks: [
                    taskDef('censor', 'llm', 'censor', {
                        fathers: ['read-article'],
                        track: true,
                        report: true
                    }),
                    taskDef('read-article', 'read', 'article', { targetId }),
                    taskDef('update-censor', 'update', 'censor', {
                        targetId,
                        metadata: { censorTarget: 'article' },
                        fathers: ['censor']
                    })
                ]
            };
        }
    },
    'article-summary-rebuild-pipeline': {
        permission: UserRole.ADMIN,
        build: params => ({
            tasks: [
                taskDef('rebuild-summary', 'update', 'article_summary_rebuild', {
                    targetId: 'articles',
                    metadata: {
                        batchSize: clampInt(params?.batchSize, 20, 1, 100),
                        concurrency: clampInt(params?.concurrency, 5, 1, 20)
                    },
                    track: true,
                    report: true
                })
            ]
        })
    },
    'article-embedding-rebuild-pipeline': {
        permission: UserRole.ADMIN,
        build: params => ({
            tasks: [
                taskDef('rebuild-embedding', 'update', 'article_embedding_rebuild', {
                    targetId: 'articles',
                    metadata: {
                        batchSize: clampInt(params?.batchSize, 20, 1, 100),
                        concurrency: clampInt(params?.concurrency, 5, 1, 50)
                    },
                    track: true,
                    report: true
                })
            ]
        })
    },
    'search-reindex-pipeline': {
        permission: UserRole.ADMIN,
        build: params => ({
            tasks: [
                taskDef('reindex-search', 'update', 'search_reindex', {
                    targetId: 'articles',
                    metadata: { batchSize: clampInt(params?.batchSize, 100, 1, 500) },
                    track: true,
                    report: true
                })
            ]
        })
    }
};

export const WORKFLOW_TEMPLATES_PERMISSION: { [key: string]: UserRole | null } = Object.fromEntries(
    Object.entries(TEMPLATE_REGISTRY).map(([name, entry]) => [name, entry.permission])
);

export const WORKFLOW_TEMPLATES: Record<string, WorkflowTemplateBuilder> = Object.fromEntries(
    Object.entries(TEMPLATE_REGISTRY).map(([name, entry]) => [name, entry.build])
);
