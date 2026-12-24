import { DEFAULT_PAGE_BACKGROUND, getPageBackground } from './pageBackground';
import { Spread, AlbumSettings, TextContent, ImagePageElement, ShapeContent, isTextElement } from '../types';
import { calculateGaplessRect, applyCoverTransform } from './imageUtils';
import { computeInsetRect, getImageBorder, ptToPx } from './propertyUtils';
import { OffscreenRenderOptions } from './rendererTypes';
import { decomposeForRendering, IDENTITY, getOrientedDimensions } from './orientationMatrix';
import { getImageUrlForPpi } from './imageSourceSelection';
import { getCanvasFillRule, getShapeBorder, normalizeShapeContent, traceShapeSubpaths } from './shapeUtils';
import { getRectCenter } from './rotatedBounds';
import { resolveElementShadow } from './shadowPresets';
import { applyElementShadowToContext, renderRectElementShadow } from './shadowRendering';
import { getCanvasFont, getTextFaces } from './fonts';
import { loadFonts } from './fontLoader';

/** The photo exists, but its bytes can't be loaded right now. Trying again later can help. */
export class ImageUnavailableError extends Error {}

/**
 * Helper to load an image as an ImageBitmap in a worker environment.
 * 
 * @param url The image URL to load.
 * @param fetcher Optional fetch function. Defaults to global fetch.
 *                Inside a Service Worker, you MUST provide a custom fetcher that 
 *                manually resolves local routes, because internal SW fetches bypass 
 *                the SW's own fetch event handlers.
 */
async function loadImage(url: string, fetcher: typeof fetch = fetch): Promise<ImageBitmap> {
    const response = await fetcher(url);
    if (response.status === 503) throw new ImageUnavailableError(`Image is not available: ${url}`);
    if (!response.ok) {
        throw new Error(`Failed to fetch image: ${url} (${response.status} ${response.statusText})`);
    }
    const blob = await response.blob();
    try {
        return await createImageBitmap(blob);
    } catch (e) {
        // Detailed error for decoding failures
        const type = blob.type;
        const size = blob.size;
        throw new Error(`Failed to decode ${type} image (${size} bytes) from ${url}: ${e}`);
    }
}

async function loadImageBitmapsBounded(
    imageElements: Spread['elements'],
    ppi: number,
    fetcher: typeof fetch = fetch,
    maxConcurrency: number = 4,
): Promise<{ bitmaps: Map<string, ImageBitmap>; errors: unknown[] }> {
    const images = imageElements.filter(
        (element): element is ImagePageElement => element.type === 'image' && !element.content.isPlaceholder
    );
    const results = new Map<string, ImageBitmap>();
    const errors: unknown[] = [];
    const concurrency = Math.max(1, Math.min(maxConcurrency, images.length || 1));
    let nextIndex = 0;

    const worker = async () => {
        while (true) {
            const idx = nextIndex++;
            if (idx >= images.length) return;
            const element = images[idx];
            const url = getImageUrlForPpi(element.content, ppi);
            if (!url) continue;
            try {
                const bitmap = await loadImage(url, fetcher);
                results.set(element.id, bitmap);
            } catch (error) {
                errors.push(error);
                console.error(`Failed to preload image for element ${element.id}:`, error);
            }
        }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return { bitmaps: results, errors };
}

/**
 * Render a text element onto the canvas context.
 *
 * Uses pre-computed layout coordinates (x, baselineY in pt) from Fabric.js,
 * so no text wrapping or measurement is needed here.
 */
function renderTextElement(
    ctx: OffscreenCanvasRenderingContext2D,
    content: TextContent,
    boxLeft: number,
    boxTop: number,
    boxWidth: number,
    boxHeight: number,
    ppi: number,
    shadowPreset?: string,
): void {
    const pxPerPt = ppi / 72;

    ctx.save();
    ctx.textRendering = 'geometricPrecision';

    const drawRuns = (shadowMask: boolean) => {
        ctx.textBaseline = 'alphabetic';
        for (const run of content.runs) {
            if (run.text.length === 0) continue;

            const style = { ...content.defaultStyle, ...run.style };
            const fontSizePx = style.fontSize * pxPerPt;

            ctx.font = getCanvasFont(style, fontSizePx);
            ctx.fillStyle = shadowMask ? '#000000' : style.fill;

            const x = boxLeft + (run.x ?? 0) * pxPerPt;
            const y = boxTop + (run.baselineY ?? 0) * pxPerPt;
            ctx.fillText(run.text, x, y);

            if (style.underline) {
                const textWidth = ctx.measureText(run.text).width;
                const underlineThickness = Math.max(1, fontSizePx * 0.05);
                const underlineY = y + fontSizePx * 0.1;
                ctx.fillRect(x, underlineY, textWidth, underlineThickness);
            }
        }
    };

    const shadow = resolveElementShadow(shadowPreset, ppi);
    if (shadow) {
        ctx.save();
        applyElementShadowToContext(ctx, shadow);
        drawRuns(true);
        ctx.restore();
    }

    // Clip the text itself while allowing its shadow to extend beyond the box.
    ctx.beginPath();
    ctx.rect(boxLeft, boxTop, boxWidth, boxHeight);
    ctx.clip();
    drawRuns(false);

    ctx.restore();
}

function renderPlaceholderElement(
    ctx: OffscreenCanvasRenderingContext2D,
    box: { left: number; top: number; width: number; height: number },
): void {
    ctx.save();
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(box.left, box.top, box.width, box.height);

    const strokeWidth = Math.max(1, Math.round(Math.min(box.width, box.height) * 0.006));
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = strokeWidth;
    ctx.setLineDash([strokeWidth * 6, strokeWidth * 6]);
    ctx.strokeRect(
        box.left + strokeWidth / 2,
        box.top + strokeWidth / 2,
        Math.max(0, box.width - strokeWidth),
        Math.max(0, box.height - strokeWidth),
    );
    ctx.setLineDash([]);

    const plusWidth = Math.max(24, Math.min(40, box.width * 0.18));
    const plusHeight = Math.max(24, Math.min(40, box.height * 0.18));
    const barThickness = Math.max(3, Math.min(6, Math.min(box.width, box.height) * 0.02));
    const centerX = box.left + box.width / 2;
    const centerY = box.top + box.height / 2;
    const halfH = plusWidth / 2;
    const halfV = plusHeight / 2;

    ctx.fillStyle = '#64748b';
    ctx.fillRect(centerX - halfH, centerY - barThickness / 2, plusWidth, barThickness);
    ctx.fillRect(centerX - barThickness / 2, centerY - halfV, barThickness, plusHeight);
    ctx.restore();
}

function renderWithElementRotation(
    ctx: OffscreenCanvasRenderingContext2D,
    box: { left: number; top: number; width: number; height: number },
    rotation: number,
    render: (localBox: { left: number; top: number; width: number; height: number }) => void
): void {
    ctx.save();
    const center = getRectCenter(box);
    ctx.translate(center.x, center.y);
    if (rotation !== 0) {
        ctx.rotate((rotation * Math.PI) / 180);
    }
    render({
        left: -box.width / 2,
        top: -box.height / 2,
        width: box.width,
        height: box.height,
    });
    ctx.restore();
}

function renderShapeElement(
    ctx: OffscreenCanvasRenderingContext2D,
    content: ShapeContent,
    box: { left: number; top: number; width: number; height: number },
    ppi: number,
    shadowPreset?: string,
) {
    const normalized = normalizeShapeContent(content);
    const border = getShapeBorder(normalized);

    ctx.save();
    ctx.beginPath();
    traceShapeSubpaths(ctx, normalized.subpaths, box);

    const shadow = resolveElementShadow(shadowPreset, ppi);
    if (shadow && (normalized.fill || border.widthPt > 0)) {
        ctx.save();
        applyElementShadowToContext(ctx, shadow);
        if (border.widthPt > 0) {
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = ptToPx(border.widthPt, ppi);
            ctx.stroke();
        } else {
            ctx.fillStyle = '#000000';
            ctx.fill(getCanvasFillRule(normalized.fillRule));
        }
        ctx.restore();
    }

    if (normalized.fill) {
        ctx.fillStyle = normalized.fill;
        ctx.fill(getCanvasFillRule(normalized.fillRule));
    }

    if (border.widthPt > 0) {
        ctx.strokeStyle = border.color;
        ctx.lineWidth = ptToPx(border.widthPt, ppi);
        ctx.stroke();
    }

    ctx.restore();
}

export interface RenderResult {
    /** Photos that could not be drawn. Their frames are empty. */
    hasMissingImages: boolean;
    /** Some of those exist and could be drawn later, for example when there is a connection. */
    hasUnavailableImages: boolean;
}

/**
 * Renders a spread onto an OffscreenCanvas using native 2D Canvas API.
 * Optimized for performance and Web Worker compatibility (no Fabric.js or DOM dependencies).
 * 
 * This mimics the logic of fabricRenderer.ts but for a pure headless context.
 */
export async function renderSpread(
    spread: Spread,
    settings: AlbumSettings,
    canvas: OffscreenCanvas,
    options: OffscreenRenderOptions
): Promise<RenderResult> {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error("Could not get 2D context");

    const ppi = options.ppi;
    const pageWidthPx = Math.round(settings.pageWidth * ppi);
    const pageHeightPx = Math.round(settings.pageHeight * ppi);
    const spreadWidthPx = pageWidthPx * 2;

    // Clear canvas
    ctx.clearRect(0, 0, spreadWidthPx, pageHeightPx);

    // JPEG has no transparency, so plain paper has to be painted white
    const background = getPageBackground(spread) ?? (options.format === 'jpeg' ? DEFAULT_PAGE_BACKGROUND : null);
    if (background) {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, spreadWidthPx, pageHeightPx);
    }

    const faces = spread.elements.flatMap((element) => (isTextElement(element) ? getTextFaces(element.content) : []));
    await loadFonts(faces, options.customFetch);

    const { bitmaps: preloadedBitmaps, errors } = await loadImageBitmapsBounded(
        spread.elements,
        ppi,
        options.customFetch as typeof fetch,
    );

    // Render elements in Z-Order. spread.elements are assumed ordered correctly in store.
    for (const element of spread.elements) {
        if (element.type === 'text') {
            // --- Text element rendering ---
            const content = element.content as TextContent;
            const box = calculateGaplessRect(element.box, spreadWidthPx, pageHeightPx);
            renderWithElementRotation(ctx, box, element.rotation ?? 0, (localBox) => {
                renderTextElement(
                    ctx,
                    content,
                    localBox.left,
                    localBox.top,
                    localBox.width,
                    localBox.height,
                    ppi,
                    element.shadowPreset,
                );
            });
            continue;
        }

        if (element.type === 'shape') {
            const box = calculateGaplessRect(element.box, spreadWidthPx, pageHeightPx);
            renderWithElementRotation(ctx, box, element.rotation ?? 0, (localBox) => {
                renderShapeElement(ctx, element.content, localBox, ppi, element.shadowPreset);
            });
            continue;
        }

        if (element.type !== 'image') continue;

        try {
            const box = calculateGaplessRect(element.box, spreadWidthPx, pageHeightPx);
            renderWithElementRotation(ctx, box, element.rotation ?? 0, (localBox) => {
                renderRectElementShadow(ctx, element.shadowPreset, localBox, ppi);
                const border = getImageBorder(element.content);
                const hasBorder = border.widthPt > 0;
                const borderWidthPx = hasBorder ? ptToPx(border.widthPt, ppi) : 0;
                const innerBox = computeInsetRect(localBox, borderWidthPx);

                if (hasBorder) {
                    ctx.fillStyle = border.color;
                    ctx.fillRect(localBox.left, localBox.top, localBox.width, localBox.height);
                }

                if (innerBox.width <= 0 || innerBox.height <= 0) {
                    return;
                }

                if (element.content.isPlaceholder) {
                    renderPlaceholderElement(ctx, innerBox);
                    return;
                }

                const bitmap = preloadedBitmaps.get(element.id);
                if (!bitmap) return;

                // Determine orientation
                const orientation = element.content.contentTransform?.orientation || IDENTITY;

                // Get effective dimensions after rotation/flip for cover calculation
                const oriented = getOrientedDimensions(bitmap.width, bitmap.height, orientation);

                // Calculate image transform within that box (Cover fit)
                const transform = applyCoverTransform(
                    innerBox.width,
                    innerBox.height,
                    oriented.width,
                    oriented.height,
                    {
                        zoom: element.content.contentTransform?.zoom ?? 1,
                        panX: element.content.contentTransform?.panX ?? 0.5,
                        panY: element.content.contentTransform?.panY ?? 0.5
                    }
                );

                ctx.save();

                // 1. Clip to the frame box
                ctx.beginPath();
                ctx.rect(innerBox.left, innerBox.top, innerBox.width, innerBox.height);
                ctx.clip();

                // 2. Handle Orientation/Transform
                // We decompose orientation (D4 matrix) into angle and flipX to match 2D canvas transforms
                const { angleDeg, flipX } = decomposeForRendering(orientation);

                // Move coordinate system to the center of the rendered image area within the frame
                ctx.translate(
                    innerBox.left + transform.left + transform.width / 2,
                    innerBox.top + transform.top + transform.height / 2
                );

                // The image must be flipped first, then rotated (see decomposeForRendering).
                // Canvas applies the last call to the image first, so rotate comes before scale here.
                if (angleDeg !== 0) ctx.rotate((angleDeg * Math.PI) / 180);
                if (flipX) ctx.scale(-1, 1);

                // 3. Draw image centered, at its size before rotation. transform.width/height are
                // measured after rotation, so they are swapped at 90 and 270 degrees.
                const drawWidth = bitmap.width * transform.scale;
                const drawHeight = bitmap.height * transform.scale;
                ctx.drawImage(bitmap, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);

                ctx.restore();
            });

            const bitmap = preloadedBitmaps.get(element.id);
            if (bitmap) {
                bitmap.close();
                preloadedBitmaps.delete(element.id);
            }
        } catch (error) {
            console.error(`Failed to load or render image for element ${element.id}:`, error);
        }
    }

    // Ensure no leaked bitmaps on early exits/errors.
    preloadedBitmaps.forEach((bitmap) => bitmap.close());
    return {
        hasMissingImages: errors.length > 0,
        hasUnavailableImages: errors.some((error) => error instanceof ImageUnavailableError),
    };
}
