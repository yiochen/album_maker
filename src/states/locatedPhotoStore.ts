import { create } from 'zustand';
import type { PoolImage } from '../types';
import { photoKey } from '../utils/importedPhotos';
import type { PhotoOrder } from './photoOrderStore';

export interface LocatedPhoto {
    /** Its `photoKey`, because importing a photo again gives it another ID. */
    key: string;
    /** By date at first, so that its neighbours are the photos taken before and after it. */
    order: PhotoOrder;
}

interface LocatedPhotoState {
    located: LocatedPhoto | null;
    locate: (photo: Pick<PoolImage, 'sourceId' | 'sourceImageId'>) => void;
    setOrder: (order: PhotoOrder) => void;
    clear: () => void;
}

/**
 * The photo of a page that the photo list was opened for. Meanwhile the list shows all photos,
 * and the user's own tag filter and order stay stored for afterwards.
 */
export const useLocatedPhotoStore = create<LocatedPhotoState>((set) => ({
    located: null,
    locate: (photo) => set({ located: { key: photoKey(photo), order: 'oldest' } }),
    setOrder: (order) => set(({ located }) => ({ located: located && { ...located, order } })),
    clear: () => set({ located: null }),
}));
