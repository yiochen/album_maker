import { isElementOnSide, type PageSide } from '../../services/templateLayout';
import {
    isImageElement,
    type ImageContent,
    type ImagePageElement,
    type NormalizedRect,
    type PageElement,
    type TextPageElement,
} from '../../types';
import type { FontFamily } from '../../utils/fonts';

/** How far a duplicate sits below the original, as a share of the page height. */
const DUPLICATE_OFFSET = 0.08;
/** The middle of an element stays at least this far inside the spread. */
const EDGE_MARGIN = 0.03;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const isPhoto = (element: PageElement | undefined): element is ImagePageElement =>
    !!element && isImageElement(element) && !element.content.isPlaceholder;

/** Moves a box without letting it leave the spread. */
export function moveBox(box: NormalizedRect, dx: number, dy: number): NormalizedRect {
    const centerX = (box.x1 + box.x2) / 2;
    const centerY = (box.y1 + box.y2) / 2;
    const x = clamp(centerX + dx, EDGE_MARGIN, 1 - EDGE_MARGIN) - centerX;
    const y = clamp(centerY + dy, EDGE_MARGIN, 1 - EDGE_MARGIN) - centerY;
    return { x1: box.x1 + x, y1: box.y1 + y, x2: box.x2 + x, y2: box.y2 + y };
}

const boxRatio = ({ x1, y1, x2, y2 }: NormalizedRect) => (x2 - x1) / (y2 - y1);

/**
 * Trades the photos of two frames, together with their style. The frames stay where they are. With
 * an empty frame on one side, the photo moves there.
 */
export function swapPhotos(elements: PageElement[], firstId: string, secondId: string): PageElement[] {
    const first = elements.find((element) => element.id === firstId);
    const second = elements.find((element) => element.id === secondId);
    if (!first || !second || !isImageElement(first) || !isImageElement(second)) return elements;

    // A crop only makes sense in a frame of the same shape. Rotation and flips always carry over.
    const keepsCrop = Math.abs(boxRatio(first.box) / boxRatio(second.box) - 1) < 0.01;
    const take = (frame: ImagePageElement, from: ImagePageElement): ImagePageElement => ({
        ...frame,
        shadowPreset: from.shadowPreset,
        content: {
            ...from.content,
            lockAspectRatio: frame.content.lockAspectRatio,
            contentTransform: keepsCrop
                ? from.content.contentTransform
                : { ...from.content.contentTransform, zoom: 1, panX: 0.5, panY: 0.5 },
        },
    });
    return elements.map((element) => {
        if (element === first) return take(first, second);
        if (element === second) return take(second, first);
        return element;
    });
}

/** Takes the photo out and leaves an empty frame. */
export function removePhoto(elements: PageElement[], elementId: string): PageElement[] {
    return elements.map((element) => {
        if (element.id !== elementId || !isImageElement(element)) return element;
        const content: ImageContent = {
            assetId: null,
            sourceId: 'placeholder',
            sourceImageId: `placeholder-${crypto.randomUUID()}`,
            contentTransform: { zoom: 1, panX: 0.5, panY: 0.5 },
            originalAspectRatio: element.content.originalAspectRatio,
            lockAspectRatio: element.content.lockAspectRatio,
            isPlaceholder: true,
        };
        // The style of a designed layout belongs to the frame, so the next photo gets it too.
        if (element.layoutSlot) return { ...element, content: { ...content, border: element.content.border } };
        return { ...element, shadowPreset: undefined, frameShape: undefined, content };
    });
}

export function duplicateElement<T extends PageElement>(element: T): T {
    return { ...element, layoutSlot: undefined, id: crypto.randomUUID(), box: moveBox(element.box, 0, DUPLICATE_OFFSET) };
}

/** Gives every photo on one page the shape, border and shadow of `source`. */
export function applyPhotoStyle(elements: PageElement[], side: PageSide, source: ImagePageElement): PageElement[] {
    return elements.map((element) => (
        isPhoto(element) && isElementOnSide(element, side)
            ? {
                ...element,
                shadowPreset: source.shadowPreset,
                frameShape: source.frameShape,
                content: { ...element.content, border: source.content.border },
            }
            : element
    ));
}

/** An empty text box in the middle of a page. */
export function createTextElement(side: PageSide, font: FontFamily): TextPageElement {
    const centerX = side === 'left' ? 0.25 : 0.75;
    return {
        id: crypto.randomUUID(),
        type: 'text',
        rotation: 0,
        content: {
            runs: [{ text: '' }],
            defaultStyle: {
                fontFamily: font.cssValue,
                fontSize: 24,
                fontWeight: 'normal',
                fontStyle: 'normal',
                fill: '#000000',
                underline: false,
            },
            textAlign: 'center',
            lineHeight: 1.2,
        },
        box: { x1: centerX - 0.2, y1: 0.47, x2: centerX + 0.2, y2: 0.53 },
    };
}
