/** Puts photos from Google Photos into an album. Shared with the server, which does it when no device has the app open. */
import type { Album, ImageContent, PageElement, PoolImage, Spread } from '../types';
import { isImageElement } from '../types';
import type { GoogleImportedPhoto } from '../types/server';
import { calculateThumbnailSize, THUMBNAIL_MAX_DIMENSION } from './assetSizes';

export const GOOGLE_PHOTOS_SOURCE_ID = 'google-photos';

export type PhotoVersion = Pick<PoolImage, 'sourceId' | 'sourceImageId' | 'assetId' | 'width' | 'height' | 'video'>;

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

/** Puts new images first, in place of other versions of them. Those pass on their tags. */
export function mergeIntoPool(pool: PoolImage[], images: PoolImage[]): PoolImage[] {
    const newKeys = new Set(images.map(photoKey));
    const tagIds = new Map(pool.map((image) => [photoKey(image), image.tagIds]));
    const tagged = images.map((image) => {
        const kept = tagIds.get(photoKey(image));
        return kept ? { ...image, tagIds: kept } : image;
    });
    return [...tagged, ...pool.filter((image) => !newKeys.has(photoKey(image)))];
}

/** Those that the pool does not have in this version. */
export function findNewImages<T extends PhotoVersion>(pool: PoolImage[], photos: T[]): T[] {
    const assetIds = new Map(pool.map((image) => [photoKey(image), image.assetId]));
    return photos.filter((photo) => assetIds.get(photoKey(photo)) !== photo.assetId);
}

const toVersion = (content: ImageContent, { assetId, width, height, video }: AssetReplacement): ImageContent => ({
    ...content,
    ...(video && { video }),
    assetId,
    originalWidth: width,
    originalHeight: height,
    originalAspectRatio: (width || 1) / (height || 1),
});

export interface PlacedPhotoUpdate {
    /** By element ID, before and after. */
    oldElements: Map<string, PageElement>;
    newElements: Map<string, PageElement>;
    photoCount: number;
}

/**
 * Finds photos on the pages that are there in another version. Frames keep their size, crop and rotation.
 * Leaves alone pictures whose frame was chosen from a video: the photo is only the still.
 */
export function updatePlaced(spreads: Spread[], photos: PhotoVersion[]): PlacedPhotoUpdate {
    const latest = new Map(photos.map((photo) => [photoKey(photo), photo]));
    const newElements = new Map<string, PageElement>();
    const oldElements = new Map<string, PageElement>();
    const changedKeys = new Set<string>();
    for (const element of spreads.flatMap(({ elements }) => elements)) {
        if (!isImageElement(element) || element.content.isPlaceholder || element.content.video?.time !== undefined) continue;
        const photo = latest.get(photoKey(element.content));
        if (!photo || photo.assetId === element.content.assetId) continue;
        oldElements.set(element.id, element);
        newElements.set(element.id, { ...element, content: toVersion(element.content, photo) });
        changedKeys.add(photoKey(photo));
    }
    return { oldElements, newElements, photoCount: changedKeys.size };
}

/** What takes the place of an Asset ID. */
export type AssetReplacement = Pick<PoolImage, 'assetId' | 'width' | 'height' | 'video'>;

/** Puts originals in the place of their pending versions. Nothing looks different, so page thumbnails stay valid. */
export function replaceAssets(album: Album, replacements: ReadonlyMap<string, AssetReplacement>): Album {
    if (replacements.size === 0) return album;
    let hasChanged = false;
    const find = (assetId: string | null) => {
        const replacement = assetId ? replacements.get(assetId) : undefined;
        if (replacement) hasChanged = true;
        return replacement;
    };
    const imagePool = album.imagePool.map((image) => {
        const replacement = find(image.assetId);
        return replacement ? { ...image, ...replacement } : image;
    });
    const spreads = album.spreads.map((spread) => {
        if (!spread.elements.some((element) => isImageElement(element) && find(element.content.assetId))) return spread;
        return {
            ...spread,
            elements: spread.elements.map((element) => {
                const replacement = isImageElement(element) ? find(element.content.assetId) : undefined;
                return replacement && isImageElement(element) ? { ...element, content: toVersion(element.content, replacement) } : element;
            }),
        };
    });
    return hasChanged ? { ...album, imagePool, spreads } : album;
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
