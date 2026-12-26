/**
 * Links that show an album to anybody who has them.
 *
 * The code is in the fragment, which browsers never send to a server. That keeps it out of request
 * logs, and out of what chat apps see when they load a link to preview it.
 */
export const SHARE_PATH = '/share';

export const isSharePath = (pathname: string): boolean => pathname === SHARE_PATH || pathname === `${SHARE_PATH}/`;

export const getShareUrl = (origin: string, code: string): string => `${origin}${SHARE_PATH}#${code}`;
