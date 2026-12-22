import { APP_CONFIG } from '../../config';
import { computeEffectivePrintPpi } from '../../hooks/canvasImage/quality';
import type { AlbumSettings, ImageContent, ImagePageElement } from '../../types';
import { calculateCanvasMaxDimensions } from '../../utils/imageUtils';

/** Whether a photo has too few pixels for print at its size and crop. False when its size is unknown. */
export function isLowResPhoto(
    { box, content }: ImagePageElement,
    settings: AlbumSettings,
    crop: ImageContent['contentTransform'] = content.contentTransform,
): boolean {
    const { maxWidth, maxHeight } = calculateCanvasMaxDimensions(settings.pageWidth, settings.pageHeight);
    const ppi = computeEffectivePrintPpi({
        sourceWidth: content.originalWidth,
        sourceHeight: content.originalHeight,
        frameWidthPx: (box.x2 - box.x1) * maxWidth,
        frameHeightPx: (box.y2 - box.y1) * maxHeight,
        zoom: crop?.zoom,
        orientation: crop?.orientation,
        screenPpi: APP_CONFIG.SCREEN_PPI,
    });
    return ppi !== null && ppi < APP_CONFIG.PPI;
}
