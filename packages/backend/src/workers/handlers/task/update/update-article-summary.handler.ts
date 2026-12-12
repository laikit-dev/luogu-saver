import type {
    ChildrenValues,
    TaskCommonResult,
    TaskHandler,
    UpdateTask,
    WorkflowResult
} from '@/workers/types';
import { extractUpsteamData, shouldSkip } from '@/workers/helpers/common.helper';
import { Job, UnrecoverableError } from 'bullmq';
import { ArticleService } from '@/services/article.service';
import { logger } from '@/lib/logger';

export class UpdateArticleSummaryHandler implements TaskHandler<UpdateTask> {
    public taskType = 'update:article_summary';

    public async handle(
        task: UpdateTask,
        job: Job<UpdateTask>
    ): Promise<WorkflowResult<TaskCommonResult>> {
        let content: string | null = null;

        const childrenValues = (await job.getChildrenValues()) as ChildrenValues;

        if (shouldSkip(childrenValues)) {
            return {
                skipNextStep: true,
                data: {}
            };
        }

        const upstream = extractUpsteamData(childrenValues, data => typeof data.text === 'string');
        content = upstream?.text;
        if (!content) {
            throw new UnrecoverableError(
                `No upstream text data found for update article summary task in job ${job.id}`
            );
        }
        const llmTags = Array.isArray(upstream?.tags)
            ? upstream.tags.filter((tag: unknown): tag is string => typeof tag === 'string')
            : [];

        const mergedTags = await ArticleService.updateArticleSummaryAndTags(
            task.payload.targetId,
            content,
            llmTags
        );
        if (mergedTags === null) {
            throw new UnrecoverableError(
                `Article with id ${task.payload.targetId} not found for job ${job.id}`
            );
        }
        logger.info(
            {
                articleId: task.payload.targetId,
                summaryLength: content.length,
                tagCount: mergedTags.length
            },
            'Updated article summary and tags'
        );

        return {
            skipNextStep: false,
            data: {}
        };
    }
}
