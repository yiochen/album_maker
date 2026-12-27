import React, { useRef, useState } from 'react';
import { APP_CONFIG } from '../../config';
import { CroppedImage } from '../../components/CroppedImage';
import { getFrameBorderRadius } from '../../utils/frameShape';
import { useCanvasGestures } from '../gestures/useCanvasGestures';
import { useCloseOnBack } from '../useCloseOnBack';
import { useHistoryTaps } from '../useHistoryTaps';
import type { CropEditing } from './useCrop';

interface CropOverlayProps {
    crop: CropEditing;
    /** Top left of the spread on the stage, in CSS px. */
    spreadOrigin: { x: number; y: number };
    /** CSS px per canvas px. */
    displayScale: number;
    onExit: () => void;
}

/**
 * Covers the stage while a photo is cropped, so nothing else on the page can be touched. Shows the
 * photo's hidden parts faintly around its frame. Tapping outside the frame ends the crop.
 */
export const CropOverlay: React.FC<CropOverlayProps> = ({ crop, spreadOrigin, displayScale, onExit }) => {
    const [layer, setLayer] = useState<HTMLElement | null>(null);
    const frameRef = useRef<HTMLDivElement>(null);
    const lastDragRef = useRef({ dx: 0, dy: 0 });
    const { element, inner, outer } = crop;
    const handleHistoryTap = useHistoryTaps();
    const rotation = element.rotation ?? 0;

    useCloseOnBack(onExit);

    /** Screen distance to canvas px along the frame's own, possibly rotated, axes. */
    const toFrameAxes = (dx: number, dy: number) => {
        const angle = (-rotation * Math.PI) / 180;
        return {
            x: (dx * Math.cos(angle) - dy * Math.sin(angle)) / displayScale,
            y: (dx * Math.sin(angle) + dy * Math.cos(angle)) / displayScale,
        };
    };
    const panByScreen = (dx: number, dy: number) => {
        const { x, y } = toFrameAxes(dx, dy);
        crop.panBy(x, y);
    };

    const gestures = useCanvasGestures(layer, {
        onTap: ({ target }) => {
            if (!target.closest('[data-crop-frame]')) onExit();
        },
        onDragStart: () => {
            lastDragRef.current = { dx: 0, dy: 0 };
        },
        onDragMove: ({ dx, dy }) => {
            const last = lastDragRef.current;
            lastDragRef.current = { dx, dy };
            panByScreen(dx - last.dx, dy - last.dy);
        },
        onPinchMove: ({ scaleBy, dx, dy, x, y }) => {
            const rect = frameRef.current?.getBoundingClientRect();
            if (!rect) return;
            // The middle of the frame is the one point that rotation leaves in place.
            const fromMiddle = toFrameAxes(x - (rect.left + rect.width / 2), y - (rect.top + rect.height / 2));
            panByScreen(dx, dy);
            crop.zoomBy(scaleBy, { x: inner.width / 2 + fromMiddle.x, y: inner.height / 2 + fromMiddle.y });
        },
        onGestureEnd: crop.commit,
        onMultiTap: handleHistoryTap,
    });

    const inset = (inner.left - outer.left) * displayScale;
    const frameWidth = inner.width * displayScale;
    const frameHeight = inner.height * displayScale;
    const image = (
        <CroppedImage
            content={{ ...element.content, contentTransform: crop.crop }}
            frameWidth={frameWidth}
            frameHeight={frameHeight}
            size="preview"
        />
    );

    return (
        <div ref={setLayer} className="m-crop" data-testid="mobile-crop" {...gestures}>
            <div
                className="m-crop-element"
                style={{
                    left: spreadOrigin.x + outer.left * displayScale,
                    top: spreadOrigin.y + outer.top * displayScale,
                    width: outer.width * displayScale,
                    height: outer.height * displayScale,
                    transform: rotation ? `rotate(${rotation}deg)` : undefined,
                }}
            >
                <div className="m-crop-ghost" style={{ left: inset, top: inset, width: frameWidth, height: frameHeight }}>
                    {image}
                </div>
                <div className="m-crop-border" style={{
                        background: inset > 0 ? crop.borderColor : undefined,
                        borderRadius: getFrameBorderRadius(element.frameShape, outer.width * displayScale, outer.height * displayScale, APP_CONFIG.SCREEN_PPI * displayScale),
                    }} data-crop-frame />
                <div
                    ref={frameRef}
                    className="m-crop-frame"
                    style={{
                        left: inset,
                        top: inset,
                        width: frameWidth,
                        height: frameHeight,
                        borderRadius: getFrameBorderRadius(element.frameShape, frameWidth, frameHeight, APP_CONFIG.SCREEN_PPI * displayScale),
                    }}
                    data-crop-frame
                    data-zoom={crop.crop.zoom}
                    data-pan-x={crop.crop.panX}
                    data-pan-y={crop.crop.panY}
                    data-testid="mobile-crop-frame"
                >
                    {image}
                </div>
            </div>
        </div>
    );
};
