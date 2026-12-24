import { albumDB, assetDB, trashDB } from '../db';
import { collectAssetIds } from '../utils/albumAssets';
import { parseAlbumDocument } from './storage';

/**
 * Asset IDs that albums on this device refer to, including those in its trash.
 *
 * Throws if any album can't be read, because its assets would wrongly look unused. Only saved
 * albums are considered: before deleting anything, a caller must also account for the open
 * album and its undo history.
 */
export async function findReferencedAssetIds(): Promise<Set<string>> {
    const referenced = new Set<string>();
    // In this order, an album that is restored in the meantime is found at least once.
    for (const records of [await trashDB.getAll(), await albumDB.getAll()]) {
        for (const record of records) {
            const album = await parseAlbumDocument(JSON.parse(record.data));
            collectAssetIds(album).forEach((id) => referenced.add(id));
        }
    }
    return referenced;
}

/** Stored Asset IDs that no saved album refers to. See `findReferencedAssetIds`. */
export async function findUnreferencedAssetIds(): Promise<string[]> {
    // List assets first, so one that is imported and saved in the meantime isn't reported.
    const assetIds = await assetDB.getAllIds();
    const referenced = await findReferencedAssetIds();
    return assetIds.filter((id) => !referenced.has(id));
}
