import { useCallback } from 'react';
import { useAlbumSettings, useAlbumStore, useSetSettings } from '../states/albumStore';
import { getRecoloredElements } from '../utils/colorThemes';

/** The colors of the album's designed layouts. Undefined: every layout has its own. */
export const useColorTheme = () => {
    const themeId = useAlbumSettings()?.colorTheme;
    const setSettings = useSetSettings();
    const setThemeId = useCallback((colorTheme: string | undefined) => {
        const album = useAlbumStore.getState().album;
        if (!album || album.settings.colorTheme === colorTheme) return;
        const elements = album.spreads.flatMap((spread) => spread.elements);
        setSettings({ colorTheme }, getRecoloredElements(elements, album.settings.colorTheme, colorTheme));
    }, [setSettings]);
    return { themeId, setThemeId };
};
