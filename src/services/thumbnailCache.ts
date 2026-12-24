import { SPREAD_THUMBNAIL_CACHE } from '../swMessages';

/** Remove the rendered thumbnails of an album that is no longer on this device. */
export async function deleteAlbumThumbnails(albumId: string): Promise<void> {
    try {
        const cache = await caches.open(SPREAD_THUMBNAIL_CACHE);
        const prefix = `/__local__/spreadThumbnails/${albumId}/`;
        for (const request of await cache.keys()) {
            if (new URL(request.url).pathname.startsWith(prefix)) await cache.delete(request);
        }
    } catch (error) {
        console.warn('Failed to clean up album cache:', error);
    }
}
