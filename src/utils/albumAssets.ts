import type { Album } from '../types';
import { isImageElement } from '../types';

/**
 * Every Asset ID an album refers to, from its image pool and its spreads.
 * The database function `album_asset_ids` must find the same ones.
 */
export function collectAssetIds(album: Album): Set<string> {
    const ids = new Set(album.imagePool.map((image) => image.assetId));
    for (const spread of album.spreads) {
        for (const element of spread.elements) {
            if (isImageElement(element) && element.content.assetId) ids.add(element.content.assetId);
        }
    }
    return ids;
}
