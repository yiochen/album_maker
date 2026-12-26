import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCloseOnBack } from '../mobile/useCloseOnBack';
import { getShareCode, ServerUnavailableError, shareAlbum, unshareAlbum } from '../services/sync/serverApi';
import { signIn } from '../services/sync/syncService';
import { useAccount, useAlbumSyncStatus } from '../states/syncStore';
import { getShareUrl } from '../utils/shareLink';
import { Modal } from './Modal';

interface ShareDialogProps {
    albumId: string;
    albumName: string;
    onClose: () => void;
}

const describeError = (error: unknown): string => {
    console.error('Sharing failed:', error);
    return error instanceof ServerUnavailableError
        ? 'The server can’t be reached. Please try again later.'
        : 'That did not work. Please try again.';
};

/** Creates, shows and removes the link that lets others look at an album without an account. */
export const ShareDialog: React.FC<ShareDialogProps> = ({ albumId, albumName, onClose }) => {
    const account = useAccount();
    const isEnabled = account?.isEnabled === true;
    const syncStatus = useAlbumSyncStatus(albumId);
    /** Undefined until the server has answered. */
    const [code, setCode] = useState<string | null | undefined>(undefined);
    const [isBusy, setIsBusy] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    useCloseOnBack(onClose);

    useEffect(() => {
        if (!isEnabled) return;
        let isCurrent = true;
        getShareCode(albumId).then(
            (current) => isCurrent && setCode(current),
            (error) => isCurrent && setMessage(describeError(error)),
        );
        return () => {
            isCurrent = false;
        };
    }, [albumId, isEnabled]);

    const run = async (action: () => Promise<void>) => {
        setIsBusy(true);
        setMessage(null);
        try {
            await action();
        } catch (error) {
            setMessage(describeError(error));
        }
        setIsBusy(false);
    };
    const create = () => run(async () => {
        const created = await shareAlbum(albumId);
        if (created) setCode(created);
        else setMessage('The album is not on the server yet. Please try again once it is synced.');
    });
    const stop = () => {
        if (!confirm('Stop sharing? The link stops working for everybody who has it. Sharing again makes a new link.')) return;
        void run(async () => {
            await unshareAlbum(albumId);
            setCode(null);
            setMessage('The link does not work any more.');
        });
    };

    const url = code ? getShareUrl(window.location.origin, code) : '';
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setMessage('Copied.');
        } catch {
            inputRef.current?.select();
            setMessage('Copy the selected link.');
        }
    };
    const send = async () => {
        try {
            await navigator.share({ title: albumName, url });
        } catch (error) {
            // Closing the share menu also ends up here.
            if (!(error instanceof DOMException && error.name === 'AbortError')) setMessage(describeError(error));
        }
    };

    const renderContent = () => {
        if (!account) {
            return (
                <>
                    <p>Sign in to share this album with a link.</p>
                    <button type="button" className="btn btn-primary" disabled={isBusy} onClick={() => void run(signIn)} data-testid="share-sign-in">
                        Sign in with Google
                    </button>
                </>
            );
        }
        if (account.isEnabled === false) return <p>This account can’t share albums.</p>;
        if (isEnabled && syncStatus === 'local' && !code) {
            return (
                <p data-testid="share-local">
                    This album is only on this device, because it was made before you signed in. Upload it in the account settings first, then you can share it.
                </p>
            );
        }
        if (!code) {
            return (
                <>
                    <p>Anyone with the link can look at the album, without an account. They can’t change it.</p>
                    {code === null && (
                        <button type="button" className="btn btn-primary" disabled={isBusy} onClick={() => void create()} data-testid="share-create">
                            {isBusy ? 'Creating…' : 'Create link'}
                        </button>
                    )}
                    {code === undefined && !message && <p>Loading…</p>}
                </>
            );
        }
        return (
            <>
                <p>Anyone with this link can look at the album, and always sees its latest version. They can’t change it.</p>
                <input
                    ref={inputRef}
                    className="share-link"
                    readOnly
                    value={url}
                    onFocus={(e) => e.target.select()}
                    aria-label="Link to the album"
                    data-testid="share-link"
                />
                <div className="share-actions">
                    <button type="button" className="btn btn-primary" onClick={() => void copy()} data-testid="share-copy">Copy link</button>
                    {typeof navigator.share === 'function' && (
                        <button type="button" className="btn btn-secondary" onClick={() => void send()} data-testid="share-send">Send…</button>
                    )}
                    <a className="btn btn-secondary" href={url} target="_blank" rel="noopener noreferrer" data-testid="share-open">Open</a>
                    <button type="button" className="btn btn-ghost" disabled={isBusy} onClick={stop} data-testid="share-stop">Stop sharing</button>
                </div>
                {syncStatus !== 'synced' && <p>Your latest changes are not on the server yet. They will show up once the album is synced.</p>}
            </>
        );
    };

    return createPortal(
        <Modal title="Share album" onClose={onClose} titleTestId="share-title">
            <div className="share-dialog" data-testid="share-dialog">
                {renderContent()}
                {message && <p role="status" data-testid="share-message">{message}</p>}
            </div>
        </Modal>,
        document.body,
    );
};
