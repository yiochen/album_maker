import { useEffect } from 'react';
import { debouncedSave, immediatelyFlushSave } from '../services/storage';
import { useAlbum, useAlbumStore } from '../states/albumStore';

const flush = () => {
    const { album } = useAlbumStore.getState();
    if (!album) return;
    immediatelyFlushSave(album).catch((error) => console.error('Failed to save album:', error));
};

/**
 * Hook to automatically save the album state to IndexedDB.
 *
 * Every change is saved in the same tick, and once more when the component unmounts or the page
 * unloads. Only the open album is ever saved: writing an older one could overwrite a version that
 * has just arrived from another device.
 */
export const useAutoSave = () => {
    const album = useAlbum();

    useEffect(() => {
        if (album) debouncedSave(album);
    }, [album]);

    useEffect(() => {
        window.addEventListener('beforeunload', flush);
        return () => {
            window.removeEventListener('beforeunload', flush);
            flush();
        };
    }, []);
};
