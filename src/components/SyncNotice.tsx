import React from 'react';
import { useSyncStore } from '../states/syncStore';
import { useUpdateStore } from '../states/updateStore';

/** Message from syncing that stays until it is dismissed, in both layouts. */
export const SyncNotice: React.FC = () => {
    const notice = useSyncStore((state) => state.notice);
    // Both have the same place, and this one can wait.
    const isUpdateShown = useUpdateStore((state) => state.newerAlbumName !== null);
    if (!notice || isUpdateShown) return null;

    return (
        <div className="sync-notice" role="alert" data-testid="sync-notice">
            <span>{notice}</span>
            <button type="button" onClick={() => useSyncStore.setState({ notice: null })} data-testid="sync-notice-dismiss">
                OK
            </button>
        </div>
    );
};
