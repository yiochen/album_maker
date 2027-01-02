import React, { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AccountPanel } from '../../components/AccountPanel';
import { AlbumSelector } from '../../components/AlbumSelector';
import { ShareDialog } from '../../components/ShareDialog';
import { SyncStatus } from '../../components/SyncStatus';
import { PlusIcon } from '../../components/icons/PlusIcon';
import { useAlbumLifecycle } from '../../hooks/useAlbumLifecycle';
import { getPhotosOnSide, type PageSide } from '../../services/templateLayout';
import { useAddSpreads, useAlbum, useAlbumStore, useHasRoomForSpread, useSetName } from '../../states/albumStore';
import { useSetSelectedPageSide } from '../../states/uiStore';
import { BottomSheet } from '../components/BottomSheet';
import { CommentsSheet } from '../components/CommentsSheet';
import { HistoryButtons } from '../components/HistoryButtons';
import { MoreIcon } from '../components/icons';
import { SwapSheet } from '../components/SwapSheet';
import type { SpreadPageState } from '../spread/SpreadPage';
import { usePageActions } from '../spread/usePageActions';
import { AlbumMenuSheet } from './AlbumMenuSheet';
import { PageLimitSheet } from './PageLimitSheet';
import { PageSizeSheet } from './PageSizeSheet';
import { SpreadActionSheet } from './SpreadActionSheet';
import { ThemeSheet } from './ThemeSheet';
import { SpreadCard } from './SpreadCard';
import { showToast } from '../toastStore';
import { getPageLimit } from '../../utils/pageLimit';

const stayHere = () => undefined;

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

    const [swapSpreadId, setSwapSpreadId] = useState<string | null>(null);
    const closeSwap = useCallback(() => setSwapSpreadId(null), []);
    const pageActions = usePageActions({ spreadIndex: 0, side: 'left' }, stayHere);

    const openSpread = useCallback((spreadId: string) => {
        setSelectedPageSide('left');
        navigate(`/m/spread/${spreadId}`);
    }, [navigate, setSelectedPageSide]);
    const [isLimitOpen, setIsLimitOpen] = useState(false);
    const closeLimit = useCallback(() => setIsLimitOpen(false), []);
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
            showToast('Every page has photos and the album is at its page limit', { label: 'Change', run: () => setIsLimitOpen(true) });
            return;
        }
        addSpreads(1);
        const added = useAlbumStore.getState().album?.spreads.at(-1);
        if (added) open(added.id, 'left');
    };
    const [isSizeOpen, setIsSizeOpen] = useState(false);
    const [isThemeOpen, setIsThemeOpen] = useState(false);
    const closeTheme = useCallback(() => setIsThemeOpen(false), []);
    const [isShareOpen, setIsShareOpen] = useState(false);
    const closeShare = useCallback(() => setIsShareOpen(false), []);
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const closeMenu = useCallback(() => setIsMenuOpen(false), []);
    const [isAccountOpen, setIsAccountOpen] = useState(false);
    const closeAccount = useCallback(() => setIsAccountOpen(false), []);
    const [areCommentsOpen, setAreCommentsOpen] = useState(false);
    const closeComments = useCallback(() => setAreCommentsOpen(false), []);
    const closeActions = useCallback(() => setActionSpreadId(null), []);

    if (!album) return null;
    const { pageWidth, pageHeight } = album.settings;
    const swapIndex = album.spreads.findIndex(({ id }) => id === swapSpreadId);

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
                    onClick={() => setIsMenuOpen(true)}
                    aria-label="Menu"
                    data-testid="mobile-menu"
                >
                    <MoreIcon />
                </button>
            </header>
            <main className="m-scroll">
                <button type="button" className="m-start" onClick={startFromPhotos} data-testid="mobile-start-from-photos">
                    <span>
                        <strong>Start from photos</strong>
                        <small>Pick a few and get a finished page</small>
                    </span>
                    <span className="m-button">Pick</span>
                </button>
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
                            onClick={() => (hasRoom ? addSpreads(1) : setIsLimitOpen(true))}
                            data-testid="mobile-new-spread"
                        >
                            {hasRoom && <PlusIcon width="20" height="20" />}
                            {hasRoom ? 'New spread' : `Page limit reached (${getPageLimit(album.settings)})`}
                            {!hasRoom && <strong>Change limit</strong>}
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
            {isLimitOpen && <PageLimitSheet album={album} onClose={closeLimit} />}
            {isThemeOpen && <ThemeSheet onClose={closeTheme} />}
            {isShareOpen && <ShareDialog albumId={album.id} albumName={album.name} onClose={closeShare} />}
            {isMenuOpen && (
                <AlbumMenuSheet
                    album={album}
                    onShare={() => setIsShareOpen(true)}
                    onShowComments={() => setAreCommentsOpen(true)}
                    onExport={() => navigate('/export')}
                    onChangeSize={() => setIsSizeOpen(true)}
                    onChangeLimit={() => setIsLimitOpen(true)}
                    onChangeTheme={() => setIsThemeOpen(true)}
                    onShowAccount={() => setIsAccountOpen(true)}
                    onClose={closeMenu}
                />
            )}
            {areCommentsOpen && (
                <CommentsSheet
                    threadKey={null}
                    onOpenThread={(thread) => {
                        const spread = thread && album.spreads[Math.floor(thread.pageIndex / 2)];
                        if (!spread) return;
                        setSelectedPageSide(thread.pageIndex % 2 === 0 ? 'left' : 'right');
                        navigate(`/m/spread/${spread.id}`, { state: { commentThread: thread.key } satisfies SpreadPageState });
                    }}
                    onClose={closeComments}
                />
            )}
            {isAccountOpen && (
                <BottomSheet title="Account" onClose={closeAccount} testId="mobile-account-sheet">
                    <AccountPanel />
                </BottomSheet>
            )}
            {actionSpreadId && (
                <SpreadActionSheet
                    spreadId={actionSpreadId}
                    onOpen={() => openSpread(actionSpreadId)}
                    onSwap={() => setSwapSpreadId(actionSpreadId)}
                    onClose={closeActions}
                />
            )}
            {swapIndex !== -1 && (
                <SwapSheet
                    spreadIndex={swapIndex}
                    onSwapPages={pageActions.swapPage}
                    onSwapSpreads={pageActions.swapSpread}
                    onClose={closeSwap}
                />
            )}
        </div>
    );
};
