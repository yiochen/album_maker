import React, { useRef } from 'react';

interface StageLockProps {
    onTap: () => void;
}

/** Covers the page while a sheet edits something on it. A tap means "done". */
export const StageLock: React.FC<StageLockProps> = ({ onTap }) => {
    const pressStartedHereRef = useRef(false);
    return (
        <div
            className="m-stage-lock"
            onPointerDown={() => {
                pressStartedHereRef.current = true;
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
                // The tap that opened the sheet ends on this cover too.
                if (pressStartedHereRef.current) onTap();
            }}
            data-testid="mobile-stage-lock"
        />
    );
};
