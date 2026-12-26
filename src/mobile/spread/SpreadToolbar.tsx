import React from 'react';
import { ColorPaletteIcon } from '../../components/icons/ColorPaletteIcon';
import { CommentIcon } from '../../components/icons/CommentIcon';
import { ImageIcon } from '../../components/icons/ImageIcon';
import { LayoutIcon } from '../../components/icons/LayoutIcon';
import { TextIcon } from '../../components/icons/TextIcon';
import { useHasComments, useOpenCommentCount } from '../../states/commentStore';
import { PagesIcon } from '../components/icons';

interface SpreadToolbarProps {
    onPhotos: () => void;
    onLayout: () => void;
    onText: () => void;
    /** Styles the selected photo, or the page when none is selected. */
    onStyle: () => void;
    onPages: () => void;
    /** Only offered while the album has comments. */
    onComments: () => void;
}

export const SpreadToolbar: React.FC<SpreadToolbarProps> = ({
    onPhotos,
    onLayout,
    onText,
    onStyle,
    onPages,
    onComments,
}) => {
    const hasComments = useHasComments();
    const openCount = useOpenCommentCount();
    return (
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
            Style
        </button>
        <button type="button" onClick={onPages} data-testid="mobile-tool-pages">
            <PagesIcon />
            Pages
        </button>
        {hasComments && (
            <button type="button" onClick={onComments} data-testid="mobile-tool-comments">
                <CommentIcon />
                Comments
                {openCount > 0 && <span className="m-tool-badge" data-testid="mobile-comment-count">{openCount}</span>}
            </button>
        )}
    </nav>
    );
};
