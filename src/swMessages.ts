import type { AssetSize } from './utils/assets';

/** Sent by the page with a MessagePort. The worker claims the page, then replies `true`. */
export const ASSET_ROUTE_READY_QUERY = 'asset-route-ready?';

/** Sent by the page once it is idle. The worker stores all fonts, so they can be picked offline. */
export const CACHE_FONTS_MESSAGE = 'cache-fonts';

/** Cache of rendered spread thumbnails. Rename it when the renderer's output changes, and list the old name in sw.ts. */
export const SPREAD_THUMBNAIL_CACHE = 'spread-thumbnails-v3';

/** Cache of thumbnails and previews that came from the server. Keyed by asset URL, whose content never changes. */
export const REMOTE_ASSET_CACHE = 'remote-assets-v1';

/**
 * Sent by the worker with a MessagePort, to a page. Only pages have the user's session, so they ask
 * the server for URLs. The page answers with an `AssetUrlsReply`.
 */
export const ASSET_URLS_QUERY = 'asset-urls?';

export interface AssetUrlsQuery {
    type: typeof ASSET_URLS_QUERY;
    items: { id: string; size: AssetSize }[];
}

export type AssetUrlsReply =
    /** One URL for each item, or null if the server does not have it yet. */
    | { status: 'ok'; urls: (string | null)[]; expiresAt: number }
    /** There is a server, but it can't be reached right now. */
    | { status: 'unavailable' }
    /** Signed out, or the server stores no photos. */
    | { status: 'none' };
