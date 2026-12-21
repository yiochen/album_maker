import { useEffect, useRef } from 'react';
import { TAP_SLOP_PX } from './constants';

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

export interface CanvasGestureHandlers {
    onTap?: (point: GesturePoint) => void;
    onDragStart?: (start: GesturePoint) => void;
    onDragMove?: (update: DragUpdate) => void;
    /** `cancelled` means the system took the touch away, so the gesture should be dropped. */
    onDragEnd?: (update: DragUpdate, cancelled: boolean) => void;
}

interface ActiveTouch {
    pointerId: number;
    start: GesturePoint;
    isDragging: boolean;
}

/**
 * Turns pointer events on the canvas area into gestures. The element needs `touch-action: none`,
 * otherwise the browser scrolls or zooms the page and cancels the touch.
 */
export const useCanvasGestures = (stage: HTMLElement | null, handlers: CanvasGestureHandlers) => {
    const handlersRef = useRef(handlers);
    const touchRef = useRef<ActiveTouch | null>(null);

    useEffect(() => {
        handlersRef.current = handlers;
    }, [handlers]);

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

    const toUpdate = (e: React.PointerEvent, touch: ActiveTouch): DragUpdate => ({
        x: e.clientX,
        y: e.clientY,
        target: touch.start.target,
        dx: e.clientX - touch.start.x,
        dy: e.clientY - touch.start.y,
    });

    return {
        onPointerDown: (e: React.PointerEvent) => {
            if (!e.isPrimary || e.button !== 0) return;
            touchRef.current = {
                pointerId: e.pointerId,
                start: { x: e.clientX, y: e.clientY, target: e.target as Element },
                isDragging: false,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
        },
        onPointerMove: (e: React.PointerEvent) => {
            const touch = touchRef.current;
            if (!touch || touch.pointerId !== e.pointerId) return;
            const update = toUpdate(e, touch);
            if (!touch.isDragging) {
                if (Math.hypot(update.dx, update.dy) <= TAP_SLOP_PX) return;
                touch.isDragging = true;
                handlersRef.current.onDragStart?.(touch.start);
            }
            handlersRef.current.onDragMove?.(update);
        },
        onPointerUp: (e: React.PointerEvent) => {
            const touch = touchRef.current;
            if (!touch || touch.pointerId !== e.pointerId) return;
            touchRef.current = null;
            if (touch.isDragging) handlersRef.current.onDragEnd?.(toUpdate(e, touch), false);
            else handlersRef.current.onTap?.(touch.start);
        },
        onPointerCancel: (e: React.PointerEvent) => {
            const touch = touchRef.current;
            if (!touch || touch.pointerId !== e.pointerId) return;
            touchRef.current = null;
            if (touch.isDragging) handlersRef.current.onDragEnd?.(toUpdate(e, touch), true);
        },
    };
};
