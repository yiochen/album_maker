import { useMemo } from 'react';
import { useAlbumId, useAlbumImagePool, useAlbumTags, useUsedImageKeys } from '../states/albumStore';
import { usePhotoOrderStore } from '../states/photoOrderStore';
import { useTagFilter, useTagFilterStore } from '../states/tagFilterStore';
import type { PhotoTag, PoolImage } from '../types';
import { sortByDateTaken } from '../utils/poolOrder';
import { filterByTags, getTags, NO_FILTER, type TagFilter } from '../utils/photoTags';

export interface PhotoTags {
    tags: PhotoTag[];
    filter: TagFilter;
    /** The photos that the tags leave, in the order that the user chose. */
    visible: PoolImage[];
    /** With the hidden ones. */
    totalCount: number;
    toggle: (id: string) => void;
    /** Hides everything without this tag. Again: shows it again. */
    toggleOnly: (id: string) => void;
    showAll: () => void;
}

/** The tags above a list of photos, and the photos they leave. */
export function usePhotoTags(): PhotoTags {
    const albumId = useAlbumId();
    const pool = useAlbumImagePool();
    const ownTags = useAlbumTags();
    const usedImageKeys = useUsedImageKeys();
    const filter = useTagFilter(albumId);
    const order = usePhotoOrderStore((state) => state.order);
    const tags = useMemo(() => getTags(pool, ownTags), [pool, ownTags]);
    const sorted = useMemo(() => (order === 'oldest' ? sortByDateTaken(pool) : pool), [order, pool]);
    const visible = useMemo(() => filterByTags(sorted, tags, filter, usedImageKeys), [sorted, tags, filter, usedImageKeys]);

    const setFilter = (next: TagFilter) => {
        if (albumId) useTagFilterStore.getState().setFilter(albumId, next);
    };
    const { hiddenIds, onlyId } = filter;
    const without = (id: string) => hiddenIds.filter((hiddenId) => hiddenId !== id);
    return {
        tags,
        filter,
        visible,
        totalCount: pool.length,
        toggle: (id) => {
            if (id === onlyId) setFilter({ hiddenIds, onlyId: null });
            else setFilter({ onlyId, hiddenIds: hiddenIds.includes(id) ? without(id) : [...hiddenIds, id] });
        },
        toggleOnly: (id) => setFilter({ hiddenIds: without(id), onlyId: id === onlyId ? null : id }),
        showAll: () => setFilter(NO_FILTER),
    };
}
