import { useEffect, useRef, useState } from 'react';
import type { Insertion } from './viewLayout';

/** Time the finger has to rest before letting go adds something. */
export const HOLD_MS = 500;
const MIN_TRAVEL_PX = 40;
/** A finger that rests still moves a little, and a bit more when it lifts. */
const REST_SLOP_PX = 10;
const READY_SLOP_PX = 20;

export type HoldPhase = 'holding' | 'ready' | 'full';

interface Hold {
    insertion: Insertion;
    phase: HoldPhase;
    /** Counts the rests, so that the marker starts anew each time. */
    attempt: number;
}

interface HoldUpdate {
    /** What the swipe goes towards. */
    insertion: Insertion;
    hasRoom: boolean;
    /** Travel since the touch began, in CSS px. */
    dx: number;
    dy: number;
}

/** Swipe a bit, rest, and let go to add a spread or page on that side. Swiping on cancels it. */
export const useHoldToAdd = () => {
    const [hold, setHold] = useState<Hold | null>(null);
    // Touches arrive faster than renders.
    const latestRef = useRef<Hold | null>(null);
    const restRef = useRef({ dx: 0, dy: 0 });
    const attemptRef = useRef(0);
    const timerRef = useRef<number | undefined>(undefined);

    useEffect(() => () => window.clearTimeout(timerRef.current), []);

    const change = (next: Hold | null) => {
        latestRef.current = next;
        setHold(next);
    };

    const clear = () => {
        window.clearTimeout(timerRef.current);
        if (latestRef.current) change(null);
    };

    const update = ({ insertion, hasRoom, dx, dy }: HoldUpdate) => {
        if (Math.abs(dx) < MIN_TRAVEL_PX || Math.abs(dx) < Math.abs(dy)) {
            clear();
            return;
        }
        const latest = latestRef.current;
        const slop = latest?.phase === 'ready' ? READY_SLOP_PX : REST_SLOP_PX;
        if (latest && Math.hypot(dx - restRef.current.dx, dy - restRef.current.dy) <= slop) return;

        window.clearTimeout(timerRef.current);
        restRef.current = { dx, dy };
        const attempt = ++attemptRef.current;
        change({ insertion, phase: hasRoom ? 'holding' : 'full', attempt });
        if (!hasRoom) return;
        timerRef.current = window.setTimeout(() => {
            change({ insertion, phase: 'ready', attempt });
            navigator.vibrate?.(15);
        }, HOLD_MS);
    };

    /** Ends the swipe. Returns what to add, if the finger rested long enough. */
    const finish = (cancelled: boolean): Insertion | null => {
        const latest = latestRef.current;
        clear();
        return !cancelled && latest?.phase === 'ready' ? latest.insertion : null;
    };

    return { hold, update, finish };
};
