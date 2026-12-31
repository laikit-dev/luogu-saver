import { getPageScrollElement } from '@/utils/page-scroll.ts';

const SCROLL_STATE_KEY = 'judgementUidSourceScroll';

interface JudgementScrollPosition {
    path: string;
    pageTop: number;
    windowTop: number;
}

export function saveJudgementScroll(event: MouseEvent, path: string) {
    if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
    ) {
        return;
    }

    const position: JudgementScrollPosition = {
        path,
        pageTop: getPageScrollElement().scrollTop,
        windowTop: window.scrollY
    };
    window.history.replaceState({ ...window.history.state, [SCROLL_STATE_KEY]: position }, '');
}

export function readJudgementScroll(path: string): JudgementScrollPosition | undefined {
    const position = window.history.state?.[SCROLL_STATE_KEY];
    if (
        position?.path === path &&
        Number.isFinite(position.pageTop) &&
        Number.isFinite(position.windowTop)
    ) {
        return position;
    }
}

export function restoreJudgementScroll(position: JudgementScrollPosition) {
    getPageScrollElement().scrollTo({ top: position.pageTop, behavior: 'instant' });
    window.scrollTo({ top: position.windowTop, behavior: 'instant' });
}
