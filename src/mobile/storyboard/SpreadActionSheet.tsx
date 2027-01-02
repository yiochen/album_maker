import React from 'react';
import {
    useAddSpreads,
    useAlbumSpreads,
    useDeleteSpread,
    useDuplicateSpread,
    useHasRoomForSpread,
    useReorderSpreads,
    useUndo,
} from '../../states/albumStore';
import { BottomSheet } from '../components/BottomSheet';
import { showToast } from '../toastStore';

interface SpreadActionSheetProps {
    spreadId: string;
    onOpen: () => void;
    /** Opens the sheet to choose the other spread. */
    onSwap: () => void;
    onClose: () => void;
}

export const SpreadActionSheet: React.FC<SpreadActionSheetProps> = ({ spreadId, onOpen, onSwap, onClose }) => {
    const spreads = useAlbumSpreads();
    const hasRoom = useHasRoomForSpread();
    const addSpreads = useAddSpreads();
    const duplicateSpread = useDuplicateSpread();
    const reorderSpreads = useReorderSpreads();
    const deleteSpread = useDeleteSpread();
    const undo = useUndo();
    const index = spreads.findIndex((spread) => spread.id === spreadId);

    const actions = [
        { id: 'open', label: 'Open', run: onOpen },
        { id: 'insert', label: 'Insert a blank spread after', disabled: !hasRoom, run: () => addSpreads(1, index + 1) },
        { id: 'duplicate', label: 'Duplicate', disabled: !hasRoom, run: () => duplicateSpread(spreadId) },
        { id: 'move-earlier', label: 'Move earlier', disabled: index <= 0, run: () => reorderSpreads(index, index - 1) },
        { id: 'move-later', label: 'Move later', disabled: index >= spreads.length - 1, run: () => reorderSpreads(index, index + 1) },
        { id: 'swap', label: 'Swap with another spread…', disabled: spreads.length <= 1, run: onSwap },
        {
            id: 'delete',
            label: 'Delete spread',
            disabled: spreads.length <= 1,
            isDestructive: true,
            run: () => {
                deleteSpread(spreadId);
                showToast(`Spread ${index + 1} deleted`, { label: 'Undo', run: undo });
            },
        },
    ];

    return (
        <BottomSheet title={`Spread ${index + 1}`} onClose={onClose} testId="mobile-spread-action-sheet">
            <div className="m-action-list">
                {actions.map((action) => (
                    <button
                        key={action.id}
                        type="button"
                        className={action.isDestructive ? 'destructive' : ''}
                        disabled={action.disabled}
                        onClick={() => {
                            onClose();
                            action.run();
                        }}
                        data-testid={`mobile-spread-action-${action.id}`}
                    >
                        {action.label}
                    </button>
                ))}
            </div>
            {!hasRoom && <p className="m-hint">This album is at its page limit. You can change it in the album&apos;s menu.</p>}
        </BottomSheet>
    );
};
