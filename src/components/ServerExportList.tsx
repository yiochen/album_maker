import React, { useState } from 'react';
import type { GoogleExportProblem, ServerExport } from '../types/server';
import { formatBytes } from '../utils/formatBytes';

interface ServerExportListProps {
    exports: ServerExport[];
    onDelete: (id: string) => Promise<void>;
}

const formatDate = (time: number) => new Date(time).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });

const getFileType = ({ format }: ServerExport) => (format === 'pdf' ? 'PDF' : 'ZIP');

const GOOGLE_PROBLEMS: Record<GoogleExportProblem, string> = {
    'not-connected': 'Google Photos is no longer connected. Export again to sign in.',
    'storage-full': 'Your storage at Google is full. Make room, then export again.',
    refused: 'Google Photos did not take the pages. Try again later.',
};

function describeGoogle({ status, doneCount, totalCount, failedFilenames }: ServerExport, { addedCount, problem }: NonNullable<ServerExport['google']>): string {
    if (status === 'done') return `${addedCount === 1 ? '1 picture' : `${addedCount} pictures`} in a new album in Google Photos.`;
    if (status === 'failed') {
        const reason = problem ? GOOGLE_PROBLEMS[problem] : 'The server could not make the pages. Try again.';
        return addedCount > 0 ? `Only ${addedCount} of ${totalCount} are in the album. ${reason}` : reason;
    }
    return doneCount < totalCount
        ? `Making the pages: ${doneCount} of ${totalCount}. You can close the app, it goes on.`
        : `Adding to Google Photos: ${addedCount} of ${totalCount - failedFilenames.length}. You can close the app, it goes on.`;
}

const describe = (item: ServerExport): string => {
    const { status, doneCount, totalCount, download, google } = item;
    if (google) return describeGoogle(item, google);
    if (status === 'failed') return 'The server could not make this export. Try again, or export on this device.';
    if (!download) {
        return doneCount < totalCount
            ? `${doneCount} of ${totalCount} ${item.format === 'pdf' ? 'pages' : 'files'}. You can close the app, it goes on.`
            : `Putting the ${getFileType(item)} file together…`;
    }
    return `${formatBytes(download.bytes)}. Available until ${formatDate(download.expiresAt)}.`;
};

/** Exports made by the server: their progress, and the finished files. */
export const ServerExportList: React.FC<ServerExportListProps> = ({ exports, onDelete }) => {
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [hasFailed, setHasFailed] = useState(false);

    const handleDelete = async (id: string) => {
        setDeletingId(id);
        setHasFailed(false);
        try {
            await onDelete(id);
        } catch (error) {
            console.error('An export was not deleted:', error);
            setHasFailed(true);
        } finally {
            setDeletingId(null);
        }
    };

    if (exports.length === 0) return null;
    return (
        <section className="export-section" data-testid="server-exports">
            <h2>Exports on the Server</h2>
            {hasFailed && <p className="form-help" role="alert">The export could not be deleted. Check your connection and retry.</p>}
            <ul className="server-export-list">
                {exports.map((item) => (
                    <li key={item.id} className="server-export" data-testid="server-export" data-status={item.status}>
                        <div className="server-export-name">{item.google ? item.name : `${item.name}.${getFileType(item).toLowerCase()}`}</div>
                        <div className="server-export-status" role="status">{describe(item)}</div>
                        {item.status === 'done' && item.failedFilenames.length > 0 && (
                            <div className="server-export-status" role="alert">
                                The {item.google ? 'album' : getFileType(item)} is incomplete. These {item.format === 'pdf' ? 'pages' : 'files'} could not be created: {item.failedFilenames.join(', ')}.
                            </div>
                        )}
                        {item.status === 'running' && <progress max={item.totalCount * (item.google ? 2 : 1)} value={item.doneCount + (item.google?.addedCount ?? 0)} aria-label="Export progress" />}
                        <div className="server-export-actions">
                            {item.download && (
                                <a className="btn btn-primary" href={item.download.url} data-testid="server-export-download">Download</a>
                            )}
                            {item.google?.albumUrl && item.google.addedCount > 0 && item.status !== 'running' && (
                                <a className="btn btn-primary" href={item.google.albumUrl} target="_blank" rel="noopener noreferrer" data-testid="server-export-open">
                                    Open in Google Photos
                                </a>
                            )}
                            <button
                                type="button"
                                className="btn btn-ghost"
                                disabled={deletingId === item.id}
                                onClick={() => handleDelete(item.id)}
                                data-testid="server-export-delete"
                            >
                                {item.status === 'running' ? 'Cancel' : item.google ? 'Remove from list' : 'Delete'}
                            </button>
                        </div>
                    </li>
                ))}
            </ul>
        </section>
    );
};
