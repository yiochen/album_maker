import React, { useMemo, useRef, useState } from 'react';
import { CommentMarkers } from '../../comments/CommentMarkers';
import type { CommentThread } from '../../comments/comments';
import { isElementOnSide, type PageSide } from '../../services/templateLayout';
import type { AlbumSettings, PageElement, Spread } from '../../types';
import { calculateCanvasMaxDimensions } from '../../utils/imageUtils';
import { CroppedImage } from '../../components/CroppedImage';
import { useCanvasGestures } from '../gestures/useCanvasGestures';
import { useElementSize } from '../useElementSize';
import { useHistoryTaps } from '../useHistoryTaps';
import { AddMarker } from './AddMarker';
import { CropOverlay } from './CropOverlay';
import { ElementTargets } from './ElementTargets';
import { GutterGrips } from './GutterGrips';
import { isPhoto } from './elementEdits';
import { findGutters } from './gutters';
import { SpreadCanvas } from './SpreadCanvas';
import { StageLock } from './StageLock';
import type { CropEditing } from './useCrop';
import { useElementDrag } from './useElementDrag';
import { useHoldToAdd } from './useHoldToAdd';
import { hasRoomFor } from './usePageActions';
import { useViewZoom } from './useViewZoom';
import {
    computeStripLayout,
    computeStripTransform,
    findSeam,
    stepPosition,
    type Insertion,
    type PagePosition,
} from './viewLayout';

const SWIPE_THRESHOLD_PX = 50;
const SIDES: PageSide[] = ['left', 'right'];
/** Size of the photo that follows the finger while swapping. */
const GHOST_SIZE_PX = 78;
const PILL_GAP_PX = 10;
const PILL_HEIGHT_PX = 52;

interface SpreadStripProps {
    spreads: Spread[];
    settings: AlbumSettings;
    position: PagePosition;
    isWholeSpread: boolean;
    onPositionChange: (position: PagePosition) => void;
    /** The finger rested during a swipe towards the line between two pages or spreads. */
    onInsert: (insertion: Insertion) => void;
    onElementTap: (element: PageElement) => void;
    onElementDoubleTap: (element: PageElement) => void;
    /** While set, the photo is edited on top of the page and the page itself is locked. */
    crop: CropEditing | null;
    onCropExit: () => void;
    /** The prompt shown on a page with nothing on it. */
    onAddPhotos: () => void;
    /** Called once per finished drag. */
    onElementsChange: (elements: PageElement[]) => void;
    selectedId: string | null;
    onSelect: (elementId: string) => void;
    /** A tap next to all elements. */
    onBackgroundTap: () => void;
    /** Actions shown next to the selected element. */
    pill: React.ReactNode;
    /** Comments to show on the pages. */
    commentThreads: CommentThread[];
    onCommentTap: (threadKey: string) => void;
    /** While set, the page is locked and a tap anywhere on it calls this. */
    onLockedTap?: () => void;
}

/** The album as a row of spreads. Shows one page with its neighbour peeking in, or one whole spread. */
export const SpreadStrip: React.FC<SpreadStripProps> = ({
    spreads,
    settings,
    position,
    isWholeSpread,
    onPositionChange,
    onInsert,
    onElementTap,
    onElementDoubleTap,
    crop,
    onCropExit,
    onAddPhotos,
    onElementsChange,
    selectedId,
    onSelect,
    onBackgroundTap,
    pill,
    commentThreads,
    onCommentTap,
    onLockedTap,
}) => {
    const { ref, element: stage, size } = useElementSize();
    const [swipeOffset, setSwipeOffset] = useState<number | null>(null);
    const holdToAdd = useHoldToAdd();
    const currentSpread = spreads[position.spreadIndex];
    const isPageBlank = !currentSpread?.elements.some((element) => (
        isElementOnSide(element, position.side) || SIDES.every((side) => !isElementOnSide(element, side))
    ));

    const viewZoom = useViewZoom(stage, `${currentSpread?.id}-${position.side}-${isWholeSpread}-${!!crop}`);
    const lastPanRef = useRef({ dx: 0, dy: 0 });
    /** The finger left over from a pinch only moves the view. */
    const didPinchRef = useRef(false);
    const handleHistoryTap = useHistoryTaps();

    const getView = () => {
        if (!size || size.width === 0 || size.height === 0) return null;
        const layout = computeStripLayout(size.width, size.height, settings.pageWidth / settings.pageHeight);
        const fitted = computeStripTransform(layout, size.width, size.height, position, isWholeSpread);
        const { scale, x, y } = viewZoom.zoom;
        const transform = { x: x + fitted.x * scale, y: y + fitted.y * scale, scale: fitted.scale * scale };
        return { layout, transform };
    };
    const view = getView();
    /** The line between pages or spreads that a swipe goes towards, and where it is on the stage before the swipe. */
    const findSwipeSeam = (dx: number) => {
        if (!view || dx === 0) return null;
        const { insertion, x } = findSeam(view.layout, position, dx < 0 ? 1 : -1, isWholeSpread);
        return { insertion, restX: view.transform.x + x * view.transform.scale };
    };

    // The grips would lie on top of the text and catch its drags.
    const isTextSelected = currentSpread?.elements.some(({ id, type }) => id === selectedId && type === 'text');
    const gutters = useMemo(() => (
        isWholeSpread || crop || onLockedTap || isTextSelected || !currentSpread ? [] : findGutters(currentSpread.elements, position.side, settings)
    ), [crop, currentSpread, isTextSelected, isWholeSpread, onLockedTap, position.side, settings]);
    const elementDrag = useElementDrag({
        spread: currentSpread,
        gutters,
        selectedId,
        spreadSize: {
            width: (view?.layout.pageWidth ?? 1) * 2 * (view?.transform.scale ?? 1),
            height: (view?.layout.pageHeight ?? 1) * (view?.transform.scale ?? 1),
        },
        onElementsChange,
        onSelect,
    });
    const { drag, shownSpread, findElement } = elementDrag;

    const gestures = useCanvasGestures(stage, {
        onTap: (point) => {
            const { target } = point;
            if (target.closest('[data-add-photos]')) {
                onAddPhotos();
                return;
            }
            const threadKey = target.closest<HTMLElement>('[data-comment-thread]')?.dataset.commentThread;
            if (threadKey) {
                onCommentTap(threadKey);
                return;
            }
            const element = findElement(point);
            const side = element
                ? SIDES.find((candidate) => isElementOnSide(element, candidate))
                : target.closest<HTMLElement>('[data-page-side]')?.dataset.pageSide as PageSide | undefined;
            if (side && side !== position.side) onPositionChange({ ...position, side });
            if (element) onElementTap(element);
            else onBackgroundTap();
        },
        onDoubleTap: (point) => {
            if (point.target.closest('[data-comment-thread]')) return;
            const element = findElement(point);
            if (element) onElementDoubleTap(element);
        },
        onLongPress: (point) => elementDrag.start(point, true),
        onDragStart: (point) => {
            if (!didPinchRef.current) elementDrag.start(point, false);
            lastPanRef.current = { dx: 0, dy: 0 };
        },
        onDragMove: (update) => {
            if (elementDrag.move(update)) return;
            const { dx, dy } = update;
            if (viewZoom.isZoomed || didPinchRef.current) {
                const last = lastPanRef.current;
                lastPanRef.current = { dx, dy };
                viewZoom.panBy(dx - last.dx, dy - last.dy);
                return;
            }
            const seam = findSwipeSeam(dx);
            if (!seam || !size) return;
            const middle = size.width / 2;
            // Past the ends of the album there is nothing to see, so the strip stops there.
            const isAtEnd = !stepPosition(position, dx < 0 ? 1 : -1, spreads.length, isWholeSpread);
            const offset = isAtEnd && Math.abs(dx) > Math.abs(middle - seam.restX) ? middle - seam.restX : dx;
            setSwipeOffset(offset);
            holdToAdd.update({
                insertion: seam.insertion,
                hasRoom: hasRoomFor(seam.insertion),
                dx,
                dy,
            });
        },
        onDragEnd: (update, cancelled) => {
            if (elementDrag.end(update, cancelled)) return;
            const { dx, dy } = update;
            setSwipeOffset(null);
            const insertion = holdToAdd.finish(cancelled);
            if (insertion) {
                onInsert(insertion);
                return;
            }
            if (cancelled || viewZoom.isZoomed || didPinchRef.current || Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy)) return;
            const next = stepPosition(position, dx < 0 ? 1 : -1, spreads.length, isWholeSpread);
            if (next) onPositionChange(next);
        },
        onPinchMove: (update) => {
            didPinchRef.current = true;
            viewZoom.pinch(update);
        },
        onGestureEnd: () => {
            didPinchRef.current = false;
            viewZoom.end();
        },
        onMultiTap: handleHistoryTap,
    });

    const renderStrip = () => {
        if (!view) return null;
        const { layout, transform } = view;
        const spreadWidth = layout.pageWidth * 2;

        return (
            <div
                className={`m-strip${swipeOffset !== null || viewZoom.isMoving ? ' swiping' : ''}`}
                style={{
                    height: layout.pageHeight,
                    '--m-unscale': 1 / transform.scale,
                    transform: `translate(${transform.x + (swipeOffset ?? 0)}px, ${transform.y}px) scale(${transform.scale})`,
                } as React.CSSProperties}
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
                            <div className="book-fold" />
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
                            {isCurrent && shownSpread && (
                                <ElementTargets
                                    spread={shownSpread}
                                    selectedId={drag?.kind === 'swap' ? null : selectedId}
                                    liftedId={drag?.kind === 'swap' ? drag.elementId : undefined}
                                    dropTargetId={drag?.kind === 'swap' ? drag.overId : undefined}
                                />
                            )}
                            {isCurrent && <GutterGrips gutters={gutters} drag={drag?.kind === 'gutter' && drag.move ? drag : null} />}
                            {isCurrent && drag?.kind === 'move' && (['x', 'y'] as const).map((axis) => {
                                const line = drag.guides[axis];
                                return line !== undefined && (
                                    <div
                                        key={axis}
                                        className={`m-snap-guide ${axis}`}
                                        style={{ [axis === 'x' ? 'left' : 'top']: `${line * 100}%` }}
                                        data-testid={`mobile-snap-${axis}`}
                                    />
                                );
                            })}
                            {isCurrent && !drag && !crop && (
                                <CommentMarkers
                                    threads={commentThreads.filter(({ pageIndex }) => Math.floor(pageIndex / 2) === index)}
                                    scale={1 / transform.scale}
                                    onOpen={onCommentTap}
                                    hasStageTaps
                                />
                            )}
                        </div>
                    );
                })}
            </div>
        );
    };

    const renderPill = () => {
        const element = currentSpread?.elements.find(({ id }) => id === selectedId);
        if (!pill || !element || !view || !size || drag || swipeOffset !== null || viewZoom.isMoving) return null;
        const height = view.layout.pageHeight * view.transform.scale;
        const top = view.transform.y + element.box.y1 * height;
        const bottom = view.transform.y + element.box.y2 * height;
        const above = top - PILL_GAP_PX - PILL_HEIGHT_PX;
        const below = bottom + PILL_GAP_PX;
        let pillTop = above;
        // Without room outside the element, the pill goes over its top edge.
        if (above < 4) pillTop = below + PILL_HEIGHT_PX < size.height ? below : Math.max(4, top + PILL_GAP_PX);
        // Zooming can move the element off the screen, but its actions stay reachable.
        pillTop = Math.min(Math.max(4, pillTop), size.height - PILL_HEIGHT_PX - 4);
        return <div className="m-pill-anchor" style={{ top: pillTop }}>{pill}</div>;
    };

    const renderAddMarker = () => {
        const { hold } = holdToAdd;
        const seam = swipeOffset === null ? null : findSwipeSeam(swipeOffset);
        if (!hold || !seam) return null;
        return <AddMarker key={hold.attempt} kind={hold.insertion.kind} phase={hold.phase} x={seam.restX + (swipeOffset ?? 0)} />;
    };

    const renderGhost = () => {
        if (drag?.kind !== 'swap' || !stage) return null;
        const element = currentSpread?.elements.find(({ id }) => id === drag.elementId);
        if (!isPhoto(element)) return null;
        const origin = stage.getBoundingClientRect();
        return (
            <div
                className="m-swap-ghost"
                style={{ left: drag.x - origin.left, top: drag.y - origin.top, width: GHOST_SIZE_PX, height: GHOST_SIZE_PX }}
                data-testid="mobile-swap-ghost"
            >
                <CroppedImage content={element.content} frameWidth={GHOST_SIZE_PX} frameHeight={GHOST_SIZE_PX} size="thumb" />
            </div>
        );
    };

    return (
        <div className="m-stage-area">
            <div ref={ref} className="m-stage" data-testid="mobile-stage" data-view-zoom={viewZoom.zoom.scale} {...gestures}>
                {renderStrip()}
            </div>
            {renderPill()}
            {renderAddMarker()}
            {renderGhost()}
            {onLockedTap && <StageLock onTap={onLockedTap} />}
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
