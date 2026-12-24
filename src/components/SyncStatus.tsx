import React from 'react';
import { useAlbumSyncStatus, type AlbumSyncStatus } from '../states/syncStore';
import { CloudIcon } from './icons/CloudIcon';

const TEXT: Record<AlbumSyncStatus, { label: string; description: string }> = {
    synced: { label: 'Synced', description: 'Synced. Your other devices can get this version.' },
    syncing: { label: 'Syncing...', description: 'Syncing the album and its photos. Wait for this before you switch devices.' },
    waiting: { label: 'Waiting', description: 'Waiting for a connection. Changes are saved on this device.' },
    failed: { label: 'Not synced', description: 'Not everything in this album could be synced. It is saved on this device.' },
    local: { label: 'This device', description: 'Only on this device. Albums you create while signed in are synced.' },
};

interface SyncStatusProps {
    albumId: string | undefined;
    /** Only the icon. */
    isCompact?: boolean;
}

/** Whether it is safe to continue with an album on another device. Shows nothing when signed out. */
export const SyncStatus: React.FC<SyncStatusProps> = ({ albumId, isCompact = false }) => {
    const status = useAlbumSyncStatus(albumId);
    if (!status) return null;
    const { label, description } = TEXT[status];

    return (
        <span
            className={`sync-status sync-status-${status}`}
            role="img"
            aria-label={description}
            title={description}
            data-testid="sync-status"
            data-status={status}
        >
            <CloudIcon mark={status} width="16" height="16" />
            {!isCompact && <span aria-hidden>{label}</span>}
        </span>
    );
};
