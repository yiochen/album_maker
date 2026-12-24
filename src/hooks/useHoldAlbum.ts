import { useEffect } from 'react';
import { holdAlbum } from '../services/sync/editHold';

/** While `isHeld`, the open album is not replaced by a version from another device. */
export const useHoldAlbum = (isHeld: boolean) => {
    useEffect(() => (isHeld ? holdAlbum() : undefined), [isHeld]);
};
