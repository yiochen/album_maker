import React from 'react';
import { ColorPaletteIcon } from '../../components/icons/ColorPaletteIcon';
import { ImageIcon } from '../../components/icons/ImageIcon';
import { LayoutIcon } from '../../components/icons/LayoutIcon';
import { TextIcon } from '../../components/icons/TextIcon';

interface SpreadToolbarProps {
    onPhotos: () => void;
    onLayout: () => void;
    onText: () => void;
    /** Styles the selected photo, or the page when none is selected. */
    onStyle: () => void;
    isPhotoSelected: boolean;
}

export const SpreadToolbar: React.FC<SpreadToolbarProps> = ({
    onPhotos,
    onLayout,
    onText,
    onStyle,
    isPhotoSelected,
}) => (
    <nav className="m-toolbar" aria-label="Page tools" data-testid="mobile-toolbar">
        <button type="button" onClick={onPhotos} data-testid="mobile-tool-photos">
            <ImageIcon width="22" height="22" />
            Photos
        </button>
        <button type="button" onClick={onLayout} data-testid="mobile-tool-layout">
            <LayoutIcon width="22" height="22" />
            Layout
        </button>
        <button type="button" onClick={onText} data-testid="mobile-tool-text">
            <TextIcon width="22" height="22" />
            Text
        </button>
        <button type="button" onClick={onStyle} data-testid="mobile-tool-style">
            <ColorPaletteIcon width="22" height="22" />
            {isPhotoSelected ? 'Style' : 'Page'}
        </button>
    </nav>
);
