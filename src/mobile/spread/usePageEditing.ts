import { useCallback, useMemo } from 'react';
import {
    fillEmptyFrames,
    getPhotosOnSide,
    isElementOnSide,
    layoutPageWithPhotos,
    mirrorPageLayout,
    type LayoutPhoto,
    type PageSide,
} from '../../services/templateLayout';
import { useUndo, useUpdateSpread } from '../../states/albumStore';
import { isImageElement, type AlbumSettings, type PageElement, type PoolImage, type Spread, type TemplateDefinition } from '../../types';
import { showToast } from '../toastStore';

/** Whole-page edits for the focused page. Each one is a single undo step. */
export const usePageEditing = (spread: Spread | undefined, settings: AlbumSettings | undefined, side: PageSide) => {
    const updateSpread = useUpdateSpread();
    const undo = useUndo();

    const page = useMemo(() => {
        const elements = spread?.elements.filter((element) => isElementOnSide(element, side)) ?? [];
        return {
            photos: getPhotosOnSide(elements, side),
            emptyFrameCount: elements.filter((el) => isImageElement(el) && el.content.isPlaceholder).length,
            isBlank: elements.length === 0,
        };
    }, [spread, side]);

    /** The spread's elements as they would be with this layout. Nothing is saved. */
    const previewLayout = useCallback((template: TemplateDefinition, photos: LayoutPhoto[]) => (
        spread && settings
            ? layoutPageWithPhotos(spread.elements, template, settings, side, photos)
            : { elements: [], droppedCount: 0 }
    ), [settings, side, spread]);

    const applyLayout = useCallback((template: TemplateDefinition, photos: LayoutPhoto[]) => {
        if (!spread) return;
        const { elements, droppedCount } = previewLayout(template, photos);
        updateSpread(spread.id, { elements });
        if (droppedCount > 0) {
            showToast(
                `${droppedCount} photo${droppedCount === 1 ? '' : 's'} didn't fit`,
                { label: 'Undo', run: undo },
            );
        }
    }, [previewLayout, spread, undo, updateSpread]);

    const fillEmpty = useCallback((photos: PoolImage[]) => {
        if (spread) updateSpread(spread.id, { elements: fillEmptyFrames(spread.elements, side, photos) });
    }, [side, spread, updateSpread]);

    const mirror = useCallback(() => {
        if (spread) updateSpread(spread.id, { elements: mirrorPageLayout(spread.elements, side) });
    }, [side, spread, updateSpread]);

    const setElements = useCallback((elements: PageElement[]) => {
        if (spread) updateSpread(spread.id, { elements });
    }, [spread, updateSpread]);

    return { page, previewLayout, applyLayout, fillEmpty, mirror, setElements };
};

export type PageEditing = ReturnType<typeof usePageEditing>;
