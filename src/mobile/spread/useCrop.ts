import { useMemo, useRef, useState } from 'react';
import { APP_CONFIG } from '../../config';
import { computeEffectivePrintPpi } from '../../hooks/canvasImage/quality';
import { useUpdateElement } from '../../states/albumStore';
import type { AlbumSettings, ImagePageElement } from '../../types';
import { calculateCanvasMaxDimensions } from '../../utils/imageUtils';
import {
    applyRotate90,
    CONTENT_TRANSFORM_DEFAULTS,
    type ContentTransformValues,
} from '../../utils/orientationMatrix';
import { borderPtToCanvasPx, computeInsetRect, getImageBorder } from '../../utils/propertyUtils';
import { panCrop, zoomCrop, type CropFrame } from './cropMath';

/**
 * Editing state of one photo's crop. Moves and zooms only change a draft until `commit`, so each
 * gesture saves once and is one undo step. Distances are in canvas px (96 PPI). Null without a photo.
 */
export const useCrop = (
    spreadId: string | undefined,
    element: ImagePageElement | undefined,
    settings: AlbumSettings | undefined,
) => {
    const updateElement = useUpdateElement();
    const [draft, setDraft] = useState<ContentTransformValues | null>(null);
    // Several touch events can arrive between two renders, and each builds on the one before.
    const draftRef = useRef<ContentTransformValues | null>(null);
    const savedTransform = element?.content.contentTransform;
    const saved = useMemo<ContentTransformValues>(() => (
        { ...CONTENT_TRANSFORM_DEFAULTS, ...savedTransform }
    ), [savedTransform]);

    if (!spreadId || !element || !settings) return null;
    const { content, box } = element;

    const spreadSize = calculateCanvasMaxDimensions(settings.pageWidth, settings.pageHeight);
    const outer = {
        left: box.x1 * spreadSize.maxWidth,
        top: box.y1 * spreadSize.maxHeight,
        width: (box.x2 - box.x1) * spreadSize.maxWidth,
        height: (box.y2 - box.y1) * spreadSize.maxHeight,
    };
    const border = getImageBorder(content);
    const inner = computeInsetRect(outer, borderPtToCanvasPx(border.widthPt));
    const frame: CropFrame = {
        width: inner.width,
        height: inner.height,
        imageWidth: content.originalWidth ?? 1,
        imageHeight: content.originalHeight ?? 1,
    };

    const crop = draft ?? saved;

    const change = (next: ContentTransformValues) => {
        draftRef.current = next;
        setDraft(next);
    };
    const save = (contentTransform: ContentTransformValues) => {
        draftRef.current = null;
        setDraft(null);
        updateElement(spreadId, element.id, { content: { ...content, contentTransform } });
    };

    const ppi = computeEffectivePrintPpi({
        sourceWidth: content.originalWidth,
        sourceHeight: content.originalHeight,
        frameWidthPx: outer.width,
        frameHeightPx: outer.height,
        zoom: crop.zoom,
        orientation: crop.orientation,
        screenPpi: APP_CONFIG.SCREEN_PPI,
    });

    return {
        element,
        crop,
        outer,
        inner,
        borderColor: border.color,
        isLowRes: ppi !== null && ppi < APP_CONFIG.PPI,
        panBy: (dx: number, dy: number) => change(panCrop(draftRef.current ?? saved, frame, dx, dy)),
        /** `anchor` is measured from the frame's top left. The default is the middle. */
        zoomTo: (zoom: number, anchor?: { x: number; y: number }) => (
            change(zoomCrop(draftRef.current ?? saved, frame, zoom, anchor))
        ),
        zoomBy: (factor: number, anchor: { x: number; y: number }) => {
            const current = draftRef.current ?? saved;
            change(zoomCrop(current, frame, current.zoom * factor, anchor));
        },
        commit: () => {
            const next = draftRef.current;
            if (!next) return;
            const isSame = next.zoom === saved.zoom && next.panX === saved.panX && next.panY === saved.panY;
            if (isSame) {
                draftRef.current = null;
                setDraft(null);
            } else {
                save(next);
            }
        },
        rotate: () => save(applyRotate90(draftRef.current ?? saved)),
        reset: () => save({ ...CONTENT_TRANSFORM_DEFAULTS }),
    };
};

export type CropEditing = NonNullable<ReturnType<typeof useCrop>>;
