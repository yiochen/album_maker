import React, { useState } from 'react';
import type { ServerExport } from '../types/server';
import { formatBytes } from '../utils/formatBytes';

interface ServerExportListProps {
    exports: ServerExport[];
    onDelete: (id: string) => Promise<void>;
}

const formatDate = (time: number) => new Date(time).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });

const getFileType = ({ format }: ServerExport) => (format === 'pdf' ? 'PDF' : 'ZIP');

const describe = (item: ServerExport): string => {
    const { status, doneCount, totalCount, download } = item;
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
                        <div className="server-export-name">{item.name}.{getFileType(item).toLowerCase()}</div>
                        <div className="server-export-status" role="status">{describe(item)}</div>
                        {item.status === 'done' && item.failedFilenames.length > 0 && (
                            <div className="server-export-status" role="alert">
                                The {getFileType(item)} is incomplete. These {item.format === 'pdf' ? 'pages' : 'files'} could not be created: {item.failedFilenames.join(', ')}.
                            </div>
                        )}
                        {item.status === 'running' && <progress max={item.totalCount} value={item.doneCount} aria-label="Export progress" />}
                        <div className="server-export-actions">
                            {item.download && (
                                <a className="btn btn-primary" href={item.download.url} data-testid="server-export-download">Download</a>
                            )}
                            <button
                                type="button"
                                className="btn btn-ghost"
                                disabled={deletingId === item.id}
                                onClick={() => handleDelete(item.id)}
                                data-testid="server-export-delete"
                            >
                                {item.status === 'running' ? 'Cancel' : 'Delete'}
                            </button>
                        </div>
                    </li>
                ))}
            </ul>
        </section>
    );
};
