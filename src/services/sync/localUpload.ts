/**
 * Uploads albums that were made before signing in. The user picks them; from then on they are synced
 * like any other album, except that their photos go first (see `AlbumSyncRecord.upload`).
 */
import { albumDB, albumSyncDB, assetDB, settingsDB } from '../../db';
import { useSyncStore } from '../../states/syncStore';
import type { Album } from '../../types';
import { MAX_ASSET_URLS } from '../../types/server';
import { collectAssetIds } from '../../utils/albumAssets';
import { isStoredAssetId, parseDummyAssetId } from '../../utils/assets';
import { canStoreAssets, findReadyAssets } from './assetApi';
import { getUploadFile, requestSync } from './assetSync';
import { readUploadBatch, writeUploadBatch } from './uploadBatch';

export interface LocalAlbum {
    id: string;
    name: string;
    photoCount: number;
    /** Photos to upload and their sizes in bytes. Albums can share photos. */
    uploads: Map<string, number>;
    /** Photos that are neither on this device nor on the server. */
    missingCount: number;
    /** Without any content, like the album that a new device starts with. */
    isEmpty: boolean;
}

const { getState, setState } = useSyncStore;

async function findOnServer(ids: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    for (let i = 0; i < ids.length; i += MAX_ASSET_URLS) {
        (await findReadyAssets(ids.slice(i, i + MAX_ASSET_URLS))).forEach((id) => found.add(id));
    }
    return found;
}

/** Albums that are not synced with any account, newest first. */
export async function listLocalAlbums(): Promise<LocalAlbum[]> {
    const syncedIds = new Set(await albumSyncDB.getAllIds());
    const albums = (await albumDB.getAll()).filter(({ id }) => !syncedIds.has(id)).flatMap(({ id, name, data }) => {
        try {
            const album = JSON.parse(data) as Album;
            const photoIds = [...collectAssetIds(album)].filter((assetId) => !parseDummyAssetId(assetId));
            const isEmpty = album.imagePool.length === 0 && album.spreads.every(({ elements }) => elements.length === 0);
            return [{ id, name, photoIds, isEmpty }];
        } catch (error) {
            console.error(`Skipping unreadable album ${id}:`, error);
            return [];
        }
    });

    const ids = [...new Set(albums.flatMap(({ photoIds }) => photoIds))].filter(isStoredAssetId);
    const onServer = await findOnServer(ids);
    const sizes = new Map((await assetDB.getMany(ids)).flatMap((record) => {
        const file = record && getUploadFile(record);
        return file ? [[record.id, file.size] as const] : [];
    }));
    return albums.map(({ photoIds, ...album }) => {
        const left = photoIds.filter((id) => !onServer.has(id));
        const uploads = new Map(left.flatMap((id) => (sizes.has(id) ? [[id, sizes.get(id)!] as const] : [])));
        return { ...album, photoCount: photoIds.length, uploads, missingCount: left.length - uploads.size };
    });
}

/** Whether the server can take albums with their photos. */
export const canUploadLocalAlbums = canStoreAssets;

export async function startLocalUpload(albums: LocalAlbum[], isWifiOnly: boolean): Promise<void> {
    const { account } = getState();
    if (!account?.isEnabled) throw new Error('No account is signed in that can use the server');
    // Adds to an upload that is still running. One whose albums were all deleted leaves its batch behind.
    const isRunning = (await albumSyncDB.getAll(account.id)).some(({ upload, isDeleted }) => upload && !isDeleted);
    const batch = isRunning ? await readUploadBatch(account.id) : null;
    await writeUploadBatch(account.id, {
        isWifiOnly,
        missing: [
            ...batch?.missing ?? [],
            ...albums.filter(({ missingCount }) => missingCount > 0)
                .map(({ name, missingCount }) => ({ albumName: name, count: missingCount })),
        ],
    });
    await albumSyncDB.startUpload(account.id, albums.map(({ id }) => id));
    requestSync();
}

/** Continues an upload that waits for Wi-Fi. */
export async function uploadOnAnyConnection(): Promise<void> {
    const { account } = getState();
    const batch = account && await readUploadBatch(account.id);
    if (!batch) return;
    await writeUploadBatch(account.id, { ...batch, isWifiOnly: false });
    requestSync();
}

let checkedOwnerId: string | null = null;

/**
 * Asks once per device and account, if there is something to upload. Only looks after the first sync
 * since the app was opened, so that the question never interrupts somebody at work. Never rejects.
 */
export async function offerLocalUpload(ownerId: string): Promise<void> {
    if (checkedOwnerId === ownerId) return;
    checkedOwnerId = ownerId;
    const key = `localUploadOffered:${ownerId}`;
    try {
        if (await settingsDB.get(key) || !await canStoreAssets()) return;
        if ((await listLocalAlbums()).every(({ isEmpty }) => isEmpty)) return;
        if (getState().account?.id !== ownerId) return;
        await settingsDB.set(key, new Date().toISOString());
        setState({ isLocalUploadOpen: true });
    } catch (error) {
        console.warn('Failed to look for albums to upload:', error);
    }
}
