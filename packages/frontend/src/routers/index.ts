import { watch } from 'vue';
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { initNavigationHistory } from '@/utils/navigation-history.ts';
import { i18n } from '@/i18n';
const routes: RouteRecordRaw[] = [
    {
        path: '/',
        name: 'home',
        component: () => import('@/views/HomeView.vue'),
        meta: {
            activeMenu: 'home',
            title: '首页'
        }
    }
];

const modules = import.meta.glob('./modules/*.ts', { eager: true });

Object.keys(modules).forEach(key => {
    const mod = modules[key] as { default: RouteRecordRaw[] };
    const modList = mod.default || [];
    routes.push(...modList);
});

routes.push({
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/NotFound.vue'),
    meta: {
        title: '页面不存在'
    }
});

const router = createRouter({
    history: createWebHistory(),
    routes
});

const CANONICAL_ORIGIN = 'https://www.luogu.me';

const ROUTE_TITLE_KEYS: Record<string, string> = {
    home: 'nav.routeTitles.home',
    about: 'nav.routeTitles.about',
    admin: 'nav.routeTitles.admin',
    'admin-review': 'nav.routeTitles.adminReview',
    'admin-site': 'nav.routeTitles.adminSite',
    'admin-users': 'nav.routeTitles.adminUsers',
    'admin-ops': 'nav.routeTitles.adminOps',
    'article-detail': 'nav.routeTitles.article',
    'auth-callback': 'nav.routeTitles.authCallback',
    judgement: 'nav.routeTitles.judgement',
    privacy: 'nav.routeTitles.privacy',
    disclaimer: 'nav.routeTitles.disclaimer',
    deletion: 'nav.routeTitles.deletion',
    'paste-detail': 'nav.routeTitles.paste',
    plaza: 'nav.routeTitles.plaza',
    search: 'nav.routeTitles.search',
    settings: 'nav.routeTitles.settings',
    statistic: 'nav.routeTitles.statistic',
    'user-profile': 'nav.routeTitles.userProfile',
    'workflow-tracker': 'nav.routeTitles.workflowTracker',
    'not-found': 'nav.routeTitles.notFound'
};

function syncDocumentTitle(routeName: unknown, metaTitle: unknown): void {
    if (typeof document === 'undefined') return;
    const siteName = String(i18n.global.t('common.siteName'));
    const titleKey = typeof routeName === 'string' ? ROUTE_TITLE_KEYS[routeName] : undefined;
    const pageTitle = titleKey
        ? String(i18n.global.t(titleKey))
        : typeof metaTitle === 'string'
          ? metaTitle
          : '';
    document.title = pageTitle ? `${pageTitle} - ${siteName}` : siteName;
}

function syncCanonicalLink(path: string): void {
    if (typeof document === 'undefined') return;
    let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
        link = document.createElement('link');
        link.rel = 'canonical';
        document.head.appendChild(link);
    }
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    link.href = `${CANONICAL_ORIGIN}${normalizedPath}`;
}

router.afterEach((to, from) => {
    if (to.path !== from.path || from.matched.length === 0) {
        syncDocumentTitle(to.name, to.meta.title);
        syncCanonicalLink(to.path);
    }
});

watch(
    () => i18n.global.locale.value,
    () => {
        const current = router.currentRoute.value;
        if (current.matched.length > 0) {
            syncDocumentTitle(current.name, current.meta.title);
        }
    }
);
initNavigationHistory(router);

export default router;
