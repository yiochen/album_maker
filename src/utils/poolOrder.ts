import type { ImageContent, PoolImage } from '../types';
import { photoKey } from './importedPhotos';
import { getTakenOn } from './photoDate';

const DAY_MS = 86_400_000;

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
