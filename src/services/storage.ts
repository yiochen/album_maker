import type { Album, Spread } from '../types';
import { APP_CONFIG } from '../config';
import { albumDB, settingsDB } from '../db';
import Ajv from 'ajv';
import type { ValidateFunction } from 'ajv';
import albumSchema from '../schemas/albumSchema.json';
import { migrateAlbumDocument } from './assetMigration';
import { migrateAlbumFonts } from './fontMigration';

let validateAlbum: ValidateFunction<unknown>;
try {
    const ajv = new Ajv();
    validateAlbum = ajv.compile(albumSchema);
} catch (error) {
    console.error('Failed to compile JSON schema:', error);
    validateAlbum = (() => true) as unknown as ValidateFunction<unknown>; // Fallback to allow loading if schema fails
}

/**
 * Turn parsed JSON from any version of the app into a valid Album.
 * Migrates image URLs to Asset IDs and system fonts to bundled ones first, then validates against the generated schema.
 */
export const parseAlbumDocument = async (data: unknown): Promise<Album> => {
    const { album: linked } = await migrateAlbumDocument(data);
    const { album } = await migrateAlbumFonts(linked);
    if (!validateAlbum(album)) {
        console.error('Schema validation failed:', validateAlbum.errors);
        throw new Error('Schema validation failed');
    }
    return album as Album;
};

// Create a new empty album
export const createNewAlbum = (name: string = 'Untitled Album'): Album => {
    const now = Date.now();
    const albumId = crypto.randomUUID();

    return {
        id: albumId,
        name,
        settings: { ...APP_CONFIG.DEFAULT_ALBUM_SETTINGS },
        createdAt: now,
        updatedAt: now,
        spreads: [createNewSpread()], // Start with one spread
        imagePool: [],
    };
};

// Create a new empty spread
export const createNewSpread = (): Spread => {
    return {
        id: crypto.randomUUID(),
        versionId: crypto.randomUUID(),
        elements: [],
        background: '#ffffff',
    };
};

/** Albums deleted since the app started. Auto-save may still hold a copy of one and must not bring it back. */
const deletedAlbumIds = new Set<string>();

// Album operations using IndexedDB
export const albumStorage = {
    // Get all albums (metadata only)
    async getAllAlbums(): Promise<{ id: string; name: string; lastModified: number }[]> {
        const records = await albumDB.getAll();
        return records.map(r => ({
            id: r.id,
            name: r.name,
            lastModified: r.lastModified,
        }));
    },

    // Load a specific album
    async loadAlbum(id: string): Promise<Album | null> {
        const record = await albumDB.get(id);
        if (!record) return null;

        let data: unknown;
        try {
            data = JSON.parse(record.data);
        } catch {
            console.error('Failed to parse album data');
            return null;
        }

        return parseAlbumDocument(data);
    },

    // Save an album
    async saveAlbum(album: Album): Promise<void> {
        if (deletedAlbumIds.has(album.id)) return;
        await albumDB.save({
            id: album.id,
            name: album.name,
            lastModified: Date.now(),
            data: JSON.stringify(album),
        });
    },

    // Delete an album
    async deleteAlbum(id: string): Promise<void> {
        deletedAlbumIds.add(id);
        try {
            await albumDB.delete(id);
        } catch (error) {
            deletedAlbumIds.delete(id);
            throw error;
        }
    },

    // Get current album ID
    async getCurrentAlbumId(): Promise<string | null> {
        return settingsDB.get(APP_CONFIG.CURRENT_ALBUM_KEY);
    },

    // Set current album ID
    async setCurrentAlbumId(id: string): Promise<void> {
        await settingsDB.set(APP_CONFIG.CURRENT_ALBUM_KEY, id);
    },

    // Load current album or create new one
    async loadCurrentAlbum(): Promise<Album> {
        const currentId = await this.getCurrentAlbumId();

        if (currentId) {
            const album = await this.loadAlbum(currentId);
            if (album) return album;
        }

        // No current album, create a new one
        const newAlbum = createNewAlbum();
        await this.saveAlbum(newAlbum);
        await this.setCurrentAlbumId(newAlbum.id);
        return newAlbum;
    },
};

// Auto-save with microtask bundling
// Using a microtask ensures that multiple synchronous state changes 
// (e.g., updating multiple elements, or updating box + content)
// are bundled into a single IndexedDB write at the end of the current tick.
let isSavePending = false;
let pendingAlbumToSave: Album | null = null;

export const debouncedSave = (album: Album): void => {
    pendingAlbumToSave = album;

    if (!isSavePending) {
        isSavePending = true;
        queueMicrotask(async () => {
            if (!pendingAlbumToSave) {
                isSavePending = false;
                return;
            }

            const albumToSave = pendingAlbumToSave;
            pendingAlbumToSave = null;
            isSavePending = false;

            try {
                await albumStorage.saveAlbum(albumToSave);
                console.debug('Album auto-saved (microtask)');
            } catch (error) {
                console.error('Failed to auto-save album:', error);
            }
        });
    }
};

export const immediatelyFlushSave = async (album: Album): Promise<void> => {
    pendingAlbumToSave = null;
    isSavePending = false;
    await albumStorage.saveAlbum(album);
};

// Legacy: Load from localStorage (for migration)
export const loadFromLocalStorage = (): Album | null => {
    try {
        const data = localStorage.getItem(APP_CONFIG.LOCAL_STORAGE_KEY);
        if (!data) return null;
        return JSON.parse(data) as Album;
    } catch {
        return null;
    }
};

// Legacy: Clear localStorage after migration
export const clearLocalStorage = (): void => {
    localStorage.removeItem(APP_CONFIG.LOCAL_STORAGE_KEY);
};
