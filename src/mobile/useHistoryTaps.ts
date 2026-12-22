import { useCanRedo, useCanUndo, useRedo, useUndo } from '../states/albumStore';
import { showToast } from './toastStore';

/** Two fingers undo, three redo. The toast says so, because these taps are easy to do by accident. */
export const useHistoryTaps = () => {
    const undo = useUndo();
    const redo = useRedo();
    const canUndo = useCanUndo();
    const canRedo = useCanRedo();

    return (fingerCount: number) => {
        if (fingerCount === 2) {
            if (canUndo) undo();
            showToast(canUndo ? 'Undone' : 'Nothing to undo');
        } else if (fingerCount === 3) {
            if (canRedo) redo();
            showToast(canRedo ? 'Redone' : 'Nothing to redo');
        }
    };
};
