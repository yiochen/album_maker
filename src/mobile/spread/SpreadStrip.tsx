import React, { useState } from 'react';
import type { AlbumSettings, Spread } from '../../types';
import { useCanvasGestures } from '../gestures/useCanvasGestures';
import { useElementSize } from '../useElementSize';
import { SpreadCanvas } from './SpreadCanvas';
import {
    computeStripLayout,
    computeStripTransform,
    stepPosition,
    type PagePosition,
    type PageSide,
} from './viewLayout';

const SWIPE_THRESHOLD_PX = 50;
/** How much of the finger's travel the strip follows when there is no page to swipe to. */
const EDGE_RESISTANCE = 0.25;
const SIDES: PageSide[] = ['left', 'right'];

interface SpreadStripProps {
    spreads: Spread[];
    settings: AlbumSettings;
    position: PagePosition;
    isWholeSpread: boolean;
    onPositionChange: (position: PagePosition) => void;
}

/** The album as a row of spreads. Shows one page with its neighbour peeking in, or one whole spread. */
export const SpreadStrip: React.FC<SpreadStripProps> = ({
    spreads,
    settings,
    position,
    isWholeSpread,
    onPositionChange,
}) => {
    const { ref, size } = useElementSize();
    const [swipeOffset, setSwipeOffset] = useState<number | null>(null);

    const gestures = useCanvasGestures({
        onTap: ({ target }) => {
            const side = target.closest<HTMLElement>('[data-page-side]')?.dataset.pageSide as PageSide | undefined;
            if (side && side !== position.side) onPositionChange({ ...position, side });
        },
        onDragMove: ({ dx }) => {
            const next = stepPosition(position, dx < 0 ? 1 : -1, spreads.length, isWholeSpread);
            setSwipeOffset(next ? dx : dx * EDGE_RESISTANCE);
        },
        onDragEnd: ({ dx, dy }, cancelled) => {
            setSwipeOffset(null);
            if (cancelled || Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy)) return;
            const next = stepPosition(position, dx < 0 ? 1 : -1, spreads.length, isWholeSpread);
            if (next) onPositionChange(next);
        },
    });

    const renderStrip = () => {
        if (!size || size.width === 0 || size.height === 0) return null;
        const layout = computeStripLayout(size.width, size.height, settings.pageWidth / settings.pageHeight);
        const transform = computeStripTransform(layout, size.width, size.height, position, isWholeSpread);
        const spreadWidth = layout.pageWidth * 2;

        return (
            <div
                className={`m-strip${swipeOffset !== null ? ' swiping' : ''}`}
                style={{
                    height: layout.pageHeight,
                    transform: `translate(${transform.x + (swipeOffset ?? 0)}px, ${transform.y}px) scale(${transform.scale})`,
                }}
            >
                {spreads.map((spread, index) => {
                    if (Math.abs(index - position.spreadIndex) > 1) return null;
                    const isCurrent = index === position.spreadIndex;
                    return (
                        <div
                            key={spread.id}
                            className="m-strip-spread"
                            style={{ left: index * layout.spreadStride, width: spreadWidth, height: layout.pageHeight }}
                            aria-hidden={!isCurrent}
                            data-testid={isCurrent ? 'mobile-current-spread' : undefined}
                        >
                            <SpreadCanvas spread={spread} settings={settings} displayWidth={spreadWidth} />
                            {SIDES.map((side) => {
                                const isFocused = isWholeSpread || (isCurrent && side === position.side);
                                return (
                                    <div
                                        key={side}
                                        className={`m-page m-page-${side}${isFocused ? '' : ' dimmed'}`}
                                        data-page-side={isCurrent ? side : undefined}
                                        data-testid={isCurrent ? `mobile-page-${side}` : undefined}
                                        data-focused={isFocused}
                                    />
                                );
                            })}
                        </div>
                    );
                })}
            </div>
        );
    };

    return (
        <div ref={ref} className="m-stage" data-testid="mobile-stage" {...gestures}>
            {renderStrip()}
        </div>
    );
};
