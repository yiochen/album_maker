import { useCallback } from 'react';
import { useAlbumStore } from '../states/albumStore';
import { reportNewerAlbum } from '../states/updateStore';
import type { Album } from '../types';
import { useUIStore } from '../states/uiStore';
import { APP_CONFIG } from '../config';
import {
    albumStorage,
    createNewAlbum,
    immediatelyFlushSave,
    NewerAlbumError,
} from '../services/storage';
import { deleteAlbumThumbnails } from '../services/thumbnailCache';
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
                if (error instanceof NewerAlbumError) reportNewerAlbum(error.albumName, true);
                else console.error('Failed to load album:', error);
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
        await deleteAlbumThumbnails(id);
    }, [openAnotherAlbum]);

    /**
     * Shows the stored version of the open album if another device's version has replaced it.
     * Opens another album if it was deleted there.
     */
    const refreshOpenAlbum = useCallback(async () => {
        const { album: open } = useAlbumStore.getState();
        if (!open || await albumStorage.isUpToDate(open.id)) return;
        // Changes that are not stored yet go to a conflict copy.
        await immediatelyFlushSave(open);
        let stored: Album | null;
        try {
            stored = await albumStorage.loadAlbum(open.id);
        } catch (error) {
            // Another tab with a newer version of the app has saved it.
            if (!(error instanceof NewerAlbumError)) throw error;
            reportNewerAlbum(error.albumName, false);
            return;
        }
        if (useAlbumStore.getState().album?.id !== open.id) return;
        if (!stored) {
            await openAnotherAlbum(open.id);
            return;
        }
        setAlbum(stored);
        setSelectedElementId(null);
        const { currentSpreadIndex } = useUIStore.getState();
        setCurrentSpreadIndex(Math.max(0, Math.min(currentSpreadIndex, stored.spreads.length - 1)));
    }, [openAnotherAlbum, setAlbum, setCurrentSpreadIndex, setSelectedElementId]);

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
        refreshOpenAlbum,
    };
};
