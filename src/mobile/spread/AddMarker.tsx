import React from 'react';
import { HOLD_MS, type HoldPhase } from './useHoldToAdd';

interface AddMarkerProps {
    kind: 'spread' | 'page';
    phase: HoldPhase;
    /** Position on the stage, in CSS px. */
    x: number;
}

/** Shows on the seam once the finger rests, and fills up. Stays on the screen when the seam is at its edge. */
export const AddMarker: React.FC<AddMarkerProps> = ({ kind, phase, x }) => {
    const label = {
        holding: `Hold to add a ${kind}`,
        ready: `Release to add a ${kind}`,
        full: 'Album is full',
    }[phase];
    return (
        <div className={`m-add-marker ${phase}`} style={{ '--m-seam': `${x}px` } as React.CSSProperties} data-phase={phase} data-testid="mobile-add-marker">
            {phase !== 'full' && (
                <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
                    <circle className="m-add-marker-disc" cx="24" cy="24" r="20" />
                    <circle className="m-add-marker-ring" cx="24" cy="24" r="20" pathLength="1" style={{ animationDuration: `${HOLD_MS}ms` }} />
                    <path className="m-add-marker-plus" d="M24 16v16M16 24h16" />
                </svg>
            )}
            <span>{label}</span>
        </div>
    );
};
