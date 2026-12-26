import React from 'react';
import { HOLD_MS, type HoldPhase } from './useHoldToAdd';

interface AddMarkerProps {
    kind: 'spread' | 'page';
    phase: HoldPhase;
    /** Position on the stage, in CSS px. */
    x: number;
}

/** Sits on the seam while swiping, and fills up while the finger rests. */
export const AddMarker: React.FC<AddMarkerProps> = ({ kind, phase, x }) => {
    const label = {
        near: `Hold to add a ${kind}`,
        holding: `Hold to add a ${kind}`,
        ready: `Release to add a ${kind}`,
        full: 'Album is full',
    }[phase];
    return (
        <div className={`m-add-marker ${phase}`} style={{ left: x }} data-phase={phase} data-testid="mobile-add-marker">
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
