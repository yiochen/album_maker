import React from 'react';
import { ColorPaletteIcon } from '../../components/icons/ColorPaletteIcon';
import { FilmIcon } from '../../components/icons/FilmIcon';
import { SearchIcon } from '../../components/icons/SearchIcon';
import { TrashIcon } from '../../components/icons/TrashIcon';
import { isTextElement, type AlbumSettings, type PageElement } from '../../types';
import { CropIcon, DuplicateIcon, EditIcon, ReplaceIcon } from '../components/icons';
import { isPhoto } from './elementEdits';
import { isLowResPhoto } from './photoQuality';

export type ElementAction = 'crop' | 'frame' | 'replace' | 'find' | 'style' | 'remove' | 'edit' | 'duplicate' | 'delete';

interface ContextPillProps {
    element: PageElement;
    settings: AlbumSettings;
    onAction: (action: ElementAction) => void;
}

/** Actions for the selected element, shown next to it. */
export const ContextPill: React.FC<ContextPillProps> = ({ element, settings, onAction }) => {
    const button = (action: ElementAction, label: string, icon: React.ReactNode, isIconOnly = false) => (
        <button
            type="button"
            onClick={() => onAction(action)}
            aria-label={isIconOnly ? label : undefined}
            data-testid={`mobile-action-${action}`}
        >
            {icon}
            {!isIconOnly && label}
        </button>
    );
    const trash = <TrashIcon width="18" height="18" />;

    return (
        <div className="m-pill" role="toolbar" aria-label="Selected item" data-testid="mobile-pill">
            <div className="m-pill-actions">
                {isPhoto(element) && (
                    <>
                        {element.content.video && button('frame', 'Frame', <FilmIcon width="18" height="18" />)}
                        {/* Labels only where all buttons still fit on a narrow phone. */}
                        {button('crop', 'Crop', <CropIcon />, !!element.content.video)}
                        {button('replace', 'Replace', <ReplaceIcon />, !!element.content.video)}
                        {button('find', 'Find', <SearchIcon />)}
                        {button('style', 'Style', <ColorPaletteIcon width="18" height="18" />, true)}
                        {button('remove', 'Remove photo', trash, true)}
                    </>
                )}
                {isTextElement(element) && (
                    <>
                        {button('edit', 'Edit', <EditIcon />)}
                        {button('duplicate', 'Duplicate', <DuplicateIcon />)}
                        {button('delete', 'Delete', trash, true)}
                    </>
                )}
                {element.type === 'shape' && (
                    <>
                        {button('style', 'Color', <ColorPaletteIcon width="18" height="18" />)}
                        {button('delete', 'Delete', trash)}
                    </>
                )}
            </div>
            {isPhoto(element) && isLowResPhoto(element, settings) && (
                <p data-testid="mobile-low-res">May look blurry in print at this size</p>
            )}
        </div>
    );
};
