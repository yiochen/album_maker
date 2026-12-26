import React from 'react';
import { describeTarget, isOpenComment, type CommentThread } from './comments';
import './comments.css';

const MAX_EMOJIS = 3;

interface CommentMarkersProps {
    /** Those on this spread. */
    threads: CommentThread[];
    /** Undoes the zoom of the page, so that markers keep their size. */
    scale?: number;
    onOpen: (key: string) => void;
    /** The stage around it handles taps, and finds markers by `data-comment-thread`. */
    hasStageTaps?: boolean;
}

/** Small labels on a spread. They are never part of the page itself, so they are never printed. */
export const CommentMarkers: React.FC<CommentMarkersProps> = ({ threads, scale = 1, onOpen, hasStageTaps = false }) => (
    <div className="comments comment-markers" style={{ '--marker-scale': scale } as React.CSSProperties}>
        {threads.map((thread) => {
            const openCount = thread.comments.filter(isOpenComment).length;
            const emojis = [...new Set(thread.comments.filter(({ kind }) => kind === 'emoji').map(({ body }) => body))];
            if (openCount === 0 && emojis.length === 0) return null;
            const { photo, pageIndex } = thread;
            // Photos have a warning at the top right and their date at the bottom right.
            const position = photo
                ? { left: `${Math.max(0, photo.box.x1) * 100}%`, bottom: `${Math.max(0, 1 - photo.box.y2) * 100}%` }
                : { left: pageIndex % 2 === 0 ? 0 : '50%', top: 0 };
            return (
                <button
                    key={thread.key}
                    type="button"
                    className={`comment-marker ${photo ? 'on-photo' : 'on-page'}`}
                    style={position}
                    onPointerDown={hasStageTaps ? undefined : (e) => e.stopPropagation()}
                    onMouseDown={hasStageTaps ? undefined : (e) => e.stopPropagation()}
                    onClick={(e) => {
                        // Where the stage handles taps, this is only for keyboards.
                        if (!hasStageTaps || e.detail === 0) onOpen(thread.key);
                    }}
                    aria-label={`${describeTarget(thread)}: ${openCount} open comments ${emojis.join(' ')}`}
                    data-comment-thread={thread.key}
                    data-testid="comment-marker"
                >
                    {openCount > 0 && <span className="comment-marker-count">💬 {openCount}</span>}
                    {emojis.slice(0, MAX_EMOJIS).map((emoji) => <span key={emoji}>{emoji}</span>)}
                </button>
            );
        })}
    </div>
);
