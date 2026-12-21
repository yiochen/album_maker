import { albumDB, assetDB } from '../db';
import type { Album } from '../types';
import { isImageElement } from '../types';
import { parseAlbumDocument } from './storage';

/** Every Asset ID an album refers to, from its image pool and its spreads. */
export function collectAssetIds(album: Album): Set<string> {
    const ids = new Set(album.imagePool.map((image) => image.assetId));
    for (const spread of album.spreads) {
        for (const element of spread.elements) {
            if (isImageElement(element) && element.content.assetId) ids.add(element.content.assetId);
        }
    }
    return ids;
}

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
