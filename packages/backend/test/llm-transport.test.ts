import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ create: vi.fn(), options: [] as unknown[] }));
vi.mock('openai', () => ({
    default: class {
        embeddings = { create: mocks.create };
        constructor(options: unknown) {
            mocks.options.push(options);
        }
    }
}));
vi.mock('@/config', () => ({
    config: {
        llm: {
            providers: [{ id: 'test', apiUrl: 'https://example.test/v1', token: 'fixture' }],
            scenarios: { embedding: { use: 'test:embedding-model' } }
        }
    }
}));
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), error: vi.fn() } }));

import { llm } from '../src/lib/llm';

describe('embedding transport', () => {
    it('reuses the client with a 120s timeout and forwards cancellation without changing the result', async () => {
        mocks.create.mockResolvedValue({
            data: [{ embedding: [1, 2] }],
            usage: { total_tokens: 2 }
        });
        const controller = new AbortController();
        expect((await llm.embedding('text', { signal: controller.signal })).embedding).toEqual([
            1, 2
        ]);
        await llm.embedding('other');
        expect(mocks.options).toEqual([
            { baseURL: 'https://example.test/v1', apiKey: 'fixture', timeout: 120_000 }
        ]);
        expect(mocks.create.mock.calls[0]).toEqual([
            { model: 'embedding-model', input: 'text' },
            { signal: controller.signal }
        ]);
        expect(mocks.create.mock.calls[1][1]).toBeUndefined();
    });
});
