import type { Album } from '../types';
import { isImageElement } from '../types';
import { isPendingAssetId, PENDING_PREFIX } from './assets';

/**
 * Every photo an album refers to, from its image pool and its spreads.
 * The database function `album_asset_ids` must find the same ones, and also the videos they come from,
 * which are only on the server.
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

/** Photos in an album whose originals the server is still importing. */
export const findPendingAssetIds = (album: Album): string[] => [...collectAssetIds(album)].filter(isPendingAssetId);

/** The same question for a stored album document, without parsing it. */
export const hasPendingAssets = (data: string): boolean => data.includes(`"assetId":"${PENDING_PREFIX}`);

/** Whether nothing has been added yet, as in the album that a new device starts with. */
export const isEmptyAlbum = (album: Album): boolean => (
    album.imagePool.length === 0 && album.spreads.every(({ elements }) => elements.length === 0)
);
