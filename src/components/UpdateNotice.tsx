import React from 'react';
import { dismissNewerAlbum, reloadForUpdate, useUpdateStore } from '../states/updateStore';

/** Asks to reload when an album needs a newer version of the app, in both layouts. */
export const UpdateNotice: React.FC = () => {
    const { newerAlbumName, hasReloaded } = useUpdateStore();
    if (newerAlbumName === null) return null;

    return (
        <div className="sync-notice" role="alert" data-testid="update-notice">
            <span>
                {hasReloaded
                    ? `“${newerAlbumName}” needs a newer version of the app, which this site doesn't have yet. The album is safe. Please try again later.`
                    : `“${newerAlbumName}” was saved by a newer version of the app. Reload to get the latest version.`}
            </span>
            <button type="button" onClick={reloadForUpdate} data-testid="update-reload">Reload</button>
            <button type="button" onClick={dismissNewerAlbum} data-testid="update-dismiss">Later</button>
        </div>
    );
};
