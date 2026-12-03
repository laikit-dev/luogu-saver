import { shallowRef } from 'vue';
import type { LinkIconGroup } from '@/utils/enhanced-links';

export interface SvgPrimitive {
    tag: 'path' | 'rect' | 'circle' | 'polygon';
    attrs: Record<string, string>;
}

export interface LinkIconDef {
    viewBox: string;
    fill?: boolean;
    elements: SvgPrimitive[];
}

export const atcoderIconDef = shallowRef<LinkIconDef | null>(null);
let atcoderIconLoadPromise: Promise<LinkIconDef> | null = null;

/**
 * Lazily loads the detailed AtCoder crest SVG definition once on demand and shares it
 * across both reactive Vue components (`LinkIcon.vue`) and imperative Markdown DOM enhancers.
 */
export function loadAtCoderIcon(): Promise<LinkIconDef> {
    if (atcoderIconDef.value) return Promise.resolve(atcoderIconDef.value);
    atcoderIconLoadPromise ??= import('@/utils/atcoder-icon')
        .then(mod => {
            atcoderIconDef.value = mod.ATCODER_ICON_DEF;
            return mod.ATCODER_ICON_DEF;
        })
        .catch(err => {
            atcoderIconLoadPromise = null;
            throw err;
        });
    return atcoderIconLoadPromise;
}

const CODE_ICON_DEF: LinkIconDef = {
    viewBox: '-1 -1 26 26',
    elements: [
        { tag: 'path', attrs: { d: 'm18 16 4-4-4-4' } },
        { tag: 'path', attrs: { d: 'm6 8-4 4 4 4' } },
        { tag: 'path', attrs: { d: 'm14.5 4-5 16' } }
    ]
};

export const LINK_ICON_DEFS: Record<LinkIconGroup, LinkIconDef> = {
    luogu: {
        viewBox: '2 0 20 24',
        fill: true,
        elements: [
            {
                tag: 'path',
                attrs: {
                    d: 'M12.424 0c-.435-.005-.964.138-1.569.65-.967.817-2.554 3.235-3.56 4.38s-2.002 1.65-2.48 2.493c-.477.844-.824 1.598-.385 2.568s2.308 2.592 3.018 3.247.724.566 1.24.68c.517.113 1.38.188 1.857 0 .478-.19.993-.63 1.006-1.133s-.515-1.409-.928-1.887c-.413-.479-1.213-.769-1.549-.983s-.373-.076-.463-.303-.413-.59-.078-1.056c.336-.466 1.38-1.033 2.09-1.738s1.625-1.61 2.167-2.492 1.06-2.064 1.085-2.794C13.901.902 13.603.285 13.1.12a2.2 2.2 0 0 0-.676-.12m-.397 6.936c-.243.008-.443.037-.566.097-.492.24-.48.997-.151 1.515s1.618 1.223 2.124 1.59c.505.366.883.292.908.607.026.316.102.315-.757 1.287-.86.973-3.222 3.371-4.397 4.546-1.175 1.174-1.77 1.503-2.654 2.5S4.259 21.78 3.88 22.563s-.15.997.38 1.212c.531.214 2.11.34 2.804.075.695-.265.822-1.034 1.365-1.666.543-.63.721-.859 1.896-2.122.472-.507 1.242-1.32 1.998-2.118.048.151.126.324.243.525.423.727 1.922 2.219 2.537 3.009s.77 1.33 1.154 1.73c.384.402.55.564 1.152.677.602.112 1.998.188 2.459 0 .461-.189.552-.576.308-1.127-.243-.552-1.346-1.555-1.768-2.182-.423-.627-1.243-2.095-1.845-2.71s-1.025-.776-1.768-.977c-.43-.115-.982-.11-1.444-.034.769-.811 1.564-1.647 2.129-2.246 1.415-1.503 2.88-2.614 3.335-3.56.455-.948-.214-1.492-.606-2.123-.391-.631-1.124-1.363-1.743-1.666-.62-.303-1.151-.1-1.972-.151-.616-.038-1.737-.197-2.467-.173'
                }
            }
        ]
    },
    saver: {
        viewBox: '-2.67 -2.67 37.34 37.34',
        fill: true,
        elements: [
            {
                tag: 'path',
                attrs: {
                    'fill-rule': 'evenodd',
                    'clip-rule': 'evenodd',
                    d: 'M16.5595 0L16.2797 1.9926L16.2788 2.00192L13.3661 21.0724L32 29.8647L31.2365 31.5774L31.0491 32H0L0.275114 30.0093L0.27696 29.999L4.8679 0H16.5595ZM12.0976 29.3917H24.9043L12.9571 23.7544L12.0976 29.3917ZM2.96071 29.3917H9.5062L10.5402 22.6135L4.43321 19.7338L2.96071 29.3917ZM4.84311 17.0527L10.9501 19.9325L13.5951 2.60828H7.04864L4.84311 17.0527Z'
                }
            }
        ]
    },
    article: {
        viewBox: '0 0 24 24',
        elements: [
            {
                tag: 'path',
                attrs: { d: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z' }
            },
            { tag: 'path', attrs: { d: 'M14 2v4a2 2 0 0 0 2 2h4' } },
            { tag: 'path', attrs: { d: 'M10 9H8' } },
            { tag: 'path', attrs: { d: 'M16 13H8' } },
            { tag: 'path', attrs: { d: 'M16 17H8' } }
        ]
    },
    paste: {
        viewBox: '0 0 24 24',
        elements: [
            { tag: 'rect', attrs: { width: '8', height: '4', x: '8', y: '2', rx: '1', ry: '1' } },
            {
                tag: 'path',
                attrs: {
                    d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2'
                }
            }
        ]
    },
    user: {
        viewBox: '0 0 24 24',
        elements: [
            { tag: 'path', attrs: { d: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2' } },
            { tag: 'circle', attrs: { cx: '12', cy: '7', r: '4' } }
        ]
    },
    codeforces: {
        viewBox: '0 -15 147.7 147.7',
        fill: true,
        elements: [
            {
                tag: 'path',
                attrs: {
                    d: 'M30.3,32.7H9c-5,0-9,4.1-9,9v64.7c0,5,4.1,9,9,9h21.3c5,0,9-4.1,9-9V41.7C39.4,36.7,35.3,32.7,30.3,32.7z',
                    fill: '#F8CE52'
                }
            },
            {
                tag: 'path',
                attrs: {
                    d: 'M84.6,0H63.3c-5,0-9,4.1-9,9v97.4c0,5,4.1,9,9,9h21.3c5,0,9-4.1,9-9V9C93.6,4.1,89.6,0,84.6,0z',
                    fill: '#188DCC'
                }
            },
            {
                tag: 'path',
                attrs: {
                    d: 'M138.7,45.1h-21.3c-5,0-9,4.1-9,9v52.3c0,5,4.1,9,9,9h21.3c5,0,9-4.1,9-9V54.1C147.7,49.1,143.7,45.1,138.7,45.1z',
                    fill: '#BA1D25'
                }
            }
        ]
    },
    // Lightweight fallback rendered immediately; the full AtCoder emblem is lazy-loaded on demand.
    atcoder: CODE_ICON_DEF,
    uoj: {
        viewBox: '0 0 24 24',
        fill: true,
        elements: [
            {
                tag: 'path',
                attrs: {
                    d: 'M3.5 0 H14.5 L0 14.5 V3.5 A3.5 3.5 0 0 1 3.5 0 Z',
                    fill: '#FFD400'
                }
            },
            {
                tag: 'path',
                attrs: {
                    d: 'M14.5 0 H20.5 A3.5 3.5 0 0 1 24 3.5 V9.5 L9.5 24 H3.5 A3.5 3.5 0 0 1 0 20.5 V14.5 Z',
                    fill: '#009BE8'
                }
            },
            {
                tag: 'path',
                attrs: {
                    d: 'M24 9.5 V20.5 A3.5 3.5 0 0 1 20.5 24 H9.5 Z',
                    fill: '#4CB500'
                }
            },
            {
                tag: 'path',
                attrs: {
                    d: 'M2.5 9.1 V13.1 A1.9 1.9 0 0 0 6.3 13.1 V9.1',
                    fill: 'none',
                    stroke: '#FFFFFF',
                    'stroke-width': '2',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                    transform: 'rotate(-45 12 12)'
                }
            },
            {
                tag: 'rect',
                attrs: {
                    x: '9.5',
                    y: '9.1',
                    width: '4.4',
                    height: '5.8',
                    rx: '2.2',
                    fill: 'none',
                    stroke: '#FFFFFF',
                    'stroke-width': '2',
                    transform: 'rotate(-45 12 12)'
                }
            },
            {
                tag: 'path',
                attrs: {
                    d: 'M21.2 9.1 V13.0 A1.9 1.9 0 0 1 17.4 13.0',
                    fill: 'none',
                    stroke: '#FFFFFF',
                    'stroke-width': '2',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                    transform: 'rotate(-45 12 12)'
                }
            }
        ]
    },
    qoj: CODE_ICON_DEF,
    loj: CODE_ICON_DEF,
    spoj: CODE_ICON_DEF,
    vjudge: CODE_ICON_DEF,
    hydro: CODE_ICON_DEF,
    external: {
        viewBox: '0 0 24 24',
        elements: [
            { tag: 'path', attrs: { d: 'M15 3h6v6' } },
            { tag: 'path', attrs: { d: 'M10 14 21 3' } },
            {
                tag: 'path',
                attrs: { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }
            }
        ]
    }
};
