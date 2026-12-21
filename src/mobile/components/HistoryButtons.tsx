import React from 'react';
import { RedoIcon } from '../../components/icons/RedoIcon';
import { UndoIcon } from '../../components/icons/UndoIcon';
import { useCanRedo, useCanUndo, useRedo, useUndo } from '../../states/albumStore';

export const HistoryButtons: React.FC = () => {
    const undo = useUndo();
    const redo = useRedo();
    const canUndo = useCanUndo();
    const canRedo = useCanRedo();

    return (
        <>
            <button type="button" className="m-icon-button" onClick={undo} disabled={!canUndo} aria-label="Undo" data-testid="mobile-undo">
                <UndoIcon width="20" height="20" />
            </button>
            <button type="button" className="m-icon-button" onClick={redo} disabled={!canRedo} aria-label="Redo" data-testid="mobile-redo">
                <RedoIcon width="20" height="20" />
            </button>
        </>
    );
};
