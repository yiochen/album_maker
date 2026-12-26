import { useEffect, useRef, useState } from 'react';
import type { Insertion } from './viewLayout';

/** Time the finger has to rest before letting go adds something. Quick swipes pass the same spots. */
export const HOLD_MS = 500;
/** In landscape, a seam can be near the middle before the swipe has begun. */
const MIN_TRAVEL_PX = 50;
/** How far the seam may be from the middle of the screen. */
const BAND_PX = 34;
/** From here on the marker shows, as a hint. */
const NEAR_PX = 110;
/** A finger that rests still moves a little. */
const STILL_PX = 10;

export type HoldPhase = 'near' | 'holding' | 'ready' | 'full';

interface Hold {
    insertion: Insertion;
    phase: HoldPhase;
    /** Counts the attempts, so that the marker fills up from the start each time. */
    attempt: number;
}

interface HoldUpdate {
    insertion: Insertion;
    /** From the seam to the middle of the screen, in CSS px. */
    distance: number;
    /** Travel since the touch began. */
    dx: number;
    x: number;
    y: number;
    hasRoom: boolean;
}

/** While swiping: rest with a seam in the middle of the screen, then let go to add a spread or page there. */
export const useHoldToAdd = () => {
    const [hold, setHold] = useState<Hold | null>(null);
    // Touches arrive faster than renders.
    const latestRef = useRef<Hold | null>(null);
    const restRef = useRef({ x: 0, y: 0 });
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

    const update = ({ insertion, distance, dx, x, y, hasRoom }: HoldUpdate) => {
        const latest = latestRef.current;
        const attempt = latest?.attempt ?? 0;
        if (Math.abs(distance) > NEAR_PX || Math.abs(dx) < MIN_TRAVEL_PX) {
            clear();
            return;
        }
        if (!hasRoom || Math.abs(distance) > BAND_PX) {
            window.clearTimeout(timerRef.current);
            const phase = hasRoom ? 'near' : 'full';
            if (latest?.phase !== phase || latest.insertion.index !== insertion.index) change({ insertion, phase, attempt });
            return;
        }
        if (latest?.phase === 'ready') return;
        if (latest?.phase === 'holding' && Math.hypot(x - restRef.current.x, y - restRef.current.y) <= STILL_PX) return;

        restRef.current = { x, y };
        window.clearTimeout(timerRef.current);
        change({ insertion, phase: 'holding', attempt: attempt + 1 });
        timerRef.current = window.setTimeout(() => {
            change({ insertion, phase: 'ready', attempt: attempt + 1 });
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
