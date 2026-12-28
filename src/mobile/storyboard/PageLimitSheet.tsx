import React from 'react';
import { useSetSettings } from '../../states/albumStore';
import type { Album } from '../../types';
import { getPageLimit, HIGHEST_PAGE_LIMIT } from '../../utils/pageLimit';
import { BottomSheet } from '../components/BottomSheet';

const LIMITS = [20, 40, 60, 80, 100, 120, 150, HIGHEST_PAGE_LIMIT];

interface PageLimitSheetProps {
    album: Album;
    onClose: () => void;
}

/** How many pages the album may have. A printer may take fewer than the app does. */
export const PageLimitSheet: React.FC<PageLimitSheetProps> = ({ album, onClose }) => {
    const setSettings = useSetSettings();
    const limit = getPageLimit(album.settings);
    const pageCount = album.spreads.length * 2;
    // The desktop settings take any number.
    const choices = [...new Set([...LIMITS, limit])].sort((a, b) => a - b);

    return (
        <BottomSheet title="Page limit" subtitle={`This album has ${pageCount} pages`} onClose={onClose} testId="mobile-page-limit-sheet">
            <div className="m-page-limits" role="group" aria-label="Most pages in this album">
                {choices.map((choice) => (
                    <button
                        key={choice}
                        type="button"
                        className={`m-chip${choice === limit ? ' active' : ''}`}
                        aria-pressed={choice === limit}
                        disabled={choice < pageCount}
                        onClick={() => {
                            if (choice !== limit) setSettings({ maxPages: choice });
                            onClose();
                        }}
                        data-testid={`mobile-page-limit-${choice}`}
                    >
                        {choice}
                    </button>
                ))}
            </div>
            <p className="m-hint">Lower it if your printer takes fewer pages. It can&apos;t be less than the album has.</p>
        </BottomSheet>
    );
};
