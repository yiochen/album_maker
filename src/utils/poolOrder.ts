import type { PoolImage } from '../types';
import { photoKey } from './importedPhotos';

/** Photos that are not on a page yet come first. Otherwise the order stays the same. */
export function sortUnusedFirst(images: PoolImage[], usedImageKeys: ReadonlySet<string>): PoolImage[] {
    const isUsed = (image: PoolImage) => usedImageKeys.has(photoKey(image));
    return [...images.filter((image) => !isUsed(image)), ...images.filter(isUsed)];
}
