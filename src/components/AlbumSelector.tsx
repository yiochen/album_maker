import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AlbumMetadata } from '../types';
import { albumStorage, NewerAlbumError } from '../services/storage';
import { ChevronDownIcon } from './icons/ChevronDownIcon';
import { PlusIcon } from './icons/PlusIcon';
import { TrashIcon } from './icons/TrashIcon';
import { SyncStatus } from './SyncStatus';
import { TrashDialog } from './TrashDialog';
import { SourceUserError } from '../sources/types';
import { TRASH_DAYS } from '../types/server';
import { useAlbumListVersion } from '../states/syncStore';

/**
 * Props for the AlbumSelector component.
 */
interface AlbumSelectorProps {
    /** The ID of the currently selected album. */
    currentAlbumId: string | null;
    /** The name of the current album. */
    albumName: string;
    /** Callback fired when the album name is changed. */
    onAlbumNameChange: (name: string) => void;
    /** Callback fired when an album is selected. */
    onSelectAlbum: (id: string) => Promise<unknown>;
    /** Callback fired when a new album is created. */
    onCreateAlbum: (name: string) => Promise<void>;
    /** Deletes an album. Deleting the open one switches to another. */
    onDeleteAlbum: (id: string) => Promise<void>;
    /** Imports an album file. Resolves to the number of photos that could not be restored. */
    onImportAlbum: (file: File) => Promise<number>;
    /** Downloads the current album with its photos. Resolves to the number of photos left out. */
    onExportAlbum: () => Promise<number>;
}

const formatPhotoCount = (count: number): string => (count === 1 ? '1 photo' : `${count} photos`);

/**
 * AlbumSelector component allows users to switch between albums, create new ones,
 * and delete existing ones via a dropdown menu.
 */
export const AlbumSelector: React.FC<AlbumSelectorProps> = ({
    currentAlbumId,
    albumName,
    onAlbumNameChange,
    onSelectAlbum,
    onCreateAlbum,
    onDeleteAlbum,
    onImportAlbum,
    onExportAlbum,
}) => {
    const [albums, setAlbums] = useState<AlbumMetadata[]>([]);
    const [isOpen, setIsOpen] = useState(false);
    const [isCreating, setIsCreating] = useState(false);
    const [newAlbumName, setNewAlbumName] = useState('');
    const [transfer, setTransfer] = useState<'import' | 'export' | null>(null);
    const [transferMessage, setTransferMessage] = useState<string | null>(null);
    const [isTrashOpen, setIsTrashOpen] = useState(false);
    const closeTrash = useCallback(() => setIsTrashOpen(false), []);
    const importInputRef = useRef<HTMLInputElement>(null);

    // Load albums list
    const loadAlbums = useCallback(async () => {
        const list = await albumStorage.getAllAlbums();
        setAlbums(list);
    }, []);

    // Syncing adds, renames and removes albums at any time.
    const listVersion = useAlbumListVersion();
    useEffect(() => {
        loadAlbums();
    }, [loadAlbums, listVersion]);

    // Handle create
    const handleCreate = async () => {
        if (newAlbumName.trim()) {
            setNewAlbumName('');
            setIsCreating(false);
            await onCreateAlbum(newAlbumName.trim());
            await loadAlbums();
        }
    };

    // Handle delete
    const handleDelete = async (id: string, name: string, e: React.MouseEvent) => {
        e.stopPropagation();
        if (!confirm(`Delete "${name}"? You can restore it from the trash for ${TRASH_DAYS} days.`)) return;
        setTransferMessage(null);
        try {
            await onDeleteAlbum(id);
        } catch (error) {
            console.error('Failed to delete album:', error);
            setTransferMessage('The album could not be deleted. Please retry.');
        }
        await loadAlbums();
    };

    const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        setTransfer('import');
        setTransferMessage(null);
        try {
            const missing = await onImportAlbum(file);
            if (missing > 0) {
                setTransferMessage(`Album imported, but ${formatPhotoCount(missing)} could not be found in the file or on this device.`);
            }
            await loadAlbums();
        } catch (error) {
            console.error('Failed to import album:', error);
            setTransferMessage(error instanceof NewerAlbumError
                ? 'This file is from a newer version of the app. Reload the page to get the latest version and retry.'
                : 'Import failed. Choose an album file exported from this app and retry.');
        } finally {
            setTransfer(null);
        }
    };

    const handleExport = async () => {
        setTransfer('export');
        setTransferMessage(null);
        try {
            const missing = await onExportAlbum();
            if (missing > 0) {
                setTransferMessage(`Album exported without ${formatPhotoCount(missing)} missing from this device.`);
            }
        } catch (error) {
            console.error('Failed to export album:', error);
            setTransferMessage(error instanceof SourceUserError ? error.message : 'Export failed. Please retry.');
        } finally {
            setTransfer(null);
        }
    };

    // The list is only read again after some actions, and the open album can be renamed any time.
    const getName = (album: AlbumMetadata) => (album.id === currentAlbumId ? albumName : album.name);

    // Format date
    const formatDate = (timestamp: number) => {
        return new Date(timestamp).toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });
    };

    return (
        <div className="album-selector">
            <div className="album-selector-control">
                <input
                    type="text"
                    value={albumName}
                    onChange={(e) => onAlbumNameChange(e.target.value)}
                    className="album-selector-name-input"
                    placeholder="Album name..."
                    data-testid="album-name-input"
                />
                <button
                    type="button"
                    className="album-selector-toggle"
                    onClick={() => setIsOpen(!isOpen)}
                    aria-label={isOpen ? 'Close album list' : 'Open album list'}
                    aria-expanded={isOpen}
                    title={isOpen ? 'Close album list' : 'Open album list'}
                >
                    <ChevronDownIcon
                        width="12"
                        height="12"
                        style={{ transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}
                    />
                </button>
            </div>

            {isOpen && (
                <div className="album-selector-dropdown">
                    <div className="album-selector-header">
                        <span>Albums</span>
                        <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setIsCreating(true)}
                        >
                            <PlusIcon width="14" height="14" />
                            New
                        </button>
                    </div>

                    {isCreating && (
                        <div className="album-create-form">
                            <input
                                type="text"
                                className="album-name-input"
                                placeholder="Album name..."
                                value={newAlbumName}
                                onChange={(e) => setNewAlbumName(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleCreate();
                                    if (e.key === 'Escape') setIsCreating(false);
                                }}
                                autoFocus
                            />
                            <button className="btn btn-primary btn-sm" onClick={handleCreate}>
                                Create
                            </button>
                            <button className="btn btn-ghost btn-sm" onClick={() => setIsCreating(false)}>
                                Cancel
                            </button>
                        </div>
                    )}

                    <div className="album-list">
                        {albums.length === 0 ? (
                            <div className="album-list-empty">
                                No albums yet. Create one to get started.
                            </div>
                        ) : (
                            albums.map((album) => (
                                <div
                                    key={album.id}
                                    className={`album-list-item ${album.id === currentAlbumId ? 'active' : ''}`}
                                    data-testid="album-list-item"
                                    onClick={() => {
                                        onSelectAlbum(album.id);
                                        setIsOpen(false);
                                    }}
                                >
                                    <div className="album-list-item-info">
                                        <span className="album-list-item-name">{getName(album)}</span>
                                        <span className="album-list-item-date">
                                            {formatDate(album.lastModified)}
                                        </span>
                                    </div>
                                    <SyncStatus albumId={album.id} isCompact />
                                    <button
                                        type="button"
                                        className="album-list-item-delete"
                                        onClick={(e) => handleDelete(album.id, getName(album), e)}
                                        title="Delete album"
                                        aria-label={`Delete ${getName(album)}`}
                                        data-testid="delete-album-button"
                                    >
                                        <TrashIcon width="14" height="14" />
                                    </button>
                                </div>
                            ))
                        )}
                    </div>

                    <div className="album-selector-footer">
                        {transferMessage && (
                            <p className="album-selector-message" role="alert" data-testid="album-transfer-message">
                                {transferMessage}
                            </p>
                        )}
                        <div className="album-selector-actions">
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => importInputRef.current?.click()}
                                disabled={transfer !== null}
                                title="Import an album file"
                                data-testid="import-album-file-button"
                            >
                                {transfer === 'import' ? 'Importing...' : 'Import album'}
                            </button>
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={handleExport}
                                disabled={transfer !== null}
                                title="Download this album and its photos as one file"
                                data-testid="export-album-file-button"
                            >
                                {transfer === 'export' ? 'Exporting...' : 'Export album'}
                            </button>
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => setIsTrashOpen(true)}
                                title="Restore deleted albums"
                                data-testid="open-trash"
                            >
                                Trash
                            </button>
                        </div>
                        <input
                            ref={importInputRef}
                            type="file"
                            accept=".zip,.json,application/zip,application/json"
                            onChange={handleImportFile}
                            style={{ display: 'none' }}
                            data-testid="import-album-file-input"
                        />
                    </div>
                </div>
            )}
            {isTrashOpen && <TrashDialog onClose={closeTrash} />}
        </div>
    );
};
