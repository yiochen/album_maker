import { useEffect, useState } from 'react';
import { areFontsLoaded, loadFonts } from '../utils/fontLoader';
import { getFamilyFaces, isLargeFont } from '../utils/fonts';
import type { FontFamily } from '../utils/fonts';

/** Loads a Chinese font that was just picked, and tells how that goes: it can take a while on a phone. Null once it is there. */
export function useLargeFontLoading(font: FontFamily): 'loading' | 'failed' | null {
    const [failedId, setFailedId] = useState<string | null>(null);
    const [, setLoadedId] = useState<string | null>(null);
    const isMissing = isLargeFont(font) && !areFontsLoaded(getFamilyFaces(font));

    useEffect(() => {
        if (!isMissing) return;
        let isCurrent = true;
        loadFonts(getFamilyFaces(font)).then(
            () => {
                if (!isCurrent) return;
                setFailedId(null);
                setLoadedId(font.id);
            },
            (error) => {
                console.error('Failed to load a font:', error);
                if (isCurrent) setFailedId(font.id);
            },
        );
        return () => {
            isCurrent = false;
        };
    }, [font, isMissing]);

    if (!isMissing) return null;
    return failedId === font.id ? 'failed' : 'loading';
}
