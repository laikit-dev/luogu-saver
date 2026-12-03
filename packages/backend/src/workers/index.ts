import { WorkerHost } from '@/workers/worker-host';
import { TaskProcessor } from '@/workers/task-processor';
import { PointGuard } from '@/lib/point-guard';
import { TaskType } from '@/shared/task';
import type {
    AiTask,
    ReadTask,
    SaveTask,
    SearchTask,
    TaskHandler,
    UpdateTask
} from '@/workers/types';
import { QUEUE_NAMES } from '@/shared/constants';
import { logger } from '@/lib/logger';

import { ArticleHandler } from '@/workers/handlers/task/save/article.handler';
import { PasteHandler } from '@/workers/handlers/task/save/paste.handler';
import { CommentsHandler } from '@/workers/handlers/task/save/comments.handler';
import { ProfileHandler } from '@/workers/handlers/task/save/profile.handler';
import { JudgementHandler } from '@/workers/handlers/task/save/judgement.handler';
import { SummaryHandler } from '@/workers/handlers/task/llm/summary.handler';
import { EmbeddingHandler } from '@/workers/handlers/task/llm/embedding.handler';
import { ChatHandler } from '@/workers/handlers/task/llm/chat.handler';
import { CensorHandler } from '@/workers/handlers/task/llm/censor.handler';
import { UpdateArticleSummaryHandler } from '@/workers/handlers/task/update/update-article-summary.handler';
import { UpdateArticleSummaryRebuildHandler } from '@/workers/handlers/task/update/update-article-summary-rebuild.handler';
import { UpdateArticleEmbeddingHandler } from '@/workers/handlers/task/update/update-article-embedding.handler';
import { UpdateArticleEmbeddingRebuildHandler } from '@/workers/handlers/task/update/update-article-embedding-rebuild.handler';
import { UpdateCensorResultHandler } from '@/workers/handlers/task/update/update-censor-result';
import { UpdateSearchIndexHandler } from '@/workers/handlers/task/update/update-search-index.handler';
import { UpdateSearchReindexHandler } from '@/workers/handlers/task/update/update-search-reindex.handler';
import { ArticleSearchHandler } from '@/workers/handlers/task/search/article-search.handler';
import { VectorSearchHandler } from '@/workers/handlers/task/search/vector-search.handler';
import { ReadTextHandler } from '@/workers/handlers/task/read/read-text.handler';
import { ReadArticleHandler } from '@/workers/handlers/task/read/read-article.handler';
import { ReadPasteHandler } from '@/workers/handlers/task/read/read-paste.handler';
import { config } from '@/config';
import { WorkerOptions } from 'bullmq';
import { FlowManager } from './flow-manager';
import { WorkflowCleanupService } from '@/services/workflow-cleanup.service';
import { ArticleService } from '@/services/article.service';

function createPointGuard(
    key: string,
    queueConfig: {
        maxRequestToken: number;
        regenerationSpeed: number;
        regenerationInterval: number;
    }
) {
    return new PointGuard(
        key,
        queueConfig.maxRequestToken,
        (queueConfig.regenerationSpeed / queueConfig.regenerationInterval) * 1000
    );
}

function createWorkerHost<T extends SaveTask | AiTask | UpdateTask | SearchTask | ReadTask>(
    taskType: TaskType,
    handlers: Array<TaskHandler<T>>,
    concurrency: number,
    pointGuard: PointGuard | null = null
) {
    const processor = new TaskProcessor<T>();
    for (const handler of handlers) {
        processor.registerHandler(handler);
    }
    return new WorkerHost<T>(QUEUE_NAMES[taskType], processor, pointGuard, {
        concurrency
    } as WorkerOptions);
}

export async function bootstrap() {
    const hosts = [
        createWorkerHost<SaveTask>(
            TaskType.SAVE,
            [
                new ArticleHandler(),
                new PasteHandler(),
                new CommentsHandler(),
                new ProfileHandler(),
                new JudgementHandler()
            ],
            config.queue.save.concurrencyLimit,
            createPointGuard('save_task_guard', config.queue.save)
        ),
        createWorkerHost<AiTask>(
            TaskType.LLM,
            [new SummaryHandler(), new EmbeddingHandler(), new ChatHandler(), new CensorHandler()],
            config.queue.ai.concurrencyLimit,
            createPointGuard('ai_task_guard', config.queue.ai)
        ),
        createWorkerHost<UpdateTask>(
            TaskType.UPDATE,
            [
                new UpdateArticleSummaryHandler(),
                new UpdateArticleSummaryRebuildHandler(),
                new UpdateArticleEmbeddingHandler(),
                new UpdateArticleEmbeddingRebuildHandler(),
                new UpdateCensorResultHandler(),
                new UpdateSearchIndexHandler(),
                new UpdateSearchReindexHandler()
            ],
            config.queue.update.concurrencyLimit
        ),
        createWorkerHost<SearchTask>(
            TaskType.SEARCH,
            [new ArticleSearchHandler(), new VectorSearchHandler()],
            config.queue.search.concurrencyLimit
        ),
        createWorkerHost<ReadTask>(
            TaskType.READ,
            [new ReadTextHandler(), new ReadArticleHandler(), new ReadPasteHandler()],
            config.queue.read.concurrencyLimit
        )
    ];

    const shutdown = async () => {
        logger.info('Shutting down workers...');
        WorkflowCleanupService.stop();
        await ArticleService.stopViewCountFlusher();
        await Promise.all(hosts.map(host => host.close()));
        process.exit(0);
    };

    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());

    FlowManager.startRecoveryInBackground();
    WorkflowCleanupService.start();
    ArticleService.startViewCountFlusher();
    logger.info('Worker hosts initialized and running.');
}
