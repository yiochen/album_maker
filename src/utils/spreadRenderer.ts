import { DEFAULT_PAGE_BACKGROUND, getPageBackgrounds } from './pageBackground';
import { isTextElement } from '../types';
import type { FrameShape, Spread, AlbumSettings, ImageContent, TextContent, TextStyle, ShapeContent } from '../types';
import { calculateGaplessRect, applyCoverTransform } from './imageUtils';
import { computeInsetRect, getImageBorder, ptToPx } from './propertyUtils';
import type { OffscreenRenderOptions } from './rendererTypes';
import { decomposeForRendering, IDENTITY, getOrientedDimensions } from './orientationMatrix';
import { getCanvasFillRule, getShapeBorder, normalizeShapeContent, traceShapeSubpaths } from './shapeUtils';
import { traceFrame } from './frameShape';
import { getRectCenter } from './rotatedBounds';
import { resolveElementShadow } from './shadowPresets';
import { applyElementShadowToContext, renderFrameShadow } from './shadowRendering';
import { getTextFaces, type FontFaceFile } from './fonts';
import { drawPhotoDate, getDateInsets, getPhotoDate, PHOTO_DATE_FACE } from './photoDate';

/** The photo exists, but its bytes can't be loaded right now. Trying again later can help. */
export class ImageUnavailableError extends Error {}

/** A decoded photo, turned the way it is shown. */
export interface RenderImage {
    width: number;
    height: number;
    source: CanvasImageSource;
    /** Frees its memory. */
    close: () => void;
}

/** What differs between browsers and Node. Everything else about drawing is in this file, for both. */
export interface RenderPlatform {
    /** Resolves once all faces can be drawn, and rejects if one can't. */
    loadFonts: (faces: FontFaceFile[]) => Promise<void>;
    /** Value for the canvas `font` property that draws with exactly the file of the style. */
    getFont: (style: TextStyle, sizePx: number) => string;
    loadImage: (content: ImageContent & { assetId: string }, ppi: number) => Promise<RenderImage>;
    /** How many photos may be in memory at the same time. */
    maxLoadedImages: number;
}

/** Loads photos a little ahead of drawing them, in the same order. */
function createImageQueue(elements: Spread['elements'], ppi: number, { loadImage, maxLoadedImages }: RenderPlatform) {
    const waiting = elements.flatMap((element) => (
        element.type === 'image' && !element.content.isPlaceholder && element.content.assetId
            ? [{ element, content: { ...element.content, assetId: element.content.assetId } }]
            : []
    ));
    const loading = new Map<Spread['elements'][number], Promise<RenderImage>>();
    const fill = () => {
        while (loading.size < maxLoadedImages && waiting.length > 0) {
            const { element, content } = waiting.shift()!;
            const image = loadImage(content, ppi);
            // Whoever draws it handles the failure.
            image.catch(() => undefined);
            loading.set(element, image);
        }
    };
    return {
        /** Undefined if the element has no photo. */
        get: (element: Spread['elements'][number]) => {
            fill();
            return loading.get(element);
        },
        /** Makes room for the next one. */
        release: (element: Spread['elements'][number]) => {
            loading.delete(element);
            fill();
        },
    };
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
    getFont: RenderPlatform['getFont'],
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

            ctx.font = getFont(style, fontSizePx);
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
    frameShape: FrameShape | undefined,
    ppi: number,
): void {
    ctx.save();
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    traceFrame(ctx, frameShape, box, ppi);
    ctx.fill();

    const strokeWidth = Math.max(1, Math.round(Math.min(box.width, box.height) * 0.006));
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = strokeWidth;
    ctx.setLineDash([strokeWidth * 6, strokeWidth * 6]);
    ctx.beginPath();
    traceFrame(ctx, frameShape, computeInsetRect(box, strokeWidth / 2), ppi);
    ctx.stroke();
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

export interface SpreadSize {
    pageWidth: number;
    pageHeight: number;
    /** Both pages. */
    width: number;
}

/** Size of a spread in pixels. */
export function getSpreadSize(settings: AlbumSettings, ppi: number): SpreadSize {
    const pageWidth = Math.round(settings.pageWidth * ppi);
    return { pageWidth, pageHeight: Math.round(settings.pageHeight * ppi), width: pageWidth * 2 };
}

/**
 * Draws a spread with the plain 2D Canvas API, without Fabric.js or DOM. Thumbnails, exports on the
 * device and exports on the server all use it, so it must look like `fabricRenderer.ts`.
 */
export async function drawSpread(
    ctx: OffscreenCanvasRenderingContext2D,
    spread: Spread,
    settings: AlbumSettings,
    { ppi, format }: Pick<OffscreenRenderOptions, 'ppi' | 'format'>,
    platform: RenderPlatform,
): Promise<RenderResult> {
    const { width: spreadWidthPx, pageWidth: pageWidthPx, pageHeight: pageHeightPx } = getSpreadSize(settings, ppi);

    // Clear canvas
    ctx.clearRect(0, 0, spreadWidthPx, pageHeightPx);

    // JPEG has no transparency, so plain paper has to be painted white
    const backgrounds = getPageBackgrounds(spread);
    [backgrounds.left, backgrounds.right].forEach((chosen, index) => {
        const background = chosen ?? (format === 'jpeg' ? DEFAULT_PAGE_BACKGROUND : null);
        if (!background) return;
        ctx.fillStyle = background;
        ctx.fillRect(index * pageWidthPx, 0, pageWidthPx, pageHeightPx);
    });

    const faces = spread.elements.flatMap((element) => (isTextElement(element) ? getTextFaces(element.content) : []));
    if (settings.showPhotoDates) faces.push(PHOTO_DATE_FACE);
    await platform.loadFonts(faces);

    const images = createImageQueue(spread.elements, ppi, platform);
    const errors: unknown[] = [];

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
                    platform.getFont,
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

        let bitmap: RenderImage | undefined;
        try {
            bitmap = await images.get(element);
        } catch (error) {
            errors.push(error);
            console.error(`Failed to load the image of element ${element.id}:`, error);
        }

        try {
            const box = calculateGaplessRect(element.box, spreadWidthPx, pageHeightPx);
            renderWithElementRotation(ctx, box, element.rotation ?? 0, (localBox) => {
                renderFrameShadow(ctx, element.shadowPreset, localBox, ppi, element.frameShape);
                const border = getImageBorder(element.content);
                const hasBorder = border.widthPt > 0;
                const borderWidthPx = hasBorder ? ptToPx(border.widthPt, ppi) : 0;
                const innerBox = computeInsetRect(localBox, borderWidthPx);

                if (hasBorder) {
                    ctx.fillStyle = border.color;
                    ctx.beginPath();
                    traceFrame(ctx, element.frameShape, localBox, ppi);
                    ctx.fill();
                }

                if (innerBox.width <= 0 || innerBox.height <= 0) {
                    return;
                }

                if (element.content.isPlaceholder) {
                    renderPlaceholderElement(ctx, innerBox, element.frameShape, ppi);
                    return;
                }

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

                // 1. Clip to the frame
                ctx.beginPath();
                traceFrame(ctx, element.frameShape, innerBox, ppi);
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
                ctx.drawImage(bitmap.source, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);

                ctx.restore();

                const date = getPhotoDate(settings, element.content);
                if (date) {
                    const photo = computeInsetRect(box, borderWidthPx);
                    const insets = getDateInsets(photo, { width: spreadWidthPx, height: pageHeightPx }, element.rotation, ppi);
                    drawPhotoDate(ctx, date, innerBox, insets, ppi, platform.getFont, element.frameShape);
                }
            });
        } catch (error) {
            errors.push(error);
            console.error(`Failed to draw the image of element ${element.id}:`, error);
        } finally {
            bitmap?.close();
            images.release(element);
        }
    }

    return {
        hasMissingImages: errors.length > 0,
        hasUnavailableImages: errors.some((error) => error instanceof ImageUnavailableError),
    };
}
