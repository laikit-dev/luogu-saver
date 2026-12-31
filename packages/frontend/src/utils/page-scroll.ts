export function getPageScrollElement(): HTMLElement {
    return (
        document.querySelector<HTMLElement>(
            '.app-main .n-scrollbar-container, .app-main > .n-layout-scroll-container, .page-scroll-container'
        ) ?? document.documentElement
    );
}
