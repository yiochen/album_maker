import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCloseOnBack } from '../mobile/useCloseOnBack';
import { deleteForever, listTrash, restoreFromTrash, TRASH_MS } from '../services/sync/trash';
import type { TrashedAlbum, TrashList } from '../services/sync/trash';
import { ServerUnavailableError } from '../services/sync/serverApi';
import { useAccount, useAlbumListVersion } from '../states/syncStore';
import { TRASH_DAYS } from '../types/server';
import { Modal } from './Modal';

const DAY_MS = 24 * 60 * 60_000;

const describe = ({ deletedAt, isOnlyHere }: TrashedAlbum, isSignedIn: boolean): string => {
    const date = new Date(deletedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const days = Math.max(0, Math.ceil((deletedAt + TRASH_MS - Date.now()) / DAY_MS));
    const left = days === 1 ? '1 day left' : `${days} days left`;
    return `Deleted ${date} · ${left}${isSignedIn && isOnlyHere ? ' · only on this device' : ''}`;
};

/** Deleted albums, to restore them or to delete them for good. */
export const TrashDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const isSignedIn = !!useAccount();
    const [trash, setTrash] = useState<TrashList | null>(null);
    const [isBusy, setIsBusy] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    useCloseOnBack(onClose);

    const load = useCallback(() => listTrash((list) => {
        // Reading it again must not make albums disappear for a moment.
        setTrash((current) => current ?? list);
    }).then(setTrash, (error) => {
        console.error('The trash can not be read:', error);
        setMessage('The trash can’t be read. Please reload the app.');
    }), []);
    // Syncing can change it at any time.
    const listVersion = useAlbumListVersion();
    useEffect(() => {
        void load();
    }, [load, listVersion]);

    const run = async (action: () => Promise<string>) => {
        setIsBusy(true);
        setMessage(null);
        try {
            setMessage(await action());
        } catch (error) {
            console.error('Changing the trash failed:', error);
            if (!(error instanceof ServerUnavailableError)) setMessage('That did not work. Please try again.');
            else if (isSignedIn) setMessage('The server can’t be reached. Please try again later.');
            else setMessage('This album was synced. Sign in to delete it forever.');
        }
        await load();
        setIsBusy(false);
    };

    const handleRestore = ({ id, name }: TrashedAlbum) => run(async () => (
        await restoreFromTrash(id) ? `“${name}” is back in your albums.` : `“${name}” is not in the trash any more.`
    ));

    const handleDelete = (albums: TrashedAlbum[]) => {
        const what = albums.length === 1 ? `“${albums[0].name}”` : `all ${albums.length} albums in the trash`;
        const where = isSignedIn ? ' from all your devices' : '';
        if (!confirm(`Delete ${what} forever${where}? This cannot be undone.`)) return;
        void run(async () => {
            await deleteForever(albums.map(({ id }) => id));
            return albums.length === 1 ? 'The album is deleted.' : 'The trash is empty.';
        });
    };

    const albums = trash?.albums ?? [];
    // The header it is opened from is too small to contain it.
    return createPortal(
        <Modal title="Trash" onClose={onClose} titleTestId="trash-title">
            <div className="trash" data-testid="trash-dialog">
                <p>Deleted albums stay here for {TRASH_DAYS} days.</p>
                {message && <p role="status" data-testid="trash-message">{message}</p>}
                {trash?.server === 'unavailable' && <p role="alert">The server can’t be reached, so some albums may be missing.</p>}
                {(!trash || trash.server === 'loading') && !message && <p>Loading…</p>}
                {trash?.server === 'ready' && albums.length === 0 && <p>The trash is empty.</p>}
                {albums.length > 0 && (
                    <>
                        <ul className="trash-list">
                            {albums.map((album) => (
                                <li key={album.id} data-testid="trash-album">
                                    <span>
                                        {album.name}
                                        <small>{describe(album, isSignedIn)}</small>
                                    </span>
                                    <div>
                                        <button type="button" className="btn btn-secondary" disabled={isBusy} onClick={() => void handleRestore(album)} data-testid="trash-restore">
                                            Restore
                                        </button>
                                        <button type="button" className="btn btn-ghost" disabled={isBusy} onClick={() => handleDelete([album])} data-testid="trash-delete">
                                            Delete forever
                                        </button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                        {albums.length > 1 && (
                            <button type="button" className="btn btn-secondary" disabled={isBusy} onClick={() => handleDelete(albums)} data-testid="trash-empty">
                                Empty trash
                            </button>
                        )}
                    </>
                )}
            </div>
        </Modal>,
        document.body,
    );
};
