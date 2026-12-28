import type { AlbumSettings } from '../types';

/** What new albums start with, and the most that can be chosen. */
export const HIGHEST_PAGE_LIMIT = 200;

export const getPageLimit = (settings: Pick<AlbumSettings, 'maxPages'> | undefined): number => settings?.maxPages ?? HIGHEST_PAGE_LIMIT;

export const getSpreadLimit = (settings: Pick<AlbumSettings, 'maxPages'> | undefined): number => Math.ceil(getPageLimit(settings) / 2);
