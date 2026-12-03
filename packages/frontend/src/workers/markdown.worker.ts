import renderMarkdown from '@luogu-saver-next/markdown-renderer/worker';
import type { MarkdownWorkerRequest, MarkdownWorkerResponse } from './markdown.types';

type MarkdownWorkerScope = {
    addEventListener(
        type: 'message',
        listener: (event: MessageEvent<MarkdownWorkerRequest>) => void
    ): void;
    postMessage(message: MarkdownWorkerResponse): void;
};

const workerScope = self as unknown as MarkdownWorkerScope;
const inFlightIds = new Set<number>();
const cancelledIds = new Set<number>();

workerScope.addEventListener('message', async event => {
    const data = event.data;
    if (data.type === 'cancel') {
        if (inFlightIds.has(data.id)) {
            cancelledIds.add(data.id);
        }
        return;
    }

    const { id, markdown, options } = data;
    inFlightIds.add(id);

    try {
        const html = await renderMarkdown(markdown, options);
        if (cancelledIds.delete(id)) return;
        workerScope.postMessage({ id, html });
    } catch (error) {
        if (cancelledIds.delete(id)) return;
        workerScope.postMessage({
            id,
            error: error instanceof Error ? error.message : 'Markdown render failed'
        });
    } finally {
        inFlightIds.delete(id);
        cancelledIds.delete(id);
    }
});
