/**
 * useElementActions - Hook for element-level operations on the canvas.
 *
 * PIXEL COORDINATE SYSTEM:
 * - All positions and sizes are stored in MODEL PIXELS (at PPI, e.g., 300 PPI)
 * - handleImageDrop expects position in MODEL PIXELS (provided by useCanvasDragDrop)
 * - image.width/height (from PoolImage) are in MODEL PIXELS (original camera resolution)
 *
 * Position represents the CENTER of the element (FabricJS uses center origin).
 */
import { useCallback } from 'react';
import type { PageElement, PoolImage, TextContent } from '../types';
import { isImageElement } from '../types';
import { useAddElement, useUpdateElement, useDeleteElement, useAlbumId, useAlbumSettings, useAlbumSpreads } from '../states/albumStore';
import { useSetSelectedElementId, useSetSelectedPageId, useSetEditingTextElementId } from '../states/uiStore';
import { calculateThumbnailSize } from '../utils/assetSizes';
import { APP_CONFIG } from '../config';
import { getNewTextFont } from '../services/albumFont';
import { getTakenOn } from '../utils/photoDate';
import type { ShapePreset } from '../utils/shapePresets';
import { normalizeShapeContent } from '../utils/shapeUtils';

const DEFAULT_IMAGE_BORDER = {
    widthPt: 0,
    color: '#ffffff',
} as const;

/**
 * Pixel Coordinate System Notes:
 * - PageElement stores dimensions in MODEL PIXELS (at APP_CONFIG.PPI resolution)
 * - position.x/y are the CENTER of the element (FabricJS uses originX/originY: 'center')
 * - size.width/height are in model pixels
 * - Conversion to canvas/screen pixels happens in useReactToFabricSync during rendering
 */

/**
 * Hook for element-level operations on the canvas.
 * Handles creating, updating, and deleting elements within spreads.
 */
export const useElementActions = () => {
    const addElement = useAddElement();
    const updateElement = useUpdateElement();
    const deleteElement = useDeleteElement();
    const setSelectedElementId = useSetSelectedElementId();
    const setSelectedPageId = useSetSelectedPageId();
    const setEditingTextElementId = useSetEditingTextElementId();

    const albumId = useAlbumId();
    const settings = useAlbumSettings();
    const spreads = useAlbumSpreads();
    const ppi = APP_CONFIG.PPI;

    /**
     * Handles dropping an image from the pool onto a spread.
     */
    const handleImageDrop = useCallback(
        (
            spreadId: string,
            image: PoolImage,
            position: { x: number; y: number },
            targetElementId?: string
        ) => {
            if (!settings) return;

            if (targetElementId) {
                const spread = spreads.find(s => s.id === spreadId);
                const target = spread?.elements.find(e => e.id === targetElementId);

                if (target && isImageElement(target)) {
                    updateElement(spreadId, targetElementId, {
                        content: {
                            ...target.content,
                            assetId: image.assetId,
                            originalWidth: image.width,
                            originalHeight: image.height,
                            takenOn: getTakenOn(image),
                            sourceId: image.sourceId,
                            sourceImageId: image.sourceImageId,
                            video: image.video,
                            contentTransform: {
                                zoom: 1,
                                panX: 0.5,
                                panY: 0.5,
                            },
                            originalAspectRatio: (image.width || 1) / (image.height || 1),
                            lockAspectRatio: true,
                            isPlaceholder: false,
                            border: target.content.border ?? DEFAULT_IMAGE_BORDER,
                        },
                    });
                    setSelectedElementId(targetElementId);
                    setSelectedPageId(spreadId);
                    return;
                }
            }

            const spreadWidth = settings.pageWidth * 2 * ppi;
            const spreadHeight = settings.pageHeight * ppi;

            // Determine initial size - fit within the spread
            const targetSize = calculateThumbnailSize(
                image.width,
                image.height,
                spreadWidth,
                spreadHeight
            );

            // Convert to normalized coordinates (0.0 to 1.0)
            const normWidth = targetSize.width / spreadWidth;
            const normHeight = targetSize.height / spreadHeight;
            const normCenterX = position.x / spreadWidth;
            const normCenterY = position.y / spreadHeight;

            const box = {
                x1: normCenterX - normWidth / 2,
                y1: normCenterY - normHeight / 2,
                x2: normCenterX + normWidth / 2,
                y2: normCenterY + normHeight / 2,
            };

            const newElement: PageElement = {
                id: crypto.randomUUID(),
                type: 'image',
                rotation: 0,
                content: {
                    assetId: image.assetId,
                    border: DEFAULT_IMAGE_BORDER,
                    originalWidth: image.width,
                    originalHeight: image.height,
                    takenOn: getTakenOn(image),
                    sourceId: image.sourceId,
                    sourceImageId: image.sourceImageId,
                    video: image.video,
                    contentTransform: {
                        zoom: 1,
                        panX: 0.5,
                        panY: 0.5,
                    },
                    originalAspectRatio: (image.width || 1) / (image.height || 1),
                    lockAspectRatio: true,
                    isPlaceholder: false,
                },
                box,
            };

            addElement(spreadId, newElement);
            setSelectedElementId(newElement.id);
            setSelectedPageId(spreadId);
        },
        [addElement, setSelectedElementId, setSelectedPageId, settings, ppi, spreads, updateElement]
    );

    /**
     * Adds a new placeholder image element to the center of the current spread.
     */
    const handleAddImage = useCallback(
        (spreadId: string) => {
            const normWidth = 0.4;
            const normHeight = 0.4;

            const box = {
                x1: 0.5 - normWidth / 2,
                y1: 0.5 - normHeight / 2,
                x2: 0.5 + normWidth / 2,
                y2: 0.5 + normHeight / 2,
            };

            const newElement: PageElement = {
                id: crypto.randomUUID(),
                type: 'image',
                rotation: 0,
                content: {
                    assetId: null,
                    border: DEFAULT_IMAGE_BORDER,
                    sourceId: 'placeholder',
                    sourceImageId: `placeholder-${Date.now()}`,
                    contentTransform: {
                        zoom: 1,
                        panX: 0.5,
                        panY: 0.5,
                    },
                    originalAspectRatio: 1,
                    lockAspectRatio: true,
                    isPlaceholder: true,
                },
                box,
            };

            addElement(spreadId, newElement);
            setSelectedElementId(newElement.id);
            setSelectedPageId(spreadId);
        },
        [addElement, setSelectedElementId, setSelectedPageId]
    );

    /**
     * Updates properties of an existing element.
     */
    const handleElementUpdate = useCallback(
        (
            spreadId: string,
            elementId: string,
            updates: Partial<PageElement>,
            groupId?: string
        ) => {
            updateElement(spreadId, elementId, updates, groupId);
        },
        [updateElement]
    );

    /**
     * Deletes an element and clears the selection.
     */
    const handleElementDelete = useCallback(
        (spreadId: string, elementId: string) => {
            deleteElement(spreadId, elementId);
            setSelectedElementId(null);
            setSelectedPageId(null);
        },
        [deleteElement, setSelectedElementId, setSelectedPageId]
    );

    /**
     * Adds a new text element to the center of the current spread.
     */
    const handleAddText = useCallback(
        (spreadId: string) => {
            if (!settings) return;

            // Default text box: ~40% spread width, ~10% height, centered
            const normWidth = 0.4;
            const normHeight = 0.1;

            const box = {
                x1: 0.5 - normWidth / 2,
                y1: 0.5 - normHeight / 2,
                x2: 0.5 + normWidth / 2,
                y2: 0.5 + normHeight / 2,
            };

            const defaultStyle: TextContent['defaultStyle'] = {
                fontFamily: getNewTextFont(albumId, spreads).cssValue,
                fontSize: 24, // 24pt
                fontWeight: 'normal',
                fontStyle: 'normal',
                fill: '#000000',
                underline: false,
            };

            const newElement: PageElement = {
                id: crypto.randomUUID(),
                type: 'text',
                rotation: 0,
                content: {
                    runs: [{ text: '' }],
                    defaultStyle,
                    textAlign: 'left',
                    lineHeight: 1.2,
                },
                box,
            };

            addElement(spreadId, newElement);
            setSelectedElementId(newElement.id);
            setSelectedPageId(spreadId);
            setEditingTextElementId(newElement.id);
        },
        [addElement, albumId, setSelectedElementId, setSelectedPageId, setEditingTextElementId, settings, spreads]
    );

    /**
     * Adds a new preset shape element to the center of the current spread.
     */
    const handleAddShape = useCallback(
        (spreadId: string, preset: ShapePreset) => {
            if (!settings) return;

            const spreadWidth = settings.pageWidth * 2 * ppi;
            const spreadHeight = settings.pageHeight * ppi;
            const squareSizePx = Math.min(spreadWidth, spreadHeight) * 0.25;
            const normWidth = squareSizePx / spreadWidth;
            const normHeight = squareSizePx / spreadHeight;

            const box = {
                x1: 0.5 - normWidth / 2,
                y1: 0.5 - normHeight / 2,
                x2: 0.5 + normWidth / 2,
                y2: 0.5 + normHeight / 2,
            };

            const newElement: PageElement = {
                id: crypto.randomUUID(),
                type: 'shape',
                rotation: 0,
                content: normalizeShapeContent(preset.content),
                box,
            };

            addElement(spreadId, newElement);
            setSelectedElementId(newElement.id);
            setSelectedPageId(spreadId);
        },
        [addElement, ppi, setSelectedElementId, setSelectedPageId, settings]
    );

    return {
        handleImageDrop,
        handleAddImage,
        handleAddText,
        handleAddShape,
        handleElementUpdate,
        handleElementDelete,
    };
};
