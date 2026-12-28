import React from 'react';
import { usePhotoDates } from '../../hooks/usePhotoDates';
import { isServerConfigured } from '../../services/sync/supabaseClient';
import { useHasComments, useOpenCommentCount } from '../../states/commentStore';
import { useAccount } from '../../states/syncStore';
import type { Album } from '../../types';
import { getColorTheme } from '../../utils/colorThemes';
import { getPageLimit } from '../../utils/pageLimit';
import { BottomSheet } from '../components/BottomSheet';

interface AlbumMenuSheetProps {
    album: Album;
    onShare: () => void;
    onShowComments: () => void;
    onExport: () => void;
    onChangeSize: () => void;
    onChangeLimit: () => void;
    onChangeTheme: () => void;
    onShowAccount: () => void;
    onClose: () => void;
}

/** Everything about the album as a whole, and the account. Choices that open something close the menu first. */
export const AlbumMenuSheet: React.FC<AlbumMenuSheetProps> = ({
    album,
    onShare,
    onShowComments,
    onExport,
    onChangeSize,
    onChangeLimit,
    onChangeTheme,
    onShowAccount,
    onClose,
}) => {
    const account = useAccount();
    const photoDates = usePhotoDates();
    const hasComments = useHasComments();
    const openCommentCount = useOpenCommentCount();
    const { pageWidth, pageHeight, unit } = album.settings;
    const closeAnd = (action: () => void) => () => {
        onClose();
        action();
    };

    return (
        <BottomSheet title="Menu" subtitle={`${album.name} · ${album.spreads.length * 2} pages`} onClose={onClose} testId="mobile-menu-sheet">
            <section className="m-menu-group" aria-label="Share and print">
                <h3>Share and print</h3>
                {isServerConfigured && (
                    <button type="button" onClick={closeAnd(onShare)} data-testid="mobile-share">
                        Share a view-only link
                    </button>
                )}
                {hasComments && (
                    <button type="button" onClick={closeAnd(onShowComments)} data-testid="mobile-comments">
                        Comments
                        <span>{openCommentCount} open</span>
                    </button>
                )}
                <button type="button" onClick={closeAnd(onExport)} data-testid="mobile-export">
                    Export for printing
                </button>
            </section>
            <section className="m-menu-group" aria-label="Album">
                <h3>Album</h3>
                <button type="button" onClick={closeAnd(onChangeSize)} data-testid="mobile-album-info">
                    Page size
                    <span>{pageWidth} × {pageHeight} {unit}</span>
                </button>
                <button type="button" onClick={closeAnd(onChangeLimit)} data-testid="mobile-page-limit">
                    Page limit
                    <span>{getPageLimit(album.settings)} pages</span>
                </button>
                <button type="button" onClick={closeAnd(onChangeTheme)} data-testid="mobile-color-theme">
                    Color theme
                    <span>{getColorTheme(album.settings.colorTheme)?.name ?? 'Original'}</span>
                </button>
                <button
                    type="button"
                    role="switch"
                    aria-checked={photoDates.isOn}
                    onClick={() => photoDates.setIsOn(!photoDates.isOn)}
                    data-testid="mobile-photo-dates"
                >
                    Print the date on photos
                    <span>{photoDates.isOn ? 'On' : 'Off'}</span>
                </button>
                {photoDates.isOn && photoDates.undatedHint && (
                    <p className="m-hint" data-testid="mobile-photo-dates-hint">{photoDates.undatedHint}</p>
                )}
            </section>
            {isServerConfigured && (
                <section className="m-menu-group" aria-label="Account">
                    <h3>Account</h3>
                    <button type="button" onClick={closeAnd(onShowAccount)} data-testid="mobile-account">
                        {account ? 'Sync and sign out' : 'Sign in and sync'}
                        <span>{account?.email}</span>
                    </button>
                </section>
            )}
        </BottomSheet>
    );
};
