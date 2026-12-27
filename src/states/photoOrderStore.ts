import { create } from 'zustand';

const STORAGE_KEY = 'album-maker-photo-order';

/** `oldest`: by the day they were taken. `imported`: the latest import first, as in the image pool. */
export type PhotoOrder = 'oldest' | 'imported';

function readOrder(): PhotoOrder {
    try {
        return localStorage.getItem(STORAGE_KEY) === 'imported' ? 'imported' : 'oldest';
    } catch {
        return 'oldest';
    }
}

interface PhotoOrderState {
    order: PhotoOrder;
    setOrder: (order: PhotoOrder) => void;
}

/** The order of the photo lists, for all albums on this device. */
export const usePhotoOrderStore = create<PhotoOrderState>((set) => ({
    order: readOrder(),
    setOrder: (order) => {
        set({ order });
        try {
            localStorage.setItem(STORAGE_KEY, order);
        } catch (error) {
            // Only a convenience, so a full or blocked storage must not get in the way.
            console.warn('The order of photos can not be remembered:', error);
        }
    },
}));
