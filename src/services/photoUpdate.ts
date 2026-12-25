import { useAlbumStore } from '../states/albumStore';
import { addNotice } from '../states/syncStore';
import { waitForRelease } from './sync/editHold';

type Photos = Parameters<ReturnType<typeof useAlbumStore.getState>['updatePlacedPhotos']>[0];

/**
 * After an import, brings photos that are already on pages up to date, for example when they were
 * edited in Google Photos since. Does nothing if another album is open by now.
 */
export async function updatePlacedPhotos(albumId: string, sourceName: string, photos: Photos): Promise<void> {
    // Not in the middle of a drag or while text is being typed.
    await waitForRelease();
    const { album, updatePlacedPhotos: update } = useAlbumStore.getState();
    if (album?.id !== albumId) return;
    const count = update(photos);
    if (count === 0) return;
    addNotice(`${count === 1 ? '1 photo on your pages was' : `${count} photos on your pages were`} updated from ${sourceName}. `
        + 'Use Undo to get the old version back.');
}
