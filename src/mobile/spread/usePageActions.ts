import { addPhotoToPage, createPhotoPage, finishSplit, type PageSplit } from '../../services/pageArrangement';
import { hasRoomForPage, hasRoomForSpread, useAddSpreads, useAlbumStore, useChangePages, useDeletePages, useDeleteSpread, useInsertBlankPage, useUndo, useUpdateSpread } from '../../states/albumStore';
import type { PoolImage } from '../../types';
import { countFittedElements, extractPages, replacePages, swapPages, swapSpreads, type LogicalPage } from '../../utils/albumPages';
import { showToast } from '../toastStore';
import type { Insertion, PagePosition } from './viewLayout';

const getAlbum = () => useAlbumStore.getState().album;

export function hasRoomFor({ kind, index }: Insertion): boolean {
    const album = getAlbum();
    return !!album && (kind === 'page' ? hasRoomForPage(album, index) : hasRoomForSpread(album));
}

const toPosition = (pageIndex: number): PagePosition => (
    { spreadIndex: Math.floor(pageIndex / 2), side: pageIndex % 2 === 0 ? 'left' : 'right' }
);

/** Where to put a photo: on a page, or on a new page or spread next to it. */
export type PhotoPlace = 'page' | 'page-before' | 'page-after' | 'spread-before' | 'spread-after';

/** Adds, moves, splits and deletes pages and spreads around the open one, and goes to the result. */
export const usePageActions = (position: PagePosition, goTo: (position: PagePosition) => void) => {
    const addSpreads = useAddSpreads();
    const insertBlankPage = useInsertBlankPage();
    const deletePages = useDeletePages();
    const deleteSpread = useDeleteSpread();
    const changePages = useChangePages();
    const updateSpread = useUpdateSpread();
    const undo = useUndo();

    /** Tells what happened, with an Undo that comes back to this page. */
    const run = (change: () => void, message: string, getTarget: () => PagePosition) => {
        const before = getAlbum()?.spreads ?? [];
        change();
        // There was no room, or nothing to change.
        if (getAlbum()?.spreads === before) return;
        const fittedCount = countFittedElements(before, getAlbum()?.spreads ?? []);
        goTo(getTarget());
        const note = fittedCount > 0 ? `. ${fittedCount} item${fittedCount === 1 ? '' : 's'} across two pages now fit${fittedCount === 1 ? 's' : ''} on one` : '';
        showToast(message + note, {
            label: 'Undo',
            run: () => {
                undo();
                goTo(position);
            },
        });
    };

    const insert = (insertion: Insertion) => {
        const { kind, index } = insertion;
        if (!hasRoomFor(insertion)) return;
        if (kind === 'spread') run(() => addSpreads(1, index), 'Spread added', () => ({ spreadIndex: index, side: 'left' }));
        else run(() => insertBlankPage(index), `Page ${index + 1} added`, () => toPosition(index));
    };

    const deletePage = (pageIndex: number) => {
        run(() => deletePages([pageIndex + 1]), `Page ${pageIndex + 1} deleted`, () => (
            toPosition(Math.min(pageIndex, (getAlbum()?.spreads.length ?? 1) * 2 - 1))
        ));
    };

    const deleteOpenSpread = () => {
        const { spreadIndex } = position;
        const spread = getAlbum()?.spreads[spreadIndex];
        if (!spread) return;
        run(() => deleteSpread(spread.id), `Spread ${spreadIndex + 1} deleted`, () => (
            { spreadIndex: Math.min(spreadIndex, (getAlbum()?.spreads.length ?? 1) - 1), side: 'left' }
        ));
    };

    const swapPage = (first: number, second: number) => {
        const spreads = getAlbum()?.spreads ?? [];
        run(() => changePages(swapPages(spreads, first, second)), `Pages ${first + 1} and ${second + 1} swapped`, () => toPosition(second));
    };

    const swapSpread = (first: number, second: number) => {
        const spreads = getAlbum()?.spreads ?? [];
        run(() => changePages(swapSpreads(spreads, first, second)), `Spreads ${first + 1} and ${second + 1} swapped`, () => (
            { spreadIndex: second, side: position.side }
        ));
    };

    const splitPage = async (pageIndex: number, split: PageSplit) => {
        const album = getAlbum();
        const page = album && extractPages(album.spreads)[pageIndex];
        if (!page) return;
        const pages = await finishSplit(page, split, album.settings);
        // Changed while the text was measured.
        if (getAlbum()?.spreads !== album.spreads) return;
        run(() => changePages(replacePages(album.spreads, pageIndex, 1, pages)), `Page ${pageIndex + 1} split into ${pages.length}`, () => toPosition(pageIndex));
    };

    const placePhoto = async (photo: PoolImage, place: PhotoPlace, pageIndex: number) => {
        const album = getAlbum();
        if (!album) return;
        const { spreads, settings, imagePool } = album;
        const { spreadIndex, side } = toPosition(pageIndex);
        const spread = spreads[spreadIndex];
        if (place === 'page') {
            const elements = await addPhotoToPage(spread.elements, side, photo, imagePool, settings);
            if (!elements || getAlbum()?.spreads !== spreads) return;
            run(() => updateSpread(spread.id, { elements }), `Photo added to page ${pageIndex + 1}`, () => toPosition(pageIndex));
            return;
        }
        const isSpread = place === 'spread-before' || place === 'spread-after';
        const index = {
            'page-before': pageIndex,
            'page-after': pageIndex + 1,
            'spread-before': spreadIndex * 2,
            'spread-after': spreadIndex * 2 + 2,
        }[place];
        const { background } = extractPages([spread])[side === 'left' ? 0 : 1];
        const pages: LogicalPage[] = [createPhotoPage(photo, settings, background)];
        if (isSpread) pages.push({ id: crypto.randomUUID(), elements: [], side: 'right', background });
        run(() => changePages(replacePages(spreads, index, 0, pages)), `Photo added on ${isSpread ? 'a new spread' : `new page ${index + 1}`}`, () => toPosition(index));
    };

    return { insert, deletePage, deleteOpenSpread, swapPage, swapSpread, splitPage, placePhoto };
};
