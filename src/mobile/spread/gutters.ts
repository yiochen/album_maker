import { albumLengthToInches, isElementOnSide, type PageSide } from '../../services/templateLayout';
import { isImageElement, type AlbumSettings, type PageElement } from '../../types';

/** Frames count as neighbours up to this far apart. Covers the gaps of all built-in layouts. */
const MAX_GAP_INCHES = 0.25;
/** How far two frames must run alongside each other to be neighbours. */
const MIN_SHARED_LENGTH_INCHES = 0.25;
const MIN_FRAME_INCHES = 0.5;
const SNAP_TOLERANCE = 0.025;
const SNAP_POINTS = [
    { ratio: 1 / 3, label: '⅓' },
    { ratio: 1 / 2, label: '½' },
    { ratio: 2 / 3, label: '⅔' },
];

/** The axis that frames are resized along. A gutter on the `x` axis is a vertical line. */
export type GutterAxis = 'x' | 'y';

/** A line where the edges of neighbouring frames meet. Positions are normalized to the spread. */
export interface Gutter {
    id: string;
    axis: GutterAxis;
    /** Frames that end at the line. They grow when it moves right or down. */
    beforeIds: string[];
    /** Frames that start at the line. They shrink when it moves right or down. */
    afterIds: string[];
    /** Middle of the gap. */
    position: number;
    /** Where the line runs, along the other axis. */
    from: number;
    to: number;
    /** Outer edges of the frames on both sides, along `axis`. */
    spanStart: number;
    spanEnd: number;
    gap: number;
    minOffset: number;
    maxOffset: number;
}

interface Frame {
    id: string;
    start: number;
    end: number;
    crossStart: number;
    crossEnd: number;
}

const START = { x: 'x1', y: 'y1' } as const;
const END = { x: 'x2', y: 'y2' } as const;

function findGuttersAlong(axis: GutterAxis, elements: PageElement[], inchesPerUnit: { x: number; y: number }): Gutter[] {
    const cross = axis === 'x' ? 'y' : 'x';
    const frames: Frame[] = elements.map(({ id, box }) => ({
        id,
        start: box[START[axis]],
        end: box[END[axis]],
        crossStart: box[START[cross]],
        crossEnd: box[END[cross]],
    }));
    const maxGap = MAX_GAP_INCHES / inchesPerUnit[axis];
    const minShared = MIN_SHARED_LENGTH_INCHES / inchesPerUnit[cross];
    const roundingError = 1e-6;

    // Frames that share a neighbour have to move together, or they would overlap or leave a hole.
    let groups: { before: Set<Frame>; after: Set<Frame> }[] = [];
    for (const before of frames) {
        for (const after of frames) {
            const gap = after.start - before.end;
            const shared = Math.min(before.crossEnd, after.crossEnd) - Math.max(before.crossStart, after.crossStart);
            if (before === after || gap < -roundingError || gap > maxGap || shared < minShared) continue;
            const touching = groups.filter((group) => group.before.has(before) || group.after.has(after));
            groups = groups.filter((group) => !touching.includes(group));
            groups.push({
                before: new Set([before, ...touching.flatMap((group) => [...group.before])]),
                after: new Set([after, ...touching.flatMap((group) => [...group.after])]),
            });
        }
    }

    return groups.map((group) => {
        const before = [...group.before];
        const after = [...group.after];
        const beforeEnd = Math.max(...before.map((frame) => frame.end));
        const afterStart = Math.min(...after.map((frame) => frame.start));
        const minSize = MIN_FRAME_INCHES / inchesPerUnit[axis];
        const smallest = (side: Frame[]) => Math.min(...side.map((frame) => frame.end - frame.start));
        return {
            id: `${axis}:${[...before, ...after].map((frame) => frame.id).sort().join('+')}`,
            axis,
            beforeIds: before.map((frame) => frame.id),
            afterIds: after.map((frame) => frame.id),
            position: (beforeEnd + afterStart) / 2,
            from: Math.max(
                Math.min(...before.map((frame) => frame.crossStart)),
                Math.min(...after.map((frame) => frame.crossStart)),
            ),
            to: Math.min(
                Math.max(...before.map((frame) => frame.crossEnd)),
                Math.max(...after.map((frame) => frame.crossEnd)),
            ),
            spanStart: Math.min(...before.map((frame) => frame.start)),
            spanEnd: Math.max(...after.map((frame) => frame.end)),
            gap: afterStart - beforeEnd,
            minOffset: Math.min(0, minSize - smallest(before)),
            maxOffset: Math.max(0, smallest(after) - minSize),
        };
    });
}

/** Lines between neighbouring photo frames of one page. Rotated frames have no straight edge to share. */
export function findGutters(elements: PageElement[], side: PageSide, settings: AlbumSettings): Gutter[] {
    const frames = elements.filter((element) => (
        isImageElement(element) && !element.rotation && isElementOnSide(element, side)
    ));
    const inchesPerUnit = {
        x: albumLengthToInches(settings.pageWidth, settings.unit) * 2,
        y: albumLengthToInches(settings.pageHeight, settings.unit),
    };
    return [...findGuttersAlong('x', frames, inchesPerUnit), ...findGuttersAlong('y', frames, inchesPerUnit)];
}

export interface GutterMove {
    /** How far the line moves, normalized, after limits and snapping. */
    offset: number;
    isSnapped: boolean;
    /** Share of the room taken by the frames before the line: "½" or "43%". */
    label: string;
}

/** Turns a wanted offset into an allowed one, and snaps it to thirds and the middle. */
export function resolveGutterMove(gutter: Gutter, wantedOffset: number): GutterMove {
    const { spanStart, spanEnd, gap, position, minOffset, maxOffset } = gutter;
    const room = spanEnd - spanStart - gap;
    const beforeSize = position - gap / 2 - spanStart;
    const isAllowed = (offset: number) => offset >= minOffset && offset <= maxOffset;

    const limited = Math.min(maxOffset, Math.max(minOffset, wantedOffset));
    const ratio = (beforeSize + limited) / room;
    for (const point of SNAP_POINTS) {
        const offset = point.ratio * room - beforeSize;
        if (Math.abs(ratio - point.ratio) <= SNAP_TOLERANCE && isAllowed(offset)) {
            return { offset, isSnapped: true, label: point.label };
        }
    }
    return { offset: limited, isSnapped: false, label: `${Math.round(ratio * 100)}%` };
}

/** Moves the line, resizing every frame that touches it. */
export function moveGutter(elements: PageElement[], gutter: Gutter, offset: number): PageElement[] {
    const { axis, beforeIds, afterIds } = gutter;
    return elements.map((element) => {
        const edge = beforeIds.includes(element.id) ? END[axis] : afterIds.includes(element.id) ? START[axis] : null;
        return edge ? { ...element, box: { ...element.box, [edge]: element.box[edge] + offset } } : element;
    });
}
