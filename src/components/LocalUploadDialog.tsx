import React, { useCallback, useEffect, useState } from 'react';
import { useCloseOnBack } from '../mobile/useCloseOnBack';
import { canUploadLocalAlbums, listLocalAlbums, startLocalUpload } from '../services/sync/localUpload';
import type { LocalAlbum } from '../services/sync/localUpload';
import { isOnWifi } from '../services/sync/uploadBatch';
import { useSyncStore } from '../states/syncStore';
import { formatBytes } from '../utils/formatBytes';
import { Modal } from './Modal';

const count = (number: number, noun: string) => `${number} ${noun}${number === 1 ? '' : 's'}`;
/** Albums can share photos, which are uploaded once. */
const sumBytes = (albums: LocalAlbum[]) => (
    [...new Map(albums.flatMap(({ uploads }) => [...uploads])).values()].reduce((sum, bytes) => sum + bytes, 0)
);

const describe = (album: LocalAlbum): string => {
    if (album.isEmpty) return 'Empty';
    if (album.photoCount === 0) return 'No photos';
    const photos = count(album.photoCount, 'photo');
    if (album.uploads.size > 0) return `${photos} · ${formatBytes(sumBytes([album]))}`;
    return album.missingCount > 0 ? photos : `${photos} · already on the server`;
};

const Dialog: React.FC = () => {
    const [albums, setAlbums] = useState<LocalAlbum[] | null>(null);
    const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
    const [isWifiOnly, setIsWifiOnly] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isStarting, setIsStarting] = useState(false);
    const canTellWifi = isOnWifi() !== null;

    const close = useCallback(() => useSyncStore.setState({ isLocalUploadOpen: false }), []);
    useCloseOnBack(close);

    useEffect(() => {
        let isStale = false;
        void (async () => {
            try {
                if (!await canUploadLocalAlbums()) {
                    if (!isStale) setError('The server can’t store photos yet, so albums can’t be uploaded.');
                    return;
                }
                const found = await listLocalAlbums();
                if (isStale) return;
                setAlbums(found);
                setSelectedIds(new Set(found.filter(({ isEmpty }) => !isEmpty).map(({ id }) => id)));
            } catch (reason) {
                console.warn('Failed to list local albums:', reason);
                if (!isStale) setError('The server can’t be reached. Please try again later.');
            }
        })();
        return () => {
            isStale = true;
        };
    }, []);

    const selected = albums?.filter(({ id }) => selectedIds.has(id)) ?? [];
    const toggle = (id: string) => {
        const next = new Set(selectedIds);
        if (!next.delete(id)) next.add(id);
        setSelectedIds(next);
    };
    const start = async () => {
        setIsStarting(true);
        try {
            await startLocalUpload(selected, canTellWifi && isWifiOnly);
            close();
        } catch (reason) {
            console.error('Failed to start the upload:', reason);
            setError('The upload could not be started. Please try again.');
            setIsStarting(false);
        }
    };

    return (
        <Modal title="Upload local albums" onClose={close} titleTestId="local-upload-title">
            <div className="local-upload" data-testid="local-upload-dialog">
                {error && <p role="alert">{error}</p>}
                {!albums && !error && <p>Looking for albums…</p>}
                {albums?.length === 0 && <p>All albums on this device are already synced.</p>}
                {albums && albums.length > 0 && (
                    <>
                        <p>
                            These albums are only on this device. Upload them to continue on your other devices. Nothing
                            is removed here before the server has the album and all its photos.
                        </p>
                        <ul className="local-upload-list">
                            {albums.map((album) => (
                                <li key={album.id}>
                                    <label data-testid="local-upload-album">
                                        <input type="checkbox" checked={selectedIds.has(album.id)} onChange={() => toggle(album.id)} />
                                        <span>
                                            {album.name}
                                            <small>
                                                {describe(album)}
                                            </small>
                                            {album.missingCount > 0 && (
                                                <small className="warning">
                                                    {count(album.missingCount, 'photo')} can’t be found on this device. The rest is uploaded.
                                                </small>
                                            )}
                                        </span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                        {canTellWifi ? (
                            <label>
                                <input type="checkbox" checked={isWifiOnly} onChange={() => setIsWifiOnly(!isWifiOnly)} data-testid="local-upload-wifi" />
                                Upload photos only on Wi-Fi
                            </label>
                        ) : (
                            <small data-testid="local-upload-no-wifi-info">
                                This browser can’t tell whether you are on Wi-Fi, so photos upload on any connection.
                            </small>
                        )}
                    </>
                )}
                <div className="local-upload-actions">
                    <button type="button" className="btn btn-secondary" onClick={close} data-testid="local-upload-later">
                        {albums?.length ? 'Not now' : 'Close'}
                    </button>
                    {albums && albums.length > 0 && (
                        <button type="button" className="btn btn-primary" disabled={selected.length === 0 || isStarting} onClick={() => void start()} data-testid="local-upload-start">
                            Upload {count(selected.length, 'album')}{sumBytes(selected) > 0 && ` (${formatBytes(sumBytes(selected))})`}
                        </button>
                    )}
                </div>
            </div>
        </Modal>
    );
};

/** Offers to upload albums from before signing in, in both layouts. */
export const LocalUploadDialog: React.FC = () => (
    useSyncStore((state) => state.isLocalUploadOpen) ? <Dialog /> : null
);
