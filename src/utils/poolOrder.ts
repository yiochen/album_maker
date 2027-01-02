import type { ImageContent, PoolImage } from '../types';
import { photoKey } from './importedPhotos';
import { getTakenAt, getTakenOn } from './photoDate';

const DAY_MS = 86_400_000;

/** Oldest first. Photos whose date is not known come last, in the order they had. */
export function sortByDateTaken(images: PoolImage[]): PoolImage[] {
    const takenAt = new Map(images.map((image) => [image, getTakenAt(image) ?? Infinity]));
    return [...images].sort((a, b) => {
        const [timeA, timeB] = [takenAt.get(a)!, takenAt.get(b)!];
        // Two unknown dates can't be subtracted.
        return timeA === timeB ? 0 : timeA - timeB;
    });
}

/** Photos from that day (YYYY-MM-DD) or the day before or after come first, for finding another one of the same occasion. */
export function sortSameOccasionFirst(images: PoolImage[], day: string | null): PoolImage[] {
    if (!day) return images;
    const isNear = (image: PoolImage) => {
        const takenOn = getTakenOn(image);
        return !!takenOn && Math.abs(Date.parse(takenOn) - Date.parse(day)) <= DAY_MS;
    };
    return [...images.filter(isNear), ...images.filter((image) => !isNear(image))];
}

/** The day a placed photo was taken. Photos placed before the app kept dates get it from the pool. */
export function findPhotoDay(content: ImageContent, pool: PoolImage[]): string | null {
    const source = pool.find((image) => photoKey(image) === photoKey(content));
    return content.takenOn ?? (source && getTakenOn(source)) ?? null;
}

export interface NearbyPhotos {
    /** All photos by date, or in the order of the import if the date of this one is not known. */
    ordered: PoolImage[];
    /** Where the photo is in `ordered`. */
    index: number;
    /** The pages with the photos that are closest to it, closest first. */
    pages: NearbyPage[];
}

export interface NearbyPage {
    /** 0-based. */
    pageIndex: number;
    /** How much later than the photo the closest one on the page was taken. Negative: earlier. Undefined if not known. */
    gapMs?: number;
}

/** Finds where the photos taken before and after this one are in the album. */
export function findNearbyPhotos(image: PoolImage, pool: PoolImage[], photoPages: ReadonlyMap<string, number[]>): NearbyPhotos {
    const takenAt = getTakenAt(image);
    const ordered = takenAt === undefined ? pool : sortByDateTaken(pool);
    const index = ordered.findIndex(({ id }) => id === image.id);
    const key = photoKey(image);
    const closest = ordered
        .flatMap((other, otherIndex) => {
            const otherTakenAt = getTakenAt(other);
            const gapMs = takenAt === undefined || otherTakenAt === undefined ? undefined : otherTakenAt - takenAt;
            // Next to photos without a date it is only by chance.
            const isComparable = takenAt === undefined || gapMs !== undefined;
            return isComparable && photoKey(other) !== key ? [{ other, gapMs, distance: Math.abs(gapMs ?? otherIndex - index), steps: Math.abs(otherIndex - index) }] : [];
        })
        .sort((a, b) => a.distance - b.distance || a.steps - b.steps);
    const pages = new Map<number, NearbyPage>();
    for (const { other, gapMs } of closest) {
        for (const pageIndex of photoPages.get(photoKey(other)) ?? []) {
            if (!pages.has(pageIndex)) pages.set(pageIndex, { pageIndex, gapMs });
        }
    }
    return { ordered, index, pages: [...pages.values()] };
}
