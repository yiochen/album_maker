import type { Album, Spread } from '../types';
import { APP_CONFIG } from '../config';
import { albumDB, settingsDB } from '../db';
import type { AlbumBase, AlbumRecord } from '../db';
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

/** The album is fine, but this version of the app does not know everything in it. */
export class NewerAlbumError extends Error {
    readonly albumName: string;

    constructor(albumName: string) {
        super(`Album "${albumName}" was saved by a newer version of the app`);
        this.name = 'NewerAlbumError';
        this.albumName = albumName;
    }
}

/** The same schema, but with any extra properties and any values where only some are known. */
const allowUnknown = (schema: unknown): unknown => {
    if (Array.isArray(schema)) return schema.map(allowUnknown);
    if (typeof schema !== 'object' || schema === null) return schema;
    return Object.fromEntries(Object.entries(schema)
        .filter(([key, value]) => !(key === 'additionalProperties' && value === false)
            // An array or a plain value is the keyword. An object is a property with that name.
            && !((key === 'enum' || key === 'const') && (Array.isArray(value) || typeof value !== 'object')))
        .map(([key, value]) => [key, allowUnknown(value)]));
};

let validateNewerAlbum: ValidateFunction<unknown> | undefined;

/** Tells an album from a newer version, which only has things added, from a damaged one. */
const isNewerAlbum = (album: unknown): boolean => {
    validateNewerAlbum ??= new Ajv().compile(allowUnknown(albumSchema) as object);
    return validateNewerAlbum(album);
};

/**
 * Turn parsed JSON from any version of the app into a valid Album.
 * Migrates image URLs to Asset IDs and system fonts to bundled ones first, then validates against the generated schema.
 * Unknown parts are never dropped: the next save would lose them. Throws `NewerAlbumError` for those.
 */
export const parseAlbumDocument = async (data: unknown): Promise<Album> => {
    const { album: linked } = await migrateAlbumDocument(data);
    const { album } = await migrateAlbumFonts(linked);
    if (!validateAlbum(album)) {
        const { errors } = validateAlbum;
        if (isNewerAlbum(album)) throw new NewerAlbumError((album as Album).name);
        console.error('Schema validation failed:', errors);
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

/** What this tab last loaded or saved of each album. */
interface KnownAlbum extends AlbumBase {
    data: string;
    /** Where edits go that were made to a version another device has replaced. */
    conflictCopyId?: string;
}
const knownAlbums = new Map<string, KnownAlbum>();

/** Account that new albums are synced to. Null when signed out: they stay on this device. */
let syncOwnerId: string | null = null;
export const setSyncOwner = (ownerId: string | null): void => {
    syncOwnerId = ownerId;
};

type AlbumChangeListener = (change: { conflictCopyName?: string }) => void;
const changeListeners = new Set<AlbumChangeListener>();

/** Calls `listener` after every save and delete made in this tab. */
export const onAlbumsChanged = (listener: AlbumChangeListener): (() => void) => {
    changeListeners.add(listener);
    return () => changeListeners.delete(listener);
};
const notifyChanged = (change: Parameters<AlbumChangeListener>[0] = {}) => {
    changeListeners.forEach((listener) => listener(change));
};

/** The same album under a new ID, to keep a version that another device's version replaces. */
export const toConflictCopy = (data: string, id: string = crypto.randomUUID()): AlbumRecord => {
    const album = JSON.parse(data) as Album;
    const name = `${album.name} (conflict copy)`;
    return { id, name, data: JSON.stringify({ ...album, id, name }), lastModified: Date.now() };
};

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

        const album = await parseAlbumDocument(data);
        // Nothing may be awaited between this and returning: from here on, saves count as edits of this version.
        knownAlbums.set(id, { origin: record.origin, data: JSON.stringify(album) });
        deletedAlbumIds.delete(id);
        return album;
    },

    /**
     * Save an album. If another device's version has replaced it since this tab loaded it, changes
     * go to a conflict copy instead.
     */
    async saveAlbum(album: Album): Promise<void> {
        if (deletedAlbumIds.has(album.id)) return;
        const data = JSON.stringify(album);
        const known = knownAlbums.get(album.id);
        const saved = await albumDB.save({ id: album.id, name: album.name, data }, known, syncOwnerId);
        if (saved) {
            const latest = knownAlbums.get(album.id);
            if (!latest) knownAlbums.set(album.id, { origin: saved.origin, data });
            else if (latest.origin === saved.origin) latest.data = data;
            notifyChanged();
            return;
        }
        if (!known || known.data === data) return;

        // Every later edit made to the same old version goes to the same copy.
        known.conflictCopyId ??= crypto.randomUUID();
        known.data = data;
        const copy = toConflictCopy(data, known.conflictCopyId);
        await albumDB.save(copy, undefined, syncOwnerId);
        notifyChanged({ conflictCopyName: copy.name });
    },

    /** Whether this tab's version of an album is still the stored one, apart from its own edits. */
    async isUpToDate(id: string): Promise<boolean> {
        const known = knownAlbums.get(id);
        if (!known || deletedAlbumIds.has(id)) return true;
        const record = await albumDB.get(id);
        return !!record && record.origin === known.origin;
    },

    // Delete an album
    async deleteAlbum(id: string): Promise<void> {
        deletedAlbumIds.add(id);
        try {
            await albumDB.delete(id, syncOwnerId);
        } catch (error) {
            deletedAlbumIds.delete(id);
            throw error;
        }
        notifyChanged();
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
