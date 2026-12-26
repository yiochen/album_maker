import { hasRoomForPage, hasRoomForSpread, useAddSpreads, useAlbumStore, useDeletePages, useDeleteSpread, useInsertBlankPage, useUndo } from '../../states/albumStore';
import { countFittedElements } from '../../utils/albumPages';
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

/** Adds and deletes pages and spreads around the open one, and goes to the result. */
export const usePageActions = (position: PagePosition, goTo: (position: PagePosition) => void) => {
    const addSpreads = useAddSpreads();
    const insertBlankPage = useInsertBlankPage();
    const deletePages = useDeletePages();
    const deleteSpread = useDeleteSpread();
    const undo = useUndo();

    /** Tells what happened, with an Undo that comes back to this page. */
    const run = (change: () => void, message: string, getTarget: () => PagePosition) => {
        const before = getAlbum()?.spreads ?? [];
        change();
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

    return { insert, deletePage, deleteOpenSpread };
};
