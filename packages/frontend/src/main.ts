import { createApp } from 'vue';
import './styles/global.css';
import App from './App.vue';
import { prefetchArticleById } from './api/article.ts';
import { prefetchPasteById } from './api/paste.ts';
import { initCodeFont } from './composables/useCodeFont.ts';
import { initCodeTheme } from './composables/useCodeTheme.ts';
import { initMotionPreference } from './composables/useMotionPreference.ts';
import { initReadingFont } from './composables/useReadingFont.ts';
import { initSurfaceStyle } from './composables/useSurfaceStyle.ts';
import { initGrayscaleMode } from './composables/useGrayscaleMode.ts';
import { initLocale } from './composables/useLocale.ts';
import { i18n } from './i18n';

import router from './routers';
import { installCdnFallbackHandlers } from './utils/cdn-fallback.ts';

function prefetchInitialContentRoute(): void {
    const pathname = window.location.pathname;
    const articleMatch = pathname.match(/^\/article\/([A-Za-z0-9]{1,8})\/?$/);
    if (articleMatch?.[1]) {
        prefetchArticleById(articleMatch[1]);
        void import('./lib/markdown-renderer.ts')
            .then(mod => mod.warmupMarkdownWorker())
            .catch(() => {});
        return;
    }

    const pasteMatch = pathname.match(/^\/paste\/([A-Za-z0-9]{1,8})\/?$/);
    if (pasteMatch?.[1]) {
        prefetchPasteById(pasteMatch[1]);
        void import('./lib/markdown-renderer.ts')
            .then(mod => mod.warmupMarkdownWorker())
            .catch(() => {});
    }
}

function loadBaseWebFonts(): void {
    void Promise.all([
        import('@fontsource-variable/plus-jakarta-sans'),
        import('@fontsource-variable/plus-jakarta-sans/wght-italic.css'),
        import('@fontsource-variable/noto-sans-sc')
    ]);
}

function scheduleBaseWebFonts(): void {
    if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => loadBaseWebFonts(), { timeout: 1500 });
        return;
    }
    window.setTimeout(loadBaseWebFonts, 0);
}

initCodeFont();
initCodeTheme();
initMotionPreference();
initReadingFont();
initSurfaceStyle();
initGrayscaleMode();
initLocale();
prefetchInitialContentRoute();
installCdnFallbackHandlers(router);

const app = createApp(App);
app.use(i18n);
app.use(router);
app.mount('#app');
delete document.documentElement.dataset.bootTheme;
scheduleBaseWebFonts();
