import React, { useEffect, useRef, useState } from 'react';

const DISMISS_DISTANCE_PX = 70;

interface BottomSheetProps {
    /** Accessible name, also shown as the heading. */
    title: string;
    onClose: () => void;
    children: React.ReactNode;
    testId: string;
}

/** Panel that slides up from the bottom. Tap outside, drag the handle down, or press Escape to close it. */
export const BottomSheet: React.FC<BottomSheetProps> = ({ title, onClose, children, testId }) => {
    const dragStartRef = useRef<number | null>(null);
    const pressStartedHereRef = useRef(false);
    const [dragOffset, setDragOffset] = useState(0);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    const endDrag = (shouldDismiss: boolean) => {
        dragStartRef.current = null;
        if (shouldDismiss && dragOffset > DISMISS_DISTANCE_PX) onClose();
        else setDragOffset(0);
    };

    return (
        <div
            className="m-sheet-layer"
            onPointerDownCapture={() => {
                pressStartedHereRef.current = true;
            }}
            onClickCapture={(e) => {
                // Lifting the finger after the long press that opened this sheet clicks whatever is
                // now under it. Keyboard clicks have no pointer and a `detail` of 0.
                if (!pressStartedHereRef.current && e.detail > 0) e.stopPropagation();
            }}
        >
            <div className="m-sheet-backdrop" onClick={onClose} data-testid={`${testId}-backdrop`} />
            <section
                className={`m-sheet${dragOffset > 0 ? ' dragging' : ''}`}
                role="dialog"
                aria-label={title}
                data-testid={testId}
                style={{ transform: `translateY(${dragOffset}px)` }}
            >
                <div
                    className="m-sheet-grab"
                    data-testid={`${testId}-grab`}
                    onPointerDown={(e) => {
                        dragStartRef.current = e.clientY;
                        e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                        if (dragStartRef.current !== null) setDragOffset(Math.max(0, e.clientY - dragStartRef.current));
                    }}
                    onPointerUp={() => endDrag(true)}
                    onPointerCancel={() => endDrag(false)}
                >
                    <h2>{title}</h2>
                </div>
                <div className="m-sheet-body">{children}</div>
            </section>
        </div>
    );
};
