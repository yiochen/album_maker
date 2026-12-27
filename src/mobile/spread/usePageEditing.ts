import { useCallback, useMemo, useRef } from 'react';
import {
    fillEmptyFrames,
    getPhotosOnSide,
    isElementOnSide,
    layoutPageWithPhotos,
    mirrorPageLayout,
    type LayoutPhoto,
    type PageSide,
} from '../../services/templateLayout';
import { useShuffleLayout } from '../../hooks/useShuffleLayout';
import { fitLayoutTexts } from '../../services/textFit';
import { useAlbumStore, useUndo, useUpdateSpread } from '../../states/albumStore';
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
            : { elements: [], droppedCount: 0, restyledTextIds: [] }
    ), [settings, side, spread]);

    const lastApplyRef = useRef(0);
    const applyLayout = useCallback(async (template: TemplateDefinition, photos: LayoutPhoto[]) => {
        if (!spread || !settings) return;
        const apply = ++lastApplyRef.current;
        const layout = previewLayout(template, photos);
        const { droppedCount, restyledTextIds } = layout;
        let { elements } = layout;
        if (restyledTextIds.length > 0) {
            elements = await fitLayoutTexts(elements, restyledTextIds, settings);
            // Another layout was tapped, or the page changed, while the text was measured.
            const current = useAlbumStore.getState().album?.spreads.find(({ id }) => id === spread.id);
            if (apply !== lastApplyRef.current || current !== spread) return;
        }
        updateSpread(spread.id, { elements });
        if (droppedCount > 0) {
            showToast(
                `${droppedCount} photo${droppedCount === 1 ? '' : 's'} didn't fit`,
                { label: 'Undo', run: undo },
            );
        }
    }, [previewLayout, settings, spread, undo, updateSpread]);

    const getShuffled = useShuffleLayout();
    const shuffle = useCallback(() => {
        const next = spread && settings && getShuffled(spread, settings, side);
        if (next) void applyLayout(next.template, next.photos);
    }, [applyLayout, getShuffled, settings, side, spread]);

    const fillEmpty = useCallback((photos: PoolImage[]) => {
        if (spread) updateSpread(spread.id, { elements: fillEmptyFrames(spread.elements, side, photos) });
    }, [side, spread, updateSpread]);

    const mirror = useCallback(() => {
        if (spread) updateSpread(spread.id, { elements: mirrorPageLayout(spread.elements, side) });
    }, [side, spread, updateSpread]);

    const setElements = useCallback((elements: PageElement[]) => {
        if (spread) updateSpread(spread.id, { elements });
    }, [spread, updateSpread]);

    return { page, previewLayout, applyLayout, shuffle, fillEmpty, mirror, setElements };
};

export type PageEditing = ReturnType<typeof usePageEditing>;
