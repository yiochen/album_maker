/** Tags of the photos in the image pool, and which photos they hide. */
import type { Album, PhotoTag, PoolImage } from '../types';
import { photoKey } from './importedPhotos';

/** These follow from the photos, so they are never stored and can't be changed. */
export const USED_TAG: PhotoTag = { id: 'used', name: 'Used' };
export const PHOTO_TAG: PhotoTag = { id: 'photo', name: 'Photo' };
export const VIDEO_TAG: PhotoTag = { id: 'video', name: 'Video' };

export const TAG_NAME_MAX_LENGTH = 30;

export interface TagFilter {
    /** Photos with any of these tags are hidden. */
    hiddenIds: string[];
    /** If set, photos without this tag are hidden too. */
    onlyId: string | null;
}

export const NO_FILTER: TagFilter = { hiddenIds: [], onlyId: null };

/** The tags to filter by. Telling photos from videos only makes sense if there are videos. */
export const getTags = (pool: PoolImage[], ownTags: PhotoTag[]): PhotoTag[] => [
    USED_TAG,
    ...(pool.some(({ video }) => video) ? [PHOTO_TAG, VIDEO_TAG] : []),
    ...ownTags,
];

const hasTag = (image: PoolImage, id: string, usedImageKeys: ReadonlySet<string>): boolean => {
    if (id === USED_TAG.id) return usedImageKeys.has(photoKey(image));
    if (id === PHOTO_TAG.id) return !image.video;
    if (id === VIDEO_TAG.id) return !!image.video;
    return !!image.tagIds?.includes(id);
};

/** Tags that are not in `tags` any more, such as deleted ones, hide nothing. */
export function filterByTags(pool: PoolImage[], tags: PhotoTag[], { hiddenIds, onlyId }: TagFilter, usedImageKeys: ReadonlySet<string>): PoolImage[] {
    const hidden = tags.filter(({ id }) => hiddenIds.includes(id));
    const only = tags.find(({ id }) => id === onlyId);
    return pool.filter((image) => (
        !hidden.some(({ id }) => hasTag(image, id, usedImageKeys)) && (!only || hasTag(image, only.id, usedImageKeys))
    ));
}

const toKey = (name: string) => name.trim().toLocaleLowerCase();
export const findTagByName = (tags: PhotoTag[], name: string): PhotoTag | undefined => tags.find((tag) => toKey(tag.name) === toKey(name));
export const isAutomaticName = (name: string): boolean => !!findTagByName([USED_TAG, PHOTO_TAG, VIDEO_TAG], name);

export const addTag = (album: Album, tag: PhotoTag): Album => ({ ...album, tags: [...(album.tags ?? []), tag] });

export const renameTag = (album: Album, id: string, name: string): Album => ({
    ...album, tags: album.tags?.map((tag) => (tag.id === id ? { ...tag, name } : tag)),
});

export function setTagged(album: Album, tagId: string, imageIds: string[], isTagged: boolean): Album {
    const changedIds = new Set(imageIds);
    return {
        ...album,
        imagePool: album.imagePool.map((image) => {
            if (!changedIds.has(image.id) || !!image.tagIds?.includes(tagId) === isTagged) return image;
            const { tagIds = [], ...rest } = image;
            const next = isTagged ? [...tagIds, tagId] : tagIds.filter((id) => id !== tagId);
            return next.length > 0 ? { ...rest, tagIds: next } : rest;
        }),
    };
}

/** The photos stay. */
export function deleteTag(album: Album, id: string): Album {
    const untagged = setTagged(album, id, album.imagePool.map((image) => image.id), false);
    return { ...untagged, tags: album.tags?.filter((tag) => tag.id !== id) };
}
