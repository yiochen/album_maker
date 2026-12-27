import { useCallback, useRef } from 'react';
import { getShuffledLayout, type ShuffledLayout } from '../services/layoutShuffle';
import type { PageSide } from '../services/templateLayout';
import type { AlbumSettings, Spread } from '../types';
import { getPageId } from '../utils/albumPages';

/** Picks another layout for a page each time, and remembers per page which ones were shown. */
export const useShuffleLayout = () => {
    const seenByPage = useRef(new Map<string, Set<string>>());
    return useCallback((spread: Spread, settings: AlbumSettings, side: PageSide): ShuffledLayout | null => {
        const pageId = getPageId(spread, side);
        const seen = seenByPage.current.get(pageId) ?? new Set<string>();
        const next = getShuffledLayout(spread.elements, settings, side, seen);
        if (!next) return null;
        // Shown before means that all were, so a new round starts.
        seenByPage.current.set(pageId, new Set(seen.has(next.template.id) ? [next.template.id] : [...seen, next.template.id]));
        return next;
    }, []);
};
