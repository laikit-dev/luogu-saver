import { bindings, defineConfig, defineWorker, type InferEnv, type UnwrapConfig } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

const worker = defineWorker({
    name: 'luogu-saver-edge',
    entrypoint,
    compatibilityDate: '2026-12-13',
    compatibilityFlags: ['nodejs_compat'],
    domains: ['img.luogu.me', 'og.luogu.me'],
    workersDev: false,
    observability: {
        enabled: true,
        logs: {
            enabled: true,
            headSamplingRate: 1
        },
        traces: {
            enabled: true,
            headSamplingRate: 0.1
        }
    },
    env: {
        MEDIA_BUCKET: bindings.r2({ name: 'luogu-saver-media' }),
        API_ORIGIN: bindings.text('https://api.luogu.me')
    }
});

export type EdgeEnv = InferEnv<UnwrapConfig<typeof worker>>;

export default defineConfig({
    accountId: '95754d751fc8a01ae0e8c8f1cafbec4f',
    worker
});
