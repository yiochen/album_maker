import { isImageElement, type PageElement, type Spread, type TextPageElement } from '../types';
import { photoKey } from './importedPhotos';
import { DEFAULT_PAGE_BACKGROUND, getPageBackgrounds } from './pageBackground';

/*
 * An album stores spreads. To add, remove or move single pages, the spreads are taken apart into
 * pages and paired again. A page keeps everything on it, but may end up on the other side.
 */

export type PageSide = 'left' | 'right';

/** Permanent ID of a page. It stays the same when the page moves or changes sides. */
export const getPageId = (spread: Pick<Spread, 'id' | 'pageIds'>, side: PageSide): string => (
    spread.pageIds?.[side] ?? `${spread.id}:${side}`
);

/** One page of a spread. */
export interface LogicalPage {
    id: string;
    elements: PageElement[];
    side: PageSide;
    background?: string;
    /** The spread it was taken from. Copies of pages have none. */
    spread?: Spread;
}

const TOLERANCE = 1e-6;

/** Elements across the fold belong to the page with their centre. */
const getOwnerSide = ({ box }: PageElement): PageSide => (box.x1 + box.x2 < 1 ? 'left' : 'right');

/**
 * Turned parts of a designed layout are on the page with their centre. Their box is stored as it is
 * before turning, so that of a line of text along a page's edge can start on the other page.
 */
export const isOnPageByCentre = ({ layoutSlot, rotation }: PageElement): boolean => !!layoutSlot && !!rotation;

const reachesOverFold = (element: PageElement, side: PageSide): boolean => (
    !isOnPageByCentre(element)
    && (side === 'left' ? element.box.x2 > 0.5 + TOLERANCE : element.box.x1 < 0.5 - TOLERANCE)
);

/** Takes spreads apart into two pages each. */
export function extractPages(spreads: Spread[]): LogicalPage[] {
    return spreads.flatMap((spread) => {
        const backgrounds = getPageBackgrounds(spread);
        return (['left', 'right'] as const).map((side) => ({
            id: getPageId(spread, side),
            elements: spread.elements.filter((element) => getOwnerSide(element) === side),
            side,
            background: backgrounds[side] ?? undefined,
            spread,
        }));
    });
}

/** Text has a fixed size in points, so all its measures shrink together and its lines stay the same. */
function shrinkText(element: TextPageElement, factor: number): TextPageElement {
    const { content } = element;
    const { defaultStyle } = content;
    return {
        ...element,
        content: {
            ...content,
            defaultStyle: { ...defaultStyle, fontSize: defaultStyle.fontSize * factor },
            runs: content.runs.map((run) => ({
                ...run,
                ...(run.style?.fontSize !== undefined && { style: { ...run.style, fontSize: run.style.fontSize * factor } }),
                ...(run.x !== undefined && { x: run.x * factor }),
                ...(run.baselineY !== undefined && { baselineY: run.baselineY * factor }),
            })),
        },
    };
}

/** Moves an element that reaches over the fold onto its page. Wider ones are made to fit: photos are cropped, others shrink. */
function fitToPage(element: PageElement, side: PageSide): PageElement {
    if (!reachesOverFold(element, side)) return element;
    const { box } = element;
    const width = box.x2 - box.x1;
    if (width <= 0.5) {
        const dx = 0.5 - (side === 'left' ? box.x2 : box.x1);
        return { ...element, box: { ...box, x1: box.x1 + dx, x2: box.x2 + dx } };
    }
    const [x1, x2] = side === 'left' ? [0, 0.5] : [0.5, 1];
    if (element.type === 'image') return { ...element, box: { ...box, x1, x2 } };

    const factor = 0.5 / width;
    const centreY = (box.y1 + box.y2) / 2;
    const halfHeight = ((box.y2 - box.y1) * factor) / 2;
    const fitted = { x1, x2, y1: centreY - halfHeight, y2: centreY + halfHeight };
    return { ...(element.type === 'text' ? shrinkText(element, factor) : element), box: fitted };
}

/** A page's elements for one side of a spread that it shares with another page than before. */
function placePage(page: LogicalPage, side: PageSide): PageElement[] {
    const dx = side === page.side ? 0 : side === 'right' ? 0.5 : -0.5;
    return page.elements.map((element) => {
        const fitted = fitToPage(element, page.side);
        const { box } = fitted;
        // What hung over the outer edge can reach over the fold on the other side.
        return dx === 0 ? fitted : fitToPage({ ...fitted, box: { ...box, x1: box.x1 + dx, x2: box.x2 + dx } }, side);
    });
}

const isIntact = (left: LogicalPage, right: LogicalPage): boolean => (
    !!left.spread && left.spread === right.spread && left.side === 'left' && right.side === 'right'
);

/** Pairs pages into spreads. Spreads whose two pages stay together are not changed. */
export function pairPagesIntoSpreads(pages: LogicalPage[]): Spread[] {
    const spreads: Spread[] = [];
    for (let i = 0; i < pages.length; i += 2) {
        const left = pages[i];
        const right: LogicalPage = pages[i + 1] ?? { id: crypto.randomUUID(), elements: [], side: 'right', background: left.background };
        if (left.spread && isIntact(left, right)) {
            spreads.push(left.spread);
            continue;
        }
        const hasOneBackground = left.background === right.background;
        spreads.push({
            id: crypto.randomUUID(),
            versionId: crypto.randomUUID(),
            pageIds: { left: left.id, right: right.id },
            elements: [...placePage(left, 'left'), ...placePage(right, 'right')],
            ...(left.background && { background: left.background }),
            ...(!hasOneBackground && { rightBackground: right.background ?? DEFAULT_PAGE_BACKGROUND }),
        });
    }
    return spreads;
}

/** An album has an even number of pages. A blank last page is dropped before a second one is added. */
function dropSpareLastPage(pages: LogicalPage[]): LogicalPage[] {
    const isSpare = pages.length > 1 && pages.length % 2 === 1 && pages[pages.length - 1].elements.length === 0;
    return isSpare ? pages.slice(0, -1) : pages;
}

/** Adds a blank page, so that it gets the 0-based index `atIndex`. All later pages change sides. */
export function insertBlankPage(spreads: Spread[], atIndex: number): Spread[] {
    const pages = extractPages(spreads);
    const neighbour = pages[atIndex % 2 === 1 ? atIndex - 1 : atIndex];
    const blank: LogicalPage = { id: crypto.randomUUID(), elements: [], side: 'left', background: neighbour?.background };
    const next = [...pages.slice(0, atIndex), blank, ...pages.slice(atIndex)];
    // The new page itself, and a blank page right after it, have to stay: otherwise nothing would change.
    return pairPagesIntoSpreads(atIndex < pages.length - 1 ? dropSpareLastPage(next) : next);
}

/** Puts `pages` in the place of `count` pages from the 0-based `index` on. With no pages to replace, they are added there. */
export function replacePages(spreads: Spread[], index: number, count: number, pages: LogicalPage[]): Spread[] {
    const next = extractPages(spreads);
    next.splice(index, count, ...pages);
    return pairPagesIntoSpreads(dropSpareLastPage(next));
}

/** Two pages trade places, with everything on them. All others stay where they are. */
export function swapPages(spreads: Spread[], first: number, second: number): Spread[] {
    const pages = extractPages(spreads);
    if (!pages[first] || !pages[second]) return spreads;
    [pages[first], pages[second]] = [pages[second], pages[first]];
    return pairPagesIntoSpreads(pages);
}

export function swapSpreads(spreads: Spread[], first: number, second: number): Spread[] {
    if (!spreads[first] || !spreads[second]) return spreads;
    const next = [...spreads];
    [next[first], next[second]] = [next[second], next[first]];
    return next;
}

/** The 0-based indexes of the pages that each photo is on, by `photoKey`. */
export function getPhotoPages(spreads: Spread[]): Map<string, number[]> {
    const pages = new Map<string, number[]>();
    extractPages(spreads).forEach(({ elements }, index) => {
        const keys = elements.flatMap((element) => (isImageElement(element) && !element.content.isPlaceholder ? [photoKey(element.content)] : []));
        for (const key of new Set(keys)) pages.set(key, [...(pages.get(key) ?? []), index]);
    });
    return pages;
}

/** Removes the pages with these 0-based indexes. Later pages move up and may change sides. */
export function removePages(spreads: Spread[], indexes: ReadonlySet<number>): Spread[] {
    const remaining = extractPages(spreads).filter((_, index) => !indexes.has(index));
    return remaining.length === 0 ? spreads : pairPagesIntoSpreads(dropSpareLastPage(remaining));
}

/** Whether removing the page changes anything. A blank last page only fills up its spread. */
export function canRemovePage(spreads: Spread[], index: number): boolean {
    const pages = extractPages(spreads);
    if (pages[index]?.elements.length) return true;
    if (index === pages.length - 1) return pages.length > 2 && pages[index - 1].elements.length === 0;
    return pages.slice(index + 1).some(({ elements }) => elements.length > 0) || pages.length > 2;
}

/** How many elements across the fold have to be fitted onto one page, going from `before` to `after`. */
export function countFittedElements(before: Spread[], after: Spread[]): number {
    const kept = new Set(after);
    const remainingIds = new Set(after.flatMap(({ elements }) => elements.map(({ id }) => id)));
    return before.filter((spread) => !kept.has(spread))
        .flatMap(({ elements }) => elements)
        .filter((element) => remainingIds.has(element.id) && reachesOverFold(element, getOwnerSide(element)))
        .length;
}
