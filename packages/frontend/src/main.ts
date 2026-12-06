import { createApp } from 'vue';
import './styles/global.css';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/plus-jakarta-sans/wght-italic.css';
import '@fontsource-variable/noto-sans-sc';
import App from './App.vue';
import { initCodeFont } from './composables/useCodeFont.ts';
import { initCodeTheme } from './composables/useCodeTheme.ts';
import { initMotionPreference } from './composables/useMotionPreference.ts';
import { initReadingFont } from './composables/useReadingFont.ts';
import { initSurfaceStyle } from './composables/useSurfaceStyle.ts';
import { initGrayscaleMode } from './composables/useGrayscaleMode.ts';

import router from './routers';
import { installCdnFallbackHandlers } from './utils/cdn-fallback.ts';

initCodeFont();
initCodeTheme();
initMotionPreference();
initReadingFont();
initSurfaceStyle();
initGrayscaleMode();
installCdnFallbackHandlers(router);

const app = createApp(App);
app.use(router);
app.mount('#app');
