import React from 'react';
import { retryFailedUploads } from '../services/sync/assetSync';
import { useAlbumId } from '../states/albumStore';
import { useAlbumPhotoUploads } from '../states/syncStore';

const count = (photos: number) => (photos === 1 ? '1 photo' : `${photos} photos`);

/** Photos of the open album that are not on the server yet. The cloud icon says when all is synced. */
export const PhotoUploadStatus: React.FC = () => {
    const albumId = useAlbumId();
    const uploads = useAlbumPhotoUploads(albumId);
    if (!uploads) return null;
    const { pendingCount, failedCount, waitingFor } = uploads;

    return (
        <div className="photo-upload-status" role="status" data-testid="photo-upload-status" data-pending={pendingCount} data-failed={failedCount}>
            {pendingCount > 0 && (
                <span>
                    {waitingFor
                        ? `Waiting for ${waitingFor}. ${count(pendingCount)} left to upload.`
                        : `Uploading. ${count(pendingCount)} left.`}
                </span>
            )}
            {failedCount > 0 && (
                <span>
                    {count(failedCount)} could not be uploaded.{' '}
                    <button type="button" onClick={retryFailedUploads} data-testid="photo-upload-retry">Try again</button>
                </span>
            )}
        </div>
    );
};
