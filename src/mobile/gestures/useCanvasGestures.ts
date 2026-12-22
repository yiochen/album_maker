import { useEffect, useRef } from 'react';
import { DOUBLE_TAP_DISTANCE_PX, DOUBLE_TAP_MS, LONG_PRESS_MS, TAP_SLOP_PX } from './constants';

export interface GesturePoint {
    /** Viewport position in CSS px. */
    x: number;
    y: number;
    /** What the finger first touched. */
    target: Element;
}

export interface DragUpdate extends GesturePoint {
    /** Travel since the finger touched down, in CSS px. */
    dx: number;
    dy: number;
}

/** Change since the previous update. */
export interface PinchUpdate {
    scaleBy: number;
    dx: number;
    dy: number;
    /** Midpoint between the fingers, in viewport CSS px. */
    x: number;
    y: number;
}

export interface CanvasGestureHandlers {
    /** Fires for the first tap of a double tap too, so single taps respond at once. */
    onTap?: (point: GesturePoint) => void;
    onDoubleTap?: (point: GesturePoint) => void;
    /** Return true to pick something up. The finger then drags it, without an `onDragStart`. */
    onLongPress?: (point: GesturePoint) => boolean;
    onDragStart?: (start: GesturePoint) => void;
    onDragMove?: (update: DragUpdate) => void;
    /** `cancelled` means the gesture should be dropped: the system took the touch, or a second finger landed. */
    onDragEnd?: (update: DragUpdate, cancelled: boolean) => void;
    /** Two fingers. When one lifts, the other carries on as a drag. */
    onPinchMove?: (update: PinchUpdate) => void;
    /** All fingers are up after at least one drag or pinch. */
    onGestureEnd?: () => void;
}

interface Finger {
    start: GesturePoint;
    x: number;
    y: number;
}

/**
 * Turns pointer events on the canvas area into gestures. The element needs `touch-action: none`,
 * otherwise the browser scrolls or zooms the page and cancels the touch.
 */
export const useCanvasGestures = (stage: HTMLElement | null, handlers: CanvasGestureHandlers) => {
    const handlersRef = useRef(handlers);
    const fingersRef = useRef(new Map<number, Finger>());
    /** The finger that taps and drags. Null while pinching. */
    const activeIdRef = useRef<number | null>(null);
    const isDraggingRef = useRef(false);
    /** Whether anything but a tap happened since the first finger touched down. */
    const didMoveRef = useRef(false);
    const lastTapRef = useRef<{ x: number; y: number; time: number } | null>(null);
    const longPressTimerRef = useRef<number | undefined>(undefined);

    useEffect(() => {
        handlersRef.current = handlers;
    }, [handlers]);

    useEffect(() => () => window.clearTimeout(longPressTimerRef.current), []);

    useEffect(() => {
        if (!stage) return;
        // Even with `touch-action: none`, a quick swipe makes Chrome start a fling, and the next tap
        // anywhere only stops that fling: no click is sent. React's touch listeners are passive, so
        // this has to be a native one.
        const preventFling = (e: TouchEvent) => {
            if (e.cancelable) e.preventDefault();
        };
        stage.addEventListener('touchmove', preventFling, { passive: false });
        return () => stage.removeEventListener('touchmove', preventFling);
    }, [stage]);

    const toUpdate = ({ start, x, y }: Finger): DragUpdate => ({
        x,
        y,
        target: start.target,
        dx: x - start.x,
        dy: y - start.y,
    });

    const endDrag = (finger: Finger, cancelled: boolean) => {
        if (!isDraggingRef.current) return;
        isDraggingRef.current = false;
        handlersRef.current.onDragEnd?.(toUpdate(finger), cancelled);
    };

    const tap = (point: GesturePoint, time: number) => {
        const last = lastTapRef.current;
        const isDouble = last !== null
            && time - last.time < DOUBLE_TAP_MS
            && Math.hypot(point.x - last.x, point.y - last.y) < DOUBLE_TAP_DISTANCE_PX;
        lastTapRef.current = isDouble ? null : { x: point.x, y: point.y, time };
        if (isDouble && handlersRef.current.onDoubleTap) handlersRef.current.onDoubleTap(point);
        else handlersRef.current.onTap?.(point);
    };

    const lift = (e: React.PointerEvent, cancelled: boolean) => {
        const fingers = fingersRef.current;
        const finger = fingers.get(e.pointerId);
        if (!finger) return;
        fingers.delete(e.pointerId);
        window.clearTimeout(longPressTimerRef.current);

        if (activeIdRef.current === e.pointerId) {
            activeIdRef.current = null;
            if (isDraggingRef.current) endDrag(finger, cancelled);
            else if (!cancelled && !didMoveRef.current) tap(finger.start, e.timeStamp);
        }
        if (fingers.size === 1) {
            const [[id, remaining]] = fingers;
            remaining.start = { ...remaining.start, x: remaining.x, y: remaining.y };
            activeIdRef.current = id;
            isDraggingRef.current = true;
            handlersRef.current.onDragStart?.(remaining.start);
        }
        if (fingers.size === 0 && didMoveRef.current) {
            didMoveRef.current = false;
            handlersRef.current.onGestureEnd?.();
        }
    };

    return {
        onPointerDown: (e: React.PointerEvent) => {
            if (e.button !== 0) return;
            const fingers = fingersRef.current;
            // A lift can go missing, for example when the element is replaced under the finger.
            if (e.isPrimary) {
                fingers.clear();
                isDraggingRef.current = false;
                didMoveRef.current = false;
            }
            window.clearTimeout(longPressTimerRef.current);
            e.currentTarget.setPointerCapture(e.pointerId);
            const point = { x: e.clientX, y: e.clientY };
            fingers.set(e.pointerId, { ...point, start: { ...point, target: e.target as Element } });

            if (fingers.size === 1) {
                activeIdRef.current = e.pointerId;
                const { start } = fingers.get(e.pointerId)!;
                longPressTimerRef.current = window.setTimeout(() => {
                    if (!handlersRef.current.onLongPress?.(start)) return;
                    isDraggingRef.current = true;
                    didMoveRef.current = true;
                }, LONG_PRESS_MS);
                return;
            }
            const active = activeIdRef.current === null ? undefined : fingers.get(activeIdRef.current);
            activeIdRef.current = null;
            didMoveRef.current = true;
            if (active) endDrag(active, true);
        },
        onPointerMove: (e: React.PointerEvent) => {
            const fingers = fingersRef.current;
            const finger = fingers.get(e.pointerId);
            if (!finger) return;

            if (fingers.size === 2) {
                const other = [...fingers.values()].find((candidate) => candidate !== finger)!;
                const before = Math.hypot(finger.x - other.x, finger.y - other.y);
                const dx = (e.clientX - finger.x) / 2;
                const dy = (e.clientY - finger.y) / 2;
                finger.x = e.clientX;
                finger.y = e.clientY;
                const after = Math.hypot(finger.x - other.x, finger.y - other.y);
                handlersRef.current.onPinchMove?.({
                    scaleBy: before > 0 ? after / before : 1,
                    dx,
                    dy,
                    x: (finger.x + other.x) / 2,
                    y: (finger.y + other.y) / 2,
                });
                return;
            }

            finger.x = e.clientX;
            finger.y = e.clientY;
            if (activeIdRef.current !== e.pointerId) return;
            const update = toUpdate(finger);
            if (!isDraggingRef.current) {
                if (Math.hypot(update.dx, update.dy) <= TAP_SLOP_PX) return;
                window.clearTimeout(longPressTimerRef.current);
                isDraggingRef.current = true;
                didMoveRef.current = true;
                handlersRef.current.onDragStart?.(finger.start);
            }
            handlersRef.current.onDragMove?.(update);
        },
        onPointerUp: (e: React.PointerEvent) => lift(e, false),
        onPointerCancel: (e: React.PointerEvent) => lift(e, true),
        // Chrome's own long press would take the touch away.
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        // The mouse events that follow a tap must not take the focus from a field the tap opened.
        onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    };
};
