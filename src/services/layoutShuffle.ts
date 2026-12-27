import {
    createDesignElements,
    getPhotosOnSide,
    isElementOnSide,
    layoutPageWithPhotos,
    type PageSide,
} from './templateLayout';
import { getCovers, getLayouts } from './layoutChoices';
import { isDesignedTemplate, isImageElement, type AlbumSettings, type ImagePageElement, type PageElement, type TemplateDefinition } from '../types';
import { getOrientedDimensions } from '../utils/orientationMatrix';

/** Layouts that crop about the same come in random order, or the same few would always be first. */
const RANDOM_CROP = 0.15;
/** How much more cropping is fine for each place that a photo stays closer to its order. */
const ORDER_WEIGHT = 0.02;

const getPhotoRatio = ({ content }: ImagePageElement): number => {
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
    const ratios = photos.map(getPhotoRatio);
    const choices = (isCoverPage(elements) ? getCovers(settings) : getLayouts(count, settings)).flatMap((template) => {
        const layout = isDesignedTemplate(template)
            ? createDesignElements(template, settings, side)
            : layoutPageWithPhotos([], template, settings, side, []).elements;
        if (getSignature(layout, side) === signature) return [];
        const frames = getFrames(layout, side).map(({ box }) => (
            ((box.x2 - box.x1) * 2 * settings.pageWidth) / ((box.y2 - box.y1) * settings.pageHeight)
        ));
        // A cover has one frame, however many photos the page got since.
        const { order, crop } = matchPhotosToFrames(ratios.slice(0, frames.length), frames);
        const matched = [...order.map((index) => photos[index]), ...photos.slice(frames.length)];
        return [{ template, photos: matched, rank: crop + random() * RANDOM_CROP }];
    });
    const unseen = choices.filter(({ template }) => !seen.has(template.id));
    const [next] = (unseen.length > 0 ? unseen : choices).sort((a, b) => a.rank - b.rank);
    return next ? { template: next.template, photos: next.photos } : null;
}
