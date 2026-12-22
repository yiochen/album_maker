import type { Spread } from '../types';

export const DEFAULT_PAGE_BACKGROUND = '#ffffff';

/** The chosen background of a spread, or null for plain paper, which is not painted. */
export function getPageBackground(spread: Pick<Spread, 'background'>): string | null {
    const { background } = spread;
    return background && background.toLowerCase() !== DEFAULT_PAGE_BACKGROUND ? background : null;
}
