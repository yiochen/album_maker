import React, { useState } from 'react';
import { disconnectServer } from '../services/sync/googleImport';
import { signIn, signOut } from '../services/sync/syncService';
import { LocalUploadStatus } from './LocalUploadStatus';
import { StorageUsage } from './StorageUsage';
import { useAccount, useSyncStore } from '../states/syncStore';

const CLEAR_QUESTION = 'Sign out and remove your synced albums and their photos from this device? They stay on the server. '
    + 'Albums with changes that are not synced yet stay here too. Deleted albums that were never synced can’t be restored after this.';

/** Sign-in and sign-out, for the desktop settings and the phone's menu. */
export const AccountPanel: React.FC = () => {
    const account = useAccount();
    const arePhotosSynced = useSyncStore((state) => state.arePhotosSynced);
    const isGoogleConnected = useSyncStore((state) => state.googlePhotos === 'connected' || state.googleAlbums === 'connected');
    const [isBusy, setIsBusy] = useState(false);
    const [message, setMessage] = useState<string | null>(null);

    const run = async (action: () => Promise<string | null>, failure: string) => {
        setIsBusy(true);
        setMessage(null);
        try {
            setMessage(await action());
        } catch (error) {
            console.error(failure, error);
            setMessage(failure);
        } finally {
            setIsBusy(false);
        }
    };

    const handleSignIn = () => run(async () => {
        await signIn();
        return null;
    }, 'Google sign-in could not be opened. Please try again.');

    const handleDisconnect = () => run(async () => (
        await disconnectServer()
            ? 'Google Photos is disconnected. Photos you have imported stay in your albums.'
            : 'The server has forgotten its access to Google Photos, but Google could not be told. You can end it in your Google Account under “Third-party apps & services”.'
    ), 'Google Photos could not be disconnected. Please try again.');

    const handleSignOut = (shouldClear: boolean) => {
        if (shouldClear && !confirm(CLEAR_QUESTION)) return;
        void run(async () => {
            const keptCount = await signOut(shouldClear);
            if (keptCount === 0) return null;
            return `${keptCount === 1 ? '1 album was' : `${keptCount} albums were`} kept on this device, because not all changes were synced.`;
        }, 'Signing out did not work. Please try again.');
    };

    return (
        <div className="account-panel" data-testid="account-panel">
            {account ? (
                <>
                    <p>Signed in as <strong data-testid="account-email">{account.email}</strong></p>
                    {account.isEnabled === false && (
                        <p className="account-panel-warning" role="alert" data-testid="account-not-enabled">
                            Syncing is not enabled for this account. Your albums are saved on this device only.
                        </p>
                    )}
                    {account.isEnabled && (
                        <p className="account-panel-hint">
                            Albums you create or import while signed in are synced.
                            {arePhotosSynced === false && ' Photos are not, so other devices show the pages without them.'}
                        </p>
                    )}
                    {account.isEnabled && arePhotosSynced !== false && <LocalUploadStatus />}
                    {account.isEnabled && arePhotosSynced !== false && <StorageUsage />}
                    {isGoogleConnected && (
                        <button type="button" className="btn btn-secondary" disabled={isBusy} onClick={handleDisconnect} data-testid="disconnect-google-photos">
                            Disconnect Google Photos
                        </button>
                    )}
                    <div className="account-panel-actions">
                        <button type="button" className="btn btn-secondary" disabled={isBusy} onClick={() => handleSignOut(false)} data-testid="sign-out">
                            Sign out
                        </button>
                        <button type="button" className="btn btn-secondary" disabled={isBusy} onClick={() => handleSignOut(true)} data-testid="sign-out-and-clear">
                            Sign out and clear this device
                        </button>
                    </div>
                </>
            ) : (
                <>
                    <p className="account-panel-hint">
                        Sign in to continue your albums on another device. Without it, they are saved on this device only.
                    </p>
                    <button type="button" className="btn btn-primary" disabled={isBusy} onClick={handleSignIn} data-testid="sign-in">
                        Sign in with Google
                    </button>
                </>
            )}
            {message && <p role="alert" data-testid="account-message">{message}</p>}
        </div>
    );
};
