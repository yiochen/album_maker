import React, { useState } from 'react';
import {
    describeTarget, EMOJIS, PAGE_REQUESTS, PHOTO_REQUESTS, type AlbumComment, type CommentTarget,
} from '../comments/comments';
import { CloseIcon } from '../components/icons/CloseIcon';
import { useCloseOnBack } from '../mobile/useCloseOnBack';
import { useVisibleArea } from '../mobile/useVisibleArea';
import type { NewComment } from '../services/sync/serverApi';

const MAX_LENGTH = 1000;

interface SharedPanelProps {
    title: string;
    onClose: () => void;
    children: React.ReactNode;
}

/** Slides over the lower part of the album, and stays above the keyboard. */
export const SharedPanel: React.FC<SharedPanelProps> = ({ title, onClose, children }) => {
    const visibleArea = useVisibleArea();
    useCloseOnBack(onClose);
    return (
        <div
            className="comments shared-panel-layer"
            style={visibleArea ? { height: visibleArea.height, top: visibleArea.top } : undefined}
        >
            <div className="shared-panel-backdrop" onClick={onClose} />
            <section role="dialog" aria-label={title} data-testid="shared-comment-panel">
                <header>
                    <h2>{title}</h2>
                    <button type="button" className="comment-close" onClick={onClose} aria-label="Close" data-testid="shared-panel-close">
                        <CloseIcon width="20" height="20" />
                    </button>
                </header>
                {children}
            </section>
        </div>
    );
};

interface SharedCommentPanelProps {
    target: CommentTarget;
    comments: AlbumComment[];
    onAdd: (comment: NewComment) => Promise<void>;
    onEdit: (id: string, body: string) => Promise<void>;
    onRemove: (id: string) => Promise<void>;
    onClose: () => void;
}

/** Leaves emojis and comments on one photo or page. */
export const SharedCommentPanel: React.FC<SharedCommentPanelProps> = ({ target, comments, onAdd, onEdit, onRemove, onClose }) => {
    const [text, setText] = useState('');
    const [editedId, setEditedId] = useState<string | null>(null);
    const [isBusy, setIsBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const texts = comments.filter(({ kind }) => kind === 'text');
    const requests = Object.entries(target.photo ? PHOTO_REQUESTS : PAGE_REQUESTS)
        // Asking twice for the same does not help.
        .filter(([request]) => !texts.some((comment) => comment.isMine && !comment.isDone && comment.request === request));

    const run = async (change: () => Promise<void>): Promise<boolean> => {
        setIsBusy(true);
        setError(null);
        try {
            await change();
            return true;
        } catch (cause) {
            console.error('A comment could not be saved:', cause);
            setError('That was not saved. Please try again.');
            return false;
        } finally {
            setIsBusy(false);
        }
    };
    const place = { pageId: target.pageId, elementId: target.photo?.id ?? null };
    const send = async () => {
        const body = text.trim();
        if (!body) return;
        const isSaved = await run(() => (editedId ? onEdit(editedId, body) : onAdd({ ...place, kind: 'text', body, request: null })));
        if (!isSaved) return;
        setText('');
        setEditedId(null);
    };

    return (
        <SharedPanel title={describeTarget(target)} onClose={onClose}>
            <div className="comment-emoji-row">
                {EMOJIS.map((emoji) => {
                    const given = comments.filter(({ kind, body }) => kind === 'emoji' && body === emoji);
                    const mine = given.find(({ isMine }) => isMine);
                    return (
                        <button
                            key={emoji}
                            type="button"
                            aria-pressed={!!mine}
                            aria-label={emoji}
                            title={given.map(({ authorName }) => authorName).join(', ') || undefined}
                            disabled={isBusy}
                            onClick={() => void run(() => (mine ? onRemove(mine.id) : onAdd({ ...place, kind: 'emoji', body: emoji, request: null })))}
                            data-testid="shared-emoji"
                        >
                            {emoji}{given.length > 1 && <small>{given.length}</small>}
                        </button>
                    );
                })}
            </div>
            {texts.length > 0 && (
                <ul>
                    {texts.map((comment) => (
                        <li key={comment.id} className={comment.isDone ? 'done' : ''} data-testid="shared-comment">
                            <p>{comment.body}</p>
                            <small>{comment.isMine ? 'You' : comment.authorName}{comment.isDone && ' · ✓ Done'}</small>
                            {comment.isMine && (
                                <div className="comment-actions">
                                    <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => {
                                            setEditedId(comment.id);
                                            setText(comment.body);
                                        }}
                                        data-testid="shared-comment-edit"
                                    >
                                        Edit
                                    </button>
                                    <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void run(async () => {
                                            await onRemove(comment.id);
                                            if (editedId !== comment.id) return;
                                            setEditedId(null);
                                            setText('');
                                        })}
                                        data-testid="shared-comment-delete"
                                    >
                                        Delete
                                    </button>
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {!editedId && (
                <div className="comment-requests">
                    {requests.map(([request, body]) => (
                        <button
                            key={request}
                            type="button"
                            disabled={isBusy}
                            onClick={() => void run(() => onAdd({ ...place, kind: 'text', body, request }))}
                            data-testid={`shared-request-${request}`}
                        >
                            {body}
                        </button>
                    ))}
                </div>
            )}
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                }}
            >
                <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    maxLength={MAX_LENGTH}
                    rows={2}
                    placeholder="Write a comment"
                    aria-label={editedId ? 'Change your comment' : 'Write a comment'}
                    data-testid="shared-comment-text"
                />
                <button type="submit" className="primary" disabled={isBusy || !text.trim()} data-testid="shared-comment-send">
                    {editedId ? 'Save' : 'Send'}
                </button>
            </form>
            {error && <p role="alert">{error}</p>}
        </SharedPanel>
    );
};
