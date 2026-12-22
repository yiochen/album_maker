import React, { useMemo, useRef, useState } from 'react';
import { isElementOnSide, type PageSide } from '../../services/templateLayout';
import type { AlbumSettings, PageElement, Spread } from '../../types';
import { calculateCanvasMaxDimensions } from '../../utils/imageUtils';
import { useCanvasGestures, type GesturePoint } from '../gestures/useCanvasGestures';
import { useElementSize } from '../useElementSize';
import { CropOverlay } from './CropOverlay';
import { ElementTargets } from './ElementTargets';
import { GutterGrips } from './GutterGrips';
import { findGutters, moveGutter, resolveGutterMove, type Gutter, type GutterMove } from './gutters';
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
    /** Called once per finished drag of a gutter. */
    onElementsChange: (elements: PageElement[]) => void;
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
    onElementsChange,
}) => {
    const { ref, element: stage, size } = useElementSize();
    const [swipeOffset, setSwipeOffset] = useState<number | null>(null);
    const currentSpread = spreads[position.spreadIndex];
    const isPageBlank = !currentSpread?.elements.some((element) => (
        isElementOnSide(element, position.side) || SIDES.every((side) => !isElementOnSide(element, side))
    ));

    const getView = () => {
        if (!size || size.width === 0 || size.height === 0) return null;
        const layout = computeStripLayout(size.width, size.height, settings.pageWidth / settings.pageHeight);
        const transform = computeStripTransform(layout, size.width, size.height, position, isWholeSpread);
        return { layout, transform };
    };
    const view = getView();

    const gutters = useMemo(() => (
        isWholeSpread || crop || !currentSpread ? [] : findGutters(currentSpread.elements, position.side, settings)
    ), [crop, currentSpread, isWholeSpread, position.side, settings]);
    const [gutterDrag, setGutterDrag] = useState<{ gutter: Gutter; move: GutterMove } | null>(null);
    const draggedGutterRef = useRef<Gutter | null>(null);
    const wasSnappedRef = useRef(false);
    // The page as it looks during the drag. It is saved when the finger lifts.
    const shownSpread = useMemo(() => (
        gutterDrag && currentSpread
            ? { ...currentSpread, elements: moveGutter(currentSpread.elements, gutterDrag.gutter, gutterDrag.move.offset) }
            : currentSpread
    ), [currentSpread, gutterDrag]);

    const moveFor = (gutter: Gutter, { dx, dy }: { dx: number; dy: number }) => {
        const pageWidth = view?.layout.pageWidth ?? 1;
        const pageHeight = view?.layout.pageHeight ?? 1;
        return resolveGutterMove(gutter, gutter.axis === 'x' ? dx / (pageWidth * 2) : dy / pageHeight);
    };

    const findElement = ({ target, x, y }: GesturePoint) => {
        // A gutter lies over the edges of its photos, so a tap there is meant for the photo below.
        const touched = target.closest('[data-gutter-id]')
            ? document.elementsFromPoint(x, y).find((candidate) => candidate.matches('[data-element-id]'))
            : target.closest('[data-element-id]');
        const elementId = (touched as HTMLElement | null | undefined)?.dataset.elementId;
        return currentSpread?.elements.find(({ id }) => id === elementId);
    };

    const gestures = useCanvasGestures(stage, {
        onTap: (point) => {
            const { target } = point;
            if (target.closest('[data-add-photos]')) {
                onAddPhotos();
                return;
            }
            const element = findElement(point);
            const side = element
                ? SIDES.find((candidate) => isElementOnSide(element, candidate))
                : target.closest<HTMLElement>('[data-page-side]')?.dataset.pageSide as PageSide | undefined;
            if (side && side !== position.side) onPositionChange({ ...position, side });
            if (element) onElementTap(element);
        },
        onDoubleTap: (point) => {
            const element = findElement(point);
            if (element) onElementDoubleTap(element);
        },
        onDragStart: ({ target }) => {
            const gutterId = target.closest<HTMLElement>('[data-gutter-id]')?.dataset.gutterId;
            draggedGutterRef.current = gutters.find(({ id }) => id === gutterId) ?? null;
            wasSnappedRef.current = false;
        },
        onDragMove: ({ dx, dy }) => {
            const gutter = draggedGutterRef.current;
            if (gutter) {
                const move = moveFor(gutter, { dx, dy });
                if (move.isSnapped && !wasSnappedRef.current) navigator.vibrate?.(8);
                wasSnappedRef.current = move.isSnapped;
                setGutterDrag({ gutter, move });
                return;
            }
            const next = stepPosition(position, dx < 0 ? 1 : -1, spreads.length, isWholeSpread);
            setSwipeOffset(next ? dx : dx * EDGE_RESISTANCE);
        },
        onDragEnd: ({ dx, dy }, cancelled) => {
            const gutter = draggedGutterRef.current;
            if (gutter) {
                draggedGutterRef.current = null;
                setGutterDrag(null);
                const { offset } = moveFor(gutter, { dx, dy });
                if (!cancelled && offset !== 0 && currentSpread) {
                    onElementsChange(moveGutter(currentSpread.elements, gutter, offset));
                }
                return;
            }
            setSwipeOffset(null);
            if (cancelled || Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy)) return;
            const next = stepPosition(position, dx < 0 ? 1 : -1, spreads.length, isWholeSpread);
            if (next) onPositionChange(next);
        },
    });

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
                            <SpreadCanvas spread={isCurrent && shownSpread ? shownSpread : spread} settings={settings} displayWidth={spreadWidth} />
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
                            {isCurrent && shownSpread && <ElementTargets spread={shownSpread} />}
                            {isCurrent && <GutterGrips gutters={gutters} drag={gutterDrag} />}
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
