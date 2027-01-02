import {
    createLayoutElements,
    getPhotosOnSide,
    isElementOnSide,
    type LayoutPhoto,
    type PageSide,
} from './templateLayout';
import { getCovers, getLayouts, MAX_PHOTOS_PER_PAGE } from './layoutChoices';
import { isDesignedTemplate, isImageElement, isTextElement, type AlbumSettings, type ImagePageElement, type PageElement, type TemplateDefinition } from '../types';
import { getOrientedDimensions } from '../utils/orientationMatrix';

/** Layouts that crop about the same come in random order, or the same few would always be first. */
const RANDOM_CROP = 0.15;
/** How much more cropping is fine for each place that a photo stays closer to its order. */
const ORDER_WEIGHT = 0.02;

const getPhotoRatio = (photo: LayoutPhoto): number => {
    if (!('content' in photo)) return (photo.width || 1) / (photo.height || 1);
    const { content } = photo;
    const ratio = content.originalWidth && content.originalHeight
        ? content.originalWidth / content.originalHeight
        : content.originalAspectRatio || 1;
    const { width, height } = getOrientedDimensions(ratio, 1, content.contentTransform?.orientation);
    return width / height;
};

/** Share of a photo that is cut off in a frame of another shape. */
const getCrop = (photoRatio: number, frameRatio: number) => 1 - Math.min(photoRatio / frameRatio, frameRatio / photoRatio);

/** Finds which photo goes in which frame, for as many of both. Tries every set of photos once. */
export function matchPhotosToFrames(photoRatios: number[], frameRatios: number[]): { order: number[]; crop: number } {
    const count = photoRatios.length;
    // Best way to fill the first frames with each set of photos, as a bit mask.
    const best: ({ cost: number; order: number[] } | undefined)[] = [{ cost: 0, order: [] }];
    for (let used = 0; used < 2 ** count; used++) {
        const current = best[used];
        if (!current || current.order.length === count) continue;
        const frame = current.order.length;
        for (let photo = 0; photo < count; photo++) {
            if (used & (1 << photo)) continue;
            const cost = current.cost + getCrop(photoRatios[photo], frameRatios[frame]) + ORDER_WEIGHT * Math.abs(photo - frame);
            const next = used | (1 << photo);
            if (!best[next] || cost < best[next].cost) best[next] = { cost, order: [...current.order, photo] };
        }
    }
    const { order } = best[2 ** count - 1]!;
    const crop = order.reduce((sum, photo, frame) => sum + getCrop(photoRatios[photo], frameRatios[frame]), 0) / Math.max(1, count);
    return { order, crop };
}

const getFrames = (elements: PageElement[], side: PageSide) => (
    elements.filter((element): element is ImagePageElement => isImageElement(element) && isElementOnSide(element, side))
);

/** Which photo goes in which frame of a layout, and how much that crops them. */
function matchLayout<T extends LayoutPhoto>(layout: PageElement[], photos: T[], settings: AlbumSettings, side: PageSide): { photos: T[]; crop: number } {
    const frames = getFrames(layout, side).map(({ box }) => (
        ((box.x2 - box.x1) * 2 * settings.pageWidth) / ((box.y2 - box.y1) * settings.pageHeight)
    ));
    // A cover has one frame, however many photos the page got since.
    const { order, crop } = matchPhotosToFrames(photos.slice(0, frames.length).map(getPhotoRatio), frames);
    return { photos: [...order.map((index) => photos[index]), ...photos.slice(frames.length)], crop };
}

export interface PickedLayout {
    template: TemplateDefinition;
    photos: LayoutPhoto[];
}

/**
 * A plain layout to start with, the one that crops the photos least. With `hasText`, it is one with a
 * place for text. Null for more photos than any layout has frames.
 */
export function pickPlainLayout(photos: LayoutPhoto[], settings: AlbumSettings, side: PageSide, hasText: boolean): PickedLayout | null {
    for (let frameCount = Math.max(1, photos.length); frameCount <= MAX_PHOTOS_PER_PAGE; frameCount++) {
        const choices = getLayouts(frameCount, settings).filter((template) => !isDesignedTemplate(template)).map((template) => {
            const layout = createLayoutElements(template, settings, side);
            return { template, ...matchLayout(layout, photos, settings, side), isSuited: layout.some(isTextElement) === hasText };
        });
        const suited = choices.filter(({ isSuited }) => isSuited);
        const [best] = (suited.length > 0 ? suited : choices).sort((a, b) => a.crop - b.crop);
        if (best) return { template: best.template, photos: best.photos };
    }
    return null;
}

/** Tells layouts apart by where their photos and decoration are. */
const getSignature = (elements: PageElement[], side: PageSide): string => (
    elements
        .filter((element) => isElementOnSide(element, side) && (isImageElement(element) || element.layoutSlot === 'decoration'))
        .map(({ type, box }) => [type, box.x1, box.y1, box.x2, box.y2].map((value) => (typeof value === 'number' ? value.toFixed(3) : value)).join(' '))
        .sort()
        .join('|')
);

export interface ShuffledLayout {
    template: TemplateDefinition;
    /** The page's photos, in the order of the frames that suit them. */
    photos: ImagePageElement[];
}

/** A cover is only exchanged for other covers. */
const isCoverPage = (elements: PageElement[]) => (
    elements.some(({ layoutSlot }) => layoutSlot === 'title') && elements.some(({ layoutSlot }) => layoutSlot === 'photo')
);

/**
 * Another layout for the photos on a page, starting with those that crop them least. Layouts in
 * `seen` only come back when there are no others. Null for a page without photos and frames.
 */
export function getShuffledLayout(
    spreadElements: PageElement[],
    settings: AlbumSettings,
    side: PageSide,
    seen: ReadonlySet<string>,
    random: () => number = Math.random,
): ShuffledLayout | null {
    const elements = spreadElements.filter((element) => isElementOnSide(element, side));
    const photos = getPhotosOnSide(elements, side);
    const count = photos.length || getFrames(elements, side).length;
    if (count === 0) return null;

    const signature = getSignature(elements, side);
    const choices = (isCoverPage(elements) ? getCovers(settings) : getLayouts(count, settings)).flatMap((template) => {
        const layout = createLayoutElements(template, settings, side);
        if (getSignature(layout, side) === signature) return [];
        const { photos: matched, crop } = matchLayout(layout, photos, settings, side);
        return [{ template, photos: matched, rank: crop + random() * RANDOM_CROP }];
    });
    const unseen = choices.filter(({ template }) => !seen.has(template.id));
    const [next] = (unseen.length > 0 ? unseen : choices).sort((a, b) => a.rank - b.rank);
    return next ? { template: next.template, photos: next.photos } : null;
}
