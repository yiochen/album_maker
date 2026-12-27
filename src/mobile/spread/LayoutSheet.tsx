import React, { useMemo, useState } from 'react';
import type { PageSide } from '../../services/templateLayout';
import type { AlbumSettings } from '../../types';
import { BottomSheet } from '../components/BottomSheet';
import { PagePreview } from '../components/PagePreview';
import { getCovers, getLayouts, LAYOUT_FRAME_COUNTS, MAX_PHOTOS_PER_PAGE } from '../../services/layoutChoices';
import type { PageEditing } from './usePageEditing';

const PREVIEW_HEIGHT = 84;

interface LayoutSheetProps {
    editing: PageEditing;
    settings: AlbumSettings;
    side: PageSide;
    pageNumber: number;
    onClose: () => void;
}

/** Changes the focused page's layout and keeps its photos in order. The page above updates live. */
export const LayoutSheet: React.FC<LayoutSheetProps> = ({ editing, settings, side, pageNumber, onClose }) => {
    const { page, previewLayout, applyLayout, shuffle, mirror } = editing;
    const photoCount = page.photos.length;
    const [shown, setShown] = useState<number | 'covers'>(() => Math.min(MAX_PHOTOS_PER_PAGE, Math.max(1, photoCount)));
    const previewWidth = PREVIEW_HEIGHT * (settings.pageWidth / settings.pageHeight);

    const choices = useMemo(() => (
        (shown === 'covers' ? getCovers(settings) : getLayouts(shown, settings)).map((template) => ({
            template,
            elements: previewLayout(template, page.photos).elements,
        }))
    ), [shown, page.photos, previewLayout, settings]);

    return (
        <BottomSheet
            title="Layout"
            subtitle={`Page ${pageNumber} · ${photoCount} photo${photoCount === 1 ? '' : 's'}, kept in order`}
            onClose={onClose}
            isDocked
            testId="mobile-layout-sheet"
        >
            <div className="m-chips">
                <button
                    type="button"
                    className="m-chip"
                    onClick={shuffle}
                    disabled={photoCount === 0 && page.emptyFrameCount === 0}
                    data-testid="mobile-layout-shuffle"
                >
                    ⤨ Shuffle
                </button>
                <button
                    type="button"
                    className={`m-chip${shown === 'covers' ? ' active' : ''}`}
                    aria-pressed={shown === 'covers'}
                    onClick={() => setShown('covers')}
                    data-testid="mobile-layout-covers"
                >
                    Covers
                </button>
                {LAYOUT_FRAME_COUNTS.map((count) => (
                    <button
                        key={count}
                        type="button"
                        className={`m-chip${count === shown ? ' active' : ''}`}
                        aria-pressed={count === shown}
                        aria-label={`Layouts for ${count} photo${count === 1 ? '' : 's'}`}
                        onClick={() => setShown(count)}
                        data-testid={`mobile-layout-count-${count}`}
                    >
                        {count}
                    </button>
                ))}
                <button type="button" className="m-chip" onClick={mirror} disabled={page.isBlank} data-testid="mobile-layout-mirror">
                    ⇋ Mirror
                </button>
            </div>
            <div className="m-layout-row">
                {choices.map(({ template, elements }) => (
                    <button
                        key={template.id}
                        type="button"
                        aria-label={template.name}
                        onClick={() => applyLayout(template, page.photos)}
                        data-testid={`mobile-layout-${template.id}`}
                    >
                        <PagePreview settings={settings} elements={elements} side={side} width={previewWidth} height={PREVIEW_HEIGHT} imageSize="thumb" />
                    </button>
                ))}
            </div>
        </BottomSheet>
    );
};
