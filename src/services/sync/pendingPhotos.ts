/**
 * Photos that can be used before the server has their originals.
 *
 * The device gets a small version straight from Google and stores it under a `pending-` Asset ID. Once
 * the server has the original, its ID takes that place everywhere on this device. Albums are not sent
 * to the server before that, so no other device ever sees a pending ID.
 * If the server gives up on an original, the small version becomes a photo of its own.
 */
import { albumDB, assetDB, trashDB } from '../../db';
import type { AssetRecord } from '../../db';
import { useAlbumStore } from '../../states/albumStore';
import { addNotice } from '../../states/syncStore';
import { REMOTE_ASSET_CACHE } from '../../swMessages';
import type { PoolImage } from '../../types';
import type { GoogleImportedPhoto, GooglePickedPhoto } from '../../types/server';
import { calculateThumbnailSize, THUMBNAIL_MAX_DIMENSION, THUMBNAIL_QUALITY } from '../../utils/assetSizes';
import { assetUrl, computeAssetId, newPendingAssetId } from '../../utils/assets';
import { findPendingAssetIds } from '../../utils/albumAssets';
import { GOOGLE_PHOTOS_SOURCE_ID, toPoolImage } from '../../utils/importedPhotos';
import { immediatelyFlushSave } from '../storage';
import { requestSync } from './assetSync';
import { waitForRelease } from './editHold';
import { readPending } from './pendingImports';

export const ORIGINALS_MISSING = 'Some photos are still arriving from Google Photos in full quality. Retry in a moment.';

/** They are served from the app's origin, so nothing else may pass for a photo. */
const SMALL_VERSION_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Something in memory, like the undo history, may still have an ID that no album uses any more. */
const KEEP_UNUSED_MS = 24 * 60 * 60_000;

export const nameList = (filenames: string[]): string => (
    filenames.slice(0, 5).join(', ') + (filenames.length > 5 ? ` and ${filenames.length - 5} more` : '')
);

/** Stores a small version, and returns the photo to add to the album. Throws if the browser can't show it. */
export async function addPendingPhoto(ownerId: string, sessionId: string, picked: GooglePickedPhoto, preview: Blob): Promise<PoolImage> {
    if (!SMALL_VERSION_TYPES.includes(preview.type)) throw new Error(`Google sent ${preview.type || 'something unknown'} instead of a photo`);
    const bitmap = await createImageBitmap(preview);
    // Google may tell the size from before the photo was turned.
    const isTurned = !!picked.width && !!picked.height && (picked.width > picked.height) !== (bitmap.width > bitmap.height);
    const width = (isTurned ? picked.height : picked.width) || bitmap.width;
    const height = (isTurned ? picked.width : picked.height) || bitmap.height;

    const thumbSize = calculateThumbnailSize(bitmap.width, bitmap.height, THUMBNAIL_MAX_DIMENSION, THUMBNAIL_MAX_DIMENSION);
    const canvas = new OffscreenCanvas(thumbSize.width, thumbSize.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, thumbSize.width, thumbSize.height);
    bitmap.close();
    const thumb = await canvas.convertToBlob({ type: preview.type, quality: THUMBNAIL_QUALITY });

    const { id: sourceImageId, filename, createdAt, video } = picked;
    // Of a video, this is the still.
    const mimeType = video ? preview.type : picked.mimeType;
    const id = newPendingAssetId();
    await assetDB.addIfAbsent({
        id, preview, thumb, filename, mimeType, width, height, sourceId: GOOGLE_PHOTOS_SOURCE_ID, sourceImageId,
        createdAt: createdAt ?? Date.now(),
        pending: { ownerId, sessionId, addedAt: Date.now() },
    });
    return toPoolImage({ sourceImageId, assetId: id, filename, mimeType, width, height, ...(createdAt !== undefined && { createdAt }), ...(video && { video }) });
}

/** Pending photos of an import whose originals have not arrived. */
export const findUnfinished = async (sessionId: string): Promise<AssetRecord[]> => (
    (await assetDB.getAllPending()).filter(({ pending }) => pending?.sessionId === sessionId && !pending.replacedBy)
);

/** Notes that the server has these originals. `settlePendingPhotos` then puts them into the albums. */
export async function noteOriginals(sessionId: string, photos: GoogleImportedPhoto[]): Promise<void> {
    if (photos.length === 0) return;
    const originals = new Map(photos.map((photo) => [photo.sourceImageId, photo]));
    for (const { id, sourceImageId, preview, thumb } of await findUnfinished(sessionId)) {
        const original = originals.get(sourceImageId);
        if (!original) continue;
        const { assetId, width, height } = original;
        try {
            // Where the service worker keeps what it gets from the server, so it has no need to ask.
            const cache = await caches.open(REMOTE_ASSET_CACHE);
            if (preview) await cache.put(assetUrl(assetId, 'preview'), new Response(preview));
            if (thumb) await cache.put(assetUrl(assetId, 'thumb'), new Response(thumb));
        } catch (error) {
            console.warn('A photo was not cached:', error);
        }
        await assetDB.replacePending(id, { assetId, width, height });
    }
}

/** Makes a photo of its own out of a small version whose original will not come. It is uploaded like any other. */
async function keepSmallVersion(record: AssetRecord): Promise<void> {
    const { preview } = record;
    if (!preview) return;
    const bitmap = await createImageBitmap(preview);
    const { width, height } = bitmap;
    bitmap.close();
    const assetId = await computeAssetId(preview);
    const { thumb, filename, sourceId, sourceImageId, createdAt } = record;
    await assetDB.addIfAbsent({
        id: assetId, original: preview, preview, thumb, filename, mimeType: preview.type, width, height, sourceId, sourceImageId, createdAt,
    });
    await assetDB.replacePending(record.id, { assetId, width, height });
}

/** Pending IDs that an album on this device uses. */
async function findUsed(ids: string[]): Promise<Set<string>> {
    const { album } = useAlbumStore.getState();
    const used = new Set(album ? findPendingAssetIds(album) : []);
    // In this order, an album that is restored in the meantime is found at least once.
    const documents = [...await trashDB.getAll(), ...await albumDB.getAll()].map(({ data }) => data);
    for (const id of ids) {
        if (documents.some((data) => data.includes(id))) used.add(id);
    }
    return used;
}

async function giveUpMissing(records: AssetRecord[]): Promise<void> {
    const used = await findUsed(records.map(({ id }) => id));
    const keptFilenames: string[] = [];
    const unused: string[] = [];
    for (const record of records) {
        const { ownerId, sessionId, addedAt, replacedBy } = record.pending!;
        if (!used.has(record.id)) {
            if (addedAt < Date.now() - KEEP_UNUSED_MS) unused.push(record.id);
            continue;
        }
        if (replacedBy || (await readPending(ownerId)).some((item) => item.sessionId === sessionId && !item.isSettled)) continue;
        await keepSmallVersion(record);
        keptFilenames.push(record.filename);
    }
    await assetDB.deleteUnused(unused);
    if (keptFilenames.length === 0) return;
    addNotice(`${keptFilenames.length === 1 ? '1 photo is' : `${keptFilenames.length} photos are`} only here in a small size, because the original `
        + `could not be imported from Google Photos: ${nameList(keptFilenames)}. Pick them again before printing.`);
}

/**
 * Puts originals that have arrived into all albums on this device, and gives up those that will not
 * come any more. Call it after `noteOriginals` and after an import has ended. Never rejects.
 */
export async function settlePendingPhotos(): Promise<void> {
    try {
        const known = await assetDB.getAllPending();
        if (known.length === 0) return;
        // Tabs share IndexedDB, and only one of them should tell the user.
        await navigator.locks.request('pending-photos', async () => giveUpMissing(await assetDB.getAllPending()));

        const replacements = new Map((await assetDB.getAllPending()).flatMap(({ id, pending }) => (
            pending?.replacedBy ? [[id, pending.replacedBy] as const] : []
        )));
        if (replacements.size === 0) return;
        // Not in the middle of a drag or while text is being typed.
        await waitForRelease();
        const { album: before, replaceAssets } = useAlbumStore.getState();
        replaceAssets(replacements);
        const { album } = useAlbumStore.getState();
        if (album && album !== before) await immediatelyFlushSave(album);
        if (await albumDB.replaceAssets(replacements, album?.id) || album !== before) requestSync();
    } catch (error) {
        console.error('Originals were not put into the albums:', error);
    }
}
