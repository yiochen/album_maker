import { create } from 'zustand';
import { NO_FILTER, type TagFilter } from '../utils/photoTags';

const STORAGE_KEY = 'album-maker-tag-filters';

function readFilters(): Record<string, TagFilter> {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, TagFilter>;
    } catch {
        return {};
    }
}

interface TagFilterState {
    /** By album ID. */
    filters: Record<string, TagFilter>;
    setFilter: (albumId: string, filter: TagFilter) => void;
}

/** Which tags are switched off in the photo lists. Every device has its own, so it is not part of the album. */
export const useTagFilterStore = create<TagFilterState>((set, get) => ({
    filters: readFilters(),
    setFilter: (albumId, filter) => {
        const filters = { ...get().filters, [albumId]: filter };
        if (filter.hiddenIds.length === 0 && !filter.onlyId) delete filters[albumId];
        set({ filters });
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(filters));
        } catch (error) {
            // Only a convenience, so a full or blocked storage must not get in the way.
            console.warn('The tag filter can not be remembered:', error);
        }
    },
}));

export const useTagFilter = (albumId: string | undefined): TagFilter => (
    useTagFilterStore((state) => (albumId && state.filters[albumId]) || NO_FILTER)
);
