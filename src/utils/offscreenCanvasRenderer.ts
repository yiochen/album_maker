/** Draws spreads in web workers and in the service worker. The drawing itself is in `spreadRenderer.ts`. */
import type { AlbumSettings, Spread } from '../types';
import { loadFonts } from './fontLoader';
import { getCanvasFont } from './fonts';
import { getImageUrlForPpi } from './imageSourceSelection';
import type { OffscreenRenderOptions } from './rendererTypes';
import { drawSpread, ImageUnavailableError, type RenderImage, type RenderResult } from './spreadRenderer';

/**
 * @param fetcher A service worker MUST pass one that resolves local routes itself, because its own
 * requests bypass its fetch handler.
 */
async function loadImage(url: string, fetcher: NonNullable<OffscreenRenderOptions['customFetch']>): Promise<RenderImage> {
    const response = await fetcher(url);
    if (response.status === 503) throw new ImageUnavailableError(`Image is not available: ${url}`);
    if (!response.ok) {
        throw new Error(`Failed to fetch image: ${url} (${response.status} ${response.statusText})`);
    }
    const blob = await response.blob();
    let bitmap: ImageBitmap;
    try {
        bitmap = await createImageBitmap(blob);
    } catch (error) {
        throw new Error(`Failed to decode ${blob.type} image (${blob.size} bytes) from ${url}: ${error}`);
    }
    return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
}

export async function renderSpread(
    spread: Spread,
    settings: AlbumSettings,
    canvas: OffscreenCanvas,
    options: OffscreenRenderOptions
): Promise<RenderResult> {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error("Could not get 2D context");
    const { customFetch } = options;
    return drawSpread(ctx, spread, settings, options, {
        loadFonts: (faces) => loadFonts(faces, customFetch),
        getFont: getCanvasFont,
        loadImage: (content, ppi) => loadImage(getImageUrlForPpi(content, ppi), customFetch ?? ((input, init) => fetch(input, init))),
        maxLoadedImages: 4,
    });
}
