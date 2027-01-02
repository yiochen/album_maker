import { useMemo, useRef, useState } from 'react';
import { isTextElement, type PageElement, type Spread } from '../../types';
import type { DragUpdate, GesturePoint } from '../gestures/useCanvasGestures';
import { showToast } from '../toastStore';
import { isPhoto, moveBox, swapPhotos } from './elementEdits';
import { moveGutter, resolveGutterMove, type Gutter, type GutterMove } from './gutters';
import { snapPhoto, type SnapGuides } from './snapping';

type Drag =
    | { kind: 'gutter'; gutter: Gutter; move: GutterMove | null }
    | { kind: 'move'; elementId: string; dx: number; dy: number; guides: SnapGuides }
    | { kind: 'swap'; elementId: string; x: number; y: number; overId: string | null };

interface ElementDragOptions {
    spread: Spread | undefined;
    gutters: Gutter[];
    selectedId: string | null;
    /** On-screen size of the spread in CSS px. */
    spreadSize: { width: number; height: number };
    onElementsChange: (elements: PageElement[]) => void;
    onSelect: (elementId: string) => void;
}

const SNAP_VIBRATION_MS = 8;
const LIFT_VIBRATION_MS = 12;
/** How close a photo has to come to a line to jump to it. */
const SNAP_DISTANCE_PX = 7;

/** Dragging such a photo turns the page, or there would be no place left for that. */
const fillsPage = ({ box }: PageElement) => box.x2 - box.x1 > 0.49 && box.y2 - box.y1 > 0.98;

/** Element IDs under a point, topmost first. */
const elementIdsAt = (x: number, y: number): string[] => (
    document.elementsFromPoint(x, y).flatMap((node) => (node as HTMLElement).dataset.elementId ?? [])
);

/** The elements as this drag leaves them. Returns the same array when nothing moved. */
function applyDrag(elements: PageElement[], current: Drag): PageElement[] {
    if (current.kind === 'gutter') {
        return current.move?.offset ? moveGutter(elements, current.gutter, current.move.offset) : elements;
    }
    if (current.kind === 'move') {
        const { elementId, dx, dy } = current;
        if (dx === 0 && dy === 0) return elements;
        return elements.map((element) => (
            element.id === elementId ? { ...element, box: moveBox(element.box, dx, dy) } : element
        ));
    }
    return elements;
}

/**
 * Drags of things on the page: lines between photos, text, the selected photo, and photos being swapped. The page shows
 * a draft during the drag, which is saved once when the finger lifts.
 */
export const useElementDrag = ({
    spread,
    gutters,
    selectedId,
    spreadSize,
    onElementsChange,
    onSelect,
}: ElementDragOptions) => {
    const [drag, setDrag] = useState<Drag | null>(null);
    const dragRef = useRef<Drag | null>(null);

    const change = (next: Drag | null) => {
        dragRef.current = next;
        setDrag(next);
    };

    const findElement = ({ target, x, y }: GesturePoint): PageElement | undefined => {
        // A gutter lies over the edges of its photos, so a tap there is meant for the photo below.
        const id = target.closest('[data-gutter-id]')
            ? elementIdsAt(x, y)[0]
            : target.closest<HTMLElement>('[data-element-id]')?.dataset.elementId;
        return spread?.elements.find((element) => element.id === id);
    };

    /** Returns false when there is nothing to drag here, so the page can be swiped instead. */
    const start = (point: GesturePoint, isLongPress: boolean): boolean => {
        const element = findElement(point);
        // Text can lie on a line between photos, so it comes first.
        if (element && isTextElement(element) && (isLongPress || element.id === selectedId)) {
            if (isLongPress) {
                navigator.vibrate?.(LIFT_VIBRATION_MS);
                onSelect(element.id);
            }
            change({ kind: 'move', elementId: element.id, dx: 0, dy: 0, guides: {} });
            return true;
        }
        const gutterId = point.target.closest<HTMLElement>('[data-gutter-id]')?.dataset.gutterId;
        const gutter = gutters.find(({ id }) => id === gutterId);
        if (gutter) {
            change({ kind: 'gutter', gutter, move: null });
            return true;
        }
        if (!isLongPress && isPhoto(element) && element.id === selectedId && !fillsPage(element)) {
            change({ kind: 'move', elementId: element.id, dx: 0, dy: 0, guides: {} });
            return true;
        }
        if (isLongPress && isPhoto(element)) {
            navigator.vibrate?.(LIFT_VIBRATION_MS);
            showToast('Drop on another photo to swap them');
            change({ kind: 'swap', elementId: element.id, x: point.x, y: point.y, overId: null });
            return true;
        }
        return false;
    };

    const resolve = (current: Drag, { x, y, dx, dy }: DragUpdate): Drag => {
        if (current.kind === 'gutter') {
            const { gutter } = current;
            const offset = gutter.axis === 'x' ? dx / spreadSize.width : dy / spreadSize.height;
            return { ...current, move: resolveGutterMove(gutter, offset) };
        }
        if (current.kind === 'move') {
            const moved = { ...current, dx: dx / spreadSize.width, dy: dy / spreadSize.height };
            const element = spread?.elements.find(({ id }) => id === current.elementId);
            if (!spread || !isPhoto(element)) return moved;
            const tolerance = { x: SNAP_DISTANCE_PX / spreadSize.width, y: SNAP_DISTANCE_PX / spreadSize.height };
            const box = moveBox(element.box, moved.dx, moved.dy);
            const snap = snapPhoto(element, box, spread.elements, tolerance);
            return { ...current, dx: box.x1 - element.box.x1 + snap.dx, dy: box.y1 - element.box.y1 + snap.dy, guides: snap.guides };
        }
        const overId = elementIdsAt(x, y).find((id) => (
            spread?.elements.some((element) => element.id === id && element.type === 'image')
        ));
        return { ...current, x, y, overId: overId && overId !== current.elementId ? overId : null };
    };

    const move = (update: DragUpdate): boolean => {
        const current = dragRef.current;
        if (!current) return false;
        const next = resolve(current, update);
        const isNewSnap = (next.kind === 'gutter' && current.kind === 'gutter' && next.move?.isSnapped && !current.move?.isSnapped)
            || (next.kind === 'move' && current.kind === 'move' && (['x', 'y'] as const).some((axis) => (
                next.guides[axis] !== undefined && next.guides[axis] !== current.guides[axis]
            )));
        if (isNewSnap) navigator.vibrate?.(SNAP_VIBRATION_MS);
        change(next);
        return true;
    };

    const end = (update: DragUpdate, cancelled: boolean): boolean => {
        const current = dragRef.current;
        if (!current) return false;
        change(null);
        if (cancelled || !spread) return true;
        const last = resolve(current, update);
        if (last.kind === 'swap') {
            if (!last.overId) return true;
            const isFilled = isPhoto(spread.elements.find((element) => element.id === last.overId));
            onElementsChange(swapPhotos(spread.elements, last.elementId, last.overId));
            onSelect(last.overId);
            showToast(isFilled ? 'Photos swapped' : 'Photo moved');
            return true;
        }
        const elements = applyDrag(spread.elements, last);
        if (elements !== spread.elements) onElementsChange(elements);
        return true;
    };

    // The page as it looks during the drag.
    const shownSpread = useMemo(() => {
        if (!drag || !spread) return spread;
        const elements = applyDrag(spread.elements, drag);
        return elements === spread.elements ? spread : { ...spread, elements };
    }, [drag, spread]);

    return { drag, shownSpread, findElement, start, move, end };
};
