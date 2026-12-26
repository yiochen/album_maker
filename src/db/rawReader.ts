/**
 * Read-only IndexedDB access for the service worker, without Dexie.
 *
 * Connections are closed after every read. A connection left open in the service worker would
 * block the next schema upgrade in the page.
 */
import { DB_NAME } from './constants';
import { legacyBlobs } from './assetTypes';
import type { AssetBlobs, AssetRecord, LegacyUploadedImageRecord } from './assetTypes';
import { parseLegacyAssetId } from '../utils/assets';

/** Resolves to null when the page has not created the database yet. */
function openExistingDatabase(): Promise<IDBDatabase | null> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME);
        let isMissing = false;
        request.onupgradeneeded = () => {
            // Opening without a version only upgrades when the database does not exist. Leave creation to Dexie.
            isMissing = true;
            request.transaction?.abort();
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            resolve(db);
        };
        request.onerror = () => {
            if (isMissing) resolve(null);
            else reject(request.error);
        };
    });
}

function read<T>(
    db: IDBDatabase,
    storeName: string,
    query: (store: IDBObjectStore) => IDBRequest,
): Promise<T | undefined> {
    if (!db.objectStoreNames.contains(storeName)) return Promise.resolve(undefined);
    return new Promise((resolve, reject) => {
        const request = query(db.transaction(storeName, 'readonly').objectStore(storeName));
        request.onsuccess = () => resolve(request.result as T | undefined);
        request.onerror = () => reject(request.error);
    });
}

async function withDatabase<T>(run: (db: IDBDatabase) => Promise<T>): Promise<T | undefined> {
    const db = await openExistingDatabase();
    if (!db) return undefined;
    try {
        return await run(db);
    } finally {
        db.close();
    }
}

export function readAlbumJson(albumId: string): Promise<string | undefined> {
    return withDatabase(async (db) => (
        await read<{ data: string }>(db, 'albums', (store) => store.get(albumId))
    )?.data);
}

export interface StoredAsset {
    blobs: AssetBlobs;
    /** Whether the server has all sizes, for at least one account. */
    isOnServer: boolean;
    /** Asset ID of the original that has arrived for a pending photo. */
    replacedBy?: string;
}

const toStoredAsset = (record: AssetRecord | undefined): StoredAsset | undefined => (
    record && { blobs: record, isOnServer: !!record.syncedTo?.length, replacedBy: record.pending?.replacedBy?.assetId }
);

export function readAsset(assetId: string): Promise<StoredAsset | undefined> {
    return withDatabase<StoredAsset | undefined>(async (db) => {
        const legacyId = parseLegacyAssetId(assetId);
        if (legacyId === null) {
            return toStoredAsset(await read<AssetRecord>(db, 'assets', (store) => store.get(assetId)));
        }
        const relinked = await read<AssetRecord>(db, 'assets', (store) => store.index('legacyIds').get(legacyId));
        if (relinked) return toStoredAsset(relinked);
        const upload = await read<LegacyUploadedImageRecord>(db, 'uploadedImages', (store) => store.get(legacyId));
        return upload && { blobs: legacyBlobs(upload), isOnServer: false };
    });
}
