import { In } from 'typeorm';
import { Task as TaskEntity } from '@/entities/task';
import { Workflow } from '@/entities/workflow';
import { getQueueByName } from '@/lib/queue-factory';
import { logger } from '@/lib/logger';
import { QUEUE_NAMES, WORKFLOW_PRIORITY } from '@/shared/constants';
import { TaskStatus } from '@/shared/task';
import { getServiceRepository } from '@/services/helpers/repository.helper';
import {
    WorkflowRuntimeStore,
    type RuntimeWorkflowTask
} from '@/services/helpers/workflow-runtime-store.helper';
import {
    countTaskStatuses,
    TERMINAL_TASK_STATUS_SET,
    TERMINAL_WORKFLOW_STATUS_SET
} from '@/services/helpers/workflow-shared.helper';
import { ContentRefreshStateService } from '@/services/content-refresh-state.service';
import { TaskDefinition, WorkflowDefinition } from '@/utils/flow-validator';

export class WorkflowScheduler {
    static async dispatchEntryPoints(entrypointIds: string[]) {
        logger.info({ entrypointIds }, 'Dispatching workflow entrypoint tasks');
        await Promise.all(entrypointIds.map(id => this.dispatchTaskById(id, 'entrypoint')));
    }

    static async releaseDescendants(taskId: string) {
        const runtimeTask = await WorkflowRuntimeStore.getRuntimeTask(taskId);
        if (!(await WorkflowRuntimeStore.claimDescendantRelease(taskId))) {
            logger.debug(
                {
                    workflowId: runtimeTask.workflowId,
                    taskId,
                    taskName: runtimeTask.taskName
                },
                'Workflow task descendants already released'
            );
            return [];
        }

        const descendantIds = await WorkflowRuntimeStore.getDescendantIds(taskId);
        const dispatchedTaskIds: string[] = [];
        const descendantCounters: Array<{ taskId: string; remaining: number }> = [];

        for (const descendantId of descendantIds) {
            const remaining = await WorkflowRuntimeStore.decrementFatherCounter(descendantId);
            descendantCounters.push({ taskId: descendantId, remaining });
            if (remaining <= 0) {
                const descendantTask = await WorkflowRuntimeStore.getRuntimeTask(descendantId);
                if (await this.areFathersCompleted(descendantTask)) {
                    await this.dispatchTaskById(
                        descendantId,
                        'father-counter-zero',
                        descendantTask
                    );
                    dispatchedTaskIds.push(descendantId);
                } else {
                    logger.debug(
                        {
                            workflowId: runtimeTask.workflowId,
                            taskId,
                            taskName: runtimeTask.taskName,
                            descendantId
                        },
                        'Workflow descendant counter reached zero but fathers are not all completed'
                    );
                }
            }
        }

        logger.info(
            {
                workflowId: runtimeTask.workflowId,
                taskId,
                taskName: runtimeTask.taskName,
                descendantIds,
                descendantCounters,
                dispatchedTaskIds
            },
            'Released workflow task descendants'
        );

        return dispatchedTaskIds;
    }

    static async dispatchReadyTasksForWorkflow(workflow: Workflow, taskRows: TaskEntity[]) {
        if (TERMINAL_WORKFLOW_STATUS_SET.has(workflow.status)) return [];

        logger.info(
            {
                workflowId: workflow.id,
                status: workflow.status,
                taskCount: taskRows.length,
                statusCounts: countTaskStatuses(taskRows)
            },
            'Scanning workflow for ready tasks'
        );

        const taskByName = new Map(taskRows.map(task => [task.taskName, task]));
        const dispatchedTaskIds: string[] = [];

        for (const taskDef of (workflow.definition as WorkflowDefinition).tasks) {
            const taskRow = taskByName.get(taskDef.name);
            if (!taskRow) {
                logger.warn(
                    {
                        workflowId: workflow.id,
                        taskName: taskDef.name
                    },
                    'Workflow ready-task scan skipped task because task row is missing'
                );
                continue;
            }
            if (TERMINAL_TASK_STATUS_SET.has(taskRow.status)) {
                logger.debug(
                    {
                        workflowId: workflow.id,
                        taskId: taskRow.id,
                        taskName: taskDef.name,
                        status: taskRow.status
                    },
                    'Workflow ready-task scan skipped terminal task'
                );
                continue;
            }
            if (!this.areTaskDefFathersCompleted(taskDef, taskByName)) {
                logger.debug(
                    {
                        workflowId: workflow.id,
                        taskId: taskRow.id,
                        taskName: taskDef.name,
                        fathers: taskDef.fathers || []
                    },
                    'Workflow ready-task scan skipped task with incomplete fathers'
                );
                continue;
            }

            const runtimeTask = await WorkflowRuntimeStore.getRuntimeTask(taskRow.id);
            const queueName = QUEUE_NAMES[runtimeTask.type];
            const queueWrapper = getQueueByName(queueName);
            const existingJob = await queueWrapper.getJob(taskRow.id);
            const existingState = await existingJob?.getState();
            if (existingState && existingState !== 'completed' && existingState !== 'failed') {
                logger.debug(
                    {
                        workflowId: workflow.id,
                        taskId: taskRow.id,
                        taskName: taskDef.name,
                        queueName,
                        existingState
                    },
                    'Workflow ready-task scan skipped task with existing non-terminal job'
                );
                continue;
            }

            await this.dispatchTaskById(taskRow.id, 'recovery-ready', runtimeTask);
            dispatchedTaskIds.push(taskRow.id);
        }

        logger.info(
            {
                workflowId: workflow.id,
                dispatchedTaskIds
            },
            'Workflow ready-task scan completed'
        );

        return dispatchedTaskIds;
    }

    private static async dispatchTaskById(
        taskId: string,
        reason = 'ready',
        preloadedRuntimeTask?: RuntimeWorkflowTask
    ) {
        const runtimeTask =
            preloadedRuntimeTask ?? (await WorkflowRuntimeStore.getRuntimeTask(taskId));
        await Workflow.transaction(async manager => {
            if (runtimeTask.workflowId) {
                // Hold the promotion lock through the SQL priority read and Redis queue add.
                const workflow = await getServiceRepository<Workflow>(Workflow, manager).findOne({
                    where: { id: runtimeTask.workflowId },
                    select: ['id', 'status'],
                    lock: { mode: 'pessimistic_write' }
                });
                if (!workflow || TERMINAL_WORKFLOW_STATUS_SET.has(workflow.status)) {
                    logger.debug(
                        {
                            workflowId: runtimeTask.workflowId,
                            taskId,
                            taskName: runtimeTask.taskName,
                            workflowStatus: workflow?.status || null,
                            reason
                        },
                        'Workflow task dispatch skipped because workflow is unavailable or terminal'
                    );
                    return;
                }
            }

            const taskRow = await getServiceRepository<TaskEntity>(TaskEntity, manager).findOne({
                where: { id: taskId },
                select: ['id', 'status', 'priority']
            });
            if (!taskRow) {
                logger.warn(
                    {
                        workflowId: runtimeTask.workflowId,
                        taskId,
                        taskName: runtimeTask.taskName,
                        reason
                    },
                    'Workflow task dispatch skipped because task row is missing'
                );
                return;
            }
            if (TERMINAL_TASK_STATUS_SET.has(taskRow.status)) {
                logger.debug(
                    {
                        workflowId: runtimeTask.workflowId,
                        taskId,
                        taskName: runtimeTask.taskName,
                        status: taskRow.status,
                        reason
                    },
                    'Workflow task dispatch skipped because task row is terminal'
                );
                return;
            }

            const queueName = QUEUE_NAMES[runtimeTask.type];
            if (!queueName) throw new Error(`No queue name defined for workflow task ID ${taskId}`);

            const queueWrapper = getQueueByName(queueName);
            if (await queueWrapper.getJob(taskId)) return;

            const priority = taskRow.priority ?? WORKFLOW_PRIORITY.ANONYMOUS;
            const jobData: Omit<typeof runtimeTask, 'priority'> & { priority?: number } = {
                ...runtimeTask
            };
            delete jobData.priority;
            logger.info(
                {
                    workflowId: runtimeTask.workflowId,
                    taskId: runtimeTask.id,
                    taskName: runtimeTask.taskName,
                    type: runtimeTask.type,
                    queueName,
                    priority,
                    reason
                },
                'Dispatching workflow task'
            );
            await queueWrapper.add(runtimeTask.taskName || runtimeTask.type, jobData, {
                jobId: runtimeTask.id,
                priority
            });
            ContentRefreshStateService.markActive(
                runtimeTask.id,
                runtimeTask.type,
                runtimeTask.payload
            );
        });
    }

    private static async areFathersCompleted(runtimeTask: RuntimeWorkflowTask) {
        const fatherIds = Object.values(runtimeTask.fatherIds || {});
        if (fatherIds.length === 0) return true;

        const fatherRows = await getServiceRepository<TaskEntity>(TaskEntity).find({
            where: { id: In(fatherIds) },
            select: ['id', 'status']
        });
        const statusById = new Map(fatherRows.map(task => [task.id, task.status]));
        return fatherIds.every(fatherId => statusById.get(fatherId) === TaskStatus.COMPLETED);
    }

    private static areTaskDefFathersCompleted(
        taskDef: TaskDefinition,
        taskByName: Map<string | null, TaskEntity>
    ) {
        for (const fatherName of taskDef.fathers || []) {
            const fatherTask = taskByName.get(fatherName);
            if (!fatherTask || fatherTask.status !== TaskStatus.COMPLETED) return false;
        }
        return true;
    }
}
