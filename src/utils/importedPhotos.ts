/** Puts photos from Google Photos into an album. Shared with the server, which does it when no device has the app open. */
import type { Album, PageElement, PoolImage, Spread } from '../types';
import { isImageElement } from '../types';
import type { GoogleImportedPhoto } from '../types/server';
import { calculateThumbnailSize, THUMBNAIL_MAX_DIMENSION } from './assetSizes';

export const GOOGLE_PHOTOS_SOURCE_ID = 'google-photos';

export type PhotoVersion = Pick<PoolImage, 'sourceId' | 'sourceImageId' | 'assetId' | 'width' | 'height'>;

/** The same for all versions of a photo. */
export const photoKey = ({ sourceId, sourceImageId }: Pick<PoolImage, 'sourceId' | 'sourceImageId'>): string => `${sourceId}/${sourceImageId}`;

export function toPoolImage(photo: GoogleImportedPhoto): PoolImage {
    const thumbnail = calculateThumbnailSize(photo.width, photo.height, THUMBNAIL_MAX_DIMENSION, THUMBNAIL_MAX_DIMENSION);
    return {
        id: crypto.randomUUID(),
        sourceId: GOOGLE_PHOTOS_SOURCE_ID,
        ...photo,
        thumbnailWidth: thumbnail.width,
        thumbnailHeight: thumbnail.height,
    };
}

/** Puts new images first, in place of other versions of them. */
export function mergeIntoPool(pool: PoolImage[], images: PoolImage[]): PoolImage[] {
    const newKeys = new Set(images.map(photoKey));
    return [...images, ...pool.filter((image) => !newKeys.has(photoKey(image)))];
}

/** Those that the pool does not have in this version. */
export function findNewImages<T extends PhotoVersion>(pool: PoolImage[], photos: T[]): T[] {
    const assetIds = new Map(pool.map((image) => [photoKey(image), image.assetId]));
    return photos.filter((photo) => assetIds.get(photoKey(photo)) !== photo.assetId);
}

export interface PlacedPhotoUpdate {
    /** By element ID, before and after. */
    oldElements: Map<string, PageElement>;
    newElements: Map<string, PageElement>;
    photoCount: number;
}

/** Finds photos on the pages that are there in another version. Frames keep their size, crop and rotation. */
export function updatePlaced(spreads: Spread[], photos: PhotoVersion[]): PlacedPhotoUpdate {
    const latest = new Map(photos.map((photo) => [photoKey(photo), photo]));
    const newElements = new Map<string, PageElement>();
    const oldElements = new Map<string, PageElement>();
    const changedKeys = new Set<string>();
    for (const element of spreads.flatMap(({ elements }) => elements)) {
        if (!isImageElement(element) || element.content.isPlaceholder) continue;
        const photo = latest.get(photoKey(element.content));
        if (!photo || photo.assetId === element.content.assetId) continue;
        const { assetId, width, height } = photo;
        oldElements.set(element.id, element);
        newElements.set(element.id, {
            ...element,
            content: {
                ...element.content,
                assetId,
                originalWidth: width,
                originalHeight: height,
                originalAspectRatio: (width || 1) / (height || 1),
            },
        });
        changedKeys.add(photoKey(photo));
    }
    return { oldElements, newElements, photoCount: changedKeys.size };
}

/** Adds photos to the image pool and updates them on the pages. Null if the album has them all already. */
export function addImportedPhotos(album: Album, photos: PoolImage[]): Album | null {
    const newImages = findNewImages(album.imagePool, photos);
    const { newElements } = updatePlaced(album.spreads, photos);
    if (newImages.length === 0 && newElements.size === 0) return null;
    return {
        ...album,
        imagePool: mergeIntoPool(album.imagePool, newImages),
        spreads: album.spreads.map((spread) => (
            spread.elements.some(({ id }) => newElements.has(id))
                ? { ...spread, versionId: crypto.randomUUID(), elements: spread.elements.map((element) => newElements.get(element.id) ?? element) }
                : spread
        )),
        updatedAt: Date.now(),
    };
}
