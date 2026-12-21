import React, { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlbumSelector } from '../../components/AlbumSelector';
import { PlusIcon } from '../../components/icons/PlusIcon';
import { ShareIcon } from '../../components/icons/ShareIcon';
import { useAlbumLifecycle } from '../../hooks/useAlbumLifecycle';
import { useAddSpreads, useAlbum, useHasRoomForSpread, useSetName } from '../../states/albumStore';
import { useSetSelectedPageSide } from '../../states/uiStore';
import { HistoryButtons } from '../components/HistoryButtons';
import { SpreadActionSheet } from './SpreadActionSheet';
import { SpreadCard } from './SpreadCard';

/** Home screen on phones: every spread at a glance. */
export const StoryboardPage: React.FC = () => {
    const album = useAlbum();
    const navigate = useNavigate();
    const setName = useSetName();
    const addSpreads = useAddSpreads();
    const hasRoom = useHasRoomForSpread();
    const setSelectedPageSide = useSetSelectedPageSide();
    const lifecycle = useAlbumLifecycle();
    const [actionSpreadId, setActionSpreadId] = useState<string | null>(null);

    const openSpread = useCallback((spreadId: string) => {
        setSelectedPageSide('left');
        navigate(`/m/spread/${spreadId}`);
    }, [navigate, setSelectedPageSide]);
    const closeActions = useCallback(() => setActionSpreadId(null), []);

    if (!album) return null;
    const { pageWidth, pageHeight, unit } = album.settings;

    return (
        <div className="m-screen" data-testid="mobile-storyboard">
            <header className="m-header">
                <AlbumSelector
                    currentAlbumId={album.id}
                    albumName={album.name}
                    onAlbumNameChange={setName}
                    onSelectAlbum={lifecycle.handleSelectAlbum}
                    onCreateAlbum={lifecycle.handleCreateAlbum}
                    onDeleteAlbum={lifecycle.handleDeleteAlbum}
                    onImportAlbum={lifecycle.handleImportAlbum}
                    onExportAlbum={lifecycle.handleExportAlbum}
                />
                <HistoryButtons />
                <button
                    type="button"
                    className="m-icon-button"
                    onClick={() => navigate('/export')}
                    aria-label="Export pages"
                    data-testid="mobile-export"
                >
                    <ShareIcon width="20" height="20" />
                </button>
            </header>
            <main className="m-scroll">
                <p className="m-album-info" data-testid="mobile-album-info">
                    {pageWidth} × {pageHeight} {unit} · {album.spreads.length * 2} pages
                </p>
                <ul className="m-storyboard">
                    {album.spreads.map((spread, index) => (
                        <SpreadCard
                            key={spread.id}
                            albumId={album.id}
                            spread={spread}
                            index={index}
                            aspectRatio={(pageWidth * 2) / pageHeight}
                            onOpen={() => openSpread(spread.id)}
                            onShowActions={() => setActionSpreadId(spread.id)}
                        />
                    ))}
                    <li>
                        <button
                            type="button"
                            className="m-new-spread"
                            style={{ aspectRatio: (pageWidth * 2) / pageHeight }}
                            disabled={!hasRoom}
                            onClick={() => addSpreads(1)}
                            data-testid="mobile-new-spread"
                        >
                            <PlusIcon width="20" height="20" />
                            New spread
                        </button>
                    </li>
                </ul>
            </main>
            {actionSpreadId && (
                <SpreadActionSheet
                    spreadId={actionSpreadId}
                    onOpen={() => openSpread(actionSpreadId)}
                    onClose={closeActions}
                />
            )}
        </div>
    );
};
