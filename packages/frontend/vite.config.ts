import { defineConfig, loadEnv, type HtmlTagDescriptor, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { realpathSync } from 'fs';
import { resolve } from 'path';

/** Strip legacy .woff and .ttf KaTeX font fallbacks before CSS bundling; modern browsers use .woff2. */
function stripLegacyKatexFonts(): Plugin {
    return {
        name: 'strip-legacy-katex-fonts',
        enforce: 'pre',
        transform(code, id) {
            const normalizedId = id.split('?', 1)[0].replace(/\\/g, '/');
            if (
                !normalizedId.endsWith('katex/dist/katex.min.css') &&
                !normalizedId.endsWith('katex/dist/katex.css')
            ) {
                return null;
            }
            return {
                code: code.replace(
                    /,\s*url\([^)]+\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/g,
                    ''
                ),
                map: null
            };
        }
    };
}

/** Inject preconnect and dns-prefetch hints for external CDN and API origins into index.html. */
function injectPreconnectHints(cdnUrl?: string, apiUrl?: string): Plugin {
    const origins = new Set<string>();
    for (const raw of [cdnUrl, apiUrl]) {
        if (!raw) continue;
        try {
            const parsed = new URL(raw);
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                origins.add(parsed.origin);
            }
        } catch {
            // Skip relative URLs (e.g. default '/' base or same-origin '/api').
        }
    }

    return {
        name: 'inject-preconnect-hints',
        transformIndexHtml: {
            order: 'pre',
            handler(): HtmlTagDescriptor[] {
                const tags: HtmlTagDescriptor[] = [];
                for (const origin of origins) {
                    tags.push(
                        {
                            tag: 'link',
                            attrs: { rel: 'preconnect', href: origin, crossorigin: true },
                            injectTo: 'head-prepend'
                        },
                        {
                            tag: 'link',
                            attrs: { rel: 'dns-prefetch', href: origin },
                            injectTo: 'head-prepend'
                        }
                    );
                }
                return tags;
            }
        }
    };
}

export default defineConfig(({ mode }) => {
    // Normalize symlinked/junction working directories so esbuild and Rollup agree with Vite's
    // `process.cwd()` during dependency optimization and HTML asset emission.
    const realCwd = realpathSync(process.cwd());
    if (realCwd !== process.cwd()) {
        process.chdir(realCwd);
    }

    const env = loadEnv(mode, process.cwd(), '');
    const cdnUrl = env.VITE_CDN_URL || process.env.VITE_CDN_URL;
    const apiUrl = env.VITE_API_URL || process.env.VITE_API_URL;
    return {
        plugins: [stripLegacyKatexFonts(), injectPreconnectHints(cdnUrl, apiUrl), vue()],
        resolve: {
            alias: {
                '@': resolve(__dirname, 'src')
            }
        },
        base: env.VITE_CDN_URL || '/',
        build: {
            // Keep rare small .woff2 subsets out of render-blocking CSS so unicode-range lazy loading works.
            assetsInlineLimit(filePath) {
                if (/\.(?:woff2?|ttf|otf|eot)$/i.test(filePath)) return false;
            },
            rollupOptions: {
                output: {
                    manualChunks(id) {
                        const normalized = id.replace(/\\/g, '/');
                        if (!normalized.includes('/node_modules/')) return;
                        if (/\/node_modules\/(vue|@vue|vue-router)\//.test(normalized)) {
                            return 'vendor-vue';
                        }
                        if (
                            /\/node_modules\/(css-render|@css-render|vooks|seemly|evtd|vdirs)\//.test(
                                normalized
                            )
                        ) {
                            return 'vendor-ui-core';
                        }
                        if (/\/node_modules\/pangu\//.test(normalized)) {
                            return 'vendor-pangu';
                        }
                        if (/\/node_modules\/axios\//.test(normalized)) {
                            return 'vendor-utils';
                        }
                        if (/\/node_modules\/lucide-vue-next\//.test(normalized)) {
                            return 'vendor-icons';
                        }
                        if (
                            /\/node_modules\/(socket\.io-client|engine\.io-client|@socket\.io)\//.test(
                                normalized
                            )
                        ) {
                            return 'vendor-socket';
                        }
                        if (/\/node_modules\/(@codemirror|@lezer)\//.test(normalized)) {
                            return 'vendor-codemirror';
                        }
                    }
                }
            }
        },

        server: {
            allowedHosts: true,
            proxy: {
                '/api': {
                    // 127.0.0.1 (not localhost): the backend binds IPv4 only, and
                    // localhost may resolve to ::1 where an unrelated process can sit.
                    target: 'http://127.0.0.1:3000',
                    changeOrigin: true,
                    ws: true,
                    rewrite: path => path.replace(/^\/api/, '')
                }
            }
        },
        worker: {
            format: 'es'
        }
    };
});
