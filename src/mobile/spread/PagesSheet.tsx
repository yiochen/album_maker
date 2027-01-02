import React from 'react';
import { getPhotosOnSide } from '../../services/templateLayout';
import { canRemovePage } from '../../utils/albumPages';
import type { Spread } from '../../types';
import { BottomSheet } from '../components/BottomSheet';
import { hasRoomFor } from './usePageActions';
import type { Insertion, PagePosition } from './viewLayout';

interface PagesSheetProps {
    spreads: Spread[];
    position: PagePosition;
    onInsert: (insertion: Insertion) => void;
    /** Opens the sheet for it. */
    onSplit: () => void;
    /** Opens the sheet for it. */
    onSwap: () => void;
    onDeletePage: (pageIndex: number) => void;
    onDeleteSpread: () => void;
    onClose: () => void;
}

/** Everything that can be done with the open page or spread as a whole. Adding is the same as holding while swiping, for those who don't know about it. */
export const PagesSheet: React.FC<PagesSheetProps> = ({ spreads, position, onInsert, onSplit, onSwap, onDeletePage, onDeleteSpread, onClose }) => {
    const { spreadIndex, side } = position;
    const pageIndex = spreadIndex * 2 + (side === 'left' ? 0 : 1);
    const insertions: { id: string; label: string; insertion: Insertion }[] = [
        { id: 'page-before', label: 'Add a page before this one', insertion: { kind: 'page', index: pageIndex } },
        { id: 'page-after', label: 'Add a page after this one', insertion: { kind: 'page', index: pageIndex + 1 } },
        { id: 'spread-before', label: 'Add a spread before this one', insertion: { kind: 'spread', index: spreadIndex } },
        { id: 'spread-after', label: 'Add a spread after this one', insertion: { kind: 'spread', index: spreadIndex + 1 } },
    ];
    const canSplit = getPhotosOnSide(spreads[spreadIndex]?.elements ?? [], side).length > 1;
    const isFull = insertions.some(({ insertion }) => !hasRoomFor(insertion));

    return (
        <BottomSheet title="Pages" subtitle={`Page ${pageIndex + 1} of ${spreads.length * 2}`} onClose={onClose} testId="mobile-pages-sheet">
            <div className="m-action-list">
                {insertions.map(({ id, label, insertion }) => (
                    <button
                        key={id}
                        type="button"
                        disabled={!hasRoomFor(insertion)}
                        onClick={() => {
                            onClose();
                            onInsert(insertion);
                        }}
                        data-testid={`mobile-pages-${id}`}
                    >
                        {label}
                    </button>
                ))}
                <button type="button" disabled={!canSplit} onClick={onSplit} data-testid="mobile-pages-split">
                    Split this page into several…
                </button>
                <button type="button" onClick={onSwap} data-testid="mobile-pages-swap">
                    Swap with another page or spread…
                </button>
                <button
                    type="button"
                    className="destructive"
                    disabled={!canRemovePage(spreads, pageIndex)}
                    onClick={() => {
                        onClose();
                        onDeletePage(pageIndex);
                    }}
                    data-testid="mobile-pages-delete"
                >
                    Delete this page
                </button>
                <button
                    type="button"
                    className="destructive"
                    disabled={spreads.length <= 1}
                    onClick={() => {
                        onClose();
                        onDeleteSpread();
                    }}
                    data-testid="mobile-pages-delete-spread"
                >
                    Delete this spread
                </button>
            </div>
            <p className="m-hint">
                {isFull ? 'This album is at its page limit. You can change it in the menu of the album. ' : 'You can also swipe a bit to either side, hold, and let go. '}
                Adding or deleting one page moves all later pages to the other side.
            </p>
        </BottomSheet>
    );
};
