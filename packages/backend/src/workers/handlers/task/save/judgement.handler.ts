import axios, { AxiosRequestConfig, AxiosResponse } from 'axios';
import { UnrecoverableError } from 'bullmq';
import { z } from 'zod';
import { config } from '@/config';
import { logger } from '@/lib/logger';
import {
    JudgementService,
    type JudgementFetchedResult,
    type JudgementSyncResult
} from '@/services/judgement.service';
import { normalizeErrorReason } from '@/utils/error-reason';
import { isRetriableRequestError, isTorRetryableResponse } from '@/utils/fetch';
import { getTorAxiosConfig, rotateTorExitIp } from '@/utils/tor';
import type { SaveTask, TaskHandler, WorkflowResult } from '@/workers/types';

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const LUOGU_JUDGEMENT_URL = 'https://www.luogu.com.cn/judgement';
const UINT32_MAX = 0xffff_ffff;

const LuoguJudgementResponseSchema = z
    .object({
        logs: z.array(
            z
                .object({
                    user: z
                        .object({
                            uid: z.number().int().positive().max(UINT32_MAX),
                            name: z
                                .string()
                                .max(255)
                                .refine(
                                    value => value.trim().length > 0,
                                    'User name must not be blank'
                                )
                        })
                        .passthrough(),
                    reason: z.string().nullable().optional(),
                    revokedPermission: z.number().int().nonnegative().max(UINT32_MAX),
                    addedPermission: z.number().int().nonnegative().max(UINT32_MAX),
                    time: z.number().int().positive().max(UINT32_MAX)
                })
                .passthrough()
        )
    })
    .passthrough();

function upstreamFailure(error: unknown): Error {
    if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const code = typeof error.code === 'string' ? error.code : undefined;
        return new Error(
            status
                ? `Luogu judgement request failed with HTTP ${status}`
                : `Luogu judgement request failed${code ? ` (${code})` : ''}`
        );
    }
    return new Error('Luogu judgement request failed');
}

export class JudgementHandler implements TaskHandler<SaveTask> {
    public taskType = 'save:judgement';

    public async handle(task: SaveTask): Promise<WorkflowResult<JudgementSyncResult>> {
        if (task.payload.targetId !== 'latest') {
            throw new UnrecoverableError('Judgement targetId must be latest');
        }

        try {
            const upstream = await this.fetchFromLuogu();
            return {
                skipNextStep: false,
                data: await JudgementService.persistFetchedResult(upstream)
            };
        } catch (error) {
            const reason = normalizeErrorReason(error);
            try {
                await JudgementService.recordFetchFailure(reason);
            } catch (logError) {
                logger.error(
                    { reason: normalizeErrorReason(logError) },
                    'Failed to persist judgement synchronization error log'
                );
            }
            logger.error({ reason }, 'Judgement synchronization failed');
            throw new Error(reason);
        }
    }

    private async fetchFromLuogu(): Promise<JudgementFetchedResult> {
        const torEnabled = config.network.tor.enabled;
        const requestConfig: AxiosRequestConfig = {
            timeout: config.network.timeout,
            maxRedirects: 0,
            maxContentLength: MAX_RESPONSE_BYTES,
            maxBodyLength: MAX_RESPONSE_BYTES,
            decompress: true,
            validateStatus: () => true,
            headers: {
                Accept: 'application/json, text/plain, */*',
                'Accept-Language': 'zh-CN,zh;q=0.9',
                'Cache-Control': 'no-cache',
                Pragma: 'no-cache',
                Referer: 'https://www.luogu.com.cn/judgement',
                'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
                'X-Requested-With': 'XMLHttpRequest'
            },
            ...(torEnabled ? getTorAxiosConfig() : {})
        };

        let response: AxiosResponse<unknown>;
        if (!torEnabled) {
            try {
                response = await axios.get<unknown>(LUOGU_JUDGEMENT_URL, requestConfig);
            } catch (error) {
                throw upstreamFailure(error);
            }
        } else {
            let shouldRotate = false;
            try {
                const firstAttempt = await axios.get<unknown>(LUOGU_JUDGEMENT_URL, requestConfig);
                if (!isTorRetryableResponse(firstAttempt)) {
                    response = firstAttempt;
                } else {
                    shouldRotate = true;
                    logger.warn(
                        { status: firstAttempt.status },
                        'Judgement Tor request was blocked or rate limited, rotating exit IP'
                    );
                }
            } catch (error) {
                if (!isRetriableRequestError(error)) {
                    throw upstreamFailure(error);
                }
                shouldRotate = true;
                logger.warn(
                    { error: normalizeErrorReason(error) },
                    'Judgement Tor request failed, rotating exit IP'
                );
            }

            if (shouldRotate) {
                try {
                    await rotateTorExitIp();
                } catch (rotateError) {
                    logger.warn(
                        { error: normalizeErrorReason(rotateError) },
                        'Failed to rotate Tor exit IP before judgement retry'
                    );
                }
                try {
                    response = await axios.get<unknown>(LUOGU_JUDGEMENT_URL, requestConfig);
                } catch (retryError) {
                    throw upstreamFailure(retryError);
                }
            }
        }

        if (response!.status < 200 || response!.status >= 300) {
            throw new Error(`Luogu judgement request failed with HTTP ${response!.status}`);
        }

        const parsed = LuoguJudgementResponseSchema.safeParse(response!.data);
        if (!parsed.success) throw new Error('Luogu judgement response validation failed');
        return { data: parsed.data, rawResponse: JSON.stringify(response!.data) };
    }
}
