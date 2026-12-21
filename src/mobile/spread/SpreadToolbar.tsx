import React from 'react';
import { ImageIcon } from '../../components/icons/ImageIcon';
import { LayoutIcon } from '../../components/icons/LayoutIcon';

interface SpreadToolbarProps {
    onPhotos: () => void;
    onLayout: () => void;
}

export const SpreadToolbar: React.FC<SpreadToolbarProps> = ({ onPhotos, onLayout }) => (
    <nav className="m-toolbar" aria-label="Page tools" data-testid="mobile-toolbar">
        <button type="button" onClick={onPhotos} data-testid="mobile-tool-photos">
            <ImageIcon width="22" height="22" />
            Photos
        </button>
        <button type="button" onClick={onLayout} data-testid="mobile-tool-layout">
            <LayoutIcon width="22" height="22" />
            Layout
        </button>
    </nav>
);
