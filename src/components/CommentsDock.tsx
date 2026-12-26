import React from 'react';
import { describeTarget, type CommentRequest, type CommentThread } from '../comments/comments';
import { CommentsView } from '../comments/CommentsView';
import { removePhoto } from '../mobile/spread/elementEdits';
import { useAlbumStore } from '../states/albumStore';
import { useCommentStore, usePlacedComments } from '../states/commentStore';
import { useUIStore } from '../states/uiStore';
import { findPhotoDay } from '../utils/poolOrder';
import { CloseIcon } from './icons/CloseIcon';

const REQUEST_LABELS: Partial<Record<CommentRequest, string>> = {
    replace: 'Show photos of that day',
    remove: 'Remove the photo',
    crop: 'Select the photo',
    bigger: 'Select the photo',
    'delete-page': 'Delete the page',
    crowded: 'Show layouts',
    layout: 'Show layouts',
    move: 'Show all pages',
};

interface CommentsDockProps {
    /** Null: the list of all comments. */
    threadKey: string | null;
    onThreadKeyChange: (key: string | null) => void;
    onClose: () => void;
}

/** Comments next to the page in the desktop editor. */
export const CommentsDock: React.FC<CommentsDockProps> = ({ threadKey, onThreadKeyChange, onClose }) => {
    const { threads } = usePlacedComments();
    const thread = threads.find(({ key }) => key === threadKey);

    const goTo = ({ pageIndex }: CommentThread) => {
        const ui = useUIStore.getState();
        ui.setSelectedElementId(null);
        ui.setCurrentSpreadIndex(Math.floor(pageIndex / 2));
        ui.setSelectedPageSide(pageIndex % 2 === 0 ? 'left' : 'right');
        ui.setSelectedPages(new Set([pageIndex + 1]));
    };

    const handleRequest = (request: CommentRequest, where: CommentThread) => {
        const { album, updateSpread, deletePages } = useAlbumStore.getState();
        const ui = useUIStore.getState();
        const spread = album?.spreads[Math.floor(where.pageIndex / 2)];
        if (!album || !spread) return;
        goTo(where);
        const { photo } = where;
        const selectPhoto = () => {
            if (!photo) return;
            ui.setSelectedPageId(spread.id);
            ui.setSelectedElementId(photo.id);
        };
        switch (request) {
            case 'replace':
                if (photo) useCommentStore.getState().setOccasionDay(findPhotoDay(photo.content, album.imagePool));
                ui.setActiveSidePanelTab('images');
                break;
            case 'remove':
                if (photo) updateSpread(spread.id, { elements: removePhoto(spread.elements, photo.id) });
                break;
            case 'crop':
            case 'bigger':
                selectPhoto();
                ui.setActiveSidePanelTab('properties');
                break;
            case 'delete-page':
                deletePages([where.pageIndex + 1]);
                break;
            case 'crowded':
            case 'layout':
                ui.setActiveSidePanelTab('templates');
                break;
            case 'move':
                ui.setActiveSidePanelTab('navigator');
                break;
        }
    };

    return (
        <aside className="comments-dock" aria-label="Comments" data-testid="comments-dock">
            <header>
                <h2>{thread ? describeTarget(thread) : 'Comments'}</h2>
                <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close comments" data-testid="comments-close">
                    <CloseIcon width="16" height="16" />
                </button>
            </header>
            <CommentsView
                threadKey={threadKey}
                onOpenThread={(next) => {
                    if (next) goTo(next);
                    onThreadKeyChange(next?.key ?? null);
                }}
                requestLabels={REQUEST_LABELS}
                onRequest={handleRequest}
            />
        </aside>
    );
};
