import { useState, useEffect } from 'react';
import type { Album } from '../types';
import { APP_CONFIG } from '../config';
import {
  albumStorage,
  createNewAlbum,
  loadFromLocalStorage,
  clearLocalStorage,
  NewerAlbumError,
} from '../services/storage';
import { initializeSources } from '../sources';
import { reportNewerAlbum } from '../states/updateStore';
import { useAlbumStore } from '../states/albumStore';
import { deleteLegacyDatabases } from '../db';
import { migrateToAssets } from '../services/assetMigration';
import { migrateStoredFonts } from '../services/fontMigration';
import { startAccount } from '../services/sync/syncService';
import { cacheFontsForOffline, waitForAssetRoute } from '../registerSW';

const SOURCE_INIT_TIMEOUT_MS = 8000;
const STORAGE_LOAD_TIMEOUT_MS = 8000;

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number, errorMessage: string): Promise<T> => {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => 
      setTimeout(() => reject(new Error(errorMessage)), timeoutMs)
    )
  ]);
};

/**
 * If the current album needs a newer version of the app, opens another one meanwhile. The newer one
 * stays the current album, so that it opens after reloading.
 */
async function loadCurrentAlbum(): Promise<Album> {
  try {
    return await albumStorage.loadCurrentAlbum();
  } catch (error) {
    if (!(error instanceof NewerAlbumError)) throw error;
    reportNewerAlbum(error.albumName, true);
    for (const { id } of await albumStorage.getAllAlbums()) {
      const other = await albumStorage.loadAlbum(id).catch(() => null);
      if (other) return other;
    }
    return createNewAlbum();
  }
}

/**
 * Hook for initializing the application state.
 *
 * Responsibilities:
 * 1. Waits for a service worker that can serve assets.
 * 2. Restores the signed-in account, or finishes signing in.
 * 3. Initializes external photo sources.
 * 4. Checks for legacy data in localStorage and moves it to IndexedDB.
 * 5. Migrates albums and uploads from before Asset IDs, and albums from before bundled fonts.
 * 6. Loads the most recent album from IndexedDB (or creates a new one).
 *
 * On failure it opens a new album and leaves stored data untouched, so the next start can retry.
 *
 * @returns An object containing the loading state.
 */
export const useAppInitialization = () => {
  const [isLoading, setIsLoading] = useState(true);
  const { setAlbum } = useAlbumStore();

  useEffect(() => {
    const init = async () => {
      try {
        await waitForAssetRoute();
        await deleteLegacyDatabases();
        await startAccount();

        // Initialize photo sources
        await withTimeout(
          initializeSources(),
          SOURCE_INIT_TIMEOUT_MS,
          `Source initialization timed out after ${SOURCE_INIT_TIMEOUT_MS}ms`
        );

        // Move legacy localStorage data to IndexedDB
        const legacyAlbum = loadFromLocalStorage();
        if (legacyAlbum) {
          const moved: Album = {
            ...legacyAlbum,
            id: crypto.randomUUID(),
            settings: legacyAlbum.settings || { ...APP_CONFIG.DEFAULT_ALBUM_SETTINGS },
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          await withTimeout(
            albumStorage.saveAlbum(moved),
            STORAGE_LOAD_TIMEOUT_MS,
            `Saving migrated album timed out after ${STORAGE_LOAD_TIMEOUT_MS}ms`
          );
          await withTimeout(
            albumStorage.setCurrentAlbumId(moved.id),
            STORAGE_LOAD_TIMEOUT_MS,
            `Persisting current album id timed out after ${STORAGE_LOAD_TIMEOUT_MS}ms`
          );
          clearLocalStorage();
        }

        // No timeout: hashing a large library can take a while and must not be cut short.
        await migrateToAssets();
        await migrateStoredFonts();

        setAlbum(await withTimeout(
          loadCurrentAlbum(),
          STORAGE_LOAD_TIMEOUT_MS,
          `Loading current album timed out after ${STORAGE_LOAD_TIMEOUT_MS}ms`
        ));
      } catch (error) {
        console.error('Failed to initialize app:', error);

        // Fallback to new album
        setAlbum(createNewAlbum());
      } finally {
        setIsLoading(false);
        cacheFontsForOffline();
      }
    };

    init();
  }, [setAlbum]);

  return { isLoading };
};
