import React, { useMemo, useRef, useState } from 'react';
import { MAX_PHOTOS_PER_PAGE } from '../../services/layoutChoices';
import { getDefaultSplit, MAX_SPLIT_PAGES, splitPage, type PageSplit } from '../../services/pageArrangement';
import { getPhotosOnSide } from '../../services/templateLayout';
import { hasRoomForSpreads, useAlbumStore } from '../../states/albumStore';
import type { AlbumSettings, ImagePageElement } from '../../types';
import { extractPages, replacePages } from '../../utils/albumPages';
import { assetUrl } from '../../utils/assets';
import { BottomSheet } from '../components/BottomSheet';

interface SplitSheetProps {
    /** 0-based. */
    pageIndex: number;
    settings: AlbumSettings;
    onSplit: (split: PageSplit) => void;
    onClose: () => void;
}

/** Where a photo would land: in a group, before the photo that is there now at `index`. */
interface Target {
    group: number;
    index: number;
}

interface Drag {
    photo: ImagePageElement;
    /** Of the finger, on the screen. */
    x: number;
    y: number;
    target: Target | null;
}

function divide(photos: ImagePageElement[]): ImagePageElement[][] {
    let start = 0;
    const groups = getDefaultSplit(photos.length).map((count) => photos.slice(start, start += count));
    return Array.from({ length: MAX_SPLIT_PAGES }, (_, index) => groups[index] ?? []);
}

function findTarget(x: number, y: number): Target | null {
    const under = document.elementFromPoint(x, y);
    const group = under?.closest<HTMLElement>('[data-split-group]');
    if (!group) return null;
    const photos = [...group.querySelectorAll('[data-split-photo]')];
    const photo = under?.closest('[data-split-photo]');
    const found = photo ? photos.indexOf(photo) : -1;
    let index = photos.length;
    if (photo && found !== -1) {
        const { left, width } = photo.getBoundingClientRect();
        index = x > left + width / 2 ? found + 1 : found;
    }
    return { group: Number(group.dataset.splitGroup), index };
}

function move(groups: ImagePageElement[][], photo: ImagePageElement, { group, index }: Target): ImagePageElement[][] {
    return groups.map((photos, groupIndex) => {
        const isOther = (other: ImagePageElement) => other.id !== photo.id;
        if (groupIndex !== group) return photos.filter(isOther);
        return [...photos.slice(0, index).filter(isOther), photo, ...photos.slice(index).filter(isOther)];
    });
}

/** Photos of a page, to drag between the pages that it is split into. Pages left empty are not made. */
export const SplitSheet: React.FC<SplitSheetProps> = ({ pageIndex, settings, onSplit, onClose }) => {
    const album = useAlbumStore((state) => state.album);
    const page = useMemo(() => extractPages(album?.spreads ?? [])[pageIndex], [album?.spreads, pageIndex]);
    const photos = useMemo(() => (page ? getPhotosOnSide(page.elements, page.side) : []), [page]);
    const [groups, setGroups] = useState(() => divide(photos));
    const [drag, setDrag] = useState<Drag | null>(null);
    const pointerRef = useRef<number | null>(null);
    const used = useMemo(() => groups.filter((group) => group.length > 0), [groups]);
    const split = useMemo(() => page && splitPage(page, used, settings), [page, settings, used]);
    if (!album || !page) return null;

    const hasRoom = !!split && hasRoomForSpreads(album, replacePages(album.spreads, pageIndex, 1, split.map(({ elements }, index) => ({
        id: index === 0 ? page.id : `${page.id}-${index}`, side: page.side, elements,
    }))));

    const startDrag = (e: React.PointerEvent, photo: ImagePageElement) => {
        // A second finger must not take over.
        if (pointerRef.current !== null || e.button !== 0) return;
        pointerRef.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ photo, x: e.clientX, y: e.clientY, target: null });
    };
    const moveDrag = (e: React.PointerEvent) => {
        if (e.pointerId !== pointerRef.current) return;
        const { clientX: x, clientY: y } = e;
        setDrag((current) => current && { ...current, x, y, target: findTarget(x, y) });
    };
    const endDrag = (e: React.PointerEvent, isDropped: boolean) => {
        if (e.pointerId !== pointerRef.current) return;
        pointerRef.current = null;
        const target = isDropped && drag ? findTarget(e.clientX, e.clientY) : null;
        if (drag && target) setGroups(move(groups, drag.photo, target));
        setDrag(null);
    };

    return (
        <>
            <BottomSheet
                title={`Split page ${pageIndex + 1}`}
                subtitle="Drag photos to the page they should go to"
                onClose={onClose}
                closeLabel="Cancel"
                footer={(
                    <>
                        {!split && <p className="m-hint">A page holds up to {MAX_PHOTOS_PER_PAGE} photos.</p>}
                        {split && !hasRoom && <p className="m-hint">This album is at its page limit. You can change it in the menu of the album.</p>}
                        <button
                            type="button"
                            className="m-button"
                            disabled={!split || !hasRoom || used.length < 2}
                            onClick={() => {
                                if (!split) return;
                                onClose();
                                onSplit(split);
                            }}
                            data-testid="mobile-split-apply"
                        >
                            {used.length < 2 ? 'Use at least two pages' : `Split into ${used.length} pages`}
                        </button>
                    </>
                )}
                testId="mobile-split-sheet"
            >
                <div className="m-split-groups">
                    {groups.map((group, index) => {
                        const pageNumber = pageIndex + 1 + groups.slice(0, index).filter(({ length }) => length > 0).length;
                        const isTarget = drag?.target?.group === index;
                        return (
                            <section
                                key={index}
                                className={`${group.length === 0 ? 'empty' : ''}${isTarget ? ' target' : ''}`}
                                data-split-group={index}
                                data-testid="mobile-split-group"
                            >
                                <h3>{group.length === 0 ? 'Not used' : `Page ${pageNumber}`}</h3>
                                <div className="m-split-photos">
                                    {group.map((photo) => (
                                        <div
                                            key={photo.id}
                                            role="img"
                                            aria-label={`Photo ${photos.findIndex(({ id }) => id === photo.id) + 1}`}
                                            className={photo.id === drag?.photo.id ? 'dragged' : ''}
                                            data-split-photo={photo.id}
                                            onPointerDown={(e) => startDrag(e, photo)}
                                            onPointerMove={moveDrag}
                                            onPointerUp={(e) => endDrag(e, true)}
                                            onPointerCancel={(e) => endDrag(e, false)}
                                            onContextMenu={(e) => e.preventDefault()}
                                            data-testid="mobile-split-photo"
                                        >
                                            {photo.content.assetId && <img src={assetUrl(photo.content.assetId, 'thumb')} alt="" draggable={false} />}
                                        </div>
                                    ))}
                                    {group.length === 0 && <p>Drop photos here</p>}
                                </div>
                            </section>
                        );
                    })}
                </div>
                <p className="m-hint">Empty ones are left out. You can change the layout of each page afterwards, or split it again.</p>
            </BottomSheet>
            {drag?.photo.content.assetId && (
                <img className="m-split-ghost" src={assetUrl(drag.photo.content.assetId, 'thumb')} alt="" style={{ left: drag.x, top: drag.y }} />
            )}
        </>
    );
};
