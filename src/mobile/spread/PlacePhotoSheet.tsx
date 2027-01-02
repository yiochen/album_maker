import React, { useMemo, useState } from 'react';
import { hasRoomForPhoto } from '../../services/pageArrangement';
import type { PageSide } from '../../services/templateLayout';
import { hasRoomForSpread, useAlbumImagePool, useAlbumStore, useAlbumSpreads } from '../../states/albumStore';
import type { AlbumSettings, PoolImage } from '../../types';
import { getPhotoPages } from '../../utils/albumPages';
import { assetUrl } from '../../utils/assets';
import { photoKey } from '../../utils/importedPhotos';
import { getTakenAt } from '../../utils/photoDate';
import { findNearbyPhotos } from '../../utils/poolOrder';
import { BottomSheet } from '../components/BottomSheet';
import { PagePreview } from '../components/PagePreview';
import type { PhotoPlace } from './usePageActions';

const PREVIEW_HEIGHT = 130;
/** How many photos to show before and after the one to place. */
const NEIGHBOR_COUNT = 15;
const PAGE_COUNT = 6;

const MINUTE_MS = 60_000;
const UNITS = [
    { ms: 365 * 24 * 60 * MINUTE_MS, name: 'year' },
    { ms: 30 * 24 * 60 * MINUTE_MS, name: 'month' },
    { ms: 24 * 60 * MINUTE_MS, name: 'day' },
    { ms: 60 * MINUTE_MS, name: 'hour' },
    { ms: MINUTE_MS, name: 'minute' },
];

function describeGap(gapMs: number): string {
    const distance = Math.abs(gapMs);
    const unit = UNITS.find(({ ms }) => distance >= ms);
    if (!unit) return 'Same minute';
    const count = Math.round(distance / unit.ms);
    return `${count} ${unit.name}${count === 1 ? '' : 's'} ${gapMs < 0 ? 'earlier' : 'later'}`;
}

interface PlacePhotoSheetProps {
    image: PoolImage;
    settings: AlbumSettings;
    /** 0-based. Offered if no photo from around then is on a page. */
    openPageIndex: number;
    onPlace: (place: PhotoPlace, pageIndex: number) => void;
    onOpenPage: (pageIndex: number) => void;
    onClose: () => void;
}

const centerHorizontally = (element: HTMLElement | null) => {
    const row = element?.parentElement;
    if (element && row) row.scrollLeft = element.offsetLeft - (row.clientWidth - element.offsetWidth) / 2;
};

/** Shows where the photos taken before and after one are in the album, and puts it there. */
export const PlacePhotoSheet: React.FC<PlacePhotoSheetProps> = ({ image, settings, openPageIndex, onPlace, onOpenPage, onClose }) => {
    const pool = useAlbumImagePool();
    const spreads = useAlbumSpreads();
    const photoPages = useMemo(() => getPhotoPages(spreads), [spreads]);
    const nearby = useMemo(() => findNearbyPhotos(image, pool, photoPages), [image, photoPages, pool]);
    const [chosenIndex, setChosenIndex] = useState(nearby.pages[0]?.pageIndex ?? openPageIndex);
    const canAddSpread = useAlbumStore(({ album }) => !!album && hasRoomForSpread(album));

    const pages = nearby.pages.slice(0, PAGE_COUNT);
    // One tapped among the photos can be further away.
    if (!pages.some(({ pageIndex }) => pageIndex === chosenIndex)) {
        pages.push(nearby.pages.find(({ pageIndex }) => pageIndex === chosenIndex) ?? { pageIndex: chosenIndex });
    }
    pages.sort((a, b) => a.pageIndex - b.pageIndex);
    const getSide = (pageIndex: number): PageSide => (pageIndex % 2 === 0 ? 'left' : 'right');
    const getElements = (pageIndex: number) => spreads[Math.floor(pageIndex / 2)]?.elements ?? [];

    const first = Math.max(0, nearby.index - NEIGHBOR_COUNT);
    const neighbors = nearby.ordered.slice(first, nearby.index + NEIGHBOR_COUNT + 1);
    const isFull = !hasRoomForPhoto(getElements(chosenIndex), getSide(chosenIndex));
    const takenAt = getTakenAt(image);
    const previewWidth = PREVIEW_HEIGHT * (settings.pageWidth / settings.pageHeight);
    const pageNumber = chosenIndex + 1;
    const actions: { place: PhotoPlace; label: string; isDisabled: boolean }[] = [
        { place: 'page', label: isFull ? `Page ${pageNumber} is full` : `Add to page ${pageNumber}`, isDisabled: isFull },
        { place: 'page-before', label: `New page before page ${pageNumber}`, isDisabled: !canAddSpread },
        { place: 'page-after', label: `New page after page ${pageNumber}`, isDisabled: !canAddSpread },
        { place: 'spread-before', label: 'New spread before this one', isDisabled: !canAddSpread },
        { place: 'spread-after', label: 'New spread after this one', isDisabled: !canAddSpread },
    ];

    return (
        <BottomSheet
            title="Find a place"
            subtitle={takenAt === undefined
                ? 'Its date is not known. These were added along with it'
                : `Taken ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(takenAt)}`}
            onClose={onClose}
            closeLabel="Cancel"
            testId="mobile-place-sheet"
        >
            <div className="m-neighbors" role="group" aria-label="Photos taken before and after">
                {neighbors.map((neighbor) => {
                    const isThis = neighbor.id === image.id;
                    const onPages = photoPages.get(photoKey(neighbor)) ?? [];
                    return (
                        <button
                            key={neighbor.id}
                            type="button"
                            ref={isThis ? centerHorizontally : undefined}
                            className={isThis ? 'this' : onPages.includes(chosenIndex) ? 'on-page' : ''}
                            disabled={isThis || onPages.length === 0}
                            aria-current={isThis || undefined}
                            aria-label={`${neighbor.filename}${onPages.length > 0 ? `, page ${onPages.map((page) => page + 1).join(', ')}` : ''}`}
                            onClick={() => setChosenIndex(onPages[0])}
                            data-testid="mobile-neighbor"
                        >
                            <img src={assetUrl(neighbor.assetId, 'thumb')} alt="" loading="lazy" draggable={false} />
                            {onPages.length > 0 && <span>p{onPages.map((page) => page + 1).join(', ')}</span>}
                        </button>
                    );
                })}
            </div>
            <h3 className="m-section">{nearby.pages.length > 0 ? 'Pages with photos from around then' : 'None of your photos from around then are on a page yet'}</h3>
            <div className="m-layout-row m-place-pages">
                {pages.map(({ pageIndex, gapMs }) => (
                    <button
                        key={pageIndex}
                        type="button"
                        className={pageIndex === chosenIndex ? 'chosen' : ''}
                        aria-pressed={pageIndex === chosenIndex}
                        onClick={() => setChosenIndex(pageIndex)}
                        data-testid={`mobile-place-page-${pageIndex + 1}`}
                    >
                        <PagePreview
                            settings={settings}
                            elements={getElements(pageIndex)}
                            side={getSide(pageIndex)}
                            width={previewWidth}
                            height={PREVIEW_HEIGHT}
                            imageSize="thumb"
                        />
                        <strong>Page {pageIndex + 1}</strong>
                        {gapMs !== undefined && <small>{describeGap(gapMs)}</small>}
                    </button>
                ))}
            </div>
            <div className="m-action-list">
                {actions.map(({ place, label, isDisabled }) => (
                    <button key={place} type="button" disabled={isDisabled} onClick={() => onPlace(place, chosenIndex)} data-testid={`mobile-place-${place}`}>
                        {label}
                    </button>
                ))}
                <button type="button" onClick={() => onOpenPage(chosenIndex)} data-testid="mobile-place-open">
                    Only show me page {pageNumber}
                </button>
            </div>
            {!canAddSpread && <p className="m-hint">This album is at its page limit. You can change it in the menu of the album.</p>}
        </BottomSheet>
    );
};
