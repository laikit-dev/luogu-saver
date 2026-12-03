import { TaskStatus } from '@/shared/task';
import type { WorkflowDefinition } from '@/utils/flow-validator';

export const TERMINAL_WORKFLOW_STATUSES = ['completed', 'failed', 'expired'] as const;
export const TERMINAL_WORKFLOW_STATUS_SET = new Set<string>(TERMINAL_WORKFLOW_STATUSES);
export const TERMINAL_TASK_STATUSES = [TaskStatus.COMPLETED, TaskStatus.FAILED] as const;
export const TERMINAL_TASK_STATUS_SET = new Set<TaskStatus>(TERMINAL_TASK_STATUSES);

export type TaskStatusLabel = 'pending' | 'processing' | 'completed' | 'failed';

export function formatTaskStatus(status: TaskStatus): TaskStatusLabel {
    switch (status) {
        case TaskStatus.PENDING:
            return 'pending';
        case TaskStatus.PROCESSING:
            return 'processing';
        case TaskStatus.COMPLETED:
            return 'completed';
        case TaskStatus.FAILED:
            return 'failed';
    }
}

export function countTaskStatuses(taskRows: ReadonlyArray<{ status: TaskStatus }>) {
    const counts = {
        pending: 0,
        processing: 0,
        completed: 0,
        failed: 0
    };
    for (const task of taskRows) {
        counts[formatTaskStatus(task.status)] += 1;
    }
    return counts;
}

export function getTaskStatusCounts(taskRows: ReadonlyArray<{ status: TaskStatus }>) {
    const counts = countTaskStatuses(taskRows);
    return {
        pendingCount: counts.pending,
        processingCount: counts.processing,
        completedCount: counts.completed,
        failedCount: counts.failed
    };
}

export function getResultKeys(value: unknown): string[] {
    if (!value || typeof value !== 'object') return [];
    return Object.keys(value);
}

export function buildWorkflowTaskMaps(
    definition: WorkflowDefinition,
    taskIds: Record<string, string>
) {
    const reportTaskIds: Record<string, string> = {};
    const trackTaskIds: Record<string, string> = {};
    const entryPointIds: string[] = [];

    for (const task of definition.tasks) {
        const id = taskIds[task.name];
        if (task.report === true) reportTaskIds[task.name] = id;
        if (task.track === true) trackTaskIds[task.name] = id;
        if (!task.fathers || task.fathers.length === 0) entryPointIds.push(id);
    }

    return { reportTaskIds, trackTaskIds, entryPointIds };
}
