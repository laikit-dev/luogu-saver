import { Socket } from 'socket.io';
import { emitToRoom } from '@/lib/socket';
import { QueueStatsService } from '@/services/queue-stats.service';
import { logger } from '@/lib/logger';

export const QUEUE_STATS_ROOM = 'stats:queues';
export const QUEUE_STATS_EVENT = 'stats:queues:update';

export class QueueStatsBroadcaster {
    private static subscribers = new Map<Socket, () => void>();
    private static timer: NodeJS.Timeout | null = null;
    private static broadcasting = false;

    static async handleJoin(socket: Socket) {
        if (!this.subscribers.has(socket)) {
            const onLeave = (room: string) => {
                if (room === QUEUE_STATS_ROOM) {
                    cleanup();
                }
            };
            const cleanup = () => {
                if (!this.subscribers.delete(socket)) return;
                socket.off('disconnect', cleanup);
                socket.off('leave', onLeave);
                if (this.subscribers.size === 0 && this.timer) {
                    clearInterval(this.timer);
                    this.timer = null;
                }
            };
            this.subscribers.set(socket, cleanup);
            socket.once('disconnect', cleanup);
            socket.on('leave', onLeave);
        }
        this.ensureTimer();
        try {
            socket.emit(QUEUE_STATS_EVENT, await QueueStatsService.getQueueStats());
        } catch (error) {
            logger.error({ error }, 'Failed to emit initial queue stats');
        }
    }

    static handleLeave(socket?: Socket) {
        if (socket) {
            this.subscribers.get(socket)?.();
            return;
        }
        if (this.subscribers.size === 0 && this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    static getSubscriberCount(): number {
        return this.subscribers.size;
    }

    static reset(): void {
        for (const cleanup of [...this.subscribers.values()]) {
            cleanup();
        }
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.broadcasting = false;
    }

    private static ensureTimer() {
        if (this.timer) return;

        this.timer = setInterval(async () => {
            if (this.subscribers.size === 0 || this.broadcasting) return;
            this.broadcasting = true;
            try {
                emitToRoom(
                    QUEUE_STATS_ROOM,
                    QUEUE_STATS_EVENT,
                    await QueueStatsService.getQueueStats()
                );
            } catch (error) {
                logger.error({ error }, 'Failed to broadcast queue stats');
            } finally {
                this.broadcasting = false;
            }
        }, 2000);
        this.timer.unref?.();
    }
}
