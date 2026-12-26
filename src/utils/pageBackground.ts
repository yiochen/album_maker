import type { Spread } from '../types';

export const DEFAULT_PAGE_BACKGROUND = '#ffffff';

type SpreadBackground = Pick<Spread, 'background' | 'rightBackground'>;

const withoutPlain = (background: string | undefined): string | null => (
    background && background.toLowerCase() !== DEFAULT_PAGE_BACKGROUND ? background : null
);

/** The chosen background of each page, or null for plain paper, which is not painted. */
export function getPageBackgrounds({ background, rightBackground }: SpreadBackground): { left: string | null; right: string | null } {
    return { left: withoutPlain(background), right: withoutPlain(rightBackground ?? background) };
}
