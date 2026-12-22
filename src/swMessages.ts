/** Sent by the page with a MessagePort. The worker claims the page, then replies `true`. */
export const ASSET_ROUTE_READY_QUERY = 'asset-route-ready?';

/** Sent by the page once it is idle. The worker stores all fonts, so they can be picked offline. */
export const CACHE_FONTS_MESSAGE = 'cache-fonts';

/** Cache of rendered spread thumbnails. Rename it when the renderer's output changes, and list the old name in sw.ts. */
export const SPREAD_THUMBNAIL_CACHE = 'spread-thumbnails-v3';
