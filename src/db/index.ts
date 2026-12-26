import Dexie, { Table } from 'dexie';
import type { Album } from '../types';
import { hasPendingAssets, isEmptyAlbum } from '../utils/albumAssets';
import { PENDING_PREFIX } from '../utils/assets';
import { replaceAssets } from '../utils/importedPhotos';
import type { AssetReplacement } from '../utils/importedPhotos';
import { DB_NAME, LEGACY_DB_NAMES } from './constants';
import type { AssetRecord, LegacyUploadedImageRecord } from './assetTypes';

export type { AssetRecord, LegacyUploadedImageRecord, PendingImportInfo } from './assetTypes';

// Types for database
export interface AlbumRecord {
    id: string;
    name: string;
    lastModified: number;
    data: string; // JSON stringified Album
    /**
     * Changes each time a version from another device replaces the data. A tab that still shows an
     * older one must not save over it.
     */
    origin?: string;
}

/** What this device knows about the server's copy of an album. Albums without a record are only on this device. */
export interface AlbumSyncRecord {
    albumId: string;
    ownerId: string;
    /** Server revision the local album is based on. 0 until the server has it. */
    rev: number;
    /** Identifies the local content. Changes with every edit. */
    localVersion: string;
    /** The `localVersion` that the server has. */
    syncedVersion?: string;
    /** Versions sent to the server without getting an answer. It may have saved one of them. */
    unconfirmedVersions: string[];
    /** Deleted here, but not on the server yet. */
    isDeleted?: boolean;
    /**
     * Set while an album from before signing in is uploaded. `photos`: the album is sent after its
     * photos. `album`: it may be sent. Removed once the server has the album and every photo, and
     * until then no original of it is dropped from this device.
     */
    upload?: 'photos' | 'album';
}

/**
 * A deleted album. Those that the server has are in here only until it knows about the deletion.
 * After that, they are in its trash, which all devices share.
 */
export interface TrashRecord extends AlbumRecord {
    deletedAt: number;
    /** Goes back with the album. While the deletion is not on the server, the one in `albumSync` is newer. */
    sync?: AlbumSyncRecord;
}

/** The version of an album that a tab has loaded or saved last. */
export interface AlbumBase {
    origin?: string;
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
    albumSync!: Table<AlbumSyncRecord, string>;
    trash!: Table<TrashRecord, string>;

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
        this.version(3).stores({
            albumSync: 'albumId, ownerId',
        });
        this.version(4).stores({
            trash: 'id, deletedAt',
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

const isEmptyData = (data: string): boolean => {
    try {
        return isEmptyAlbum(JSON.parse(data) as Album);
    } catch {
        return false; // Unreadable, so it may have content.
    }
};

// Helper functions for album operations
export const albumDB = {
    async getAll(): Promise<AlbumRecord[]> {
        return db.albums.orderBy('lastModified').reverse().toArray();
    },

    async get(id: string): Promise<AlbumRecord | undefined> {
        return db.albums.get(id);
    },

    /**
     * Save an album that a tab has open, unless it was replaced or deleted since the tab loaded it.
     * @param base What the tab loaded, or undefined for an album it has not read before.
     * @param ownerId Account that a new album is synced to, or null to keep it on this device. An album
     * that was still empty counts as new, because all its content was made while signed in.
     * @returns The stored record, or null if nothing was saved.
     */
    async save(
        { id, name, data }: Pick<AlbumRecord, 'id' | 'name' | 'data'>,
        base: AlbumBase | undefined,
        ownerId: string | null,
    ): Promise<AlbumRecord | null> {
        return db.transaction('rw', db.albums, db.albumSync, async () => {
            const current = await db.albums.get(id);
            if (base && (!current || current.origin !== base.origin)) return null;

            const record: AlbumRecord = { ...current, id, name, data, lastModified: Date.now() };
            await db.albums.put(record);
            const isNew = !current || (current.data !== data && !await db.albumSync.get(id)
                && isEmptyData(current.data) && !isEmptyData(data));
            if (isNew && ownerId) {
                await db.albumSync.put({
                    albumId: id, ownerId, rev: 0, localVersion: crypto.randomUUID(), unconfirmedVersions: [],
                });
            } else if (current && current.data !== data) {
                await db.albumSync.update(id, { localVersion: crypto.randomUUID() });
            }
            return record;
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

    /**
     * Put originals in the place of pending photos in all stored albums, including those in the trash.
     * `origin` stays the same, because tabs that have an album open do the same to their version.
     * @param openAlbumId Album that this tab saves by itself.
     * @returns Whether an album has changed.
     */
    async replaceAssets(replacements: ReadonlyMap<string, AssetReplacement>, openAlbumId: string | undefined): Promise<boolean> {
        const replace = <T extends AlbumRecord>(record: T): T | null => {
            if (!hasPendingAssets(record.data)) return null;
            const album = JSON.parse(record.data) as Album;
            const replaced = replaceAssets(album, replacements);
            return replaced === album ? null : { ...record, data: JSON.stringify(replaced) };
        };
        return db.transaction('rw', db.albums, db.albumSync, db.trash, async () => {
            let hasChanged = false;
            for (const record of await db.albums.toArray()) {
                const replaced = record.id === openAlbumId ? null : replace(record);
                if (!replaced) continue;
                await db.albums.put(replaced);
                await db.albumSync.update(record.id, { localVersion: crypto.randomUUID() });
                hasChanged = true;
            }
            for (const record of await db.trash.toArray()) {
                const replaced = replace(record);
                if (!replaced) continue;
                await db.trash.put(replaced);
                hasChanged = true;
            }
            return hasChanged;
        });
    },

    /**
     * Move an album to the trash.
     * @param ownerId The signed-in account. Its server copy is deleted with the next sync. Without
     * one, only the local copy goes away.
     */
    async delete(id: string, ownerId: string | null = null): Promise<void> {
        await db.transaction('rw', db.albums, db.albumSync, db.trash, async () => {
            const [album, sync] = await Promise.all([db.albums.get(id), db.albumSync.get(id)]);
            if (album) await db.trash.put({ ...album, deletedAt: Date.now(), ...(sync && { sync }) });
            await db.albums.delete(id);
            if (!sync) return;
            const mayBeOnServer = sync.rev > 0 || sync.unconfirmedVersions.length > 0;
            if (sync.ownerId === ownerId && mayBeOnServer) await db.albumSync.update(id, { isDeleted: true });
            else await db.albumSync.delete(id);
        });
    },

    async exists(id: string): Promise<boolean> {
        const count = await db.albums.where('id').equals(id).count();
        return count > 0;
    },
};

/** Whether the album has changes that the server lacks. */
export const hasUnsyncedChanges = (sync: AlbumSyncRecord): boolean => (
    !!sync.isDeleted || sync.localVersion !== sync.syncedVersion
);

/** For an album that the server does not have yet. */
const newSyncRecord = (albumId: string, ownerId: string): AlbumSyncRecord => (
    { albumId, ownerId, rev: 0, localVersion: crypto.randomUUID(), unconfirmedVersions: [] }
);

// Helper functions for the trash on this device
export const trashDB = {
    async get(id: string): Promise<TrashRecord | undefined> {
        return db.trash.get(id);
    },

    /** Latest deletion first. */
    async getAll(): Promise<TrashRecord[]> {
        return db.trash.orderBy('deletedAt').reverse().toArray();
    },

    /**
     * Put an album back as it was. If its ID is in use again, it becomes a copy.
     * @returns Whether it was in the trash of this device.
     */
    async restore(id: string, toCopy: (data: string) => AlbumRecord): Promise<boolean> {
        return db.transaction('rw', db.albums, db.albumSync, db.trash, async () => {
            const record = await db.trash.get(id);
            if (!record) return false;
            await db.trash.delete(id);
            const { name, data, lastModified, origin, sync: syncThen } = record;
            if (await db.albums.get(id)) {
                const copy = toCopy(data);
                await db.albums.put(copy);
                if (syncThen) await db.albumSync.put(newSyncRecord(copy.id, syncThen.ownerId));
                return true;
            }
            await db.albums.put({ id, name, data, lastModified, origin });
            const sync = await db.albumSync.get(id) ?? syncThen;
            if (sync) await db.albumSync.put({ ...sync, isDeleted: undefined });
            return true;
        });
    },

    /** Delete albums for good. Not for those whose deletion the server does not know about. */
    async remove(ids: string[]): Promise<void> {
        await db.trash.bulkDelete(ids);
    },
};

/** An album document together with the name it is listed under. */
interface NamedAlbumData {
    name: string;
    data: string;
}

// Helper functions for album sync. Each one is a single transaction, because edits go on meanwhile.
export const albumSyncDB = {
    async get(albumId: string): Promise<AlbumSyncRecord | undefined> {
        return db.albumSync.get(albumId);
    },

    async getAll(ownerId: string): Promise<AlbumSyncRecord[]> {
        return db.albumSync.where('ownerId').equals(ownerId).toArray();
    },

    /** IDs of all albums that are synced with some account. */
    async getAllIds(): Promise<string[]> {
        return db.albumSync.toCollection().primaryKeys();
    },

    /** Start syncing albums that are only on this device. Their photos go first. Skips all others. */
    async startUpload(ownerId: string, albumIds: string[]): Promise<void> {
        await db.transaction('rw', db.albums, db.albumSync, async () => {
            for (const albumId of albumIds) {
                if (await db.albumSync.get(albumId) || !await db.albums.get(albumId)) continue;
                await db.albumSync.put({
                    albumId, ownerId, rev: 0, localVersion: crypto.randomUUID(), unconfirmedVersions: [], upload: 'photos',
                });
            }
        });
    },

    /** Whether an album, or its last version in the trash, has photos whose originals have not arrived. It is not sent before that. */
    async isAwaitingOriginals(albumId: string): Promise<boolean> {
        const record = await db.albums.get(albumId) ?? await db.trash.get(albumId);
        return !!record && hasPendingAssets(record.data);
    },

    async setUpload(albumId: string, upload: AlbumSyncRecord['upload']): Promise<void> {
        await db.albumSync.update(albumId, { upload });
    },

    /** The content to send, noted as sent. Undefined if there is nothing to send. */
    async startSave(albumId: string): Promise<{ sync: AlbumSyncRecord; data: string } | undefined> {
        return db.transaction('rw', db.albums, db.albumSync, async () => {
            const [album, sync] = await Promise.all([db.albums.get(albumId), db.albumSync.get(albumId)]);
            if (!album || !sync || !hasUnsyncedChanges(sync)) return undefined;
            // No other device could show it. It is sent once the originals have arrived.
            if (hasPendingAssets(album.data)) return undefined;
            const unconfirmedVersions = [...new Set([...sync.unconfirmedVersions, sync.localVersion])];
            await db.albumSync.update(albumId, { unconfirmedVersions });
            return { sync, data: album.data };
        });
    },

    /** The server has `version` as revision `rev`. The album may have been edited again since. */
    async confirmSave(albumId: string, rev: number, version: string): Promise<void> {
        await db.albumSync.update(albumId, { rev, syncedVersion: version, unconfirmedVersions: [] });
    },

    /**
     * The server is at revision `rev` because of an import. Goes on from there with the local version.
     * @param addImport Adds what was imported to an album document. Null if it has that already.
     */
    async rebase(albumId: string, rev: number, addImport: (data: string) => string | null): Promise<void> {
        await db.transaction('rw', db.albums, db.albumSync, async () => {
            const album = await db.albums.get(albumId);
            if (!album) return;
            const data = addImport(album.data);
            const version = crypto.randomUUID();
            // The new origin makes the editor show it, if the album is open.
            if (data) await db.albums.put({ ...album, data, origin: version });
            await db.albumSync.update(albumId, { rev, unconfirmedVersions: [], ...(data && { localVersion: version }) });
        });
    },

    /** The changes made here are based on revision `rev` from now on. */
    async setRev(albumId: string, rev: number): Promise<void> {
        await db.albumSync.update(albumId, { rev });
    },

    /** A deletion to send. `data` is set if the server lacks the latest changes, which are then noted as sent. */
    async startDeletion(albumId: string): Promise<{ sync: AlbumSyncRecord; data?: string } | undefined> {
        return db.transaction('rw', db.albumSync, db.trash, async () => {
            const [trashed, sync] = await Promise.all([db.trash.get(albumId), db.albumSync.get(albumId)]);
            if (!sync?.isDeleted) return undefined;
            if (!trashed || sync.localVersion === sync.syncedVersion) return { sync };
            const unconfirmedVersions = [...new Set([...sync.unconfirmedVersions, sync.localVersion])];
            await db.albumSync.update(albumId, { unconfirmedVersions });
            return { sync, data: trashed.data };
        });
    },

    /**
     * The server has dealt with a deletion, so its version counts from now on.
     * @param toCopy Set if the server lacks changes that were made here. They stay in the trash of
     * this device, as an album of their own.
     */
    async finishDeletion(albumId: string, toCopy?: (data: string) => AlbumRecord): Promise<void> {
        await db.transaction('rw', db.albumSync, db.trash, async () => {
            const [trashed, sync] = await Promise.all([db.trash.get(albumId), db.albumSync.get(albumId)]);
            await db.albumSync.delete(albumId);
            await db.trash.delete(albumId);
            if (!trashed || !toCopy) return;
            const copy = toCopy(trashed.data);
            // Synced like any other album once it is restored.
            await db.trash.put({ ...copy, deletedAt: trashed.deletedAt, ...(sync && { sync: newSyncRecord(copy.id, sync.ownerId) }) });
        });
    },

    /** Store the server's version, unless there are local changes to it. */
    async replaceWithRemote(ownerId: string, albumId: string, rev: number, remote: NamedAlbumData, lastModified: number): Promise<void> {
        await db.transaction('rw', db.albums, db.albumSync, async () => {
            const [album, sync] = await Promise.all([db.albums.get(albumId), db.albumSync.get(albumId)]);
            if (sync ? hasUnsyncedChanges(sync) : album) return;
            await putRemote(ownerId, albumId, rev, remote, lastModified);
        });
    },

    /** Drop an album that was deleted on another device, unless there are local changes to it. */
    async removeDeleted(albumId: string): Promise<void> {
        await db.transaction('rw', db.albums, db.albumSync, async () => {
            const sync = await db.albumSync.get(albumId);
            if (!sync || hasUnsyncedChanges(sync)) return;
            await db.albums.delete(albumId);
            await db.albumSync.delete(albumId);
        });
    },

    /**
     * Keep the local version of an album as a new one, and store the server's version in its place.
     * @param remote The server's version, or null if the album was deleted there.
     * @returns Name of the copy, or null if the album has been deleted here in the meantime.
     */
    async splitConflict(
        ownerId: string,
        albumId: string,
        toCopy: (data: string) => AlbumRecord,
        remote: (NamedAlbumData & { rev: number; lastModified: number }) | null,
    ): Promise<string | null> {
        return db.transaction('rw', db.albums, db.albumSync, async () => {
            const [album, sync] = await Promise.all([db.albums.get(albumId), db.albumSync.get(albumId)]);
            if (!album) return null;
            const copy = toCopy(album.data);
            await db.albums.put(copy);
            await db.albumSync.put({
                albumId: copy.id, ownerId, rev: 0, localVersion: crypto.randomUUID(), unconfirmedVersions: [],
                ...(sync?.upload && { upload: 'album' as const }),
            });
            if (remote) {
                await putRemote(ownerId, albumId, remote.rev, remote, remote.lastModified);
            } else {
                await db.albums.delete(albumId);
                await db.albumSync.delete(albumId);
            }
            return copy.name;
        });
    },

    /**
     * Delete an account's albums from this device, except those in `keptIds` and those with changes
     * the server lacks. Returns the deleted IDs.
     */
    async clearSynced(ownerId: string, keptIds: string[]): Promise<string[]> {
        return db.transaction('rw', db.albums, db.albumSync, async () => {
            const synced = (await this.getAll(ownerId))
                .filter((sync) => !hasUnsyncedChanges(sync) && !keptIds.includes(sync.albumId));
            const ids = synced.map((sync) => sync.albumId);
            await db.albums.bulkDelete(ids);
            await db.albumSync.bulkDelete(ids);
            return ids;
        });
    },
};

/** Must run inside a transaction on both tables. */
async function putRemote(
    ownerId: string,
    albumId: string,
    rev: number,
    { name, data }: NamedAlbumData,
    lastModified: number,
): Promise<void> {
    const version = crypto.randomUUID();
    await db.albums.put({ id: albumId, name, data, lastModified, origin: version });
    await db.albumSync.put({
        albumId, ownerId, rev, localVersion: version, syncedVersion: version, unconfirmedVersions: [],
    });
}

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

    /** Records in the order of `ids`, undefined for those that are not stored here. */
    async getMany(ids: string[]): Promise<(AssetRecord | undefined)[]> {
        return db.assets.bulkGet(ids);
    },

    /**
     * Note that the server has an asset in all sizes.
     * @param shouldDropOriginal Keep only the small versions here. The only case in which the app
     * deletes stored bytes by itself.
     */
    async markSynced(id: string, ownerId: string, shouldDropOriginal: boolean): Promise<void> {
        await db.transaction('rw', db.assets, async () => {
            const record = await db.assets.get(id);
            if (!record) return;
            const synced: AssetRecord = {
                ...record, syncedTo: [...new Set([...(record.syncedTo ?? []), ownerId])],
            };
            delete synced.pickedFile;
            // Without a preview, the original is what the editor shows.
            if (shouldDropOriginal && synced.preview && synced.thumb) delete synced.original;
            await db.assets.put(synced);
        });
    },

    /** Small versions of photos whose originals were still missing, also of those that have arrived since. */
    async getAllPending(): Promise<AssetRecord[]> {
        return db.assets.where('id').startsWith(PENDING_PREFIX).toArray();
    },

    /** The original of a pending photo is there. The record stays, for whatever still has the old ID. */
    async replacePending(id: string, replacedBy: AssetReplacement): Promise<void> {
        await db.transaction('rw', db.assets, async () => {
            const record = await db.assets.get(id);
            if (!record?.pending || record.pending.replacedBy) return;
            const replaced: AssetRecord = { ...record, pending: { ...record.pending, replacedBy } };
            delete replaced.preview;
            delete replaced.thumb;
            await db.assets.put(replaced);
        });
    },

    /** IDs of all assets that an account's storage on the server should have. */
    async getSyncedIds(ownerId: string): Promise<string[]> {
        return db.assets.filter((record) => !!record.syncedTo?.includes(ownerId)).primaryKeys();
    },

    /** The server has deleted these assets, so they have to be uploaded again if they are needed. */
    async unmarkSynced(ids: string[], ownerId: string): Promise<void> {
        await db.transaction('rw', db.assets, async () => {
            for (const id of ids) {
                const record = await db.assets.get(id);
                if (record) await db.assets.put({ ...record, syncedTo: record.syncedTo?.filter((owner) => owner !== ownerId) });
            }
        });
    },

    /** Only for assets that nothing on this device uses. See `services/sync/assetCleanup.ts`. */
    async deleteUnused(ids: string[]): Promise<void> {
        await db.assets.bulkDelete(ids);
    },

    /** Put back the original of an asset that was picked again after this device had dropped it. */
    async restoreOriginal(id: string, blobs: Pick<AssetRecord, 'original' | 'pickedFile'>): Promise<void> {
        await db.transaction('rw', db.assets, async () => {
            const record = await db.assets.get(id);
            if (record && !record.original) await db.assets.put({ ...record, ...blobs });
        });
    },

    /** Only for assets that the server has and no album on this device uses. */
    async deleteSynced(ids: string[], ownerId: string): Promise<void> {
        await db.transaction('rw', db.assets, async () => {
            const records = await db.assets.bulkGet(ids);
            await db.assets.bulkDelete(records.flatMap((record) => (record?.syncedTo?.includes(ownerId) ? [record.id] : [])));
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
