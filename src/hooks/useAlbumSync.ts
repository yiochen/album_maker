import { useEffect } from 'react';
import { startSync } from '../services/sync/syncService';
import { useAlbumLifecycle } from './useAlbumLifecycle';

/** Keeps stored albums in step with the server, and the open album in step with the stored one. */
export const useAlbumSync = (isLoading: boolean) => {
    const { refreshOpenAlbum } = useAlbumLifecycle();

    useEffect(() => {
        if (!isLoading) startSync(refreshOpenAlbum);
    }, [isLoading, refreshOpenAlbum]);
};
