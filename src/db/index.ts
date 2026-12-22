import Dexie, { Table } from 'dexie';
import { DB_NAME, LEGACY_DB_NAMES } from './constants';
import type { AssetRecord, LegacyUploadedImageRecord } from './assetTypes';

export type { AssetRecord, LegacyUploadedImageRecord } from './assetTypes';

// Types for database
export interface AlbumRecord {
    id: string;
    name: string;
    lastModified: number;
    data: string; // JSON stringified Album
}



export interface SettingsRecord {
    key: string;
    value: string;
}

// Database class
class AlbumDatabase extends Dexie {
    albums!: Table<AlbumRecord, string>;
    settings!: Table<SettingsRecord, string>;
    /** Pre-Asset uploads. Only the asset migration touches this table. */
    uploadedImages!: Table<LegacyUploadedImageRecord, string>;
    assets!: Table<AssetRecord, string>;

    constructor() {
        super(DB_NAME);

        this.version(1).stores({
            albums: 'id, name, lastModified',
            settings: 'key',
            uploadedImages: 'id, createdAt',
        });
        // Records are moved from uploadedImages by services/assetMigration.ts, not by a Dexie
        // upgrade: hashing is async and would let the upgrade transaction auto-commit.
        this.version(2).stores({
            assets: 'id, createdAt, *legacyIds',
        });
    }
}

// Singleton instance
export const db = new AlbumDatabase();

export const deleteLegacyDatabases = async (): Promise<void> => {
    await Promise.all(
        LEGACY_DB_NAMES.map((name) =>
            new Promise<void>((resolve, reject) => {
                const request = indexedDB.deleteDatabase(name);
                request.onsuccess = () => resolve();
                request.onerror = () => reject(request.error ?? new Error(`Failed to delete legacy DB ${name}`));
                request.onblocked = () => resolve();
            }),
        ),
    );
};

// Helper functions for album operations
export const albumDB = {
    async getAll(): Promise<AlbumRecord[]> {
        return db.albums.orderBy('lastModified').reverse().toArray();
    },

    async get(id: string): Promise<AlbumRecord | undefined> {
        return db.albums.get(id);
    },

    async save(album: AlbumRecord): Promise<void> {
        await db.albums.put({
            ...album,
            lastModified: Date.now(),
        });
    },

    /**
     * Replace an album's JSON with a migrated version, unless it was saved again in the meantime.
     * `lastModified`, and with it the album order, stays the same.
     */
    async replaceData(record: AlbumRecord, data: string): Promise<void> {
        await db.transaction('rw', db.albums, async () => {
            const current = await db.albums.get(record.id);
            if (current?.data === record.data) await db.albums.put({ ...current, data });
        });
    },

    async delete(id: string): Promise<void> {
        await db.albums.delete(id);
    },

    async exists(id: string): Promise<boolean> {
        const count = await db.albums.where('id').equals(id).count();
        return count > 0;
    },
};

// Helper functions for settings
export const settingsDB = {
    async get(key: string): Promise<string | null> {
        const record = await db.settings.get(key);
        return record?.value ?? null;
    },

    async set(key: string, value: string): Promise<void> {
        await db.settings.put({ key, value });
    },

    async delete(key: string): Promise<void> {
        await db.settings.delete(key);
    },
};


// Helper functions for assets
export const assetDB = {
    async get(id: string): Promise<AssetRecord | undefined> {
        return db.assets.get(id);
    },

    async getAll(): Promise<AssetRecord[]> {
        return db.assets.orderBy('createdAt').reverse().toArray();
    },

    async getAllIds(): Promise<string[]> {
        return db.assets.toCollection().primaryKeys();
    },

    /** Store an asset unless its ID is already present. Existing bytes are never overwritten. */
    async addIfAbsent(record: AssetRecord): Promise<void> {
        await db.transaction('rw', db.assets, async () => {
            if (await db.assets.where('id').equals(record.id).count() === 0) {
                await db.assets.add(record);
            }
        });
    },

    /** Asset ID now holding the bytes of a pre-Asset upload, if it has been migrated. */
    async findIdByLegacyId(legacyId: string): Promise<string | undefined> {
        const [id] = await db.assets.where('legacyIds').equals(legacyId).primaryKeys();
        return id;
    },

    /**
     * Move a pre-Asset upload into the assets table. The upload is deleted in the same
     * transaction that stores its bytes, so it is never lost and never kept twice.
     */
    async replaceUpload(uploadId: string, record: AssetRecord): Promise<void> {
        await db.transaction('rw', db.assets, db.uploadedImages, async () => {
            const target = await db.assets.get(record.id) ?? record;
            const legacyIds = [...new Set([...(target.legacyIds ?? []), uploadId])];
            await db.assets.put({ ...target, legacyIds });
            await db.uploadedImages.delete(uploadId);
        });
    },
};
