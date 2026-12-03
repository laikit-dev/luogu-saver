export async function runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<void>
) {
    const workerCount = Math.min(Math.max(1, Math.floor(concurrency)), items.length);
    let cursor = 0;
    let failed = false;

    const runners = Array.from({ length: workerCount }, async () => {
        while (!failed && cursor < items.length) {
            const index = cursor;
            cursor += 1;
            try {
                await worker(items[index], index);
            } catch (error) {
                failed = true;
                throw error;
            }
        }
    });

    await Promise.all(runners);
}
