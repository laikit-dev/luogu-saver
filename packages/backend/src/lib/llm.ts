import OpenAI from 'openai';
import { config } from '@/config';
import { logger } from '@/lib/logger';
import { normalizeErrorReason } from '@/utils/error-reason';

export type LLMScenario = 'chat' | 'summary' | 'answer' | 'embedding' | 'rerank' | 'censor';

export interface LLMResponse {
    content?: string | null;
    usage?: OpenAI.Completions.CompletionUsage;
    raw: OpenAI.Chat.Completions.ChatCompletion;
}

export interface EmbeddingResponse {
    embedding: number[];
    usage?: OpenAI.Embeddings.CreateEmbeddingResponse.Usage;
    raw: OpenAI.Embeddings.CreateEmbeddingResponse;
}

export interface RerankResult {
    index: number;
    relevanceScore: number;
}

export interface RerankResponse {
    results: RerankResult[];
    raw: any;
}

export type LLMChatOptions = {
    tools?: OpenAI.Chat.Completions.ChatCompletionTool[];
    toolChoice?: OpenAI.Chat.Completions.ChatCompletionToolChoiceOption;
};

class LLMService {
    private clients: Map<string, OpenAI> = new Map();

    private getClient(provider: (typeof config.llm.providers)[number]): OpenAI {
        const cached = this.clients.get(provider.id);
        if (cached) return cached;

        const client = new OpenAI({
            baseURL: provider.apiUrl,
            apiKey: provider.token,
            timeout: 120_000
        });

        this.clients.set(provider.id, client);
        return client;
    }

    private getContext(scenario: LLMScenario) {
        const scenarios = config.llm.scenarios;
        const spec: Record<LLMScenario, () => { use: string; modelParams: Record<string, any> }> = {
            chat: () => ({
                use: scenarios.chat.use,
                modelParams: {
                    temperature: scenarios.chat.temperature,
                    max_tokens: scenarios.chat.maxTokens,
                    top_p: scenarios.chat.topP,
                    frequency_penalty: scenarios.chat.frequencyPenalty,
                    presence_penalty: scenarios.chat.presencePenalty,
                    stop:
                        scenarios.chat.stopSequences.length > 0
                            ? scenarios.chat.stopSequences
                            : undefined
                }
            }),
            summary: () => ({
                use: scenarios.summary.use,
                modelParams: {
                    temperature: scenarios.summary.temperature,
                    max_tokens: scenarios.summary.maxTokens,
                    top_p: scenarios.summary.topP
                }
            }),
            answer: () => ({
                use: scenarios.answer?.use || scenarios.chat.use,
                modelParams: {
                    temperature: scenarios.answer.temperature,
                    max_tokens: scenarios.answer.maxTokens,
                    top_p: scenarios.answer.topP
                }
            }),
            embedding: () => ({ use: scenarios.embedding.use, modelParams: {} }),
            rerank: () => ({ use: scenarios.rerank?.use || '', modelParams: {} }),
            censor: () => ({ use: scenarios.censor.use, modelParams: {} })
        };

        const resolver = spec[scenario];
        if (!resolver) {
            throw new Error(`Unknown scenario: ${scenario}`);
        }
        const { use, modelParams } = resolver();
        if (!use) {
            throw new Error(`No provider configured for scenario: ${scenario}`);
        }

        const colonIndex = use.indexOf(':');
        const providerId = colonIndex >= 0 ? use.slice(0, colonIndex) : use;
        let modelId = colonIndex >= 0 ? use.slice(colonIndex + 1) : undefined;

        const provider = config.llm.providers.find(p => p.id === providerId);
        if (!provider) {
            throw new Error(`LLM Provider with ID ${providerId} not found. Configured use: ${use}`);
        }

        if (!modelId) {
            if (provider.models.length > 0) {
                modelId = provider.models[0].id;
            } else {
                throw new Error(`LLM Provider ${providerId} has no models configured`);
            }
        }

        return { provider, providerId, modelId, modelParams };
    }

    private async execute<T>(
        scenario: LLMScenario,
        operation: string,
        debugMeta: Record<string, unknown>,
        run: (ctx: {
            client: OpenAI;
            modelId: string;
            modelParams: Record<string, any>;
        }) => Promise<T>,
        errorMeta: Record<string, unknown> = {}
    ): Promise<T> {
        const { provider, providerId, modelId, modelParams } = this.getContext(scenario);
        const client = this.getClient(provider);
        logger.debug({ providerId, modelId, ...debugMeta }, `Starting LLM ${operation}`);

        try {
            return await run({ client, modelId, modelParams });
        } catch (error) {
            const reason = normalizeErrorReason(error);
            logger.error({ reason, providerId, modelId, ...errorMeta }, `LLM ${operation} failed`);
            throw new Error(reason);
        }
    }

    public async chat(
        messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
        scenario: 'chat' | 'summary' | 'answer' | 'censor' = 'chat',
        options: LLMChatOptions = {}
    ): Promise<LLMResponse> {
        return this.execute(
            scenario,
            'chat',
            { scenario, toolCount: options.tools?.length || 0 },
            async ({ client, modelId, modelParams }) => {
                const response = await client.chat.completions.create({
                    model: modelId,
                    messages,
                    ...(options.tools
                        ? {
                              tools: options.tools,
                              tool_choice: options.toolChoice || 'auto'
                          }
                        : {}),
                    ...modelParams
                });

                return {
                    content: response.choices[0]?.message?.content,
                    usage: response.usage,
                    raw: response
                };
            },
            { scenario }
        );
    }

    public async embedding(
        input: string,
        options?: { signal?: AbortSignal }
    ): Promise<EmbeddingResponse> {
        return this.execute('embedding', 'embedding', {}, async ({ client, modelId }) => {
            const response = await client.embeddings.create(
                { model: modelId, input },
                options?.signal ? { signal: options.signal } : undefined
            );

            return {
                embedding: response.data[0].embedding,
                usage: response.usage,
                raw: response
            };
        });
    }

    public hasRerank(): boolean {
        return Boolean(config.llm.scenarios.rerank?.use);
    }

    public async rerank(
        query: string,
        documents: string[],
        topN: number = documents.length
    ): Promise<RerankResponse> {
        return this.execute(
            'rerank',
            'rerank',
            { documents: documents.length },
            async ({ client, modelId }) => {
                const payload = await client.post<any>('/rerank', {
                    body: {
                        model: modelId,
                        query,
                        documents,
                        top_n: topN,
                        return_documents: false,
                        temperature: config.llm.scenarios.rerank.temperature,
                        top_p: config.llm.scenarios.rerank.topP
                    }
                });
                return {
                    results: this.normalizeRerankResults(payload?.results),
                    raw: payload
                };
            }
        );
    }

    private normalizeRerankResults(results: any): RerankResult[] {
        if (!Array.isArray(results)) return [];
        return results
            .map(item => ({
                index: Number(item?.index),
                relevanceScore: Number(item?.relevance_score ?? item?.relevanceScore ?? 0)
            }))
            .filter(item => Number.isInteger(item.index) && Number.isFinite(item.relevanceScore));
    }
}

export const llm = new LLMService();
