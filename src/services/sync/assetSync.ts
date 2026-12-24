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
import type { LocalUploadProgress } from '../../states/syncStore';
import type { Album } from '../../types';
import { MAX_ASSET_BYTES } from '../../types/server';
import { collectAssetIds } from '../../utils/albumAssets';
import { computeAssetId, isStoredAssetId } from '../../utils/assets';
import { isPhoneLayout } from '../../utils/layoutMode';
import { REMOTE_ASSET_CACHE } from '../../swMessages';
import { findUnreferencedAssetIds } from '../assetUsage';
import { canStoreAssets, commitUpload, findReadyAssets, requestUpload, uploadOriginal } from './assetApi';
import { ServerUnavailableError } from './serverApi';
import { finishUploadBatch, mayUploadBatch } from './uploadBatch';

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
/** Uploads these photos again if an album uses them, because the server has deleted them. */
export const forgetUploads = (ids: string[]): void => ids.forEach((id) => settled.ids.delete(id));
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

/** Photos left to upload and their sizes in bytes, for each synced album. */
type PendingUploads = Map<string, Map<string, number>>;

interface UploadState {
    pending: PendingUploads;
    /** Albums from before signing in that the server does not have completely yet. */
    localAlbumIds: Set<string>;
}

async function findPending(ownerId: string): Promise<UploadState> {
    if (settled.ownerId !== ownerId) settled = { ownerId, ids: new Set() };
    const pending: PendingUploads = new Map();
    const localAlbumIds = new Set<string>();
    /** Uploaded photos whose original is not needed on this device any more. */
    const droppable: string[] = [];
    /** Photos of albums that the server does not have completely. */
    const kept = new Set<string>();
    const isPhone = isPhoneLayout();
    for (const sync of await albumSyncDB.getAll(ownerId)) {
        if (sync.isDeleted) continue;
        if (sync.upload) {
            localAlbumIds.add(sync.albumId);
            (await readAlbumAssets(sync.albumId, sync.localVersion)).forEach((id) => kept.add(id));
        }
        const ids = (await readAlbumAssets(sync.albumId, sync.localVersion)).filter((id) => !settled.ids.has(id));
        for (const record of await assetDB.getMany(ids)) {
            // Without a record, the photo came from another device.
            if (!record) continue;
            if (!record.syncedTo?.includes(ownerId)) {
                pending.set(sync.albumId, (pending.get(sync.albumId) ?? new Map()).set(record.id, getUploadFile(record)?.size ?? 0));
                continue;
            }
            // Picked again, or this device was used in the desktop layout before.
            if (isPhone && record.original) droppable.push(record.id);
            else settled.ids.add(record.id);
        }
    }
    for (const id of droppable) {
        if (kept.has(id)) continue;
        await assetDB.markSynced(id, ownerId, true);
        settled.ids.add(id);
    }
    return { pending, localAlbumIds };
}

/** The latest count. Uploads that finish remove themselves from it. */
let latest: UploadState = { pending: new Map(), localAlbumIds: new Set() };
let isWaitingForWifi = false;

function publish(): void {
    setState({
        photoUploads: Object.fromEntries([...latest.pending].filter(([, ids]) => ids.size > 0).map(([albumId, ids]) => {
            const failedCount = [...ids.keys()].filter(hasFailed).length;
            return [albumId, { pendingCount: ids.size - failedCount, failedCount }];
        })),
        localUpload: getLocalUploadProgress(),
    });
}

function getLocalUploadProgress(): LocalUploadProgress | null {
    const { pending, localAlbumIds } = latest;
    if (localAlbumIds.size === 0) return null;
    // Albums can share photos.
    const photos = new Map([...localAlbumIds].flatMap((albumId) => [...pending.get(albumId) ?? []]));
    const left = [...photos].filter(([id]) => !hasFailed(id));
    return {
        albumCount: localAlbumIds.size,
        photoCount: left.length,
        bytes: left.reduce((sum, [, bytes]) => sum + bytes, 0),
        failedCount: photos.size - left.length,
        isWaitingForWifi: isWaitingForWifi && left.length > 0,
    };
}

/** Counts the photos left to upload. Do it before calling an album synced, which includes its photos. */
export async function countPendingPhotos(ownerId: string): Promise<UploadState> {
    const found = await findPending(ownerId);
    if (getState().account?.id === ownerId) {
        latest = found;
        publish();
    }
    return found;
}

let syncListener: () => void = () => {};
/** Calls `listener` when there is something new to sync, such as an album whose photos have arrived. */
export const onSyncNeeded = (listener: () => void): void => {
    syncListener = listener;
};
export const requestSync = (): void => syncListener();

/** Takes albums from before signing in to their next step, and tells the user when all are uploaded. */
async function advanceLocalAlbums(ownerId: string): Promise<void> {
    const { pending, localAlbumIds } = await countPendingPhotos(ownerId);
    if (localAlbumIds.size === 0) return;
    let areAlbumsReady = false;
    let leftCount = localAlbumIds.size;
    for (const albumId of localAlbumIds) {
        const sync = await albumSyncDB.get(albumId);
        const photoIds = [...pending.get(albumId)?.keys() ?? []];
        // A photo that can't be uploaded must not keep the album from being saved.
        if (sync?.upload === 'photos' && photoIds.every(hasFailed)) {
            await albumSyncDB.setUpload(albumId, 'album');
            areAlbumsReady = true;
        } else if (sync?.upload === 'album' && sync.rev > 0 && photoIds.length === 0) {
            await albumSyncDB.setUpload(albumId, undefined);
            leftCount -= 1;
        }
    }
    if (leftCount < localAlbumIds.size) await countPendingPhotos(ownerId);
    if (leftCount === 0) await finishUploadBatch(ownerId);
    if (areAlbumsReady) requestSync();
}

/** Albums whose photos are not all on the server. Empty if the server stores no photos. */
export async function findAlbumsWithPendingPhotos(ownerId: string): Promise<string[]> {
    const { pending, localAlbumIds } = await findPending(ownerId);
    return getState().arePhotosSynced === false ? [...localAlbumIds] : [...pending.keys(), ...localAlbumIds];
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
export function getUploadFile(record: AssetRecord): Blob | null {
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
    const { pending, localAlbumIds } = await countPendingPhotos(ownerId);
    const collect = (isLocal: boolean) => [...pending]
        .filter(([albumId]) => localAlbumIds.has(albumId) === isLocal)
        .flatMap(([, ids]) => [...ids.keys()]);
    // New work first, because the user is waiting for it.
    const newIds = new Set(collect(false));
    const queue = [...new Set([...newIds, ...collect(true)])].filter((id) => !hasFailed(id));
    let hasMore = false;

    const work = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
            const { account } = getState();
            if (account?.id !== ownerId || !account.isEnabled) return;
            if (!newIds.has(id)) {
                // Asked for each photo, because the connection or the choice can change at any time.
                isWaitingForWifi = !await mayUploadBatch(ownerId);
                if (isWaitingForWifi) {
                    publish();
                    continue;
                }
            }
            try {
                await uploadAsset(id);
                const isLocalAlbumPhoto = [...latest.localAlbumIds].some((albumId) => latest.pending.get(albumId)?.has(id));
                await assetDB.markSynced(id, ownerId, isPhoneLayout() && !isLocalAlbumPhoto);
                attempts.delete(id);
                if (!isLocalAlbumPhoto) settled.ids.add(id);
                latest.pending.forEach((ids) => ids.delete(id));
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
            await advanceLocalAlbums(account.id);
            if (latest.pending.size === 0 && getState().arePhotosSynced !== null) {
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
            await advanceLocalAlbums(account.id);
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
