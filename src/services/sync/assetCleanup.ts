/**
 * Tidies photos on this device: those of albums that were deleted for good, and those that the
 * server has deleted because no album uses them.
 */
import { assetDB, settingsDB } from '../../db';
import { useAlbumStore } from '../../states/albumStore';
import { REMOTE_ASSET_CACHE } from '../../swMessages';
import { collectAssetIds } from '../../utils/albumAssets';
import { assetUrl, parseAssetPath } from '../../utils/assets';
import { findReferencedAssetIds } from '../assetUsage';
import { isAccountEnabled, listReadyAssetIds } from './serverApi';

const UNUSED_KEY = 'maybeUnusedAssets';
/** The server keeps unused photos for days, so what it has does not change quickly. */
const CHECK_MS = 60 * 60_000;

/** Photos that anything on this device needs, including changes that are not saved yet. */
async function findNeeded(): Promise<Set<string>> {
    const needed = await findReferencedAssetIds();
    const { album } = useAlbumStore.getState();
    if (album) collectAssetIds(album).forEach((id) => needed.add(id));
    return needed;
}

const readMaybeUnused = async (): Promise<string[]> => JSON.parse(await settingsDB.get(UNUSED_KEY) ?? '[]') as string[];

/** Has photos deleted from this device, unless something uses them. */
export async function noteMaybeUnused(ids: string[]): Promise<void> {
    if (ids.length > 0) await settingsDB.set(UNUSED_KEY, JSON.stringify([...new Set([...await readMaybeUnused(), ...ids])]));
}

/** Leaves it for the next time if there is something to undo, because that could need any photo. */
export async function deleteUnusedAssets(): Promise<void> {
    const ids = await readMaybeUnused();
    if (ids.length === 0) return;
    const needed = await findNeeded();
    const { canUndo, canRedo } = useAlbumStore.getState();
    if (canUndo || canRedo) return;
    const unused = ids.filter((id) => !needed.has(id));
    await assetDB.deleteUnused(unused);
    const cache = await caches.open(REMOTE_ASSET_CACHE);
    const sizes = ['thumb', 'preview'] as const;
    await Promise.all(unused.flatMap((id) => sizes.map((size) => cache.delete(assetUrl(id, size)))));
    await settingsDB.delete(UNUSED_KEY);
}

let lastCheck: { ownerId: string; time: number } | undefined;

/**
 * Finds photos that the server has deleted. Those that are still needed here have to be uploaded
 * again, and the others are deleted here as well.
 * @returns The IDs of the photos that are not uploaded any more.
 */
export async function checkServerAssets(ownerId: string): Promise<string[]> {
    if (lastCheck?.ownerId === ownerId && Date.now() - lastCheck.time < CHECK_MS) return [];
    // Before asking the server, so that a photo that is uploaded meanwhile does not look deleted.
    const syncedIds = await assetDB.getSyncedIds(ownerId);
    const cachedIds = (await (await caches.open(REMOTE_ASSET_CACHE)).keys())
        .flatMap(({ url }) => parseAssetPath(new URL(url).pathname)?.assetId ?? []);
    const onServer = await listReadyAssetIds();
    // An account that was just switched off sees nothing, without an error.
    if (onServer.size === 0 && !await isAccountEnabled()) return [];
    lastCheck = { ownerId, time: Date.now() };

    const deletedIds = syncedIds.filter((id) => !onServer.has(id));
    await noteMaybeUnused([...deletedIds, ...cachedIds.filter((id) => !onServer.has(id))]);
    await assetDB.unmarkSynced(deletedIds, ownerId);
    await deleteUnusedAssets();
    return deletedIds;
}
