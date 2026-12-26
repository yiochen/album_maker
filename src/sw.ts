/// <reference lib="webworker" />

/**
 * Service Worker for Album App
 *
 * Handles four route types:
 * 1. /__local__/assets/<assetId>/<size> — Image bytes for an Asset ID
 * 2. /__local__/spreadThumbnails/<albumId>/<spreadId>/<versionId> — Rendered spread thumbnails
 * 3. lh3.googleusercontent.com/* — Cache-first strategy for Google Photos images
 * 4. /fonts/<version>/... — Cache-first, so text keeps its font offline
 */

declare const self: ServiceWorkerGlobalScope;
import { renderSpread } from './utils/offscreenCanvasRenderer';
import type { Album, Spread } from './types';
import { APP_CONFIG } from './config';
import { pickAssetBlob } from './db/assetTypes';
import { readAlbumJson, readAsset } from './db/rawReader';
import { loadRemoteAsset } from './remoteAssets';
import { isAssetPath, isStoredAssetId, parseAssetPath, parseDummyAssetId } from './utils/assets';
import type { AssetSize } from './utils/assets';
import { FONT_PATH_PREFIX, FONT_VERSION, getBasicFaces, getWebFontUrl } from './utils/fonts';
import { ASSET_ROUTE_READY_QUERY, CACHE_FONTS_MESSAGE, SPREAD_THUMBNAIL_CACHE } from './swMessages';

const GOOGLE_PHOTOS_HOST = 'lh3.googleusercontent.com';
const GOOGLE_PHOTOS_CACHE = 'google-photos-v1';
const FONT_CACHE = `fonts-${FONT_VERSION}`;
/** Caches from older renderers, whose thumbnails may look wrong. */
const OUTDATED_CACHES = ['spread-thumbnails-v1', 'spread-thumbnails-v2'];
const THUMBNAIL_PPI = APP_CONFIG.THUMBNAIL_PPI;

// ─── Install & Activate ──────────────────────────────────────────────

self.addEventListener('install', () => {
    // Activate immediately, don't wait for existing clients to close
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    // Take control of all open tabs immediately
    event.waitUntil(self.clients.claim());
    event.waitUntil(Promise.all(OUTDATED_CACHES.map((name) => caches.delete(name))));
});

// ─── Messages ────────────────────────────────────────────────────────

// Lets the page confirm that this version of the worker controls it before it requests assets
// (see registerSW.ts). Claiming here also covers pages opened with a hard reload.
self.addEventListener('message', (event) => {
    if (event.data === CACHE_FONTS_MESSAGE) {
        event.waitUntil(cacheBasicFonts());
        return;
    }
    if (event.data !== ASSET_ROUTE_READY_QUERY) return;
    const [port] = event.ports;
    event.waitUntil(self.clients.claim().then(() => port?.postMessage(true)));
});

// ─── Fetch Handler ───────────────────────────────────────────────────

/**
 * Universal request resolver.
 * Can be called from the fetch event OR internally by the thumbnail renderer.
 * This ensures that SW-intercepted routes work even when called from within the SW.
 */
async function resolveRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Route 1: Assets
    if (isAssetPath(url.pathname)) {
        return handleAsset(url);
    }

    // Route 2: Google Photos image caching
    if (url.hostname === GOOGLE_PHOTOS_HOST) {
        return handleGooglePhotos(request);
    }

    // Route 3: Spread Thumbnails (Virtual)
    if (url.pathname.startsWith('/__local__/spreadThumbnails/')) {
        return handleSpreadThumbnail(url);
    }

    // Route 4: Fonts
    if (url.origin === self.location.origin && url.pathname.startsWith(FONT_PATH_PREFIX)) {
        return handleFont(url);
    }

    // Default: Fallback to network
    return fetch(request);
}

self.addEventListener('fetch', (event) => {
    // Requests to servers, such as saving an album, must not depend on this worker staying alive.
    const { origin, hostname, pathname } = new URL(event.request.url);
    if (origin !== self.location.origin && hostname !== GOOGLE_PHOTOS_HOST) return;
    if (origin === self.location.origin && pathname.startsWith('/.netlify/')) return;
    // An import stores these photos itself, so a second copy would only take up space.
    if (event.request.headers.has('Authorization')) return;
    event.respondWith(resolveRequest(event.request));
});

// ─── Assets Route ────────────────────────────────────────────────────

/**
 * Serves image bytes for an Asset ID.
 * URL format: /__local__/assets/<assetId>/<thumb|preview|full>
 */
async function handleAsset(url: URL): Promise<Response> {
    const parsed = parseAssetPath(url.pathname);
    if (!parsed) {
        return new Response('Invalid asset URL', { status: 400 });
    }

    try {
        const blob = await loadAssetBlob(parsed.assetId, parsed.size);
        if (blob === 'unavailable') {
            return new Response('Asset not available right now', { status: 503, headers: { 'Cache-Control': 'no-store' } });
        }
        if (!blob) {
            return new Response('Asset not found', { status: 404 });
        }
        return new Response(blob, {
            headers: {
                'Content-Type': blob.type,
                'Cache-Control': 'public, max-age=31536000, immutable',
            },
        });
    } catch (error) {
        console.error('Failed to load asset:', error);
        return new Response('Asset lookup failed', { status: 500 });
    }
}

/**
 * The single place that decides where an asset's bytes come from: IndexedDB, then the server.
 * `unavailable` means that the bytes exist elsewhere, but can't be loaded right now.
 */
async function loadAssetBlob(assetId: string, size: AssetSize): Promise<Blob | 'unavailable' | undefined> {
    const dummy = parseDummyAssetId(assetId);
    if (dummy) {
        if (size === 'thumb') return generateDummyColor(dummy.color, 400, 300);
        if (size === 'preview') return generateDummyColor(dummy.color, 1024, 768);
        return generateDummyColor(dummy.color, dummy.width, dummy.height);
    }

    const local = await readAsset(assetId);
    if (local?.replacedBy) return loadAssetBlob(local.replacedBy, size);
    // This device dropped the original after uploading it. A smaller version must not pass for it.
    const isOriginalOnServer = size === 'full' && !!local && !local.blobs.original && local.isOnServer;
    const blob = local && !isOriginalOnServer ? pickAssetBlob(local.blobs, size) : undefined;
    if (blob || !isStoredAssetId(assetId)) return blob;

    const remote = await loadRemoteAsset(assetId, size);
    if (remote === 'none') return isOriginalOnServer ? 'unavailable' : undefined;
    return remote;
}

/** Generates the PNG for a dummy color asset. */
async function generateDummyColor(color: string, width: number, height: number): Promise<Blob> {
    // Use OffscreenCanvas to generate PNG
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        throw new Error('Failed to get canvas context');
    }

    // 1. Fill background
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);

    // 2. Draw subtle checkerboard pattern
    const tileSize = Math.max(20, Math.floor(Math.min(width, height) / 10));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    for (let x = 0; x < width; x += tileSize * 2) {
        for (let y = 0; y < height; y += tileSize * 2) {
            ctx.fillRect(x, y, tileSize, tileSize);
            ctx.fillRect(x + tileSize, y + tileSize, tileSize, tileSize);
        }
    }

    // 3. Draw label
    const fontSize = Math.max(16, Math.floor(Math.min(width, height) / 12));
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Shadow for readability
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 2;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.fillText(`${width}x${height}`, width / 2, height / 2);

    return canvas.convertToBlob({ type: 'image/png' });
}

// ─── Google Photos Route ─────────────────────────────────────────────

/**
 * Cache-first strategy for Google Photos images.
 * Returns cached response if available (even if the original URL has expired).
 * Otherwise fetches from network, caches the response, and returns it.
 */
async function handleGooglePhotos(request: Request): Promise<Response> {
    const cache = await caches.open(GOOGLE_PHOTOS_CACHE);

    // Check cache first
    const cached = await cache.match(request);
    if (cached) {
        return cached;
    }

    // Cache miss — fetch from network
    try {
        const response = await fetch(request);
        if (response.ok) {
            // Cache a clone (response body can only be consumed once)
            cache.put(request, response.clone());
        }
        return response;
    } catch {
        return new Response('Network error', { status: 503 });
    }
}

// ─── Fonts Route ─────────────────────────────────────────────────────

/** Font files never change under the same URL, so a cached one is always right. */
async function handleFont(url: URL): Promise<Response> {
    const cache = await caches.open(FONT_CACHE);
    const cached = await cache.match(url.href);
    if (cached) return cached;
    const response = await fetch(url.href);
    if (response.ok) await cache.put(url.href, response.clone());
    return response;
}

async function cacheBasicFonts(): Promise<void> {
    // One at a time, to leave the connection to whatever the user is doing.
    for (const face of getBasicFaces()) {
        try {
            await handleFont(new URL(getWebFontUrl(face), self.location.origin));
        } catch (error) {
            console.warn(`Font ${face.file} is not available offline yet:`, error);
        }
    }
}

// ─── Spread Thumbnails Route ──────────────────────────────────────────

/**
 * Intercepts requests for spread thumbnails.
 * 
 * URL format: /__local__/spreadThumbnails/<albumId>/<spreadId>/<versionId>
 */
async function handleSpreadThumbnail(url: URL): Promise<Response> {
    const segments = url.pathname.split('/');
    // segments: ['', '__local__', 'spreadThumbnails', '<albumId>', '<spreadId>', '<versionId>']
    const albumId = segments[3];
    const spreadId = segments[4];
    const versionId = segments[5];

    if (!albumId || !spreadId || !versionId) {
        return new Response('Invalid thumbnail URL', { status: 400 });
    }

    const cache = await caches.open(SPREAD_THUMBNAIL_CACHE);

    // 1. Double check cache first (should be keyed by full URL)
    const cachedResponse = await cache.match(url.toString());
    if (cachedResponse) {
        return cachedResponse;
    }

    // 2. Fetch Album from IndexedDB with retry if version doesn't match
    try {
        let album: Album | null = null;
        let spread: Spread | null = null;
        let retries = 0;
        const maxRetries = 10;
        const retryDelay = 100;

        while (retries < maxRetries) {
            album = await getAlbumFromDB(albumId);
            if (!album) break;

            spread = album.spreads.find((s: Spread) => s.id === spreadId) || null;
            if (spread && spread.versionId === versionId) {
                break; // Found correct version
            }

            // Version mismatch: wait and retry
            await new Promise(resolve => setTimeout(resolve, retryDelay));
            retries++;
        }

        if (!album) {
            return new Response('Album not found', { status: 404 });
        }

        if (!spread) {
            return new Response('Spread not found', { status: 404 });
        }

        const isCorrectVersion = spread.versionId === versionId;

        // 3. Render spread to OffscreenCanvas
        const pageWidthPx = Math.round(album.settings.pageWidth * THUMBNAIL_PPI);
        const pageHeightPx = Math.round(album.settings.pageHeight * THUMBNAIL_PPI);
        const spreadWidthPx = pageWidthPx * 2;

        const canvas = new OffscreenCanvas(spreadWidthPx, pageHeightPx);
        const { hasMissingImages } = await renderSpread(spread, album.settings, canvas, {
            ppi: THUMBNAIL_PPI,
            format: 'jpeg',
            quality: 0.8,
            // CRITICAL: We pass our internal resolver because self.fetch() 
            // from within the SW bypasses the 'fetch' event listener.
            customFetch: (input: string | Request | URL) => {
                const req = input instanceof Request ? input : new Request(input.toString());
                return resolveRequest(req);
            }
        });

        const isFinal = isCorrectVersion && !hasMissingImages;

        // 4. Convert to Blob
        const blob = await canvas.convertToBlob({
            type: 'image/jpeg',
            quality: 0.8
        });

        const response = new Response(blob, {
            headers: {
                'Content-Type': 'image/jpeg',
                'Cache-Control': isFinal ? 'public, max-age=31536000, immutable' : 'no-store',
            },
        });

        // 5. Cache the result ONLY if it will never look different
        if (isFinal) {
            // Cleanup older versions of this same spread from cache
            // We do this asynchronously to not block the response
            eventualCacheCleanup(cache, albumId, spreadId, versionId);
            await cache.put(url.toString(), response.clone());
        }

        return response;
    } catch (e) {
        console.error('Failed to generate thumbnail:', e);
        return new Response('Thumbnail generation failed', { status: 500 });
    }
}

/**
 * Cleans up old cache entries for the same spread but different versionIds.
 */
async function eventualCacheCleanup(cache: Cache, albumId: string, spreadId: string, currentVersionId: string) {
    try {
        const keys = await cache.keys();
        const prefix = `/__local__/spreadThumbnails/${albumId}/${spreadId}/`;

        for (const request of keys) {
            const path = new URL(request.url).pathname;
            if (path.startsWith(prefix) && !path.endsWith(`/${currentVersionId}`)) {
                console.debug(`[SW] Cleaning up old thumbnail cache: ${path}`);
                await cache.delete(request);
            }
        }
    } catch (e) {
        console.warn('Cache cleanup failed', e);
    }
}

async function getAlbumFromDB(id: string): Promise<Album | null> {
    const json = await readAlbumJson(id);
    return json === undefined ? null : JSON.parse(json) as Album;
}

export { };
