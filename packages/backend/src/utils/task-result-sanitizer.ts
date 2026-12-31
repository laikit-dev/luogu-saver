import type { Task } from '@/entities/task';

const REDACTED_RESULT_KEYS: Record<string, true> = {
    content: true,
    text: true,
    reason: true,
    embedding: true,
    embeddingRecords: true
};

/**
 * Strips raw article/paste bodies, internal LLM censorship explanations, and raw embedding vectors
 * from task/workflow query responses so public status polling cannot leak sensitive payloads.
 */
export function sanitizePublicTaskResult(value: unknown): unknown {
    if (value === null || value === undefined || typeof value !== 'object') {
        return value;
    }

    if (Array.isArray(value)) {
        return value.map(item => sanitizePublicTaskResult(item));
    }

    const sanitized: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
        if (REDACTED_RESULT_KEYS[key]) continue;
        sanitized[key] = sanitizePublicTaskResult(entry);
    }
    return sanitized;
}

export interface PublicTaskResponse {
    id: Task['id'];
    type: Task['type'];
    status: Task['status'];
    info: Task['info'];
    workflowId: Task['workflowId'];
    taskName: Task['taskName'];
    priority: Task['priority'];
    createdAt: Task['createdAt'];
    updatedAt: Task['updatedAt'];
    result: unknown;
}

/**
 * Projects a Task entity onto the public status DTO allowlist so internal columns
 * such as `payload` are never exposed by `GET /task/query/:id`.
 */
export function serializePublicTask(
    task: Pick<
        Task,
        | 'id'
        | 'type'
        | 'status'
        | 'info'
        | 'workflowId'
        | 'taskName'
        | 'priority'
        | 'createdAt'
        | 'updatedAt'
        | 'result'
    >
): PublicTaskResponse {
    return {
        id: task.id,
        type: task.type,
        status: task.status,
        info: task.info,
        workflowId: task.workflowId,
        taskName: task.taskName,
        priority: task.priority,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        result: sanitizePublicTaskResult(task.result)
    };
}
