import { albumDB, assetDB } from '../db';
import { collectAssetIds } from '../utils/albumAssets';
import { parseAlbumDocument } from './storage';

/**
 * Stored Asset IDs that no saved album refers to.
 *
 * Throws if any album can't be read, because its assets would wrongly look unused. Only saved
 * albums are considered: before deleting anything, a caller must also account for the open
 * album's undo history.
 */
export async function findUnreferencedAssetIds(): Promise<string[]> {
    // List assets first, so one that is imported and saved in the meantime isn't reported.
    const assetIds = await assetDB.getAllIds();
    const referenced = new Set<string>();
    for (const record of await albumDB.getAll()) {
        const album = await parseAlbumDocument(JSON.parse(record.data));
        collectAssetIds(album).forEach((id) => referenced.add(id));
    }
    return assetIds.filter((id) => !referenced.has(id));
}
