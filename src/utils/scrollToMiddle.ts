function findScroller(element: HTMLElement): HTMLElement | null {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
    }
    return null;
}

/** Unlike `scrollIntoView`, this moves nothing but the list that the element is in. */
export function scrollToMiddle(element: HTMLElement): void {
    const scroller = findScroller(element);
    if (!scroller) return;
    const box = element.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    scroller.scrollTop += box.top + box.height / 2 - (view.top + view.height / 2);
}
