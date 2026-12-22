import { computeCoverPlacement } from '../../hooks/canvasImage/layout';
import type { ImageContent } from '../../types';
import type { ContentTransformValues } from '../../utils/orientationMatrix';

export const MIN_ZOOM = 1;
/** Same limit as the desktop zoom slider. */
export const MAX_ZOOM = 3;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export interface CropFrame {
    width: number;
    height: number;
    imageWidth: number;
    imageHeight: number;
}

/** Whether the photo's size is known. Cropping needs it to tell how far the photo reaches. */
export const canCrop = (content: ImageContent): boolean =>
    !content.isPlaceholder && !!content.assetId && !!content.originalWidth && !!content.originalHeight;

/** Pan value that puts the photo's edge at `offset` from the frame's edge, without leaving a gap. */
function toPan(offset: number, frameSize: number, photoSize: number): number {
    const overflow = photoSize - frameSize;
    return overflow > 0.1 ? clamp(-offset / overflow, 0, 1) : 0.5;
}

/** Moves the photo by a distance in frame px. */
export function panCrop(crop: ContentTransformValues, frame: CropFrame, dx: number, dy: number): ContentTransformValues {
    const { cover } = computeCoverPlacement(frame.width, frame.height, frame.imageWidth, frame.imageHeight, crop);
    return {
        ...crop,
        panX: toPan(cover.left + dx, frame.width, cover.width),
        panY: toPan(cover.top + dy, frame.height, cover.height),
    };
}

/** Zooms while keeping the part of the photo at `anchor` (frame px from the top left) in place. */
export function zoomCrop(
    crop: ContentTransformValues,
    frame: CropFrame,
    zoom: number,
    anchor = { x: frame.width / 2, y: frame.height / 2 },
): ContentTransformValues {
    const nextZoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    const { cover } = computeCoverPlacement(frame.width, frame.height, frame.imageWidth, frame.imageHeight, crop);
    const ratio = nextZoom / crop.zoom;
    return {
        ...crop,
        zoom: nextZoom,
        panX: toPan(anchor.x - (anchor.x - cover.left) * ratio, frame.width, cover.width * ratio),
        panY: toPan(anchor.y - (anchor.y - cover.top) * ratio, frame.height, cover.height * ratio),
    };
}
