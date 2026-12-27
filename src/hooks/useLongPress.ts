import { useEffect, useRef } from 'react';
import { LONG_PRESS_MS, TAP_SLOP_PX } from '../mobile/gestures/constants';

/**
 * Tap and long press for a control inside a scrolling list. Scrolling cancels both, and the click
 * that follows a long press is swallowed.
 */
export const useLongPress = (onTap: () => void, onLongPress: () => void) => {
    const timerRef = useRef<number | null>(null);
    const startRef = useRef({ x: 0, y: 0 });
    const didLongPressRef = useRef(false);

    const cancel = () => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = null;
    };
    useEffect(() => cancel, []);

    return {
        onPointerDown: (e: React.PointerEvent) => {
            cancel();
            didLongPressRef.current = false;
            if (!e.isPrimary || e.button !== 0) return;
            startRef.current = { x: e.clientX, y: e.clientY };
            timerRef.current = window.setTimeout(() => {
                timerRef.current = null;
                didLongPressRef.current = true;
                navigator.vibrate?.(12);
                onLongPress();
            }, LONG_PRESS_MS);
        },
        onPointerMove: (e: React.PointerEvent) => {
            const { x, y } = startRef.current;
            if (Math.hypot(e.clientX - x, e.clientY - y) > TAP_SLOP_PX) cancel();
        },
        onPointerUp: cancel,
        onPointerCancel: cancel,
        // Android Chrome opens its own image menu on a long press.
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        onClick: () => {
            if (didLongPressRef.current) {
                didLongPressRef.current = false;
                return;
            }
            onTap();
        },
    };
};
