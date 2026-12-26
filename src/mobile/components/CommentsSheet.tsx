import React from 'react';
import type { CommentRequest, CommentThread } from '../../comments/comments';
import { describeTarget } from '../../comments/comments';
import { CommentsView } from '../../comments/CommentsView';
import { usePlacedComments } from '../../states/commentStore';
import { BottomSheet } from './BottomSheet';

const REQUEST_LABELS: Partial<Record<CommentRequest, string>> = {
    replace: 'Choose another photo',
    remove: 'Remove the photo',
    crop: 'Crop it',
    bigger: 'Change the layout',
    'delete-page': 'Delete the page',
    crowded: 'Change the layout',
    layout: 'Change the layout',
    move: 'Show all spreads',
};

interface CommentsSheetProps {
    /** Null: the list of all comments. */
    threadKey: string | null;
    onOpenThread: (thread: CommentThread | null) => void;
    /** Without it, comments get no buttons for what they ask for. */
    onRequest?: (request: CommentRequest, thread: CommentThread) => void;
    onClose: () => void;
}

export const CommentsSheet: React.FC<CommentsSheetProps> = ({ threadKey, onOpenThread, onRequest, onClose }) => {
    const { threads } = usePlacedComments();
    const thread = threads.find(({ key }) => key === threadKey);
    return (
        <BottomSheet title={thread ? describeTarget(thread) : 'Comments'} onClose={onClose} testId="mobile-comments-sheet">
            <CommentsView
                threadKey={threadKey}
                onOpenThread={onOpenThread}
                requestLabels={onRequest ? REQUEST_LABELS : {}}
                onRequest={(request, where) => onRequest?.(request, where)}
            />
        </BottomSheet>
    );
};
