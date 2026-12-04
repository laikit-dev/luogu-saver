import { logger } from '@/lib/logger';
import { SaveTarget, TaskType } from '@/shared/task';
import { TaskService } from '@/services/task.service';
import { normalizeErrorReason } from '@/utils/error-reason';
import { acquireRedisLock, releaseRedisLock } from '@/utils/redis-lock';

const LOCK_KEY = 'scheduler:judgement-sync';
const SYNC_INTERVAL_MS = 20 * 60_000;

export class JudgementSyncScheduler {
    private static timer: NodeJS.Timeout | null = null;

    static start() {
        if (this.timer) return;
        void this.runOnce();
        this.timer = setInterval(() => void this.runOnce(), SYNC_INTERVAL_MS);
        this.timer.unref();
        logger.info(
            { intervalMs: SYNC_INTERVAL_MS },
            'Judgement synchronization scheduler started'
        );
    }

    static stop() {
        if (!this.timer) return;
        clearInterval(this.timer);
        this.timer = null;
    }

    private static async runOnce() {
        let lockToken: string | null = null;

        try {
            lockToken = await acquireRedisLock(LOCK_KEY, SYNC_INTERVAL_MS);
            if (!lockToken) {
                logger.info('Judgement synchronization dispatch skipped: lock held');
                return;
            }

            const task = await TaskService.createTask(TaskType.SAVE, {
                target: SaveTarget.JUDGEMENT,
                targetId: 'latest',
                metadata: {}
            });
            await TaskService.dispatchTask(task.id);
            logger.info({ taskId: task.id }, 'Judgement synchronization task dispatched');
        } catch (error) {
            if (lockToken) {
                try {
                    await releaseRedisLock(LOCK_KEY, lockToken);
                } catch (releaseError) {
                    logger.error(
                        { reason: normalizeErrorReason(releaseError) },
                        'Failed to release judgement scheduler lock'
                    );
                }
            }
            logger.error(
                { reason: normalizeErrorReason(error) },
                'Judgement synchronization dispatch failed'
            );
        }
    }
}
