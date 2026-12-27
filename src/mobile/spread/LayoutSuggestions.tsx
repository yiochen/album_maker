import React, { useMemo } from 'react';
import type { PageSide } from '../../services/templateLayout';
import type { AlbumSettings, PoolImage, TemplateDefinition } from '../../types';
import { BottomSheet } from '../components/BottomSheet';
import { PagePreview } from '../components/PagePreview';
import type { PageEditing } from './usePageEditing';

const PREVIEW_WIDTH = 230;

interface LayoutSuggestionsProps {
    layouts: TemplateDefinition[];
    photos: PoolImage[];
    editing: PageEditing;
    settings: AlbumSettings;
    side: PageSide;
    pageNumber: number;
    onBack: () => void;
    onClose: () => void;
}

/** Second step of "Make page": swipe through finished pages and tap the one to use. */
export const LayoutSuggestions: React.FC<LayoutSuggestionsProps> = ({
    layouts,
    photos,
    editing,
    settings,
    side,
    pageNumber,
    onBack,
    onClose,
}) => {
    const { previewLayout, applyLayout } = editing;
    const previewHeight = PREVIEW_WIDTH * (settings.pageHeight / settings.pageWidth);
    const suggestions = useMemo(() => (
        layouts.map((template) => ({ template, elements: previewLayout(template, photos).elements }))
    ), [layouts, photos, previewLayout]);

    return (
        <BottomSheet
            title="Pick a layout"
            subtitle={`${photos.length} photo${photos.length === 1 ? '' : 's'} · swipe for more`}
            onClose={onClose}
            closeLabel="Cancel"
            footer={(
                <button type="button" className="m-button secondary" onClick={onBack} data-testid="mobile-back-to-photos">
                    Back to photos
                </button>
            )}
            testId="mobile-layout-suggestions"
        >
            <div className="m-suggestions">
                {suggestions.map(({ template, elements }) => (
                    <button
                        key={template.id}
                        type="button"
                        aria-label={template.name}
                        onClick={() => {
                            applyLayout(template, photos);
                            onClose();
                        }}
                        data-testid={`mobile-suggestion-${template.id}`}
                    >
                        <PagePreview settings={settings} elements={elements} side={side} width={PREVIEW_WIDTH} height={previewHeight} imageSize="preview" />
                    </button>
                ))}
            </div>
            <p className="m-hint">This replaces the photos on page {pageNumber}. Your text stays, and takes on the style of a designed layout.</p>
        </BottomSheet>
    );
};
