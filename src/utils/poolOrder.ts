import type { ImageContent, PoolImage } from '../types';
import { photoKey } from './importedPhotos';
import { getTakenOn } from './photoDate';

/** Photos that are not on a page yet come first. Otherwise the order stays the same. */
export function sortUnusedFirst(images: PoolImage[], usedImageKeys: ReadonlySet<string>): PoolImage[] {
    const isUsed = (image: PoolImage) => usedImageKeys.has(photoKey(image));
    return [...images.filter((image) => !isUsed(image)), ...images.filter(isUsed)];
}

const DAY_MS = 86_400_000;

/** Photos from that day (YYYY-MM-DD) or the day before or after come first, for finding another one of the same occasion. */
export function sortSameOccasionFirst(images: PoolImage[], usedImageKeys: ReadonlySet<string>, day: string | null): PoolImage[] {
    const sorted = sortUnusedFirst(images, usedImageKeys);
    if (!day) return sorted;
    const isNear = (image: PoolImage) => {
        const takenOn = getTakenOn(image);
        return !!takenOn && Math.abs(Date.parse(takenOn) - Date.parse(day)) <= DAY_MS;
    };
    return [...sorted.filter(isNear), ...sorted.filter((image) => !isNear(image))];
}

/** The day a placed photo was taken. Photos placed before the app kept dates get it from the pool. */
export function findPhotoDay(content: ImageContent, pool: PoolImage[]): string | null {
    const source = pool.find((image) => photoKey(image) === photoKey(content));
    return content.takenOn ?? (source && getTakenOn(source)) ?? null;
}
