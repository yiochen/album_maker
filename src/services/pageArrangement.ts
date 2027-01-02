/** Lays out pages that the user did not pick a layout for: parts of a split page, and pages that get one more photo. */
import type { AlbumSettings, ImagePageElement, PageElement, PoolImage } from '../types';
import { isTextElement } from '../types';
import type { LogicalPage } from '../utils/albumPages';
import { photoKey } from '../utils/importedPhotos';
import { getTakenAt } from '../utils/photoDate';
import { MAX_PHOTOS_PER_PAGE } from './layoutChoices';
import { pickPlainLayout } from './layoutShuffle';
import { fillEmptyFrames, getPhotosOnSide, isElementOnSide, layoutPageWithPhotos, type LayoutPhoto, type PageSide } from './templateLayout';
import { fitLayoutTexts } from './textFit';

interface Arrangement {
    elements: PageElement[];
    /** See `PageLayout`. */
    restyledTextIds: string[];
}

function arrange(elements: PageElement[], photos: LayoutPhoto[], settings: AlbumSettings, side: PageSide): Arrangement | null {
    const hasText = elements.some((element) => (
        isTextElement(element) && isElementOnSide(element, side) && element.content.runs.some(({ text }) => text.trim())
    ));
    const picked = pickPlainLayout(photos, settings, side, hasText);
    return picked && layoutPageWithPhotos(elements, picked.template, settings, side, picked.photos);
}

/** More can be made by splitting the new pages again. */
export const MAX_SPLIT_PAGES = 4;

/**
 * How many photos each page gets at first. Three pages if possible: with two more pages than
 * before, all later pages keep their side.
 */
export function getDefaultSplit(photoCount: number): number[] {
    if (photoCount < 3) return Array.from({ length: photoCount }, () => 1);
    const outer = Math.floor(photoCount / 3);
    return [outer, photoCount - outer * 2, outer];
}

export type PageSplit = Arrangement[];

/**
 * Divides a page over several, each with the photos of one group. All else on the page stays on the
 * first one. Null if a group has more photos than fit on a page.
 */
export function splitPage(page: LogicalPage, groups: ImagePageElement[][], settings: AlbumSettings): PageSplit | null {
    const photoIds = new Set(groups.flat().map(({ id }) => id));
    const rest = page.elements.filter(({ id }) => !photoIds.has(id));
    const pages = groups.map((photos, index) => arrange(index === 0 ? rest : [], photos, settings, page.side));
    return pages.some((arrangement) => !arrangement) ? null : pages as PageSplit;
}

/** The pages to store for a split. Waits for text with a new style to be broken into lines. */
export async function finishSplit(page: LogicalPage, split: PageSplit, settings: AlbumSettings): Promise<LogicalPage[]> {
    const pages: LogicalPage[] = [];
    for (const { elements, restyledTextIds } of split) {
        pages.push({
            id: pages.length === 0 ? page.id : crypto.randomUUID(),
            side: page.side,
            background: page.background,
            elements: await fitLayoutTexts(elements, restyledTextIds, settings),
        });
    }
    return pages;
}

/** A new page with only this photo. */
export function createPhotoPage(photo: PoolImage, settings: AlbumSettings, background?: string): LogicalPage {
    return {
        id: crypto.randomUUID(),
        side: 'left',
        background,
        elements: arrange([], [photo], settings, 'left')?.elements ?? [],
    };
}

const getEmptyFrames = (elements: PageElement[], side: PageSide) => (
    elements.filter((element) => element.type === 'image' && element.content.isPlaceholder && isElementOnSide(element, side))
);

export const hasRoomForPhoto = (elements: PageElement[], side: PageSide): boolean => (
    getEmptyFrames(elements, side).length > 0 || getPhotosOnSide(elements, side).length < MAX_PHOTOS_PER_PAGE
);

/**
 * The elements of a spread with one more photo on a page: in an empty frame, or else in a new layout,
 * between the photos taken before and after it. Null if the page is full.
 */
export async function addPhotoToPage(
    spreadElements: PageElement[],
    side: PageSide,
    photo: PoolImage,
    pool: PoolImage[],
    settings: AlbumSettings,
): Promise<PageElement[] | null> {
    if (getEmptyFrames(spreadElements, side).length > 0) return fillEmptyFrames(spreadElements, side, [photo]);
    const takenAtByKey = new Map(pool.map((image) => [photoKey(image), getTakenAt(image)]));
    const takenAt = getTakenAt(photo);
    const photos: LayoutPhoto[] = getPhotosOnSide(spreadElements, side);
    const nextIndex = takenAt === undefined ? -1 : getPhotosOnSide(spreadElements, side).findIndex(({ content }) => (
        (takenAtByKey.get(photoKey(content)) ?? -Infinity) > takenAt
    ));
    photos.splice(nextIndex === -1 ? photos.length : nextIndex, 0, photo);
    const arrangement = arrange(spreadElements, photos, settings, side);
    return arrangement && fitLayoutTexts(arrangement.elements, arrangement.restyledTextIds, settings);
}
