import { useEffect, useRef } from 'react';
import {
    DOUBLE_TAP_DISTANCE_PX,
    DOUBLE_TAP_MS,
    LONG_PRESS_MS,
    MULTI_TAP_MS,
    MULTI_TAP_SLOP_PX,
    TAP_SLOP_PX,
} from './constants';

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
    /** Two or more fingers tapped at the same time. */
    onMultiTap?: (fingerCount: number) => void;
}

interface Finger {
    start: GesturePoint;
    x: number;
    y: number;
}

/** Distance between two fingers, and their midpoint. */
interface Pinch {
    gap: number;
    x: number;
    y: number;
}

const measurePinch = (fingers: Map<number, Finger>): Pinch => {
    const [first, second] = [...fingers.values()];
    return {
        gap: Math.hypot(first.x - second.x, first.y - second.y),
        x: (first.x + second.x) / 2,
        y: (first.y + second.y) / 2,
    };
};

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
    /** Whether a drag or pinch happened since the first finger touched down. */
    const didMoveRef = useRef(false);
    /** The pinch as last reported, or as it was when the second finger landed. Null without two fingers. */
    const pinchRef = useRef<Pinch | null>(null);
    /** False until the fingers have clearly moved, because two fingers can also tap. */
    const isPinchingRef = useRef(false);
    /** The fingers of the current touch, from the first one landing to the last one lifting. */
    const touchRef = useRef({ startTime: 0, maxFingers: 0 });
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
            else if (!cancelled && !didMoveRef.current && touchRef.current.maxFingers === 1) {
                tap(finger.start, e.timeStamp);
            }
        }
        if (fingers.size === 1 && isPinchingRef.current) {
            const [[id, remaining]] = fingers;
            remaining.start = { ...remaining.start, x: remaining.x, y: remaining.y };
            activeIdRef.current = id;
            isDraggingRef.current = true;
            handlersRef.current.onDragStart?.(remaining.start);
        }
        pinchRef.current = fingers.size === 2 ? measurePinch(fingers) : null;
        isPinchingRef.current = false;
        if (cancelled) touchRef.current.startTime = -Infinity;
        if (fingers.size > 0) return;

        const { startTime, maxFingers } = touchRef.current;
        if (didMoveRef.current) {
            didMoveRef.current = false;
            handlersRef.current.onGestureEnd?.();
        } else if (maxFingers > 1 && e.timeStamp - startTime < MULTI_TAP_MS) {
            handlersRef.current.onMultiTap?.(maxFingers);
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
                isPinchingRef.current = false;
                touchRef.current = { startTime: e.timeStamp, maxFingers: 0 };
            }
            window.clearTimeout(longPressTimerRef.current);
            e.currentTarget.setPointerCapture(e.pointerId);
            const point = { x: e.clientX, y: e.clientY };
            fingers.set(e.pointerId, { ...point, start: { ...point, target: e.target as Element } });
            touchRef.current.maxFingers = Math.max(touchRef.current.maxFingers, fingers.size);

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
            pinchRef.current = fingers.size === 2 ? measurePinch(fingers) : null;
            isPinchingRef.current = false;
            if (active) endDrag(active, true);
        },
        onPointerMove: (e: React.PointerEvent) => {
            const fingers = fingersRef.current;
            const finger = fingers.get(e.pointerId);
            if (!finger) return;

            if (fingers.size > 1) {
                finger.x = e.clientX;
                finger.y = e.clientY;
                const travel = Math.hypot(finger.x - finger.start.x, finger.y - finger.start.y);
                if (!isPinchingRef.current && travel <= MULTI_TAP_SLOP_PX) return;
                didMoveRef.current = true;
                const before = pinchRef.current;
                if (!before) return;
                isPinchingRef.current = true;
                const after = measurePinch(fingers);
                pinchRef.current = after;
                handlersRef.current.onPinchMove?.({
                    scaleBy: before.gap > 0 ? after.gap / before.gap : 1,
                    dx: after.x - before.x,
                    dy: after.y - before.y,
                    x: after.x,
                    y: after.y,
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
