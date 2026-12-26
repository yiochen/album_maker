import React, { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AccountPanel } from '../../components/AccountPanel';
import { AlbumSelector } from '../../components/AlbumSelector';
import { ShareDialog } from '../../components/ShareDialog';
import { SyncStatus } from '../../components/SyncStatus';
import { PlusIcon } from '../../components/icons/PlusIcon';
import { ShareIcon } from '../../components/icons/ShareIcon';
import { useAlbumLifecycle } from '../../hooks/useAlbumLifecycle';
import { isServerConfigured } from '../../services/sync/supabaseClient';
import { getPhotosOnSide, type PageSide } from '../../services/templateLayout';
import { useAddSpreads, useAlbum, useAlbumStore, useHasRoomForSpread, useSetName } from '../../states/albumStore';
import { useSetSelectedPageSide } from '../../states/uiStore';
import { BottomSheet } from '../components/BottomSheet';
import { HistoryButtons } from '../components/HistoryButtons';
import { MoreIcon } from '../components/icons';
import type { SpreadPageState } from '../spread/SpreadPage';
import { usePhotoDates } from '../../hooks/usePhotoDates';
import { PageSizeSheet } from './PageSizeSheet';
import { SpreadActionSheet } from './SpreadActionSheet';
import { SpreadCard } from './SpreadCard';
import { showToast } from '../toastStore';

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
    /** Opens the first page without photos, adding a spread if every page has some. */
    const startFromPhotos = () => {
        const open = (spreadId: string, side: PageSide) => {
            setSelectedPageSide(side);
            navigate(`/m/spread/${spreadId}`, { state: { openPhotos: true } satisfies SpreadPageState });
        };
        for (const spread of album?.spreads ?? []) {
            for (const side of ['left', 'right'] as const) {
                if (getPhotosOnSide(spread.elements, side).length === 0) {
                    open(spread.id, side);
                    return;
                }
            }
        }
        if (!hasRoom) {
            showToast('Every page has photos and the album is at its page limit');
            return;
        }
        addSpreads(1);
        const added = useAlbumStore.getState().album?.spreads.at(-1);
        if (added) open(added.id, 'left');
    };
    const photoDates = usePhotoDates();
    const [isSizeOpen, setIsSizeOpen] = useState(false);
    const [isShareOpen, setIsShareOpen] = useState(false);
    const closeShare = useCallback(() => setIsShareOpen(false), []);
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const closeMenu = useCallback(() => setIsMenuOpen(false), []);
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
                <SyncStatus albumId={album.id} isCompact />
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
                {isServerConfigured && (
                    <button
                        type="button"
                        className="m-icon-button"
                        onClick={() => setIsMenuOpen(true)}
                        aria-label="Account"
                        data-testid="mobile-menu"
                    >
                        <MoreIcon />
                    </button>
                )}
            </header>
            <main className="m-scroll">
                <button type="button" className="m-start" onClick={startFromPhotos} data-testid="mobile-start-from-photos">
                    <span>
                        <strong>Start from photos</strong>
                        <small>Pick a few and get a finished page</small>
                    </span>
                    <span className="m-button">Pick</span>
                </button>
                <button
                    type="button"
                    className="m-album-info"
                    onClick={() => setIsSizeOpen(true)}
                    data-testid="mobile-album-info"
                >
                    {pageWidth} × {pageHeight} {unit} · {album.spreads.length * 2} pages
                    <span>Change size</span>
                </button>
                <button
                    type="button"
                    role="switch"
                    aria-checked={photoDates.isOn}
                    className="m-album-info"
                    onClick={() => photoDates.setIsOn(!photoDates.isOn)}
                    data-testid="mobile-photo-dates"
                >
                    Print the date on photos
                    <span>{photoDates.isOn ? 'On' : 'Off'}</span>
                </button>
                {photoDates.isOn && photoDates.undatedHint && (
                    <p className="m-hint" data-testid="mobile-photo-dates-hint">{photoDates.undatedHint}</p>
                )}
                {isServerConfigured && (
                    <button type="button" className="m-album-info" onClick={() => setIsShareOpen(true)} data-testid="mobile-share">
                        Show the album to someone
                        <span>Share link</span>
                    </button>
                )}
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
            {isSizeOpen && (
                <PageSizeSheet
                    settings={album.settings}
                    elements={album.spreads.flatMap((spread) => spread.elements)}
                    onClose={() => setIsSizeOpen(false)}
                />
            )}
            {isShareOpen && <ShareDialog albumId={album.id} albumName={album.name} onClose={closeShare} />}
            {isMenuOpen && (
                <BottomSheet title="Account" onClose={closeMenu} testId="mobile-account-sheet">
                    <AccountPanel />
                </BottomSheet>
            )}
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
