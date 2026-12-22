import React from 'react';
import type { Gutter, GutterMove } from './gutters';

interface GutterGripsProps {
    gutters: Gutter[];
    drag: { gutter: Gutter; move: GutterMove | null } | null;
}

const percent = (value: number) => `${value * 100}%`;

/** Grips on the lines between photos. The stage's gesture handler does the dragging. */
export const GutterGrips: React.FC<GutterGripsProps> = ({ gutters, drag }) => {
    // While one line moves, the others would show where photos used to meet.
    const shown = drag ? [drag.gutter] : gutters;
    const across = ({ position }: Gutter) => percent(position + (drag?.move?.offset ?? 0));

    return (
        <>
            {shown.map((gutter) => {
                const start = percent(gutter.from);
                const length = percent(gutter.to - gutter.from);
                return (
                    <div
                        key={gutter.id}
                        className={`m-gutter axis-${gutter.axis}`}
                        style={gutter.axis === 'x'
                            ? { left: across(gutter), top: start, height: length }
                            : { top: across(gutter), left: start, width: length }}
                        data-gutter-id={gutter.id}
                    />
                );
            })}
            {/* All grips come after all lines, because one line often ends at the grip of another. */}
            {shown.map((gutter) => {
                const middle = percent((gutter.from + gutter.to) / 2);
                return (
                    <div
                        key={gutter.id}
                        className={`m-gutter-grip axis-${gutter.axis}${drag ? ' moving' : ''}`}
                        style={gutter.axis === 'x'
                            ? { left: across(gutter), top: middle }
                            : { top: across(gutter), left: middle }}
                        data-gutter-id={gutter.id}
                        data-axis={gutter.axis}
                        data-testid="mobile-gutter"
                    >
                        {drag?.move && (
                            <span
                                className={`m-gutter-label${drag.move.isSnapped ? ' at-snap' : ''}`}
                                data-testid="mobile-gutter-label"
                            >
                                {drag.move.label}
                            </span>
                        )}
                    </div>
                );
            })}
        </>
    );
};
