import { useMemo } from 'react';
import { useAlbumId, useAlbumImagePool, useAlbumTags, useUsedImageKeys } from '../states/albumStore';
import { useLocatedPhotoStore } from '../states/locatedPhotoStore';
import { usePhotoOrderStore, type PhotoOrder } from '../states/photoOrderStore';
import { useTagFilter, useTagFilterStore } from '../states/tagFilterStore';
import type { PhotoTag, PoolImage } from '../types';
import { photoKey } from '../utils/importedPhotos';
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
    order: PhotoOrder;
    setOrder: (order: PhotoOrder) => void;
    /** The photo that the list was opened for. Until something is filtered, all photos are shown around it. */
    located: PoolImage | null;
    /** Goes back to the user's own filter and order. Undefined if that would change nothing. */
    stopLocating?: () => void;
}

/** The tags above a list of photos, and the photos they leave. */
export function usePhotoTags(): PhotoTags {
    const albumId = useAlbumId();
    const pool = useAlbumImagePool();
    const ownTags = useAlbumTags();
    const usedImageKeys = useUsedImageKeys();
    const ownFilter = useTagFilter(albumId);
    const { order: ownOrder, setOrder: setOwnOrder } = usePhotoOrderStore();
    const { located: request, setOrder: setLocatedOrder, clear } = useLocatedPhotoStore();
    const located = useMemo(() => (
        (request && pool.find((image) => photoKey(image) === request.key)) ?? null
    ), [pool, request]);
    const filter = located ? NO_FILTER : ownFilter;
    const order = located && request ? request.order : ownOrder;
    const tags = useMemo(() => getTags(pool, ownTags), [pool, ownTags]);
    const sorted = useMemo(() => (order === 'oldest' ? sortByDateTaken(pool) : pool), [order, pool]);
    const visible = useMemo(() => filterByTags(sorted, tags, filter, usedImageKeys), [sorted, tags, filter, usedImageKeys]);

    const setFilter = (next: TagFilter) => {
        clear();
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
        order,
        setOrder: (next) => {
            setOwnOrder(next);
            setLocatedOrder(next);
        },
        located,
        stopLocating: located && (ownFilter !== NO_FILTER || ownOrder !== order) ? clear : undefined,
    };
}
