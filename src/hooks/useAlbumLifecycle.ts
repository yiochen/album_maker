import { useCallback } from 'react';
import { useAlbumStore } from '../states/albumStore';
import { useUIStore } from '../states/uiStore';
import { APP_CONFIG } from '../config';
import {
    albumStorage,
    createNewAlbum,
} from '../services/storage';
import { SPREAD_THUMBNAIL_CACHE } from '../swMessages';
import { exportAlbumArchive, importAlbumFile } from '../services/albumArchive';

/**
 * Hook for album lifecycle operations.
 * Handles CRUD operations and import/export functionality.
 */
export const useAlbumLifecycle = () => {
    const { album, setAlbum } = useAlbumStore();
    const { setCurrentSpreadIndex, setSelectedElementId } = useUIStore();

    /**
     * Resets UI state to initial values after album changes.
     */
    const resetUIState = useCallback(() => {
        setCurrentSpreadIndex(0);
        setSelectedElementId(null);
    }, [setCurrentSpreadIndex, setSelectedElementId]);

    /**
     * Loads and switches to an existing album by ID. Resolves to whether it could be opened.
     */
    const handleSelectAlbum = useCallback(
        async (id: string): Promise<boolean> => {
            const newAlbum = await albumStorage.loadAlbum(id).catch((error) => {
                console.error('Failed to load album:', error);
                return null;
            });
            if (!newAlbum) return false;
            if (!newAlbum.settings) {
                newAlbum.settings = { ...APP_CONFIG.DEFAULT_ALBUM_SETTINGS };
            }
            await albumStorage.setCurrentAlbumId(id);
            setAlbum(newAlbum);
            resetUIState();
            return true;
        },
        [setAlbum, resetUIState]
    );

    /**
     * Creates a new album with the given name.
     */
    const handleCreateAlbum = useCallback(
        async (name: string) => {
            const newAlbum = createNewAlbum(name);
            await albumStorage.saveAlbum(newAlbum);
            await albumStorage.setCurrentAlbumId(newAlbum.id);
            setAlbum(newAlbum);
            resetUIState();
        },
        [setAlbum, resetUIState]
    );

    /** Opens the most recently changed album other than `id`, or a new one when there is none. */
    const openAnotherAlbum = useCallback(async (id: string) => {
        for (const candidate of await albumStorage.getAllAlbums()) {
            if (candidate.id !== id && await handleSelectAlbum(candidate.id)) return;
        }
        await handleCreateAlbum(createNewAlbum().name);
    }, [handleSelectAlbum, handleCreateAlbum]);

    /**
     * Deletes an album by ID. Deleting the open album opens another one first.
     */
    const handleDeleteAlbum = useCallback(async (id: string) => {
        if (useAlbumStore.getState().album?.id === id) await openAnotherAlbum(id);
        await albumStorage.deleteAlbum(id);

        // Clear thumbnail cache for this album
        try {
            const cache = await caches.open(SPREAD_THUMBNAIL_CACHE);
            const keys = await cache.keys();
            const prefix = `/__local__/spreadThumbnails/${id}/`;

            for (const request of keys) {
                if (new URL(request.url).pathname.startsWith(prefix)) {
                    await cache.delete(request);
                }
            }
        } catch (e) {
            console.warn('Failed to clean up album cache:', e);
        }
    }, [openAnotherAlbum]);

    /**
     * Imports an album archive (or an old JSON export) and switches to it.
     * Resolves to the number of photos that could not be restored.
     */
    const handleImportAlbum = useCallback(async (file: File): Promise<number> => {
        const { album: imported, missingAssetCount } = await importAlbumFile(file);
        setAlbum(imported);
        resetUIState();
        return missingAssetCount;
    }, [setAlbum, resetUIState]);

    /**
     * Downloads the current album and its photos as one zip.
     * Resolves to the number of photos that could not be included.
     */
    const handleExportAlbum = useCallback(async (): Promise<number> => {
        if (!album) return 0;
        return (await exportAlbumArchive(album)).missingAssetCount;
    }, [album]);

    return {
        handleSelectAlbum,
        handleCreateAlbum,
        handleDeleteAlbum,
        handleImportAlbum,
        handleExportAlbum,
    };
};
