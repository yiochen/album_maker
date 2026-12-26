import { useCallback, useMemo } from 'react';
import { useAlbumImagePool, useAlbumSettings, useAlbumSpreads, useSetSettings } from '../states/albumStore';
import { isImageElement, type ImagePageElement } from '../types';
import { photoKey } from '../utils/importedPhotos';
import { getTakenOn } from '../utils/photoDate';

/** The album's option to print the date on photos. */
export const usePhotoDates = () => {
    const isOn = useAlbumSettings()?.showPhotoDates ?? false;
    const spreads = useAlbumSpreads();
    const pool = useAlbumImagePool();
    const setSettings = useSetSettings();

    // Photos placed before the app kept dates get them from the pool.
    const { newlyDated, undatedCount } = useMemo(() => {
        const dates = new Map(pool.map((image) => [photoKey(image), getTakenOn(image)]));
        const undated = spreads.flatMap(({ elements }) => elements).filter(isImageElement)
            .filter(({ content }) => !content.isPlaceholder && !content.takenOn);
        const newlyDated = undated.flatMap((element): ImagePageElement[] => {
            const takenOn = dates.get(photoKey(element.content));
            return takenOn ? [{ ...element, content: { ...element.content, takenOn } }] : [];
        });
        return { newlyDated, undatedCount: undated.length - newlyDated.length };
    }, [pool, spreads]);

    const setIsOn = useCallback((showPhotoDates: boolean) => {
        setSettings({ showPhotoDates }, showPhotoDates ? newlyDated : []);
    }, [newlyDated, setSettings]);

    return {
        isOn,
        setIsOn,
        /** Says how many photos on the pages have no known date, or null if all have one. */
        undatedHint: undatedCount === 0 ? null
            : `${undatedCount === 1 ? '1 photo has' : `${undatedCount} photos have`} no known date, so nothing is printed on ${undatedCount === 1 ? 'it' : 'them'}.`,
    };
};
