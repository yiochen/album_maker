import React, { useState } from 'react';
import { useCloseOnBack } from '../mobile/useCloseOnBack';
import { immediatelyFlushSave } from '../services/storage';
import { signIn } from '../services/sync/syncService';
import { useAlbumStore } from '../states/albumStore';
import { Modal } from './Modal';

interface SignInPromptProps {
    /** Goes on without an account. */
    onContinue: () => void;
    onClose: () => void;
}

/** Asks before photos are added without an account, on desktop and phones. */
export const SignInPrompt: React.FC<SignInPromptProps> = ({ onContinue, onClose }) => {
    const [isBusy, setIsBusy] = useState(false);
    const [hasFailed, setHasFailed] = useState(false);
    useCloseOnBack(onClose);

    const handleSignIn = async () => {
        setIsBusy(true);
        setHasFailed(false);
        try {
            // Signing in leaves the page.
            const { album } = useAlbumStore.getState();
            if (album) await immediatelyFlushSave(album);
            await signIn();
        } catch (error) {
            console.error('Google sign-in could not be opened:', error);
            setHasFailed(true);
            setIsBusy(false);
        }
    };

    return (
        <Modal title="You’re not signed in" onClose={onClose} titleTestId="sign-in-prompt-title">
            <div className="sign-in-prompt" data-testid="sign-in-prompt">
                <p>
                    Your photos will be stored on this device only, and it does all the work itself. Importing is slower,
                    and the app has to stay open.
                </p>
                <p>If you sign in, the server does the work, and you can continue your albums on other devices.</p>
                {hasFailed && <p role="alert">Google sign-in could not be opened. Please try again.</p>}
                <button type="button" className="btn btn-primary" disabled={isBusy} onClick={() => void handleSignIn()} data-testid="sign-in-prompt-sign-in">
                    Sign in with Google
                </button>
                <button type="button" className="btn btn-secondary" disabled={isBusy} onClick={onContinue} data-testid="sign-in-prompt-continue">
                    Continue on this device only
                </button>
            </div>
        </Modal>
    );
};
