import React from 'react';
import { useSyncStore } from '../states/syncStore';

/** Message from syncing that stays until it is dismissed, in both layouts. */
export const SyncNotice: React.FC = () => {
    const notice = useSyncStore((state) => state.notice);
    if (!notice) return null;

    return (
        <div className="sync-notice" role="alert" data-testid="sync-notice">
            <span>{notice}</span>
            <button type="button" onClick={() => useSyncStore.setState({ notice: null })} data-testid="sync-notice-dismiss">
                OK
            </button>
        </div>
    );
};
