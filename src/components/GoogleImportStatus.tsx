import React from 'react';
import { useSyncStore } from '../states/syncStore';

/** Tells how far the server is with photos from Google Photos. */
export const GoogleImportStatus: React.FC = () => {
    const progress = useSyncStore((state) => state.googleImport);
    if (!progress) return null;
    const { doneCount, totalCount } = progress;
    return (
        <div className="photo-upload-status" role="status" data-testid="google-import-status">
            {totalCount === 0
                ? 'Getting your photos from Google Photos…'
                : `Saving in full quality: ${doneCount} of ${totalCount}. You can use the photos already, or close the app.`}
        </div>
    );
};
