import { getTextLayoutMeasurementService } from '../services/textLayoutMeasurementService';
import type { AlbumSettings, NormalizedRect, TextPageElement } from '../types';
import { calculateCanvasMaxDimensions } from '../utils/imageUtils';

export const isBlank = (element: TextPageElement) => element.content.runs.every((run) => run.text.trim() === '');

/** Makes the box as tall as its text, and moves it up when that would run off the page. */
function growBox(box: NormalizedRect, height: number): NormalizedRect {
    const overflow = Math.max(0, box.y1 + height - 1);
    const y1 = box.y2 <= 1 ? Math.max(0, box.y1 - overflow) : box.y1;
    return { ...box, y1, y2: y1 + height };
}

/** Breaks the text into lines for a page of this size, in a box at least as tall as `box`. */
export async function fitText(
    element: TextPageElement,
    box: NormalizedRect,
    settings: Pick<AlbumSettings, 'pageWidth' | 'pageHeight'>,
): Promise<TextPageElement> {
    const { maxWidth, maxHeight } = calculateCanvasMaxDimensions(settings.pageWidth, settings.pageHeight);
    const measured = await getTextLayoutMeasurementService().measureGrowingBox({
        content: element.content,
        boxWidthPx: (box.x2 - box.x1) * maxWidth,
        boxHeightPx: (box.y2 - box.y1) * maxHeight,
    });
    return {
        ...element,
        box: growBox(box, measured.heightPx / maxHeight),
        content: { ...element.content, runs: measured.runs },
    };
}
