/// <reference lib="webworker" />

/**
 * Gets image bytes from the server, for the service worker. The worker has no session, so it asks an
 * open page for signed URLs (see services/sync/assetUrls.ts) and downloads the bytes itself.
 */

declare const self: ServiceWorkerGlobalScope;
import { MAX_ASSET_URLS } from './types/server';
import { ASSET_URLS_QUERY, REMOTE_ASSET_CACHE } from './swMessages';
import type { AssetUrlsQuery, AssetUrlsReply } from './swMessages';
import { assetUrl } from './utils/assets';
import { isSharePath } from './utils/shareLink';
import type { AssetSize } from './utils/assets';

/** Requests within this time are sent to the server together. */
const BATCH_MS = 20;
const PAGE_TIMEOUT_MS = 15_000;
/** URLs are not used in their last minute, so that a download can still start. */
const EXPIRY_MARGIN_MS = 60_000;

/**
 * `none`: there is no server to ask. `unavailable`: the server can't be reached, or does not have
 * the photo yet because another device is still uploading it.
 */
type Missing = 'none' | 'unavailable';

const signedUrls = new Map<string, { url: string; expiresAt: number }>();
const downloads = new Map<string, Promise<Blob | Missing>>();
let batch: { items: AssetUrlsQuery['items']; reply: Promise<AssetUrlsReply> } | null = null;

export function loadRemoteAsset(assetId: string, size: AssetSize): Promise<Blob | Missing> {
    const key = assetUrl(assetId, size);
    let download = downloads.get(key);
    if (!download) {
        download = fetchAsset(key, assetId, size).finally(() => downloads.delete(key));
        downloads.set(key, download);
    }
    return download;
}

async function fetchAsset(key: string, assetId: string, size: AssetSize): Promise<Blob | Missing> {
    // Originals are large and rarely needed, so they are not kept.
    const cache = size === 'full' ? null : await caches.open(REMOTE_ASSET_CACHE);
    const cached = await cache?.match(key);
    if (cached) return cached.blob();

    const url = await getSignedUrl(key, assetId, size);
    if (url === 'none' || url === 'unavailable') return url;
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`The storage answered ${response.status}`);
        const blob = await response.blob();
        // This is served from the app's origin, so don't let a file claim to be a page.
        const image = blob.type.startsWith('image/') ? blob : new Blob([blob], { type: 'application/octet-stream' });
        await cache?.put(key, new Response(image)).catch((error) => console.warn('Photo was not cached:', error));
        return image;
    } catch (error) {
        console.warn('Failed to download a photo:', error);
        signedUrls.delete(key);
        return 'unavailable';
    }
}

async function getSignedUrl(key: string, assetId: string, size: AssetSize): Promise<string | Missing> {
    const known = signedUrls.get(key);
    if (known && known.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return known.url;

    if (!batch || batch.items.length >= MAX_ASSET_URLS) {
        const items: AssetUrlsQuery['items'] = [];
        const current = {
            items,
            reply: new Promise((resolve) => setTimeout(resolve, BATCH_MS)).then(() => {
                if (batch === current) batch = null;
                return askPages({ type: ASSET_URLS_QUERY, items });
            }),
        };
        batch = current;
    }
    const { items, reply } = batch;
    const index = items.push({ id: assetId, size }) - 1;
    const answer = await reply;
    if (answer.status !== 'ok') return answer.status;
    const url = answer.urls[index];
    if (!url) return 'unavailable';
    signedUrls.set(key, { url, expiresAt: answer.expiresAt });
    return url;
}

/** Asks one page after the other, because a page in the background may be frozen. */
async function askPages(query: AssetUrlsQuery): Promise<AssetUrlsReply> {
    // Shared albums are shown without a session, so those pages could only let this time out.
    const pages = (await self.clients.matchAll({ type: 'window' }))
        .filter(({ url }) => !isSharePath(new URL(url).pathname));
    const isVisible = (page: WindowClient) => page.visibilityState === 'visible';
    for (const page of [...pages.filter(isVisible), ...pages.filter((candidate) => !isVisible(candidate))]) {
        const reply = await askPage(page, query);
        if (reply) return reply;
    }
    return { status: 'unavailable' };
}

function askPage(page: WindowClient, query: AssetUrlsQuery): Promise<AssetUrlsReply | null> {
    return new Promise((resolve) => {
        const channel = new MessageChannel();
        const finish = (reply: AssetUrlsReply | null) => {
            clearTimeout(timeoutId);
            channel.port1.close();
            resolve(reply);
        };
        const timeoutId = setTimeout(() => finish(null), PAGE_TIMEOUT_MS);
        channel.port1.onmessage = (event: MessageEvent<AssetUrlsReply>) => finish(event.data);
        page.postMessage(query, [channel.port2]);
    });
}
