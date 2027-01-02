import React, { useState } from 'react';
import { useAlbum } from '../../states/albumStore';
import { useImageVersion } from '../../states/syncStore';
import { scrollToMiddle } from '../../utils/scrollToMiddle';
import { BottomSheet } from './BottomSheet';

interface SwapSheetProps {
    spreadIndex: number;
    /** The page to swap. Without it, only whole spreads can be swapped. */
    pageIndex?: number;
    onSwapPages: (first: number, second: number) => void;
    onSwapSpreads: (first: number, second: number) => void;
    onClose: () => void;
}

const showInMiddle = (element: HTMLElement | null) => {
    if (element) scrollToMiddle(element);
};

/** All pages of the album, to tap the one that trades places with this page or spread. */
export const SwapSheet: React.FC<SwapSheetProps> = ({ spreadIndex, pageIndex, onSwapPages, onSwapSpreads, onClose }) => {
    const album = useAlbum();
    const imageVersion = useImageVersion();
    const [isPageSwap, setIsPageSwap] = useState(pageIndex !== undefined);
    if (!album) return null;
    const { spreads, settings } = album;

    return (
        <BottomSheet
            title={isPageSwap ? `Swap page ${pageIndex! + 1} with…` : `Swap spread ${spreadIndex + 1} with…`}
            subtitle={`Tap the ${isPageSwap ? 'page' : 'spread'} that should trade places with it`}
            onClose={onClose}
            closeLabel="Cancel"
            testId="mobile-swap-sheet"
        >
            {pageIndex !== undefined && (
                <div className="m-chips">
                    {[true, false].map((isPage) => (
                        <button
                            key={String(isPage)}
                            type="button"
                            className={`m-chip${isPage === isPageSwap ? ' active' : ''}`}
                            aria-pressed={isPage === isPageSwap}
                            onClick={() => setIsPageSwap(isPage)}
                            data-testid={isPage ? 'mobile-swap-by-page' : 'mobile-swap-by-spread'}
                        >
                            {isPage ? 'This page' : 'The whole spread'}
                        </button>
                    ))}
                </div>
            )}
            <ul className="m-swap-grid">
                {spreads.map((spread, index) => {
                    const pages = [index * 2, index * 2 + 1];
                    return (
                        <li key={spread.id} ref={index === spreadIndex ? showInMiddle : undefined}>
                            <div className="m-swap-spread" style={{ aspectRatio: (settings.pageWidth * 2) / settings.pageHeight }}>
                                <img
                                    key={imageVersion}
                                    src={`/__local__/spreadThumbnails/${album.id}/${spread.id}/${spread.versionId}`}
                                    alt=""
                                    loading="lazy"
                                    draggable={false}
                                />
                                {isPageSwap ? pages.map((page) => (
                                    <button
                                        key={page}
                                        type="button"
                                        className={page === pageIndex ? 'current' : ''}
                                        disabled={page === pageIndex}
                                        aria-label={`Page ${page + 1}`}
                                        onClick={() => {
                                            onClose();
                                            onSwapPages(pageIndex!, page);
                                        }}
                                        data-testid={`mobile-swap-page-${page + 1}`}
                                    />
                                )) : (
                                    <button
                                        type="button"
                                        className={index === spreadIndex ? 'current' : ''}
                                        disabled={index === spreadIndex}
                                        aria-label={`Spread ${index + 1}`}
                                        onClick={() => {
                                            onClose();
                                            onSwapSpreads(spreadIndex, index);
                                        }}
                                        data-testid={`mobile-swap-spread-${index + 1}`}
                                    />
                                )}
                            </div>
                            <p>{isPageSwap ? pages.map((page) => <span key={page}>{page + 1}</span>) : <span>Spread {index + 1}</span>}</p>
                        </li>
                    );
                })}
            </ul>
        </BottomSheet>
    );
};
