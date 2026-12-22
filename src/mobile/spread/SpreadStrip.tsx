import React, { useState } from 'react';
import { isElementOnSide, type PageSide } from '../../services/templateLayout';
import type { AlbumSettings, PageElement, Spread } from '../../types';
import { calculateCanvasMaxDimensions } from '../../utils/imageUtils';
import { useCanvasGestures } from '../gestures/useCanvasGestures';
import { useElementSize } from '../useElementSize';
import { CropOverlay } from './CropOverlay';
import { ElementTargets } from './ElementTargets';
import { SpreadCanvas } from './SpreadCanvas';
import type { CropEditing } from './useCrop';
import {
    computeStripLayout,
    computeStripTransform,
    stepPosition,
    type PagePosition,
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
    onElementTap: (element: PageElement) => void;
    onElementDoubleTap: (element: PageElement) => void;
    /** While set, the photo is edited on top of the page and the page itself is locked. */
    crop: CropEditing | null;
    onCropExit: () => void;
    /** The prompt shown on a page with nothing on it. */
    onAddPhotos: () => void;
}

/** The album as a row of spreads. Shows one page with its neighbour peeking in, or one whole spread. */
export const SpreadStrip: React.FC<SpreadStripProps> = ({
    spreads,
    settings,
    position,
    isWholeSpread,
    onPositionChange,
    onElementTap,
    onElementDoubleTap,
    crop,
    onCropExit,
    onAddPhotos,
}) => {
    const { ref, element: stage, size } = useElementSize();
    const [swipeOffset, setSwipeOffset] = useState<number | null>(null);
    const currentSpread = spreads[position.spreadIndex];
    const isPageBlank = !currentSpread?.elements.some((element) => (
        isElementOnSide(element, position.side) || SIDES.every((side) => !isElementOnSide(element, side))
    ));

    const findElement = (target: Element) => {
        const elementId = target.closest<HTMLElement>('[data-element-id]')?.dataset.elementId;
        return currentSpread?.elements.find(({ id }) => id === elementId);
    };

    const gestures = useCanvasGestures(stage, {
        onTap: ({ target }) => {
            if (target.closest('[data-add-photos]')) {
                onAddPhotos();
                return;
            }
            const element = findElement(target);
            const side = element
                ? SIDES.find((candidate) => isElementOnSide(element, candidate))
                : target.closest<HTMLElement>('[data-page-side]')?.dataset.pageSide as PageSide | undefined;
            if (side && side !== position.side) onPositionChange({ ...position, side });
            if (element) onElementTap(element);
        },
        onDoubleTap: ({ target }) => {
            const element = findElement(target);
            if (element) onElementDoubleTap(element);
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

    const getView = () => {
        if (!size || size.width === 0 || size.height === 0) return null;
        const layout = computeStripLayout(size.width, size.height, settings.pageWidth / settings.pageHeight);
        const transform = computeStripTransform(layout, size.width, size.height, position, isWholeSpread);
        return { layout, transform };
    };
    const view = getView();

    const renderStrip = () => {
        if (!view) return null;
        const { layout, transform } = view;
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
                                    >
                                        {isCurrent && side === position.side && isPageBlank && (
                                            <button
                                                type="button"
                                                className="m-add-photos"
                                                data-add-photos
                                                // Touches arrive as taps on the stage. This is for keyboards.
                                                onClick={(e) => e.detail === 0 && onAddPhotos()}
                                                data-testid="mobile-add-photos"
                                            >
                                                ＋ Add photos
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                            {isCurrent && <ElementTargets spread={spread} />}
                        </div>
                    );
                })}
            </div>
        );
    };

    return (
        <div className="m-stage-area">
            <div ref={ref} className="m-stage" data-testid="mobile-stage" {...gestures}>
                {renderStrip()}
            </div>
            {crop && view && (
                <CropOverlay
                    crop={crop}
                    spreadOrigin={{
                        x: view.transform.x + position.spreadIndex * view.layout.spreadStride * view.transform.scale,
                        y: view.transform.y,
                    }}
                    displayScale={
                        (view.layout.pageWidth * 2 * view.transform.scale)
                        / calculateCanvasMaxDimensions(settings.pageWidth, settings.pageHeight).maxWidth
                    }
                    onExit={onCropExit}
                />
            )}
        </div>
    );
};
