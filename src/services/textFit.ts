import { getTextLayoutMeasurementService } from './textLayoutMeasurementService';
import { isTextElement, type AlbumSettings, type NormalizedRect, type PageElement, type TextPageElement } from '../types';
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

const SHRINK_STEP = 0.88;
const MIN_SHRINK = 0.3;

/** Whether a word had to be split over two lines because it is wider than the box. */
function hasBrokenWord({ content: { runs } }: TextPageElement): boolean {
    return runs.some((run, index) => {
        const next = runs[index + 1];
        return !!next && run.baselineY !== undefined && next.baselineY !== undefined
            // Another line, and not just another letter size on the same one.
            && next.baselineY > run.baselineY && (next.x ?? 0) <= (run.x ?? 0)
            // Chinese has no spaces, and can break anywhere.
            && /[\p{Script=Latin}\d]$/u.test(run.text) && /^[\p{Script=Latin}\d]/u.test(next.text);
    });
}

/** Lays out text in its box, with smaller letters if it is too long for it. */
export async function shrinkToFit(
    element: TextPageElement,
    settings: Pick<AlbumSettings, 'pageWidth' | 'pageHeight'>,
): Promise<TextPageElement> {
    const { defaultStyle } = element.content;
    const { box } = element;
    let fitted = element;
    for (let scale = 1; scale >= MIN_SHRINK; scale *= SHRINK_STEP) {
        const fontSize = Math.max(6, Math.round(defaultStyle.fontSize * scale * 2) / 2);
        fitted = await fitText({ ...element, content: { ...element.content, defaultStyle: { ...defaultStyle, fontSize } } }, box, settings);
        // One canvas pixel, since heights are measured in whole ones.
        const tolerance = 1.5 / calculateCanvasMaxDimensions(settings.pageWidth, settings.pageHeight).maxHeight;
        if (fitted.box.y2 - fitted.box.y1 <= box.y2 - box.y1 + tolerance && !hasBrokenWord(fitted)) return { ...fitted, box };
    }
    return fitted;
}

/** Lays out the text that `layoutPageWithPhotos` gave another style. */
export async function fitLayoutTexts(elements: PageElement[], textIds: string[], settings: AlbumSettings): Promise<PageElement[]> {
    const fitted = new Map<string, PageElement>();
    // One after another, because they share one place to measure.
    for (const element of elements) {
        if (isTextElement(element) && textIds.includes(element.id)) fitted.set(element.id, await shrinkToFit(element, settings));
    }
    return elements.map((element) => fitted.get(element.id) ?? element);
}
