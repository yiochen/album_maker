/**
 * Uploads the photos of synced albums, in the background. Nothing in the editor waits for it.
 *
 * There is no separate list of uploads. What is left to do follows from IndexedDB: every photo that a
 * synced album uses and that is not marked as `syncedTo` the account. So uploads continue after a
 * restart, and a photo is never forgotten.
 */
import { albumSyncDB, albumDB, assetDB } from '../../db';
import type { AssetRecord } from '../../db';
import { useSyncStore } from '../../states/syncStore';
import type { Album } from '../../types';
import { MAX_ASSET_BYTES } from '../../types/server';
import { collectAssetIds } from '../../utils/albumAssets';
import { computeAssetId, isStoredAssetId } from '../../utils/assets';
import { isPhoneLayout } from '../../utils/layoutMode';
import { REMOTE_ASSET_CACHE } from '../../swMessages';
import { findUnreferencedAssetIds } from '../assetUsage';
import { canStoreAssets, commitUpload, findReadyAssets, requestUpload, uploadOriginal } from './assetApi';
import { ServerUnavailableError } from './serverApi';

const UPLOAD_LOCK = 'asset-upload';
const PARALLEL_UPLOADS = 3;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 5000;
const MAX_RETRY_MS = 5 * 60_000;
/** Time for the server to make the smaller versions. */
const PROCESSING_TIMEOUT_MS = 90_000;
const MAX_PROCESSING_CHECK_MS = 5000;

const { getState, setState } = useSyncStore;

/** Photos that need nothing more in this session, per account. Saves reading their records again. */
let settled: { ownerId: string; ids: Set<string> } = { ownerId: '', ids: new Set() };
const attempts = new Map<string, number>();
const hasFailed = (id: string) => (attempts.get(id) ?? 0) >= MAX_ATTEMPTS;
/** Assets used by each album, so that only changed albums are read again. */
const albumAssets = new Map<string, { version: string; ids: string[] }>();

async function readAlbumAssets(albumId: string, version: string): Promise<string[]> {
    const known = albumAssets.get(albumId);
    if (known?.version === version) return known.ids;
    const record = await albumDB.get(albumId);
    if (!record) return [];
    const ids = [...collectAssetIds(JSON.parse(record.data) as Album)].filter(isStoredAssetId);
    albumAssets.set(albumId, { version, ids });
    return ids;
}

/** Photos left to upload, for each synced album. */
type PendingUploads = Map<string, Set<string>>;

async function findPending(ownerId: string): Promise<PendingUploads> {
    if (settled.ownerId !== ownerId) settled = { ownerId, ids: new Set() };
    const pending: PendingUploads = new Map();
    const isPhone = isPhoneLayout();
    for (const sync of await albumSyncDB.getAll(ownerId)) {
        if (sync.isDeleted) continue;
        const ids = (await readAlbumAssets(sync.albumId, sync.localVersion)).filter((id) => !settled.ids.has(id));
        for (const record of await assetDB.getMany(ids)) {
            // Without a record, the photo came from another device.
            if (!record) continue;
            if (!record.syncedTo?.includes(ownerId)) {
                pending.set(sync.albumId, (pending.get(sync.albumId) ?? new Set()).add(record.id));
                continue;
            }
            // Picked again, or this device was used in the desktop layout before.
            if (isPhone && record.original) await assetDB.markSynced(record.id, ownerId, true);
            settled.ids.add(record.id);
        }
    }
    return pending;
}

/** The latest count. Uploads that finish remove themselves from it. */
let pendingUploads: PendingUploads = new Map();

function publish(): void {
    setState({
        photoUploads: Object.fromEntries([...pendingUploads].filter(([, ids]) => ids.size > 0).map(([albumId, ids]) => {
            const failedCount = [...ids].filter(hasFailed).length;
            return [albumId, { pendingCount: ids.size - failedCount, failedCount }];
        })),
    });
}

/** Counts the photos left to upload. Do it before calling an album synced, which includes its photos. */
export async function countPendingPhotos(ownerId: string): Promise<PendingUploads> {
    const pending = await findPending(ownerId);
    if (getState().account?.id === ownerId) {
        pendingUploads = pending;
        publish();
    }
    return pending;
}

/** Albums whose photos are not all on the server. Empty if the server stores no photos. */
export async function findAlbumsWithPendingPhotos(ownerId: string): Promise<string[]> {
    const pending = await findPending(ownerId);
    return getState().arePhotosSynced === false ? [] : [...pending.keys()];
}

/** Deletes the photos of albums that were just cleared from this device, if the server has them and no other album uses them. */
export async function clearSyncedAssets(ownerId: string, clearedAlbumIds: string[]): Promise<void> {
    const ids = new Set(clearedAlbumIds.flatMap((albumId) => albumAssets.get(albumId)?.ids ?? []));
    clearedAlbumIds.forEach((albumId) => albumAssets.delete(albumId));
    settled = { ownerId: '', ids: new Set() };
    const unused = (await findUnreferencedAssetIds()).filter((id) => ids.has(id));
    await assetDB.deleteSynced(unused, ownerId);
    await caches.delete(REMOTE_ASSET_CACHE);
}

/** The best version there is to upload, or null if only the server of another account has it. */
function getUploadFile(record: AssetRecord): Blob | null {
    const file = record.pickedFile ?? record.original;
    if (file) return file;
    if (record.syncedTo?.length) return null;
    // From before Asset IDs. The original was never stored.
    return record.preview ?? record.thumb ?? null;
}

async function waitUntilReady(id: string): Promise<void> {
    const deadline = Date.now() + PROCESSING_TIMEOUT_MS;
    for (let delayMs = 500; Date.now() < deadline; delayMs = Math.min(delayMs * 1.5, MAX_PROCESSING_CHECK_MS)) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        if ((await findReadyAssets([id])).length > 0) return;
    }
    throw new Error('The server did not finish processing the photo');
}

async function uploadAsset(id: string): Promise<void> {
    const record = await assetDB.get(id);
    if (!record) throw new Error('The photo is gone');
    const file = getUploadFile(record);
    if (!file) throw new Error('The original is not on this device');
    if (file.size > MAX_ASSET_BYTES) throw new Error('The photo is too large');
    const mimeType = file.type.startsWith('image/') ? file.type : record.mimeType;

    const answer = await requestUpload({
        id,
        mimeType,
        bytes: file.size,
        width: record.width,
        height: record.height,
        sourceId: record.sourceId,
        sourceImageId: record.sourceImageId,
    });
    if (answer.status === 'ready') return;
    if (answer.status === 'needed') await uploadOriginal(answer.url, file, mimeType);
    await commitUpload({ id, bytes: file.size, contentId: await computeAssetId(file) });
    await waitUntilReady(id);
}

/** @returns Whether there is something left to try again. */
async function uploadPending(ownerId: string): Promise<boolean> {
    const pending = await countPendingPhotos(ownerId);
    const queue = [...new Set([...pending.values()].flatMap((ids) => [...ids]))].filter((id) => !hasFailed(id));
    let hasMore = false;

    const work = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
            const { account } = getState();
            if (account?.id !== ownerId || !account.isEnabled) return;
            try {
                await uploadAsset(id);
                await assetDB.markSynced(id, ownerId, isPhoneLayout());
                attempts.delete(id);
                settled.ids.add(id);
                pendingUploads.forEach((ids) => ids.delete(id));
            } catch (error) {
                if (error instanceof ServerUnavailableError) {
                    queue.length = 0;
                    throw error;
                }
                console.error(`Failed to upload photo ${id}:`, error);
                attempts.set(id, (attempts.get(id) ?? 0) + 1);
                if (!hasFailed(id)) hasMore = true;
            }
            if (getState().account?.id === ownerId) publish();
        }
    };
    const results = await Promise.allSettled(Array.from({ length: PARALLEL_UPLOADS }, work));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
    return hasMore;
}

let running: Promise<void> | null = null;
let shouldRunAgain = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let retryMs = RETRY_MS;

function retryLater(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void uploadPhotos(), retryMs);
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
}

/** Uploads what is missing on the server. Never rejects: the store has the outcome. */
export function uploadPhotos(): Promise<void> {
    if (running) {
        shouldRunAgain = true;
        return running;
    }
    clearTimeout(timer);
    running = (async () => {
        const { account } = getState();
        if (!account?.isEnabled) return;
        try {
            const pending = await countPendingPhotos(account.id);
            if (pending.size === 0 && getState().arePhotosSynced !== null) {
                setState({ uploadPhase: 'idle' });
                return;
            }
            const arePhotosSynced = await canStoreAssets();
            if (getState().account?.id !== account.id) return;
            setState({ arePhotosSynced });
            if (!arePhotosSynced) return;
            setState({ uploadPhase: 'uploading' });
            // Tabs share IndexedDB, so only one uploads at a time.
            const hasMore = await navigator.locks.request(UPLOAD_LOCK, () => uploadPending(account.id));
            setState({ uploadPhase: 'idle' });
            if (hasMore) retryLater();
            else retryMs = RETRY_MS;
        } catch (error) {
            if (!(error instanceof ServerUnavailableError)) console.error('Uploading photos failed:', error);
            setState({ uploadPhase: 'waiting' });
            retryLater();
        }
    })().finally(() => {
        running = null;
        if (!shouldRunAgain) return;
        shouldRunAgain = false;
        void uploadPhotos();
    });
    return running;
}

/** Tries again to upload photos that were given up. */
export function retryFailedUploads(): void {
    attempts.clear();
    retryMs = RETRY_MS;
    void uploadPhotos();
}
