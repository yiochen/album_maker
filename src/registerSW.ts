/**
 * Service Worker Registration
 *
 * Registers the service worker on app startup and exposes a promise
 * that resolves once the SW is active and ready to intercept fetches.
 *
 * The SW handles:
 * - /__local__/assets/* → image bytes for an Asset ID
 * - /__local__/spreadThumbnails/* → rendered spread thumbnails
 * - lh3.googleusercontent.com/* → cache-first for Google Photos images
 * - /fonts/* → cache-first for the app's fonts
 */

import { ASSET_ROUTE_READY_QUERY, CACHE_FONTS_MESSAGE } from './swMessages';

const QUERY_TIMEOUT_MS = 1500;
const POLL_INTERVAL_MS = 100;

/** Registers the service worker. Call once at app startup. */
export function registerServiceWorker(): void {
    if (!('serviceWorker' in navigator)) {
        console.warn('Service workers are not supported in this browser.');
        return;
    }

    navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((registration) => {
            console.log('Service worker registered:', registration.scope);
        })
        .catch((error) => {
            console.error('Service worker registration failed:', error);
        });
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A worker from a release without the asset route never answers, so the query times out. */
const servesAssets = (worker: ServiceWorker): Promise<boolean> => new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeoutId = setTimeout(() => resolve(false), QUERY_TIMEOUT_MS);
    channel.port1.onmessage = () => {
        clearTimeout(timeoutId);
        channel.port1.close();
        resolve(true);
    };
    worker.postMessage(ASSET_ROUTE_READY_QUERY, [channel.port2]);
});

/**
 * Resolves once a service worker that serves asset URLs controls this page.
 *
 * Right after a deploy the page is still controlled by the previous worker, which does not know the
 * asset route and may hold a database connection that blocks a schema upgrade. Wait for the new
 * worker before touching either. Gives up after `timeoutMs` so the app still opens without one.
 */
export async function waitForAssetRoute(timeoutMs = 15000): Promise<void> {
    if (!('serviceWorker' in navigator)) return;

    const deadline = Date.now() + timeoutMs;
    let hasRequestedUpdate = false;
    while (Date.now() < deadline) {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration?.active) {
            if (await servesAssets(registration.active)) {
                if (navigator.serviceWorker.controller) return;
            } else if (!hasRequestedUpdate) {
                hasRequestedUpdate = true;
                registration.update().catch((error) => console.warn('Service worker update failed:', error));
            }
        }
        await delay(POLL_INTERVAL_MS);
    }
    console.warn('Service worker is not serving assets; images may not load until the page is reloaded.');
}

/** Asks the worker to store the fonts no text has used yet. Does nothing when the user wants to save data. */
export function cacheFontsForOffline(delayMs = 5000): void {
    if (!('serviceWorker' in navigator)) return;
    const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
    if (connection?.saveData) return;
    setTimeout(() => navigator.serviceWorker.controller?.postMessage(CACHE_FONTS_MESSAGE), delayMs);
}
