import type { EdgeEnv } from '../cloudflare.config';
import { handleImageRequest } from './image-proxy';
import { handleOgRequest } from './og-card';

export default {
    async fetch(request: Request, env: EdgeEnv, ctx: ExecutionContext): Promise<Response> {
        const url = new URL(request.url);
        const host = url.hostname.toLowerCase();

        try {
            if (host === 'img.luogu.me') {
                return await handleImageRequest(request, env, ctx);
            }
            if (host === 'og.luogu.me') {
                return await handleOgRequest(request, env, ctx);
            }

            if (url.pathname.startsWith('/avatar/') || url.pathname.startsWith('/luogu/')) {
                return await handleImageRequest(request, env, ctx);
            }
            if (
                url.pathname === '/default' ||
                url.pathname.startsWith('/article/') ||
                url.pathname.startsWith('/user/')
            ) {
                return await handleOgRequest(request, env, ctx);
            }

            return new Response('Not Found', { status: 404 });
        } catch (error) {
            console.error(
                JSON.stringify({
                    event: 'edge_worker_unhandled_error',
                    host,
                    path: url.pathname,
                    error: error instanceof Error ? error.message : String(error)
                })
            );
            return new Response('Internal Server Error', { status: 500 });
        }
    }
};
