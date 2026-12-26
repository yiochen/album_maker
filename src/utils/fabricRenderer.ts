import * as fabric from 'fabric';
import { Spread, AlbumSettings, isImageElement, isShapeElement, isTextElement } from '../types';
import { CanvasImageElement } from '../hooks/CanvasImageElement';
import { CanvasTextElement } from '../hooks/CanvasTextElement';
import { CanvasShapeElement } from '../hooks/CanvasShapeElement';
import { CustomFabricObject, ExtendedFabricObject } from '../hooks/fabricTypes';
import { APP_CONFIG } from '../config';
import { FabricRenderOptions } from './rendererTypes';
import { getImageUrlForPpi } from './imageSourceSelection';
import { DEFAULT_PAGE_BACKGROUND, getPageBackgrounds } from './pageBackground';
import { getPhotoDate, PHOTO_DATE_FACE } from './photoDate';
import { getTextFaces } from './fonts';
import { areFontsLoaded, loadFonts } from './fontLoader';

const ACCENT_COLOR = '#6366f1';

// Patch fabric to support thicker, accent-colored selection borders.
// Fabric v7's strokeBorders never sets ctx.lineWidth, so borders are always 1px.
const origDrawBorders = fabric.FabricObject.prototype.drawBorders;
fabric.FabricObject.prototype.drawBorders = function (
    ctx: CanvasRenderingContext2D,
    options: Parameters<typeof origDrawBorders>[1],
    styleOverride?: Parameters<typeof origDrawBorders>[2],
) {
    const obj = this as unknown as { borderLineWidth?: number };
    const savedLineWidth = ctx.lineWidth;
    if (obj.borderLineWidth) {
        ctx.lineWidth = obj.borderLineWidth;
    }
    origDrawBorders.call(this, ctx, options, styleOverride!);
    ctx.lineWidth = savedLineWidth;
};

const SHARED_SELECTION_STYLE: Partial<fabric.FabricObjectProps> = {
    cornerStyle: 'rect',
    cornerColor: ACCENT_COLOR,
    cornerStrokeColor: ACCENT_COLOR,
    borderColor: ACCENT_COLOR,
    transparentCorners: false,
};

/** What each canvas shows when its spread has no background of its own. */
const plainBackgrounds = new WeakMap<fabric.StaticCanvas, fabric.StaticCanvas['backgroundColor']>();

/** One color, or a gradient with a hard edge at the fold if the pages differ. */
function getCanvasBackground(spread: Spread, plain: fabric.StaticCanvas['backgroundColor'], canvasWidth: number): fabric.StaticCanvas['backgroundColor'] {
    const { left, right } = getPageBackgrounds(spread);
    if (left === right) return left ?? plain;
    const plainColor = typeof plain === 'string' && plain ? plain : DEFAULT_PAGE_BACKGROUND;
    return new fabric.Gradient({
        type: 'linear',
        gradientUnits: 'pixels',
        coords: { x1: 0, y1: 0, x2: canvasWidth, y2: 0 },
        colorStops: [
            { offset: 0, color: left ?? plainColor },
            { offset: 0.5, color: left ?? plainColor },
            { offset: 0.5, color: right ?? plainColor },
            { offset: 1, color: right ?? plainColor },
        ],
    });
}

/**
 * Calculates UI sizes (corners, borders, seam) compensated for zoom.
 */
export const getZoomCompensatedSizes = (zoomPercent: number) => {
    const scale = zoomPercent / 100;
    const inverseScale = 1 / scale;
    const base = APP_CONFIG.BASE_UI_SIZES;

    return {
        cornerSize: base.cornerSize * inverseScale,
        borderScaleFactor: base.borderWidth * inverseScale,
        borderLineWidth: base.borderWidth * inverseScale,
        seamStrokeWidth: base.seamStrokeWidth * inverseScale,
        seamDash: base.seamDash * inverseScale,
        selectionLineWidth: base.selectionLineWidth * inverseScale,
        snapLineStrokeWidth: base.snapLineStrokeWidth * inverseScale,
        snapLineDash: base.snapLineDash * inverseScale,
        panControlSize: base.panControlSize * inverseScale,
        lowResBadgeHeight: base.lowResBadgeHeight * inverseScale,
        lowResBadgeFontSize: base.lowResBadgeFontSize * inverseScale,
        lowResBadgeMargin: base.lowResBadgeMargin * inverseScale,
    };
};

/**
 * Renders or updates a spread onto a Fabric.js canvas using an incremental sync strategy.
 */
export async function renderSpread(
    spread: Spread,
    settings: AlbumSettings,
    canvas: fabric.Canvas | fabric.StaticCanvas,
    options: FabricRenderOptions
): Promise<void> {
    // Use actual canvas visual dimensions for overlay positioning (seam, etc.)
    const canvasWidth = canvas.width ?? 0;
    const canvasHeight = canvas.height ?? 0;

    const interactiveOpts = options.interactivityOptions;
    const isInteractive = !!interactiveOpts;
    const zoom = interactiveOpts?.zoom ?? 100;
    const showPageSeam = interactiveOpts?.showPageSeam ?? false;

    // 1. Calculate zoom-compensated UI sizes (corner handles, etc.)
    const uiSizes = getZoomCompensatedSizes(zoom);

    // Apply zoom-compensated selection box styling to the canvas itself
    if (canvas instanceof fabric.Canvas) {
        canvas.selectionColor = 'rgba(99, 102, 241, 0.15)';
        canvas.selectionBorderColor = ACCENT_COLOR;
        canvas.selectionLineWidth = uiSizes.selectionLineWidth;
    }

    if (!plainBackgrounds.has(canvas)) plainBackgrounds.set(canvas, canvas.backgroundColor);
    canvas.backgroundColor = getCanvasBackground(spread, plainBackgrounds.get(canvas)!, canvasWidth);

    const currentObjects = canvas.getObjects() as CustomFabricObject[];
    const objectsById = new Map<string, CustomFabricObject>();
    let seamObj: fabric.Line | null = null;
    currentObjects.forEach((obj) => {
        const id = (obj as CustomFabricObject).data?.id;
        if (!id) return;
        if (id === 'seam') {
            seamObj = obj as fabric.Line;
            return;
        }
        objectsById.set(id, obj);
    });
    const validIds = new Set<string>();
    const loadPromises: Promise<void>[] = [];


    // 2. Sync elements — branch on element.type
    spread.elements.forEach(element => {
        validIds.add(element.id);
        const existingObj = objectsById.get(element.id);

        if (isImageElement(element)) {
            // ── Image element sync ──
            const existingImage = existingObj instanceof CanvasImageElement ? existingObj : null;

            const targetUrl = getImageUrlForPpi(element.content, options.ppi);

            if (existingImage) {
                existingImage.pageElement = element;
                existingImage.photoDate = getPhotoDate(settings, element.content);

                existingImage.set({
                    ...SHARED_SELECTION_STYLE,
                    selectable: isInteractive,
                    hasControls: isInteractive,
                    evented: isInteractive,
                    angle: element.rotation ?? 0,
                    centeredRotation: true,
                    cornerSize: uiSizes.cornerSize,
                    borderScaleFactor: uiSizes.borderScaleFactor,
                    borderLineWidth: uiSizes.borderLineWidth,
                    uniformScaling: element.content.lockAspectRatio,
                });

                if (isInteractive) {
                    existingImage.updateControlVisibility(element.content.lockAspectRatio ?? true);
                    existingImage.setPanControlSize(uiSizes.panControlSize);
                    existingImage.setLowResBadgeSizes(
                        uiSizes.lowResBadgeHeight,
                        uiSizes.lowResBadgeFontSize,
                        uiSizes.lowResBadgeMargin
                    );
                    existingImage.setCanvasZoomPercent(zoom);

                    if (canvas instanceof fabric.Canvas && canvas.getActiveObject() === existingImage) {
                        canvas.uniformScaling = element.content.lockAspectRatio ?? true;
                    }
                }

                if (!(existingImage as ExtendedFabricObject).preventLayoutSync) {
                    existingImage.applyLayout(canvas.width, canvas.height);
                }
                existingImage.onContentTransformChange = interactiveOpts?.onContentTransformChange;

                const currentUrl = existingImage.currentUrl;
                if (!targetUrl) {
                    existingImage.clearImage();
                } else if (targetUrl !== currentUrl || existingImage.shouldRetry(options.imageVersion)) {
                    existingImage.pageElement = element;
                    loadPromises.push(existingImage.tryLoadImage(targetUrl, options.imageVersion));
                }
            } else {
                // Remove stale object of a different type (e.g. was text, now image)
                if (existingObj) canvas.remove(existingObj);
                if (existingObj && existingObj.data?.id) {
                    objectsById.delete(existingObj.data.id);
                }

                const canvasEl = new CanvasImageElement(element, {
                    ...SHARED_SELECTION_STYLE,
                    cornerSize: uiSizes.cornerSize,
                    borderScaleFactor: uiSizes.borderScaleFactor,
                    selectable: isInteractive,
                    hasControls: isInteractive,
                    evented: isInteractive,
                    uniformScaling: element.content.lockAspectRatio,
                    panControlSize: uiSizes.panControlSize,
                    onContentTransformChange: interactiveOpts?.onContentTransformChange,
                });
                canvasEl.photoDate = getPhotoDate(settings, element.content);
                // Set custom property outside constructor to avoid TS error
                (canvasEl as unknown as { borderLineWidth: number }).borderLineWidth = uiSizes.borderLineWidth;
                if (isInteractive) {
                    canvasEl.setLowResBadgeSizes(
                        uiSizes.lowResBadgeHeight,
                        uiSizes.lowResBadgeFontSize,
                        uiSizes.lowResBadgeMargin
                    );
                    canvasEl.setCanvasZoomPercent(zoom);
                }

                canvas.add(canvasEl);
                objectsById.set(element.id, canvasEl as unknown as CustomFabricObject);
                if (targetUrl) {
                    loadPromises.push(canvasEl.tryLoadImage(targetUrl, options.imageVersion).then(() => {
                        canvasEl.applyLayout(canvas.width, canvas.height);
                    }));
                } else {
                    canvasEl.applyLayout(canvas.width, canvas.height);
                }
            }
        } else if (isTextElement(element)) {
            // ── Text element sync ──
            const existingText = existingObj instanceof CanvasTextElement ? existingObj : null;

                if (existingText) {
                    existingText.pageElement = element;
                    existingText.updateControlVisibility();

                    existingText.set({
                        ...SHARED_SELECTION_STYLE,
                        opacity: interactiveOpts?.hiddenTextElementId === element.id ? 0 : 1,
                        selectable: isInteractive,
                        hasControls: isInteractive,
                        evented: isInteractive,
                        angle: element.rotation ?? 0,
                        centeredRotation: true,
                        uniformScaling: false,
                    cornerSize: uiSizes.cornerSize,
                    borderScaleFactor: uiSizes.borderScaleFactor,
                    borderLineWidth: uiSizes.borderLineWidth,
                });

                if (!(existingText as ExtendedFabricObject).preventLayoutSync) {
                    existingText.syncFromRuns();
                    existingText.applyLayout(canvas.width, canvas.height);
                }
                } else {
                // Remove stale object of a different type
                if (existingObj) canvas.remove(existingObj);
                if (existingObj && existingObj.data?.id) {
                    objectsById.delete(existingObj.data.id);
                }

                    const canvasEl = new CanvasTextElement(element, options.ppi, {
                        ...SHARED_SELECTION_STYLE,
                        opacity: interactiveOpts?.hiddenTextElementId === element.id ? 0 : 1,
                        interactive: isInteractive,
                        uniformScaling: false,
                    });


                canvas.add(canvasEl);
                objectsById.set(element.id, canvasEl as unknown as CustomFabricObject);
                canvasEl.applyLayout(canvas.width, canvas.height);
            }
        } else if (isShapeElement(element)) {
            const existingShape = existingObj instanceof CanvasShapeElement ? existingObj : null;

            if (existingShape) {
                existingShape.pageElement = element;
                existingShape.updateControlVisibility();
                existingShape.set({
                    ...SHARED_SELECTION_STYLE,
                    selectable: isInteractive,
                    hasControls: isInteractive,
                    evented: isInteractive,
                    angle: element.rotation ?? 0,
                    centeredRotation: true,
                    uniformScaling: false,
                    cornerSize: uiSizes.cornerSize,
                    borderScaleFactor: uiSizes.borderScaleFactor,
                    borderLineWidth: uiSizes.borderLineWidth,
                });

                if (!(existingShape as ExtendedFabricObject).preventLayoutSync) {
                    existingShape.applyLayout(canvas.width, canvas.height);
                }
            } else {
                if (existingObj) canvas.remove(existingObj);
                if (existingObj && existingObj.data?.id) {
                    objectsById.delete(existingObj.data.id);
                }

                const canvasEl = new CanvasShapeElement(element, {
                    ...SHARED_SELECTION_STYLE,
                    cornerSize: uiSizes.cornerSize,
                    borderScaleFactor: uiSizes.borderScaleFactor,
                    selectable: isInteractive,
                    hasControls: isInteractive,
                    evented: isInteractive,
                    uniformScaling: false,
                });
                (canvasEl as unknown as { borderLineWidth: number }).borderLineWidth = uiSizes.borderLineWidth;

                canvas.add(canvasEl);
                objectsById.set(element.id, canvasEl as unknown as CustomFabricObject);
                canvasEl.applyLayout(canvas.width, canvas.height);
            }
        }
    });

    // Text stays hidden until its font has loaded. If that fails, for example offline, it is shown in
    // the browser's fallback font rather than not at all.
    spread.elements.filter(isTextElement).forEach((element) => {
        const text = objectsById.get(element.id);
        if (!(text instanceof CanvasTextElement)) return;
        const faces = getTextFaces(element.content);
        text.isWaitingForFont = !areFontsLoaded(faces);
        if (!text.isWaitingForFont) return;
        loadPromises.push(loadFonts(faces)
            .catch((error) => console.error('Failed to load a font:', error))
            .then(() => {
                text.isWaitingForFont = false;
            }));
    });

    if (settings.showPhotoDates && !areFontsLoaded([PHOTO_DATE_FACE])) {
        loadPromises.push(loadFonts([PHOTO_DATE_FACE]).catch((error) => console.error('Failed to load a font:', error)));
    }

    // 3. Remove orphaned objects
    [...objectsById.values()].forEach(obj => {
        const id = obj.data?.id;
        if (id && id !== 'seam' && !validIds.has(id)) {
            canvas.remove(obj);
            objectsById.delete(id);
        }
    });

    // 4. Handle Seam Layer
    if (showPageSeam) {
        if (!seamObj) {
            seamObj = new fabric.Line([canvasWidth / 2, 0, canvasWidth / 2, canvasHeight], {
                stroke: '#ddd',
                strokeWidth: uiSizes.seamStrokeWidth,
                selectable: false,
                evented: false,
                strokeDashArray: [uiSizes.seamDash, uiSizes.seamDash],
            });
            (seamObj as CustomFabricObject).data = { id: 'seam' };
            canvas.add(seamObj);
        } else {
            const seam = seamObj as fabric.Line;
            seam.set({
                x1: canvasWidth / 2,
                x2: canvasWidth / 2,
                y1: 0,
                y2: canvasHeight,
                strokeWidth: uiSizes.seamStrokeWidth,
                strokeDashArray: [uiSizes.seamDash, uiSizes.seamDash],
            });
        }
    } else if (seamObj) {
        canvas.remove(seamObj);
        seamObj = null;
    }

    // 5. Wait for all content to be ready
    await Promise.all(loadPromises);

    // 6. Finalize Z-Order
    // Elements start at index 0. We order them according to the elements array.
    spread.elements.forEach((element, index) => {
        const obj = objectsById.get(element.id);
        if (obj) {
            canvas.moveObjectTo(obj, index);
        }
    });

    // Seam is placed on top of elements as a guide layer.
    if (seamObj) {
        canvas.moveObjectTo(seamObj, canvas.getObjects().length - 1);
    }

    canvas.requestRenderAll();
}
