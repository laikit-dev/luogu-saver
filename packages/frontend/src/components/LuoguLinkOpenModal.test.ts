import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSSRApp, defineComponent, h, type PropType, type SlotsType } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { setup as setupCssSsr } from '@css-render/vue3-ssr';

const memoryStorage = vi.hoisted(() => {
    const store = new Map<string, string>();
    const storage: Storage = {
        get length() {
            return store.size;
        },
        clear() {
            store.clear();
        },
        getItem(key: string) {
            return store.get(key) ?? null;
        },
        key(index: number) {
            return [...store.keys()][index] ?? null;
        },
        removeItem(key: string) {
            store.delete(key);
        },
        setItem(key: string, value: string) {
            store.set(key, value);
        }
    };
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: storage
    });
    return storage;
});

vi.mock('naive-ui', async () => {
    const actual = await vi.importActual<typeof import('naive-ui')>('naive-ui');
    const NModalStub = defineComponent({
        name: 'NModal',
        props: {
            show: {
                type: Boolean as PropType<boolean>,
                default: false
            }
        },
        slots: Object as SlotsType<{ default?: () => unknown }>,
        setup(_props, { slots }) {
            return () => slots.default?.();
        }
    });
    return {
        ...actual,
        NModal: NModalStub
    };
});

import LuoguLinkOpenModal from './LuoguLinkOpenModal.vue';
import { i18n } from '@/i18n';
import {
    isPlainLeftClick,
    openLuoguContentLink,
    useLuoguLinkOpenPreference
} from '@/composables/useLuoguLinkOpenPreference';

async function renderModalMarkup() {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/article/:id', component: { render: () => null } }]
    });
    openLuoguContentLink(
        {
            kind: 'article',
            id: 'abcd1234',
            inSitePath: '/article/abcd1234',
            externalHref: 'https://www.luogu.com.cn/article/abcd1234',
            title: '测试文章'
        },
        router
    );
    const app = createSSRApp({ render: () => h(LuoguLinkOpenModal) });
    app.use(router);
    app.use(i18n);
    setupCssSsr(app);
    return renderToString(app);
}

describe('LuoguLinkOpenModal', () => {
    afterEach(() => {
        const { mode, closePrompt } = useLuoguLinkOpenPreference();
        closePrompt();
        mode.value = 'ask';
        memoryStorage.clear();
    });

    it('renders both modal actions as native <a> links with proper href/target/rel', async () => {
        const markup = await renderModalMarkup();

        const externalMatch = markup.match(/<a\b(?:(?!<\/a>)[\s\S])*?打开洛谷原站[\s\S]*?<\/a>/);
        expect(externalMatch).not.toBeNull();
        expect(externalMatch![0]).toContain('href="https://www.luogu.com.cn/article/abcd1234"');
        expect(externalMatch![0]).toContain('target="_blank"');
        expect(externalMatch![0]).toContain('rel="noopener noreferrer"');

        const saverMatch = markup.match(/<a\b(?:(?!<\/a>)[\s\S])*?从保存站查看[\s\S]*?<\/a>/);
        expect(saverMatch).not.toBeNull();
        expect(saverMatch![0]).toContain('href="/article/abcd1234"');
        expect(saverMatch![0]).not.toContain('target="_blank"');
    });

    it('detects plain left-clicks separately from modified or middle clicks', () => {
        const base = {
            defaultPrevented: false,
            button: 0,
            metaKey: false,
            ctrlKey: false,
            shiftKey: false,
            altKey: false
        };

        expect(isPlainLeftClick(base)).toBe(true);
        expect(isPlainLeftClick({ ...base, ctrlKey: true })).toBe(false);
        expect(isPlainLeftClick({ ...base, metaKey: true })).toBe(false);
        expect(isPlainLeftClick({ ...base, shiftKey: true })).toBe(false);
        expect(isPlainLeftClick({ ...base, altKey: true })).toBe(false);
        expect(isPlainLeftClick({ ...base, button: 1 })).toBe(false);
        expect(isPlainLeftClick({ ...base, defaultPrevented: true })).toBe(false);
    });
});
