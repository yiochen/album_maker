import React, { useState } from 'react';
import { SharedPanel } from './SharedCommentPanel';
import { isInAppBrowser, signInToComment } from './shareSignIn';
import type { SharedCommentsStatus } from './useSharedComments';

interface CommentSignInProps {
    code: string;
    pageIndex: number;
    status: Exclude<SharedCommentsStatus, 'ready'>;
    hasFailed: boolean;
    onRetry: () => void;
    onClose: () => void;
}

/** Shown instead of the comment tools until they can be used. */
export const CommentSignIn: React.FC<CommentSignInProps> = ({ code, pageIndex, status, hasFailed, onRetry, onClose }) => {
    const [isBusy, setIsBusy] = useState(false);
    const [message, setMessage] = useState(hasFailed ? 'Signing in did not work. Please try again.' : null);

    const signIn = async () => {
        setIsBusy(true);
        try {
            await signInToComment({ code, pageIndex });
        } catch (error) {
            console.error('Google sign-in could not be opened:', error);
            setMessage('Google sign-in could not be opened. Please try again.');
            setIsBusy(false);
        }
    };
    const copy = () => navigator.clipboard.writeText(window.location.href).then(
        () => setMessage('Copied. Paste it into Chrome or Safari.'),
        () => setMessage('Use the menu of this app to open the page in your browser.'),
    );

    if (status === 'loading') return <SharedPanel title="Comments" onClose={onClose}><p>Loading…</p></SharedPanel>;
    if (status === 'failed') {
        return (
            <SharedPanel title="Comments" onClose={onClose}>
                <p>Comments can’t be loaded right now.</p>
                <button type="button" className="primary" onClick={onRetry}>Try again</button>
            </SharedPanel>
        );
    }
    return (
        <SharedPanel title="Leave comments" onClose={onClose}>
            {status === 'not-allowed'
                ? <p data-testid="shared-not-allowed">This account can’t comment on the album. Ask its owner to add your address.</p>
                : <p>Sign in to leave comments and emojis. You come back to this page afterwards.</p>}
            {isInAppBrowser && (
                <p data-testid="shared-in-app-hint">
                    Google does not allow signing in inside this app. Open the page in your browser first.{' '}
                    <button type="button" onClick={() => void copy()}>Copy the link</button>
                </p>
            )}
            <button type="button" className="primary" disabled={isBusy} onClick={() => void signIn()} data-testid="shared-sign-in">
                {status === 'not-allowed' ? 'Use another account' : 'Sign in with Google'}
            </button>
            {message && <p role="status">{message}</p>}
        </SharedPanel>
    );
};
