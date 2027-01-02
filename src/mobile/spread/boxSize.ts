import { isElementOnSide } from '../../services/templateLayout';
import type { NormalizedRect, PageElement } from '../../types';

export type Dimension = 'width' | 'height';

/** As a share of the page. */
const MIN_SIZE = 0.1;

const isOnOnePage = (element: PageElement) => isElementOnSide(element, 'left') || isElementOnSide(element, 'right');

/** How big an element is and can get, in shares of a page. What is on both pages can use both. */
export function getSizeRange(element: PageElement, dimension: Dimension): { min: number; max: number; value: number } {
    const { x1, y1, x2, y2 } = element.box;
    const value = dimension === 'width' ? (x2 - x1) * 2 : y2 - y1;
    const max = dimension === 'width' && !isOnOnePage(element) ? 2 : 1;
    return { min: Math.min(MIN_SIZE, value), max: Math.max(max, value), value };
}

/** Resizes the stretch from `from` to `to`. The point at `anchor` (0 to 1) stays, unless the result would leave the room. */
function resize([from, to]: [number, number], size: number, anchor: number, [start, end]: [number, number]): [number, number] {
    const wanted = from - (size - (to - from)) * anchor;
    const next = Math.max(start, Math.min(end - size, wanted));
    return [next, next + size];
}

/**
 * Gives an element another width or height, as a share of a page. It grows around its middle, and
 * text away from the edge that it is aligned to.
 */
export function resizeBox(element: PageElement, dimension: Dimension, pageShare: number): NormalizedRect {
    const { box } = element;
    if (dimension === 'height') {
        const [y1, y2] = resize([box.y1, box.y2], pageShare, 0.5, [0, 1]);
        return { ...box, y1, y2 };
    }
    const room: [number, number] = isElementOnSide(element, 'left') ? [0, 0.5] : isElementOnSide(element, 'right') ? [0.5, 1] : [0, 1];
    const anchor = element.type === 'text' ? { left: 0, center: 0.5, right: 1 }[element.content.textAlign] : 0.5;
    const [x1, x2] = resize([box.x1, box.x2], pageShare / 2, anchor, room);
    return { ...box, x1, x2 };
}
