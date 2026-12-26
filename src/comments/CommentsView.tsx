import React from 'react';
import { useCommentStore, usePlacedComments } from '../states/commentStore';
import { describeTarget, isOpenComment, type AlbumComment, type CommentRequest, type CommentThread } from './comments';
import './comments.css';

interface CommentsViewProps {
    /** The thread to show. Null: a list of all open comments. */
    threadKey: string | null;
    /** Goes to the page of a thread and shows it. Null goes back to the list. */
    onOpenThread: (thread: CommentThread | null) => void;
    /** Names of the buttons for ready-made comments. Those that are missing get no button. */
    requestLabels: Partial<Record<CommentRequest, string>>;
    onRequest: (request: CommentRequest, thread: CommentThread) => void;
}

/** What the owner of an album sees of its comments. The same on phones and in the desktop editor. */
export const CommentsView: React.FC<CommentsViewProps> = ({ threadKey, onOpenThread, requestLabels, onRequest }) => {
    const { threads, lost } = usePlacedComments();
    const areMarkersShown = useCommentStore((state) => state.areMarkersShown);
    const setMarkersShown = useCommentStore((state) => state.setMarkersShown);
    const setDone = useCommentStore((state) => state.setDone);
    const error = useCommentStore((state) => state.error);
    const thread = threads.find(({ key }) => key === threadKey);

    const renderComment = (comment: AlbumComment, where: CommentThread | null, isInList: boolean) => {
        const request = comment.request as CommentRequest | null;
        const label = request && !comment.isDone && where ? requestLabels[request] : undefined;
        // The frame that the comment was about may be gone or empty.
        const isPossible = !comment.elementId
            || (!!where?.photo && (request === 'replace' || !where.photo.content.isPlaceholder));
        return (
            <li key={comment.id} className={comment.isDone ? 'done' : ''} data-testid="comment">
                {isInList && where && (
                    <button type="button" className="comment-place" onClick={() => onOpenThread(where)} data-testid="comment-go-to">
                        {describeTarget(where)} ›
                    </button>
                )}
                {!where && <span className="comment-place">This page is no longer in the album</span>}
                {where && comment.elementId && !where.photo && <span className="comment-place">About a photo that is gone</span>}
                <p>{comment.body}</p>
                <small>{comment.authorName}</small>
                <div className="comment-actions">
                    {label && isPossible && where && !isInList && (
                        <button type="button" className="primary" onClick={() => onRequest(request!, where)} data-testid={`comment-request-${request}`}>
                            {label}
                        </button>
                    )}
                    <button type="button" onClick={() => void setDone(comment.id, !comment.isDone)} data-testid="comment-done">
                        {comment.isDone ? '✓ Done. Open again' : 'Mark as done'}
                    </button>
                </div>
            </li>
        );
    };

    if (thread) {
        const emojis = thread.comments.filter(({ kind }) => kind === 'emoji');
        const texts = thread.comments.filter(({ kind }) => kind === 'text')
            .sort((a, b) => Number(a.isDone) - Number(b.isDone));
        return (
            <div className="comments" data-testid="comment-thread">
                <button type="button" className="comment-back" onClick={() => onOpenThread(null)} data-testid="comment-all">‹ All comments</button>
                {emojis.length > 0 && (
                    <p className="comment-emojis">
                        {emojis.map(({ id, body, authorName }) => <span key={id}>{body} <small>{authorName}</small></span>)}
                    </p>
                )}
                <ul>{texts.map((comment) => renderComment(comment, thread, false))}</ul>
                {error && <p role="alert">{error}</p>}
            </div>
        );
    }

    const all = [
        ...threads.flatMap((where) => where.comments.map((comment) => ({ comment, where }))),
        ...lost.map((comment) => ({ comment, where: null })),
    ].filter(({ comment }) => comment.kind === 'text');
    const open = all.filter(({ comment }) => isOpenComment(comment));
    const done = all.filter(({ comment }) => comment.isDone);
    return (
        <div className="comments" data-testid="comment-list">
            <label className="comment-switch">
                <input
                    type="checkbox"
                    checked={areMarkersShown}
                    onChange={(e) => setMarkersShown(e.target.checked)}
                    data-testid="comment-markers-toggle"
                />
                Show comments and emojis on the pages
            </label>
            {open.length === 0 && <p>No open comments.</p>}
            <ul>{open.map(({ comment, where }) => renderComment(comment, where, true))}</ul>
            {done.length > 0 && (
                <details>
                    <summary>Done ({done.length})</summary>
                    <ul>{done.map(({ comment, where }) => renderComment(comment, where, true))}</ul>
                </details>
            )}
            {error && <p role="alert">{error}</p>}
        </div>
    );
};
