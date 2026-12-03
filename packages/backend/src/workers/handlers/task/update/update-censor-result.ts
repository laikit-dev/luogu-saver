import { CensorTarget } from '@/shared/task';
import type {
    ChildrenValues,
    TaskCensorResult,
    TaskCommonResult,
    TaskHandler,
    UpdateTask,
    WorkflowResult
} from '@/workers/types';
import { extractUpsteamData, shouldSkip } from '@/workers/helpers/common.helper';
import { Job, UnrecoverableError } from 'bullmq';
import { ArticleService } from '@/services/article.service';
import { CensorshipService } from '@/services/censorship.service';
import { PasteService } from '@/services/paste.service';

const CENSOR_TARGET_CONFIG: Record<
    CensorTarget,
    { label: string; exists: (id: string) => Promise<boolean> }
> = {
    [CensorTarget.ARTICLE]: { label: 'Article', exists: id => ArticleService.articleExists(id) },
    [CensorTarget.PASTE]: { label: 'Paste', exists: id => PasteService.pasteExists(id) }
};

export class UpdateCensorResultHandler implements TaskHandler<UpdateTask> {
    public taskType = 'update:censor';

    public async handle(
        task: UpdateTask,
        job: Job<UpdateTask>
    ): Promise<WorkflowResult<TaskCommonResult>> {
        const censorTarget = task.payload.metadata.censorTarget as CensorTarget | undefined;
        if (!censorTarget) {
            throw new UnrecoverableError(
                `Censor target not specified for update censor result task in job ${job.id}`
            );
        }

        const childrenValues = (await job.getChildrenValues()) as ChildrenValues;
        if (shouldSkip(childrenValues)) {
            return { skipNextStep: true, data: {} };
        }

        const result: TaskCensorResult | null = extractUpsteamData(
            childrenValues,
            data => typeof data.rating === 'number'
        );
        if (!result) {
            throw new UnrecoverableError(
                `No upstream censor data found for update censor result task in job ${job.id}`
            );
        }

        const targetConfig = Object.hasOwn(CENSOR_TARGET_CONFIG, censorTarget)
            ? CENSOR_TARGET_CONFIG[censorTarget]
            : undefined;
        if (!targetConfig) {
            throw new UnrecoverableError(
                `Unsupported censor target for update censor result task in job ${job.id}`
            );
        }

        if (!(await targetConfig.exists(task.payload.targetId))) {
            throw new UnrecoverableError(
                `${targetConfig.label} with ID ${task.payload.targetId} not found for job ${job.id}`
            );
        }

        const censorship = await CensorshipService.createCensorship({
            type: censorTarget,
            targetId: task.payload.targetId,
            rating: result.rating,
            category: result.category,
            reason: result.reason,
            userDisplayMessage: result.userDisplayMessage
        });
        await CensorshipService.saveCensorship(censorship);

        return { skipNextStep: false, data: {} };
    }
}
