import { isImageElement, type NormalizedRect, type PageElement } from '../../types';

/** Lines that a dragged photo is lined up with, in shares of the spread. */
export interface SnapGuides {
    x?: number;
    y?: number;
}

/** What lines up with what: edges with edges, and middles with middles. */
interface Lines {
    edges: number[];
    middles: number[];
}

const SPREAD_X: Lines = { edges: [0, 0.5, 1], middles: [0.25, 0.5, 0.75] };
const SPREAD_Y: Lines = { edges: [0, 1], middles: [0.5] };

function findSnap(from: number, to: number, hasStraightEdges: boolean, lines: Lines, tolerance: number): { offset: number; line: number } | null {
    const middle = (from + to) / 2;
    const snaps = [
        ...lines.middles.map((line) => ({ offset: line - middle, line })),
        ...(hasStraightEdges ? lines.edges.flatMap((line) => [{ offset: line - from, line }, { offset: line - to, line }]) : []),
    ];
    const [closest] = snaps.sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset));
    return closest && Math.abs(closest.offset) <= tolerance ? closest : null;
}

/** Lines a moved photo up with the pages and the other photos. `tolerance` is how far it may jump for that. */
export function snapPhoto(
    photo: PageElement,
    box: NormalizedRect,
    elements: PageElement[],
    tolerance: { x: number; y: number },
): { dx: number; dy: number; guides: SnapGuides } {
    const others = elements.filter((element) => element.id !== photo.id && isImageElement(element) && !element.rotation);
    const withOthers = (lines: Lines, getStretch: (other: NormalizedRect) => [number, number]): Lines => {
        const stretches = others.map((other) => getStretch(other.box));
        return {
            edges: [...lines.edges, ...stretches.flat()],
            middles: [...lines.middles, ...stretches.map(([from, to]) => (from + to) / 2)],
        };
    };
    const x = findSnap(box.x1, box.x2, !photo.rotation, withOthers(SPREAD_X, ({ x1, x2 }) => [x1, x2]), tolerance.x);
    const y = findSnap(box.y1, box.y2, !photo.rotation, withOthers(SPREAD_Y, ({ y1, y2 }) => [y1, y2]), tolerance.y);
    return { dx: x?.offset ?? 0, dy: y?.offset ?? 0, guides: { x: x?.line, y: y?.line } };
}
