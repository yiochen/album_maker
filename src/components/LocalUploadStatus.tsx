import React from 'react';
import { retryFailedUploads } from '../services/sync/assetSync';
import { uploadOnAnyConnection } from '../services/sync/localUpload';
import { useSyncStore } from '../states/syncStore';
import { formatBytes } from '../utils/formatBytes';

const count = (number: number, noun: string) => `${number} ${noun}${number === 1 ? '' : 's'}`;

/** Entry for uploading albums from before signing in, and the progress of doing so. */
export const LocalUploadStatus: React.FC = () => {
    const progress = useSyncStore((state) => state.localUpload);

    return (
        <>
            {progress && (
                <div className="local-upload-progress" role="status" data-testid="local-upload-progress">
                    <p>
                        {progress.isWaitingForWifi ? 'Waiting for Wi-Fi to upload ' : 'Uploading '}
                        {count(progress.albumCount, 'album')}.
                        {progress.photoCount > 0 && ` ${count(progress.photoCount, 'photo')} left (${formatBytes(progress.bytes)}).`}
                    </p>
                    {progress.isWaitingForWifi && (
                        <button type="button" className="btn btn-secondary" onClick={() => void uploadOnAnyConnection()} data-testid="local-upload-any-connection">
                            Use mobile data
                        </button>
                    )}
                    {progress.failedCount > 0 && (
                        <>
                            <p className="account-panel-warning">
                                {count(progress.failedCount, 'photo')} could not be uploaded and {progress.failedCount === 1 ? 'is' : 'are'} only on this device.
                            </p>
                            <button type="button" className="btn btn-secondary" onClick={retryFailedUploads} data-testid="local-upload-retry">
                                Try again
                            </button>
                        </>
                    )}
                </div>
            )}
            <button
                type="button"
                className="btn btn-secondary"
                onClick={() => useSyncStore.setState({ isLocalUploadOpen: true })}
                data-testid="local-upload-open"
            >
                Upload local albums
            </button>
        </>
    );
};
